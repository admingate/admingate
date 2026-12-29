package main

import (
	"context"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/argon2"
)

const (
	cookieName  = "admingate_session"
	minPassword = 10
	// How long a session is trusted without asking the database: the delay of a withdrawal on the other copies.
	sessionCacheTTL = 10 * time.Second
)

var usernameRe = regexp.MustCompile(`^[a-z0-9._@-]{1,64}$`)

// ---- passwords: argon2id, PHC string ----

func hashPassword(pw string) string {
	salt := randBytes(16)
	key := argon2.IDKey([]byte(pw), salt, 3, 64*1024, 2, 32)
	b64 := base64.RawStdEncoding.EncodeToString
	return fmt.Sprintf("$argon2id$v=19$m=65536,t=3,p=2$%s$%s", b64(salt), b64(key))
}

func checkPassword(hash, pw string) bool {
	var m, t uint32
	var p uint8
	parts := strings.Split(hash, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false
	}
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &m, &t, &p); err != nil {
		return false
	}
	salt, err1 := base64.RawStdEncoding.DecodeString(parts[4])
	want, err2 := base64.RawStdEncoding.DecodeString(parts[5])
	if err1 != nil || err2 != nil {
		return false
	}
	got := argon2.IDKey([]byte(pw), salt, t, m, p, uint32(len(want)))
	return subtle.ConstantTimeCompare(got, want) == 1
}

// argon runs fn (an argon2 hash, 64 MiB) in one of a few slots; an error if none frees up within 3 s.
func (s *Server) argon(ctx context.Context, fn func()) error {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	select {
	case s.argonSlots <- struct{}{}:
	case <-ctx.Done():
		return errf(429, "rate_limited", "server busy, try again later")
	}
	defer func() { <-s.argonSlots }()
	fn()
	return nil
}

// newHash validates and hashes a password someone chose.
func (s *Server) newHash(ctx context.Context, pw string) (hash string, err error) {
	if len(pw) < minPassword || len(pw) > 200 {
		return "", errf(400, "password_too_short", "passwords are 10 to 200 characters")
	}
	err = s.argon(ctx, func() { hash = hashPassword(pw) })
	return hash, err
}

// ---- who is asking ----

type access struct {
	Admin bool
	Perms []string // sorted; empty for admins, who hold all
}

type identity struct {
	ID       int64
	Username string
	Name     string
	Top      bool
	Home     string
	Session  string             // the token's hash
	Systems  map[string]*access // the systems they may enter
	active   atomic.Int64       // when the session was last used, as the database has it
}

func (p *identity) event(s *Server, r *http.Request, system, action, target string, detail any) event {
	return event{system, p.Username, s.clientIP(r), action, target, detail}
}

func tokenOf(r *http.Request) string {
	if c, err := r.Cookie(cookieName); err == nil {
		return c.Value
	}
	return ""
}

// usable: the account may sign in. One made by a system needs to be let in there.
const usable = `a.enabled and (a.home is null or exists (select 1 from members where system = a.home and account_id = a.id and enabled))`

