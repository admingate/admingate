package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

// Tests need PostgreSQL; default matches the docker container in the README of this package:
//
//	docker run -d --rm --name admingate-test-pg-server -e POSTGRES_PASSWORD=test -p 55432:5432 postgres:17-alpine
var testDSN = firstNonEmpty(os.Getenv("ADMINGATE_TEST_DATABASE_URL"), "postgres://postgres:test@localhost:55432/postgres?sslmode=disable")

const (
	portal = "https://admin.test"
	dev    = "http://localhost:5173"
)

type env struct {
	t        testing.TB
	s        *Server
	pub, int *httptest.Server
}

// newEnv creates a server on a fresh random schema, dropped when the test ends.
func newEnv(t testing.TB, mods ...func(*Config)) *env {
	t.Helper()
	cfg := &Config{DatabaseURL: testDSN, Schema: "t_" + strings.ToLower(strings.ReplaceAll(randToken(9), "-", "_")),
		Keys: []jwtKey{{"k1", bytes.Repeat([]byte{1}, 32)}}, AccessTTL: 15 * time.Minute, SessionTTL: 168 * time.Hour,
		SessionIdle: 24 * time.Hour, CookiePath: "/api/v1/auth/", CookieSecure: true,
		PortalOrigins: map[string]bool{portal: true}, DevOrigins: map[string]bool{dev: true}, VersionKeep: 3}
	for _, m := range mods {
		m(cfg)
	}
	ctx := context.Background()
	db, err := openDB(ctx, cfg.DatabaseURL, cfg.Schema)
	if err != nil {
		t.Fatalf("openDB (is the test PostgreSQL running?): %v", err)
	}
	s := newServer(cfg, db, slog.New(slog.NewTextHandler(io.Discard, nil)))
	e := &env{t: t, s: s, pub: httptest.NewServer(s.publicHandler()), int: httptest.NewServer(s.internalHandler())}
	t.Cleanup(func() {
		e.pub.Close()
		e.int.Close()
		db.Exec(ctx, `drop schema "`+cfg.Schema+`" cascade`)
		db.Close()
	})
	return e
}

type resp struct {
	code   int
	body   map[string]any
	raw    string
	header http.Header
	cookie *http.Cookie
}

// call sends a request; hdr are header name/value pairs.
func (e *env) call(srv *httptest.Server, method, path string, body any, hdr ...string) resp {
	e.t.Helper()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, srv.URL+path, rd)
	for i := 0; i+1 < len(hdr); i += 2 {
		req.Header.Set(hdr[i], hdr[i+1])
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	r := resp{code: res.StatusCode, raw: string(raw), header: res.Header}
	json.Unmarshal(raw, &r.body)
	for _, c := range res.Cookies() {
		if c.Name == refreshCookie {
			r.cookie = c
		}
	}
	return r
}

func (e *env) pubCall(method, path string, body any, hdr ...string) resp {
	return e.call(e.pub, method, path, body, hdr...)
}

func (e *env) exec(sql string, args ...any) {
	e.t.Helper()
	if _, err := e.s.db.Exec(context.Background(), sql, args...); err != nil {
		e.t.Fatal(err)
	}
}

// admin creates an admin; with perms it also creates a role holding them.
func (e *env) admin(username string, super bool, perms ...string) int64 {
	e.t.Helper()
	ctx := context.Background()
	var id int64
	if err := e.s.db.QueryRow(ctx, "insert into admins(username, name, password_hash, is_super) values ($1, $2, $3, $4) returning id",
		username, "Name "+username, hashPassword("password-"+username), super).Scan(&id); err != nil {
		e.t.Fatal(err)
	}
	if len(perms) > 0 {
		var rid int64
		if err := e.s.db.QueryRow(ctx, "insert into roles(name) values ($1) returning id", "role-"+username).Scan(&rid); err != nil {
			e.t.Fatal(err)
		}
		e.exec("insert into role_permissions(role_id, perm) select $1, unnest($2::text[])", rid, perms)
		e.exec("insert into admin_roles values ($1, $2)", id, rid)
	}
	return id
}

