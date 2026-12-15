package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/argon2"
)

// ---- passwords: argon2id, PHC string (§3) ----

func hashPassword(pw string) string {
	salt := randBytes(16)
	key := argon2.IDKey([]byte(pw), salt, 3, 64*1024, 2, 32)
	b64 := base64.RawStdEncoding.EncodeToString
	return fmt.Sprintf("$argon2id$v=19$m=65536,t=3,p=2$%s$%s", b64(salt), b64(key))
}

func checkPassword(hash, pw string) bool {
	var m uint32
	var t uint32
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

// ---- access JWT: HS256, hand-written (§3) ----

type claims struct {
	Iss string `json:"iss"`
	Sub string `json:"sub"`
	Sid string `json:"sid"`
	Iat int64  `json:"iat"`
	Exp int64  `json:"exp"`
}

var b64url = base64.RawURLEncoding

func (s *Server) signAccess(adminID int64, sid string) (string, time.Time) {
	k := s.cfg.Keys[0]
	now := time.Now()
	exp := now.Add(s.cfg.AccessTTL)
	head, _ := json.Marshal(map[string]string{"alg": "HS256", "typ": "JWT", "kid": k.kid})
	body, _ := json.Marshal(claims{"admingate", strconv.FormatInt(adminID, 10), sid, now.Unix(), exp.Unix()})
	unsigned := b64url.EncodeToString(head) + "." + b64url.EncodeToString(body)
	mac := hmac.New(sha256.New, k.secret)
	mac.Write([]byte(unsigned))
	return unsigned + "." + b64url.EncodeToString(mac.Sum(nil)), time.Unix(exp.Unix(), 0)
}

func (s *Server) verifyAccess(tok string) (*claims, error) {
	parts := strings.Split(tok, ".")
	if len(parts) != 3 {
		return nil, errors.New("malformed token")
	}
	var head struct{ Alg, Kid string }
	hb, err := b64url.DecodeString(parts[0])
	if err != nil || json.Unmarshal(hb, &head) != nil || head.Alg != "HS256" {
		return nil, errors.New("bad header")
	}
	sig, err := b64url.DecodeString(parts[2])
	if err != nil {
		return nil, errors.New("bad signature")
	}
	for _, k := range s.cfg.Keys {
		if k.kid != head.Kid {
			continue
		}
		mac := hmac.New(sha256.New, k.secret)
		mac.Write([]byte(parts[0] + "." + parts[1]))
		if !hmac.Equal(mac.Sum(nil), sig) {
			return nil, errors.New("bad signature")
		}
		var c claims
		cb, err := b64url.DecodeString(parts[1])
		if err != nil || json.Unmarshal(cb, &c) != nil || c.Iss != "admingate" || c.Sid == "" {
			return nil, errors.New("bad claims")
		}
		if time.Now().Unix() >= c.Exp {
			return nil, errors.New("expired")
		}
		return &c, nil
	}
	return nil, errors.New("unknown kid")
}

// ---- principal: a validated admin session ----

type principal struct {
	ID        int64
	Username  string
	Name      string
	IsSuper   bool
	Session   string
	Perms     map[string]bool // full codes
	PermList  []string        // sorted full codes
	SuperApps []string        // systems this admin is a super admin of
}

// superOf: a super admin of the system, or of everything. AdminGate's own code is reserved,
// so it is never in SuperApps and admingate/* always takes a role or a top-level super admin.
func (p *principal) superOf(app string) bool { return p.IsSuper || slices.Contains(p.SuperApps, app) }

func (p *principal) can(perm string) bool {
	app, _, _ := strings.Cut(perm, "/")
	return p.superOf(app) || p.Perms[perm]
}

// shortPerms returns the admin's permissions in app as sorted short codes (empty for its super admins).
func (p *principal) shortPerms(app string) []string {
	out := []string{}
	if p.superOf(app) {
		return out
	}
	for _, c := range p.PermList {
		if short, ok := strings.CutPrefix(c, app+"/"); ok {
			out = append(out, short)
		}
	}
	return out
}

func (p *principal) actor(r *http.Request, s *Server) actor {
	return actor{"admin", strconv.FormatInt(p.ID, 10), p.Username, s.clientIP(r)}
}

var errUnauthenticated = errors.New("unauthenticated")

// tokenCacheTTL plus the SDK's default allow cache (10 s) keeps revocation within the promised 30 s (§3).
const tokenCacheTTL = 20 * time.Second

// authenticate validates an access token: signature, exp, session row, admin enabled.
// Positive results are cached tokenCacheTTL per token (§3, §6.3 step 5); fresh skips the cache, so that
// someone whose rights were just withdrawn cannot use them for a last change that stays.
func (s *Server) authenticate(ctx context.Context, tok string, fresh bool) (*principal, error) {
	if tok == "" {
		return nil, errUnauthenticated
	}
	key := string(sha256Sum(tok))
	if p, ok := s.tokens.get(key); ok && !fresh {
		s.m.inc("admingate_token_cache_total", "result", "hit")
		return p, nil
	}
	s.m.inc("admingate_token_cache_total", "result", "miss")
	c, err := s.verifyAccess(tok)
	if err != nil {
		return nil, errUnauthenticated
	}
	adminID, _ := strconv.ParseInt(c.Sub, 10, 64)
	p := &principal{ID: adminID, Session: c.Sid, Perms: map[string]bool{}}
	var ok bool
	var lastActive time.Time
	err = s.db.QueryRow(ctx, `select a.username, a.name, a.is_super,
			a.enabled and s.revoked_at is null and s.expires_at > now() and s.last_active_at > now() - make_interval(secs => $3),
			s.last_active_at,
			array(select distinct rp.perm from admin_roles ar join role_permissions rp on rp.role_id = ar.role_id
			      where ar.admin_id = a.id order by 1),
			array(select app_code from app_admins where admin_id = a.id order by 1)
		from sessions s join admins a on a.id = s.admin_id where s.id = $1 and s.admin_id = $2`,
		c.Sid, adminID, s.cfg.SessionIdle.Seconds()).Scan(&p.Username, &p.Name, &p.IsSuper, &ok, &lastActive, &p.PermList, &p.SuperApps)
	if err != nil || !ok {
		if err != nil && !isNoRows(err) {
			return nil, err
		}
		return nil, errUnauthenticated
	}
	for _, perm := range p.PermList {
		p.Perms[perm] = true
	}
	sort.Strings(p.PermList)
	if time.Since(lastActive) > time.Minute {
		if _, err := s.db.Exec(ctx, "update sessions set last_active_at = now() where id = $1", c.Sid); err != nil {
			return nil, err
		}
	}
	exp := time.Now().Add(tokenCacheTTL)
	if te := time.Unix(c.Exp, 0); te.Before(exp) {
		exp = te
	}
	s.tokens.put(key, p, exp)
	return p, nil
}

func sha256Sum(s string) []byte {
	h := sha256.Sum256([]byte(s))
	return h[:]
}

func bearer(r *http.Request) string {
	t, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	return strings.TrimSpace(t)
}

type authedHandler func(w http.ResponseWriter, r *http.Request, p *principal)

// authed requires a valid access JWT and, if perm != "", that permission.
func (s *Server) authed(perm string, h authedHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		p, err := s.authenticate(r.Context(), bearer(r), r.Method != http.MethodGet)
		if errors.Is(err, errUnauthenticated) {
			writeErr(w, 401, "unauthenticated", "missing or invalid access token")
			return
		}
		if err != nil {
			internalErr(w, r, s, err)
			return
		}
		if perm != "" && !p.can(perm) {
			writeErr(w, 403, "forbidden", "missing permission "+perm)
			return
		}
		h(w, r, p)
	}
}