// identify returns the account behind a session token, nil if there is none. fresh asks the database, so that
// someone whose rights were just withdrawn cannot use them for a last change that stays.
func (s *Server) identify(ctx context.Context, token string, fresh bool) (*identity, error) {
	if token == "" {
		return nil, nil
	}
	key := sha256hex(token)
	if p, ok := s.sessions.get(key); ok && !fresh {
		return p, nil
	}
	gen := s.sessions.generation()
	p := &identity{Session: key, Systems: map[string]*access{}}
	var active time.Time
	err := s.db.QueryRow(ctx, `select a.id, a.username, a.name, a.is_top, coalesce(a.home, ''), s.last_active_at
		from sessions s join accounts a on a.id = s.account_id
		where s.token_hash = $1 and s.expires_at > now() and s.last_active_at > now() - make_interval(secs => $2) and `+usable,
		key, s.cfg.SessionIdle.Seconds()).Scan(&p.ID, &p.Username, &p.Name, &p.Top, &p.Home, &active)
	if isNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	// The top level is an admin of every system.
	rows, err := s.db.Query(ctx, `select y.code, $2 or m.is_admin, array(
			select distinct unnest(r.perms) from member_roles mr join roles r on r.id = mr.role_id
			where mr.system = m.system and mr.account_id = m.account_id order by 1)
		from systems y left join members m on m.system = y.code and m.account_id = $1 where y.enabled and ($2 or m.enabled)`, p.ID, p.Top)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var code string
		a := &access{}
		if err := rows.Scan(&code, &a.Admin, &a.Perms); err != nil {
			return nil, err
		}
		if a.Admin {
			a.Perms = []string{}
		}
		p.Systems[code] = a
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	p.active.Store(active.Unix())
	s.sessions.put(key, p, sessionCacheTTL, gen)
	return p, nil
}

// touch notes that the session is in use, at most once a minute. Asking who is signed in is no use: an open page
// does that by itself.
func (s *Server) touch(ctx context.Context, p *identity) error {
	now := time.Now().Unix()
	if now-p.active.Load() < 60 {
		return nil
	}
	p.active.Store(now)
	_, err := s.db.Exec(ctx, "update sessions set last_active_at = now() where token_hash = $1", p.Session)
	return err
}

type handler func(w http.ResponseWriter, r *http.Request, p *identity) error

// api runs h and answers its error.
func (s *Server) api(h func(w http.ResponseWriter, r *http.Request) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		http.NewResponseController(w).SetReadDeadline(time.Now().Add(30 * time.Second))
		w.Header().Set("Cache-Control", "no-store")
		if err := h(w, r); err != nil {
			s.fail(w, r, err)
		}
	}
}

// signedIn requires a session.
func (s *Server) signedIn(h handler) http.HandlerFunc {
	return s.api(func(w http.ResponseWriter, r *http.Request) error {
		p, err := s.identify(r.Context(), tokenOf(r), r.Method != http.MethodGet)
		if err != nil {
			return err
		}
		if p == nil {
			return errf(401, "unauthenticated", "sign in first")
		}
		// A tab says whom it shows. Someone else may have signed in since, in another one.
		if as := r.Header.Get("X-Admingate-As"); as != "" && as != strconv.FormatInt(p.ID, 10) {
			return errf(409, "someone_else", "someone else has signed in")
		}
		if r.URL.Path != "/api/me" {
			if err := s.touch(r.Context(), p); err != nil {
				return err
			}
		}
		note(r, p)
		return h(w, r, p)
	})
}

// top requires an account of the top level.
func (s *Server) top(h handler) http.HandlerFunc {
	return s.signedIn(func(w http.ResponseWriter, r *http.Request, p *identity) error {
		if !p.Top {
			return errf(403, "forbidden", "only a top-level admin can do this")
		}
		return h(w, r, p)
	})
}

// systemAdmin requires an admin of the system {code}; the top level is one of every system.
func (s *Server) systemAdmin(h handler) http.HandlerFunc {
	return s.signedIn(func(w http.ResponseWriter, r *http.Request, p *identity) error {
		if a := p.Systems[r.PathValue("code")]; a == nil || !a.Admin {
			return errf(403, "forbidden", "only an admin of this system can do this")
		}
		return h(w, r, p)
	})
}

// ---- signing in and out ----