// login returns the access token and refresh cookie for username (password "password-<username>").
func (e *env) login(username string) (string, *http.Cookie) {
	e.t.Helper()
	r := e.pubCall("POST", "/v1/auth/login", map[string]string{"username": username, "password": "password-" + username}, "Origin", portal)
	if r.code != 200 {
		e.t.Fatalf("login %s: %d %s", username, r.code, r.raw)
	}
	return r.body["access_token"].(string), r.cookie
}

func bearerHdr(tok string) []string { return []string{"Authorization", "Bearer " + tok} }

func expect(t testing.TB, r resp, code int, errCode string) {
	t.Helper()
	if r.code != code || (errCode != "" && r.body["error"] != errCode) {
		t.Fatalf("want %d %s, got %d %s", code, errCode, r.code, r.raw)
	}
}

// ---- config ----

func TestConfig(t *testing.T) {
	key := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{7}, 32))
	base := map[string]string{
		"ADMINGATE_DATABASE_URL": "postgres://x", "ADMINGATE_JWT_KEYS": "a:" + key + ",b:" + key,
		"ADMINGATE_PORTAL_ORIGINS": "https://admin.example.com/",
	}
	load := func(over map[string]string) (*Config, error) {
		return loadConfig(func(k string) string {
			if v, ok := over[k]; ok {
				return v
			}
			return base[k]
		})
	}
	c, err := load(nil)
	if err != nil {
		t.Fatal(err)
	}
	if c.Schema != "admingate" || c.Listen != ":8080" || c.AccessTTL != 15*time.Minute || !c.CookieSecure || !c.Production ||
		c.VersionKeep != 10 || c.Keys[0].kid != "a" || len(c.Keys) != 2 || !c.PortalOrigins["https://admin.example.com"] {
		t.Fatalf("defaults: %+v", c)
	}
	bad := []map[string]string{
		{"ADMINGATE_DEV_LOGIN_ORIGINS": "http://localhost:5173"}, // production + dev login
		{"ADMINGATE_DATABASE_URL": ""},
		{"ADMINGATE_JWT_KEYS": ""},
		{"ADMINGATE_JWT_KEYS": "a:" + base64.StdEncoding.EncodeToString([]byte("short"))},
		{"ADMINGATE_JWT_KEYS": "a:" + key + ",a:" + key},
		{"ADMINGATE_PORTAL_ORIGINS": ""},
		{"ADMINGATE_DB_SCHEMA": `x"; drop`},
		{"ADMINGATE_ACCESS_TTL": "soon"},
		{"ADMINGATE_VERSION_KEEP": "0"},
		{"ADMINGATE_ENV": "prod"}, // only production, staging, development, test
		{"ADMINGATE_ENV": "Production"},
	}
	for _, b := range bad {
		if _, err := load(b); err == nil {
			t.Errorf("expected error for %v", b)
		}
	}
	if c, err := load(map[string]string{"ADMINGATE_ENV": "staging"}); err != nil || c.Production {
		t.Fatalf("staging env: %v", err)
	}
	if c, err := load(map[string]string{"ADMINGATE_ENV": "development", "ADMINGATE_DEV_LOGIN_ORIGINS": "http://localhost:5173"}); err != nil || !c.DevOrigins["http://localhost:5173"] {
		t.Fatalf("dev env: %v", err)
	}
}

// ---- tokens and passwords ----

func TestJWTAndPasswords(t *testing.T) {
	k1, k2 := jwtKey{"k1", bytes.Repeat([]byte{1}, 32)}, jwtKey{"k2", bytes.Repeat([]byte{2}, 32)}
	s := &Server{cfg: &Config{Keys: []jwtKey{k1}, AccessTTL: time.Minute}}
	tok, _ := s.signAccess(42, "sid")
	c, err := s.verifyAccess(tok)
	if err != nil || c.Sub != "42" || c.Sid != "sid" {
		t.Fatal(c, err)
	}
	s.cfg.Keys = []jwtKey{k2, k1} // rotation: old tokens still verify
	if _, err := s.verifyAccess(tok); err != nil {
		t.Fatal("rotated key should verify:", err)
	}
	s.cfg.Keys = []jwtKey{k2}
	if _, err := s.verifyAccess(tok); err == nil {
		t.Fatal("removed kid must fail")
	}
	s.cfg.Keys = []jwtKey{k1}
	parts := strings.Split(tok, ".")
	evil := b64url.EncodeToString([]byte(`{"iss":"admingate","sub":"1","sid":"sid","exp":9999999999}`))
	none := b64url.EncodeToString([]byte(`{"alg":"none","kid":"k1"}`))
	for _, bad := range []string{parts[0] + "." + evil + "." + parts[2], none + "." + parts[1] + ".", "x.y", ""} {
		if _, err := s.verifyAccess(bad); err == nil {
			t.Fatal("tampered token accepted:", bad)
		}
	}
	s.cfg.AccessTTL = -time.Second
	if exp, _ := s.signAccess(1, "sid"); func() bool { _, err := s.verifyAccess(exp); return err == nil }() {
		t.Fatal("expired token accepted")
	}

	h := hashPassword("correct horse")
	if !strings.HasPrefix(h, "$argon2id$v=19$m=65536,t=3,p=2$") || !checkPassword(h, "correct horse") || checkPassword(h, "wrong") || checkPassword("garbage", "x") {
		t.Fatal("argon2 hash/check broken:", h)
	}
}

