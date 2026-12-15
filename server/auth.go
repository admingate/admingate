package main

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

const refreshCookie = "admingate_refresh"

type tokenResponse struct {
	AccessToken  string    `json:"access_token"`
	ExpiresAt    time.Time `json:"expires_at"`
	RefreshToken string    `json:"refresh_token,omitempty"`
}

func (s *Server) originAllowed(o string) bool { return s.cfg.PortalOrigins[o] || s.cfg.DevOrigins[o] }

func (s *Server) setRefreshCookie(w http.ResponseWriter, value string, maxAge int) {
	http.SetCookie(w, &http.Cookie{Name: refreshCookie, Value: value, Path: s.cfg.CookiePath, MaxAge: maxAge,
		HttpOnly: true, Secure: s.cfg.CookieSecure, SameSite: http.SameSiteStrictMode})
}

// refreshCredential returns the refresh token from the body (dev-login origins only) or the cookie.
func (s *Server) refreshCredential(r *http.Request) string {
	if s.cfg.DevOrigins[r.Header.Get("Origin")] {
		var body struct {
			RefreshToken string `json:"refresh_token"`
		}
		if decodeQuiet(r, &body) && body.RefreshToken != "" {
			return body.RefreshToken
		}
	}
	if c, err := r.Cookie(refreshCookie); err == nil {
		return c.Value
	}
	return ""
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	origin := r.Header.Get("Origin")
	if origin != "" && !s.originAllowed(origin) {
		writeErr(w, 403, "forbidden", "origin not allowed")
		return
	}
	var req struct{ Username, Password string }
	if !decode(w, r, &req) {
		return
	}
	if req.Username == "" || req.Password == "" {
		badRequest(w, "username and password are required")
		return
	}
	ip := s.clientIP(r)
	rateLimited := func() {
		s.m.inc("admingate_login_total", "result", "rate_limited")
		writeErr(w, 429, "rate_limited", "too many login attempts, try again later")
	}
	// The IP limit is checked first so a flood never grows the username map;
	// malformed usernames count against the IP only.
	if !s.limiter.allow("ip:"+ip, 10) {
		rateLimited()
		return
	}
	if !usernameRe.MatchString(req.Username) {
		s.m.inc("admingate_login_total", "result", "failed")
		writeErr(w, 401, "unauthenticated", "invalid username or password")
		return
	}
	req.Username = strings.ToLower(req.Username)
	if !s.limiter.allow("user:"+req.Username, 5) {
		rateLimited()
		return
	}
	ctx := r.Context()
	fail := func(status int, code, msg string, adminID string) {
		result := "failed"
		if code == "account_locked" {
			result = "locked"
		}
		s.m.inc("admingate_login_total", "result", result)
		audit(ctx, s.db, actor{"admin", adminID, req.Username, ip}, "auth.login_failed", "admin", adminID, nil, map[string]string{"reason": code})
		writeErr(w, status, code, msg)
	}
	var (
		id          int64
		hash        string
		enabled     bool
		lockedUntil *time.Time
	)
	err := s.db.QueryRow(ctx, "select id, password_hash, enabled, locked_until from admins where lower(username) = $1", req.Username).
		Scan(&id, &hash, &enabled, &lockedUntil)
	if err != nil && !isNoRows(err) {
		internalErr(w, r, s, err)
		return
	}
	if isNoRows(err) {
		hash = s.dummyHash // unknown usernames still burn one hash (constant-ish timing)
	}
	var ok bool
	if !s.argon(ctx, func() { ok = checkPassword(hash, req.Password) }) {
		rateLimited()
		return
	}
	sid := strconv.FormatInt(id, 10)
	switch {
	case isNoRows(err):
		fail(401, "unauthenticated", "invalid username or password", "")
		return
	case lockedUntil != nil && lockedUntil.After(time.Now()):
		fail(423, "account_locked", "account locked until "+lockedUntil.UTC().Format(time.RFC3339), sid)
		return
	case !ok:
		locked, err := recordFailure(ctx, s.db, id)
		if err != nil {
			internalErr(w, r, s, err)
		} else if locked {
			fail(423, "account_locked", "too many failed attempts, account locked for 15 minutes", sid)
		} else {
			fail(401, "unauthenticated", "invalid username or password", sid)
		}
		return
	case !enabled: // same answer as a wrong password
		fail(401, "unauthenticated", "invalid username or password", sid)
		return
	}
	refresh := randToken(32)
	sessID := randToken(16) // 22 chars
	expires := time.Now().Add(s.cfg.SessionTTL)
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "update admins set failed_logins = 0, locked_until = null where id = $1", id); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `insert into sessions(id, admin_id, refresh_hash, expires_at, ip, user_agent)
			values ($1,$2,$3,$4,$5,$6)`, sessID, id, sha256hex(refresh), expires, ip, r.UserAgent()); err != nil {
			return err
		}
		return audit(ctx, tx, actor{"admin", sid, req.Username, ip}, "auth.login", "session", sessID, nil, nil)
	})
	if err != nil {
		internalErr(w, r, s, err)
		return
	}
	s.m.inc("admingate_login_total", "result", "ok")
	s.issue(w, r, id, sessID, refresh, expires)
}