func (s *Server) setCookie(w http.ResponseWriter, token string, maxAge int) {
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: token, Path: "/", MaxAge: maxAge,
		HttpOnly: true, Secure: s.cfg.CookieSecure, SameSite: http.SameSiteLaxMode})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) error {
	var req struct{ Username, Password string }
	if err := decode(w, r, &req); err != nil {
		return err
	}
	ip := s.clientIP(r)
	from := network(ip)
	tooMany := errf(429, "rate_limited", "too many login attempts, try again later")
	wrong := errf(401, "wrong_login", "wrong username or password")
	// The address is checked first so that a flood never grows the username map.
	if !s.limiter.allow("ip:"+from, 30) {
		return tooMany
	}
	req.Username = strings.ToLower(strings.TrimSpace(req.Username))
	if !usernameRe.MatchString(req.Username) || len(req.Password) > 200 {
		return wrong
	}
	// Counted for each address, so that a stranger who knows a name cannot keep its owner out. The limit over all of
	// them is out of reach for one address, and slows down whoever has many.
	if !s.limiter.allow("user:"+req.Username+" "+from, 5) || !s.limiter.allow("user:"+req.Username, 60) {
		return tooMany
	}
	ctx := r.Context()
	var (
		id         int64
		hash, home string
		ok, locked bool
	)
	err := s.db.QueryRow(ctx, "select id, password_hash, coalesce(home, ''), "+usable+", "+lockedFrom+" from accounts a where username = $1", req.Username, from).
		Scan(&id, &hash, &home, &ok, &locked)
	unknown := isNoRows(err)
	if err != nil && !unknown {
		return err
	}
	if unknown {
		hash = s.dummyHash // unknown usernames take as long
	}
	var match bool
	if err := s.argon(ctx, func() { match = checkPassword(hash, req.Password) }); err != nil {
		return err
	}
	failed := func(reason string) error {
		if !unknown { // names that do not exist would only let strangers fill the log
			return audit(ctx, s.db, event{home, req.Username, ip, "login.failed", req.Username, map[string]string{"reason": reason}})
		}
		return nil
	}
	switch {
	case unknown:
		return wrong
	case locked:
		return errors.Join(errf(423, "account_locked", "too many failed attempts, try again in 15 minutes"), failed("locked"))
	case !match:
		if locked, err = recordFailure(ctx, s.db, id, from); err != nil {
			return err
		}
		return errors.Join(wrong, failed(map[bool]string{true: "now locked", false: "wrong password"}[locked]))
	case !ok: // the same answer as a wrong password
		return errors.Join(wrong, failed("disabled"))
	}
	token := randToken(32)
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		// Signing in again in the same browser ends the session it had.
		if _, err := tx.Exec(ctx, "delete from sessions where token_hash = $1 or expires_at < now()", sha256hex(tokenOf(r))); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "update accounts set last_login_at = now() where id = $1", id); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "delete from login_failures where account_id = $1 and network = $2 or at < now() - interval '1 day'", id, from); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "insert into sessions(token_hash, account_id, expires_at, ip, user_agent) values ($1, $2, $3, $4, $5)",
			sha256hex(token), id, time.Now().Add(s.cfg.SessionTTL), ip, r.UserAgent()); err != nil {
			return err
		}
		return audit(ctx, tx, event{home, req.Username, ip, "login", req.Username, nil})
	})
	if err != nil {
		return err
	}
	s.sessions.clear()
	s.setCookie(w, token, int(s.cfg.SessionTTL.Seconds()))
	w.WriteHeader(204)
	return nil
}

// lockedFrom: the account a is locked for the address $2.
const lockedFrom = `exists (select 1 from login_failures where account_id = a.id and network = $2 and locked_until > now())`

// recordFailure counts a wrong password; 10 in a row lock the account for 15 minutes for the address they came from
// (the count then restarts).
func recordFailure(ctx context.Context, q dbtx, id int64, from string) (locked bool, err error) {
	err = q.QueryRow(ctx, `insert into login_failures as f (account_id, network, failures) values ($1, $2, 1)
		on conflict (account_id, network) do update set at = now(),
			locked_until = case when f.failures + 1 >= 10 then now() + interval '15 minutes' else f.locked_until end,
			failures = case when f.failures + 1 >= 10 then 0 else f.failures + 1 end
		returning coalesce(locked_until > now(), false)`, id, from).Scan(&locked)
	return locked, err
}