// ---- login ----

func TestLogin(t *testing.T) {
	e := newEnv(t)
	e.admin("alice", false)
	login := func(user, pw string, hdr ...string) resp {
		return e.pubCall("POST", "/v1/auth/login", map[string]string{"username": user, "password": pw}, hdr...)
	}

	r := login("alice", "password-alice", "Origin", portal)
	expect(t, r, 200, "")
	if r.body["access_token"] == nil || r.body["refresh_token"] != nil || r.cookie == nil {
		t.Fatalf("portal login: %s", r.raw)
	}
	if c := r.cookie; !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteStrictMode || c.Path != "/api/v1/auth/" || c.MaxAge < 600000 {
		t.Fatalf("cookie attributes: %+v", c)
	}
	expect(t, login("alice", "password-alice"), 200, "") // CLI: no Origin
	expect(t, login("alice", "password-alice", "Origin", "https://evil.test"), 403, "forbidden")
	expect(t, login("alice", "wrong-password"), 401, "unauthenticated")
	expect(t, login("nobody", "whatever-pw"), 401, "unauthenticated")

	// Dev origin: refresh_token in body, CORS headers.
	r = login("alice", "password-alice", "Origin", dev)
	if r.body["refresh_token"] == nil || r.header.Get("Access-Control-Allow-Origin") != dev || r.header.Get("Access-Control-Allow-Credentials") != "true" {
		t.Fatalf("dev login: %s %v", r.raw, r.header)
	}
	if r := e.pubCall("OPTIONS", "/v1/auth/login", nil, "Origin", dev); r.code != 204 || r.header.Get("Access-Control-Allow-Headers") == "" {
		t.Fatalf("preflight: %d %v", r.code, r.header)
	}

	// Rate limit: 5 / minute / username (fresh limiter).
	e.s.limiter = &limiter{m: map[string]*window{}}
	for range 5 {
		login("bob", "x-password")
	}
	expect(t, login("bob", "x-password"), 429, "rate_limited")
	// 10 / minute / IP.
	e.s.limiter = &limiter{m: map[string]*window{}}
	for i := range 10 {
		login("u"+string(rune('a'+i)), "x-password")
	}
	expect(t, login("alice", "password-alice"), 429, "rate_limited")

	// Lockout after 10 consecutive failures, even with the right password afterwards.
	e.s.limiter = &limiter{m: map[string]*window{}}
	e.exec("update admins set failed_logins = 8 where username = 'alice'")
	expect(t, login("alice", "wrong-password"), 401, "unauthenticated")
	expect(t, login("alice", "wrong-password"), 423, "account_locked")
	expect(t, login("alice", "password-alice"), 423, "account_locked")
	e.exec("update admins set locked_until = now() - interval '1 second' where username = 'alice'")
	expect(t, login("alice", "password-alice"), 200, "")

	// Disabled admin cannot log in, and gets exactly the wrong-password answer.
	e.exec("update admins set enabled = false where username = 'alice'")
	e.s.limiter = &limiter{m: map[string]*window{}}
	disabled, wrong := login("alice", "password-alice"), login("alice", "nope-nope-nope")
	expect(t, disabled, 401, "unauthenticated")
	if disabled.body["message"] != "invalid username or password" || disabled.body["message"] != wrong.body["message"] {
		t.Fatal("disabled account must look like a wrong password:", disabled.raw)
	}

	if m := e.call(e.int, "GET", "/metrics", nil).raw; !strings.Contains(m, `admingate_login_total{result="rate_limited"}`) ||
		!strings.Contains(m, `admingate_login_total{result="locked"}`) || !strings.Contains(m, `admingate_login_total{result="ok"}`) {
		t.Fatal("login metrics missing:\n" + m)
	}
}