// issue writes the token response; refresh != "" also sets the cookie (and body for dev origins).
func (s *Server) issue(w http.ResponseWriter, r *http.Request, adminID int64, sessID, refresh string, expires time.Time) {
	tok, exp := s.signAccess(adminID, sessID)
	resp := tokenResponse{AccessToken: tok, ExpiresAt: exp}
	if refresh != "" {
		s.setRefreshCookie(w, refresh, int(time.Until(expires).Seconds()))
		if s.cfg.DevOrigins[r.Header.Get("Origin")] {
			resp.RefreshToken = refresh
		}
	}
	writeJSON(w, 200, resp)
}

// recordFailure counts a wrong password; 10 in a row lock the account for 15 minutes
// (the counter then restarts). Reports whether the account is now locked.
func recordFailure(ctx context.Context, q dbtx, id int64) (locked bool, err error) {
	err = q.QueryRow(ctx, `update admins set
			locked_until = case when failed_logins + 1 >= 10 then now() + interval '15 minutes' else locked_until end,
			failed_logins = case when failed_logins + 1 >= 10 then 0 else failed_logins + 1 end
		where id = $1 returning coalesce(locked_until > now(), false)`, id).Scan(&locked)
	return locked, err
}

// argon runs fn (an argon2 hash, 64 MiB) in one of a few slots; false if none frees up within 3 s.
func (s *Server) argon(ctx context.Context, fn func()) bool {
	t := time.NewTimer(3 * time.Second)
	defer t.Stop()
	select {
	case s.argonSlots <- struct{}{}:
	case <-t.C:
		return false
	case <-ctx.Done():
		return false
	}
	defer func() { <-s.argonSlots }()
	fn()
	return true
}

func (s *Server) handleRefresh(w http.ResponseWriter, r *http.Request) {
	if !s.originAllowed(r.Header.Get("Origin")) {
		writeErr(w, 403, "forbidden", "origin not allowed")
		return
	}
	cred := s.refreshCredential(r)
	if cred == "" {
		writeErr(w, 401, "unauthenticated", "missing refresh token")
		return
	}
	ctx := r.Context()
	hash := sha256hex(cred)
	var (
		adminID               int64
		sessID                string
		expires               time.Time
		newRefresh            string
		valid, current, grace bool
	)
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		err := tx.QueryRow(ctx, `select s.id, s.admin_id, s.expires_at, s.refresh_hash = $1,
				coalesce(s.rotated_at > now() - interval '10 seconds', false),
				a.enabled and s.revoked_at is null and s.expires_at > now() and s.last_active_at > now() - make_interval(secs => $2)
			from sessions s join admins a on a.id = s.admin_id
			where s.refresh_hash = $1 or s.prev_refresh_hash = $1 for update of s`, hash, s.cfg.SessionIdle.Seconds()).
			Scan(&sessID, &adminID, &expires, &current, &grace, &valid)
		if err != nil {
			return err
		}
		if !valid {
			return nil
		}
		if current {
			newRefresh = randToken(32)
			_, err = tx.Exec(ctx, `update sessions set prev_refresh_hash = refresh_hash, refresh_hash = $2, rotated_at = now(),
				last_active_at = now() where id = $1`, sessID, sha256hex(newRefresh))
			return err
		}
		if grace {
			_, err = tx.Exec(ctx, "update sessions set last_active_at = now() where id = $1", sessID)
			return err
		}
		// An old credential presented after the grace window: treat as stolen.
		valid = false
		if _, err := tx.Exec(ctx, "update sessions set revoked_at = now(), revoke_reason = 'refresh_reuse' where id = $1", sessID); err != nil {
			return err
		}
		return audit(ctx, tx, actor{"system", "", "", s.clientIP(r)}, "session.revoked", "session", sessID, nil,
			map[string]any{"reason": "refresh_reuse", "admin_id": adminID})
	})
	if err != nil && !isNoRows(err) {
		internalErr(w, r, s, err)
		return
	}
	if err != nil || !valid {
		writeErr(w, 401, "unauthenticated", "invalid refresh token")
		return
	}
	s.issue(w, r, adminID, sessID, newRefresh, expires)
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	if !s.originAllowed(r.Header.Get("Origin")) {
		writeErr(w, 403, "forbidden", "origin not allowed")
		return
	}
	if cred := s.refreshCredential(r); cred != "" {
		ctx := r.Context()
		hash := sha256hex(cred)
		var sessID, adminID, username string
		err := s.db.QueryRow(ctx, `update sessions s set revoked_at = now(), revoke_reason = 'logout' from admins a
			where a.id = s.admin_id and (s.refresh_hash = $1 or s.prev_refresh_hash = $1) and s.revoked_at is null
			returning s.id, a.id::text, a.username`, hash).Scan(&sessID, &adminID, &username)
		if err == nil {
			audit(ctx, s.db, actor{"admin", adminID, username, s.clientIP(r)}, "auth.logout", "session", sessID, nil, nil)
		} else if !isNoRows(err) {
			s.log.Error("logout", "err", err)
		}
	}
	s.setRefreshCookie(w, "", -1)
	w.WriteHeader(204)
}