func forgetFailures(ctx context.Context, q dbtx, id int64) error {
	_, err := q.Exec(ctx, "delete from login_failures where account_id = $1", id)
	return err
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) error {
	s.setCookie(w, "", -1)
	var username, home string
	err := s.db.QueryRow(r.Context(), `with d as (delete from sessions where token_hash = $1 returning account_id)
		select username, coalesce(home, '') from accounts where id in (select account_id from d)`, sha256hex(tokenOf(r))).Scan(&username, &home)
	if err == nil {
		err = audit(r.Context(), s.db, event{home, username, s.clientIP(r), "logout", username, nil})
	}
	if err != nil && !isNoRows(err) {
		return err
	}
	s.sessions.clear()
	w.WriteHeader(204)
	return nil
}

type mySystem struct {
	Code  string   `json:"code"`
	Name  string   `json:"name"`
	Icon  string   `json:"icon"`
	Color int      `json:"color"`
	Admin bool     `json:"admin"`
	Perms []string `json:"perms"`
}

// handleMe: who is signed in and the systems they may enter.
func (s *Server) handleMe(w http.ResponseWriter, r *http.Request, p *identity) error {
	all, err := s.systems(r.Context())
	if err != nil {
		return err
	}
	mine := []mySystem{}
	for _, y := range all {
		if a := p.Systems[y.Code]; a != nil {
			mine = append(mine, mySystem{y.Code, y.Name, y.Icon, y.Color, a.Admin, a.Perms})
		}
	}
	writeJSON(w, 200, map[string]any{"id": strconv.FormatInt(p.ID, 10), "username": p.Username, "name": p.Name, "top": p.Top, "systems": mine})
	return nil
}

func (s *Server) handlePassword(w http.ResponseWriter, r *http.Request, p *identity) error {
	var req struct{ Old, New string }
	if err := decode(w, r, &req); err != nil {
		return err
	}
	if !s.limiter.allow("pw:"+p.Username, 5) {
		return errf(429, "rate_limited", "too many attempts, try again later")
	}
	ctx, from := r.Context(), network(s.clientIP(r))
	hash, err := s.newHash(ctx, req.New)
	if err != nil {
		return err
	}
	var current string
	var match, locked bool
	if err := s.db.QueryRow(ctx, "select password_hash, "+lockedFrom+" from accounts a where id = $1", p.ID, from).Scan(&current, &locked); err != nil {
		return err
	}
	if locked {
		return errf(423, "account_locked", "too many failed attempts, try again in 15 minutes")
	}
	if err := s.argon(ctx, func() { match = checkPassword(current, req.Old) }); err != nil {
		return err
	}
	if !match { // counts toward the lock, like signing in
		if _, err := recordFailure(ctx, s.db, p.ID, from); err != nil {
			return err
		}
		return errf(400, "wrong_password", "the current password is wrong")
	}
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "update accounts set password_hash = $2 where id = $1", p.ID, hash); err != nil {
			return err
		}
		if err := forgetFailures(ctx, tx, p.ID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "delete from sessions where account_id = $1 and token_hash <> $2", p.ID, p.Session); err != nil {
			return err
		}
		return audit(ctx, tx, p.event(s, r, p.Home, "password.changed", p.Username, nil))
	})
	if err != nil {
		return err
	}
	s.sessions.clear()
	w.WriteHeader(204)
	return nil
}

// keeps reports whether now still has everything before had: the same person, and in the system no less.
func (before *identity) keeps(now *identity, system string) bool {
	if now == nil || now.ID != before.ID || now.Systems[system] == nil {
		return false
	}
	a, b := before.Systems[system], now.Systems[system]
	if b.Admin {
		return true
	}
	return !a.Admin && !slices.ContainsFunc(a.Perms, func(c string) bool { return !slices.Contains(b.Perms, c) })
}