// ---- refresh, logout, password ----

func TestRefreshRotation(t *testing.T) {
	e := newEnv(t)
	e.admin("alice", false)
	_, c0 := e.login("alice")
	refresh := func(c *http.Cookie, hdr ...string) resp {
		return e.pubCall("POST", "/v1/auth/refresh", nil, append([]string{"Cookie", c.Name + "=" + c.Value}, hdr...)...)
	}
	expect(t, refresh(c0), 403, "forbidden") // Origin required
	expect(t, refresh(c0, "Origin", "https://evil.test"), 403, "forbidden")

	r := refresh(c0, "Origin", portal)
	expect(t, r, 200, "")
	c1 := r.cookie
	if c1 == nil || c1.Value == c0.Value {
		t.Fatal("refresh must rotate the cookie")
	}
	// Previous credential within 10 s: new access token, no cookie.
	r = refresh(c0, "Origin", portal)
	expect(t, r, 200, "")
	if r.cookie != nil || r.body["access_token"] == nil {
		t.Fatalf("grace refresh: %s cookie=%v", r.raw, r.cookie)
	}
	// After the grace window: reuse detected, whole session revoked.
	e.exec("update sessions set rotated_at = now() - interval '11 seconds'")
	expect(t, refresh(c0, "Origin", portal), 401, "unauthenticated")
	expect(t, refresh(c1, "Origin", portal), 401, "unauthenticated")
	var reason string
	e.s.db.QueryRow(context.Background(), "select revoke_reason from sessions").Scan(&reason)
	if reason != "refresh_reuse" {
		t.Fatal("revoke_reason =", reason)
	}
	expect(t, e.pubCall("POST", "/v1/auth/refresh", nil, "Origin", portal), 401, "unauthenticated") // no credential

	// Dev origin: refresh token in the body instead of the cookie.
	r = e.pubCall("POST", "/v1/auth/login", map[string]string{"username": "alice", "password": "password-alice"}, "Origin", dev)
	r = e.pubCall("POST", "/v1/auth/refresh", map[string]any{"refresh_token": r.body["refresh_token"]}, "Origin", dev)
	expect(t, r, 200, "")
	if r.body["refresh_token"] == nil {
		t.Fatal("dev refresh must return refresh_token:", r.raw)
	}
	// Body token is ignored for non-dev origins.
	expect(t, e.pubCall("POST", "/v1/auth/refresh", map[string]any{"refresh_token": r.body["refresh_token"]}, "Origin", portal), 401, "unauthenticated")
	// Idle session cannot refresh.
	e.exec("update sessions set last_active_at = now() - interval '25 hours'")
	expect(t, e.pubCall("POST", "/v1/auth/refresh", map[string]any{"refresh_token": r.body["refresh_token"]}, "Origin", dev), 401, "unauthenticated")
}

func TestLogout(t *testing.T) {
	e := newEnv(t)
	e.admin("alice", false)
	tok, c := e.login("alice")
	ck := []string{"Cookie", c.Name + "=" + c.Value}
	expect(t, e.pubCall("POST", "/v1/auth/logout", nil, ck...), 403, "forbidden")
	r := e.pubCall("POST", "/v1/auth/logout", nil, append(ck, "Origin", portal)...)
	if r.code != 204 || r.cookie == nil || r.cookie.MaxAge >= 0 {
		t.Fatalf("logout: %d %+v", r.code, r.cookie)
	}
	expect(t, e.pubCall("POST", "/v1/auth/refresh", nil, append(ck, "Origin", portal)...), 401, "unauthenticated")
	if r := e.pubCall("POST", "/v1/auth/logout", nil, append(ck, "Origin", portal)...); r.code != 204 {
		t.Fatal("second logout must be 204")
	}
	e.s.tokens.clear()
	expect(t, e.pubCall("GET", "/v1/auth/profile", nil, bearerHdr(tok)...), 401, "unauthenticated")
	// dev: logout with body token
	r = e.pubCall("POST", "/v1/auth/login", map[string]string{"username": "alice", "password": "password-alice"}, "Origin", dev)
	rt := r.body["refresh_token"]
	expect(t, e.pubCall("POST", "/v1/auth/logout", map[string]any{"refresh_token": rt}, "Origin", dev), 204, "")
	expect(t, e.pubCall("POST", "/v1/auth/refresh", map[string]any{"refresh_token": rt}, "Origin", dev), 401, "unauthenticated")
}