type roleRef struct {
	ID      int64  `json:"id"`
	AppCode string `json:"app_code"` // "" = top-level role
	Name    string `json:"name"`
}

type appRef struct {
	Code string `json:"code"`
	Name string `json:"name"`
}

func (s *Server) handleProfile(w http.ResponseWriter, r *http.Request, p *principal) {
	roles, err := collect[roleRef](r.Context(), s.db, `select r.id, r.app_code, r.name from roles r
		join admin_roles ar on ar.role_id = r.id where ar.admin_id = $1 order by r.name`, p.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	superApps, err := collect[appRef](r.Context(), s.db, "select code, name from apps where code = any($1) order by sort, code", p.SuperApps)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	perms := p.PermList
	if p.IsSuper || perms == nil {
		perms = []string{}
	}
	writeJSON(w, 200, map[string]any{"id": p.ID, "username": p.Username, "name": p.Name, "is_super": p.IsSuper,
		"super_apps": superApps, "roles": roles, "permissions": perms})
}

func (s *Server) handlePassword(w http.ResponseWriter, r *http.Request, p *principal) {
	var req struct {
		Old string `json:"old_password"`
		New string `json:"new_password"`
	}
	if !decode(w, r, &req) {
		return
	}
	if len(req.New) < 10 {
		writeErr(w, 400, "password_too_short", "new password must be at least 10 characters")
		return
	}
	if !s.limiter.allow("pw:"+strconv.FormatInt(p.ID, 10), 5) {
		writeErr(w, 429, "rate_limited", "too many password change attempts, try again later")
		return
	}
	ctx := r.Context()
	var hash string
	var locked bool
	if err := s.db.QueryRow(ctx, "select password_hash, coalesce(locked_until > now(), false) from admins where id = $1", p.ID).Scan(&hash, &locked); err != nil {
		internalErr(w, r, s, err)
		return
	}
	if locked {
		writeErr(w, 423, "account_locked", "account is locked, try again later")
		return
	}
	var ok bool
	var newHash string
	if !s.argon(ctx, func() { ok = checkPassword(hash, req.Old) }) || ok && !s.argon(ctx, func() { newHash = hashPassword(req.New) }) {
		writeErr(w, 429, "rate_limited", "server busy, try again later")
		return
	}
	if !ok { // wrong old password counts toward the login lockout
		locked, err := recordFailure(ctx, s.db, p.ID)
		if err != nil {
			internalErr(w, r, s, err)
		} else if locked {
			writeErr(w, 423, "account_locked", "too many failed attempts, account locked for 15 minutes")
		} else {
			writeErr(w, 400, "wrong_password", "old password is incorrect")
		}
		return
	}
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "update admins set password_hash = $2, failed_logins = 0, updated_at = now() where id = $1", p.ID, newHash); err != nil {
			return err
		}
		if err := revokeSessions(ctx, tx, p.ID, p.Session, "password_changed"); err != nil {
			return err
		}
		return audit(ctx, tx, p.actor(r, s), "auth.password_changed", "admin", strconv.FormatInt(p.ID, 10), nil, nil)
	})
	if err != nil {
		internalErr(w, r, s, err)
		return
	}
	w.WriteHeader(204)
}

// revokeSessions revokes all active sessions of an admin except keep.
func revokeSessions(ctx context.Context, q dbtx, adminID int64, keep, reason string) error {
	_, err := q.Exec(ctx, `update sessions set revoked_at = now(), revoke_reason = $3
		where admin_id = $1 and id <> $2 and revoked_at is null`, adminID, keep, reason)
	return err
}