func TestProfileAndPassword(t *testing.T) {
	e := newEnv(t)
	e.admin("alice", false, "orders/order:view")
	tokA, cA := e.login("alice")
	_, cB := e.login("alice")

	r := e.pubCall("GET", "/v1/auth/profile", nil, bearerHdr(tokA)...)
	expect(t, r, 200, "")
	if r.body["username"] != "alice" || len(r.body["roles"].([]any)) != 1 || r.body["permissions"].([]any)[0] != "orders/order:view" {
		t.Fatal("profile:", r.raw)
	}
	expect(t, e.pubCall("GET", "/v1/auth/profile", nil), 401, "unauthenticated")

	pw := func(old, nw string) resp {
		return e.pubCall("POST", "/v1/auth/password", map[string]string{"old_password": old, "new_password": nw}, bearerHdr(tokA)...)
	}
	expect(t, pw("wrong-password", "new-password-1"), 400, "wrong_password")
	expect(t, pw("password-alice", "short"), 400, "password_too_short")
	expect(t, pw("password-alice", "new-password-1"), 204, "")
	// Other session revoked, own session kept.
	refresh := func(c *http.Cookie) resp {
		return e.pubCall("POST", "/v1/auth/refresh", nil, "Cookie", c.Name+"="+c.Value, "Origin", portal)
	}
	expect(t, refresh(cB), 401, "unauthenticated")
	expect(t, refresh(cA), 200, "")
	expect(t, e.pubCall("POST", "/v1/auth/login", map[string]string{"username": "alice", "password": "new-password-1"}), 200, "")
}

func TestOpsEndpoints(t *testing.T) {
	e := newEnv(t)
	if r := e.call(e.int, "GET", "/healthz", nil); r.code != 200 || r.raw != "ok" {
		t.Fatal("healthz", r.code, r.raw)
	}
	expect(t, e.call(e.int, "GET", "/readyz", nil), 200, "")
	r := e.call(e.int, "GET", "/nope", nil, "X-Request-Id", "abc-123")
	expect(t, r, 404, "not_found")
	if r.header.Get("X-Request-Id") != "abc-123" {
		t.Fatal("request id not echoed")
	}
	if m := e.call(e.int, "GET", "/metrics", nil).raw; !strings.Contains(m, "# TYPE admingate_authz_duration_seconds histogram") ||
		!strings.Contains(m, `admingate_http_requests_total{port="internal",code="404"} 1`) {
		t.Fatal("metrics:\n" + m)
	}
	// Migrations are idempotent and safe to re-run (advisory lock path).
	if err := migrate(context.Background(), e.s.db, e.s.cfg.Schema); err != nil {
		t.Fatal(err)
	}
}

func TestLoginHardening(t *testing.T) {
	e := newEnv(t)
	e.admin("alice", false)
	login := func(user, pw string) resp {
		return e.pubCall("POST", "/v1/auth/login", map[string]string{"username": user, "password": pw})
	}
	userKeys := func() (n int) {
		for k := range e.s.limiter.m {
			if strings.HasPrefix(k, "user:") {
				n++
			}
		}
		return n
	}
	// Usernames are case-insensitive.
	expect(t, login("ALICE", "password-alice"), 200, "")
	// Malformed usernames: 401 without touching the username map (IP only).
	e.s.limiter = &limiter{m: map[string]*window{}}
	r := login("bad name\x00", "whatever-pw")
	expect(t, r, 401, "unauthenticated")
	if r.body["message"] != "invalid username or password" || userKeys() != 0 || e.s.limiter.m["ip:127.0.0.1"].n != 1 {
		t.Fatal("malformed username handling:", r.raw, e.s.limiter.m)
	}
	// Over the IP limit: 429 and the username map stays untouched.
	for range 9 {
		login("x"+randToken(6), "whatever-pw")
	}
	before := userKeys()
	expect(t, login("fresh-user", "whatever-pw"), 429, "rate_limited")
	if userKeys() != before {
		t.Fatal("username map touched while IP was over its limit")
	}

	// A locked account still goes through argon2 before answering 423: with every
	// argon2 slot busy the login has to wait (3 s) and gives up with 429.
	e.s.limiter = &limiter{m: map[string]*window{}}
	e.exec("update admins set locked_until = now() + interval '1 hour' where username = 'alice'")
	expect(t, login("alice", "password-alice"), 423, "account_locked")
	for range cap(e.s.argonSlots) {
		e.s.argonSlots <- struct{}{}
	}
	start := time.Now()
	expect(t, login("alice", "password-alice"), 429, "rate_limited")
	if time.Since(start) < 3*time.Second {
		t.Fatal("did not wait for an argon2 slot")
	}
	for range cap(e.s.argonSlots) {
		<-e.s.argonSlots
	}
}

func TestPasswordEndpointLimits(t *testing.T) {
	e := newEnv(t)
	e.admin("alice", false)
	tok, _ := e.login("alice")
	pw := func(old string) resp {
		return e.pubCall("POST", "/v1/auth/password", map[string]string{"old_password": old, "new_password": "new-password-1"}, bearerHdr(tok)...)
	}
	// Wrong old passwords count toward the login lockout.
	e.exec("update admins set failed_logins = 8 where username = 'alice'")
	expect(t, pw("wrong-password"), 400, "wrong_password")
	expect(t, pw("wrong-password"), 423, "account_locked")
	expect(t, pw("password-alice"), 423, "account_locked")
	expect(t, e.pubCall("POST", "/v1/auth/login", map[string]string{"username": "alice", "password": "password-alice"}), 423, "account_locked")
	// 5 attempts / minute / admin.
	e.exec("update admins set locked_until = null, failed_logins = 0 where username = 'alice'")
	expect(t, pw("wrong-password"), 400, "wrong_password")
	expect(t, pw("wrong-password"), 400, "wrong_password")
	expect(t, pw("password-alice"), 429, "rate_limited") // 6th call this minute
}

func TestClientIP(t *testing.T) {
	s := &Server{cfg: &Config{}}
	r := httptest.NewRequest("GET", "/", nil)
	r.RemoteAddr = "10.0.0.9:1234"
	r.Header.Add("X-Forwarded-For", "6.6.6.6, 1.2.3.4")
	if ip := s.clientIP(r); ip != "10.0.0.9" {
		t.Fatal("untrusted proxy must use RemoteAddr, got", ip)
	}
	s.cfg.TrustProxy = true
	if ip := s.clientIP(r); ip != "1.2.3.4" {
		t.Fatal("trusted proxy must use the right-most hop, got", ip)
	}
	r.Header.Add("X-Forwarded-For", "5.5.5.5") // second header line: still the last hop
	if ip := s.clientIP(r); ip != "5.5.5.5" {
		t.Fatal("got", ip)
	}
	r.Header.Del("X-Forwarded-For")
	if ip := s.clientIP(r); ip != "10.0.0.9" {
		t.Fatal("no XFF must use RemoteAddr, got", ip)
	}
}

func TestUsernameMigration(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	redo := func() error {
		e.exec("delete from schema_migrations where version = 'migrations/002_username_lower.sql'")
		return migrate(ctx, e.s.db, e.s.cfg.Schema)
	}
	e.exec("drop index admins_username_lower")
	e.exec("insert into admins(username, password_hash) values ('Bob', 'x')")
	if err := redo(); err != nil {
		t.Fatal(err)
	}
	var name string
	e.s.db.QueryRow(ctx, "select username from admins").Scan(&name)
	if name != "bob" {
		t.Fatal("username not lowered:", name)
	}
	e.exec("drop index admins_username_lower")
	e.exec("insert into admins(username, password_hash) values ('BOB', 'x')")
	if err := redo(); err == nil || !strings.Contains(err.Error(), "differ only by letter case") {
		t.Fatal("conflict must stop the migration:", err)
	}
}
