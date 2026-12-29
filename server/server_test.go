package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"strings"
	"testing"
	"time"
)

// The tests need PostgreSQL; the default matches
//
//	docker run -d --rm --name admingate-test-pg -e POSTGRES_PASSWORD=test -p 127.0.0.1:55432:5432 postgres:17-alpine
var testDSN = func() string {
	if v := os.Getenv("ADMINGATE_TEST_DATABASE_URL"); v != "" {
		return v
	}
	return "postgres://postgres:test@localhost:55432/postgres?sslmode=disable"
}()

type env struct {
	t   testing.TB
	s   *Server
	srv *httptest.Server
}

// newEnv starts a server on a schema of its own, dropped when the test ends.
func newEnv(t testing.TB, mods ...func(*Config)) *env {
	t.Helper()
	cfg := &Config{DatabaseURL: testDSN, Schema: "t_" + sha256hex(randToken(9))[:16], Title: "T<est",
		SessionTTL: time.Hour, SessionIdle: time.Hour, CookieSecure: true}
	for _, m := range mods {
		m(cfg)
	}
	ctx := context.Background()
	db, err := openDB(ctx, cfg.DatabaseURL, cfg.Schema)
	if err != nil {
		t.Fatalf("openDB (is the test PostgreSQL running?): %v", err)
	}
	s, err := newServer(ctx, cfg, db, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	s.recheck = 50 * time.Millisecond
	e := &env{t, s, httptest.NewServer(s.handler())}
	t.Cleanup(func() {
		e.srv.CloseClientConnections()
		e.srv.Close()
		db.Exec(ctx, `drop schema "`+cfg.Schema+`" cascade`)
		db.Close()
	})
	e.exec("insert into accounts(username, name, password_hash, is_top) values ('root', 'Root', $1, true)", hashPassword(pw))
	return e
}

const pw = "password-1234"

type resp struct {
	code   int
	raw    string
	body   map[string]any
	header http.Header
	cookie *http.Cookie
}

var noRedirect = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

// call sends a request with the session token (may be ""); hdr are header name/value pairs.
func (e *env) call(token, method, path string, body any, hdr ...string) resp {
	e.t.Helper()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, e.srv.URL+path, rd)
	if token != "" {
		req.Header.Set("Cookie", "theme=dark; "+cookieName+"="+token+"; a=b")
	}
	for i := 0; i+1 < len(hdr); i += 2 {
		req.Header.Set(hdr[i], hdr[i+1])
	}
	res, err := noRedirect.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	r := resp{code: res.StatusCode, raw: string(raw), header: res.Header}
	json.Unmarshal(raw, &r.body)
	for _, c := range res.Cookies() {
		if c.Name == cookieName {
			r.cookie = c
		}
	}
	return r
}

// ok is call that must succeed.
func (e *env) ok(token, method, path string, body any, hdr ...string) resp {
	e.t.Helper()
	r := e.call(token, method, path, body, hdr...)
	if r.code < 200 || r.code > 299 {
		e.t.Fatalf("%s %s: %d %s", method, path, r.code, r.raw)
	}
	return r
}

func (e *env) refused(status int, code string, r resp) {
	e.t.Helper()
	if r.code != status || r.body["error"] != code {
		e.t.Fatalf("want %d %s, got %d %s", status, code, r.code, r.raw)
	}
}

func (e *env) exec(sql string, args ...any) {
	e.t.Helper()
	if _, err := e.s.db.Exec(context.Background(), sql, args...); err != nil {
		e.t.Fatal(err)
	}
}

func (e *env) login(username string) string {
	e.t.Helper()
	e.s.limiter.m = map[string]*window{}
	return e.ok("", "POST", "/api/login", map[string]string{"username": username, "password": pw}).cookie.Value
}

// system adds a system through the API and returns the token of its admin.
func (e *env) system(root, code, web, api string) string {
	e.t.Helper()
	r := e.ok(root, "POST", "/api/systems", map[string]any{"code": code, "name": strings.ToUpper(code), "web_url": web, "api_url": api, "admin_password": pw})
	return e.login(r.body["admin"].(string))
}

func (e *env) user(admin, code, username string, roles ...any) int64 {
	e.t.Helper()
	r := e.ok(admin, "POST", "/api/systems/"+code+"/users", map[string]any{"username": username, "name": "N " + username, "password": pw, "role_ids": roles})
	return int64(r.body["id"].(float64))
}

func (e *env) role(admin, code, name string, perms ...string) any {
	e.t.Helper()
	return e.ok(admin, "POST", "/api/systems/"+code+"/roles", map[string]any{"name": name, "perms": perms}).body["id"]
}

// backend is a fake system: its manifest, and everything else echoed back.
func backend(t testing.TB, app string, perms ...string) *httptest.Server {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/_admingate/manifest" {
			list := []perm{}
			for _, p := range perms {
				list = append(list, perm{p, "Name " + p})
			}
			writeJSON(w, 200, map[string]any{"app": app, "perms": list})
			return
		}
		if r.URL.Path == "/stream" {
			w.Write([]byte("hello\n"))
			w.(http.Flusher).Flush()
			<-r.Context().Done()
			return
		}
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Service-Worker-Allowed", "/")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'")
		w.Header().Add("Set-Cookie", cookieName+"=stolen; Path=/")
		w.Header().Add("Set-Cookie", "csrf=1; Path=/")
		writeJSON(w, 200, map[string]any{"uri": r.RequestURI, "host": r.Host, "header": r.Header})
	}))
	t.Cleanup(srv.Close)
	return srv
}

func (e *env) claims(token string) map[string]any {
	e.t.Helper()
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		e.t.Fatalf("not a JWT: %q", token)
	}
	keys := e.ok("", "GET", "/api/jwks.json", nil).body["keys"].([]any)
	x, _ := b64url.DecodeString(keys[0].(map[string]any)["x"].(string))
	sig, _ := b64url.DecodeString(parts[2])
	if !ed25519.Verify(x, []byte(parts[0]+"."+parts[1]), sig) {
		e.t.Fatal("bad signature")
	}
	body, _ := b64url.DecodeString(parts[1])
	var c map[string]any
	json.Unmarshal(body, &c)
	return c
}

func TestConfig(t *testing.T) {
	load := func(kv ...string) (*Config, error) {
		return loadConfig(func(k string) string {
			for i := 0; i < len(kv); i += 2 {
				if "ADMINGATE_"+kv[i] == k {
					return kv[i+1]
				}
			}
			return ""
		})
	}
	c, err := load("DATABASE_URL", "postgres://x")
	if err != nil || !c.CookieSecure || c.TrustProxy || c.Listen != ":8080" {
		t.Fatalf("%+v %v", c, err)
	}
	for _, kv := range [][]string{{}, {"DATABASE_URL", "x", "DB_SCHEMA", "A;"}, {"DATABASE_URL", "x", "SESSION_TTL", "-1h"}, {"DATABASE_URL", "x", "COOKIE_SECURE", "maybe"}} {
		if _, err := load(kv...); err == nil {
			t.Errorf("%v accepted", kv)
		}
	}
}

func TestLogin(t *testing.T) {
	e := newEnv(t, func(c *Config) { c.TrustProxy = true })
	from := "203.0.113.1"
	try := func(u, p string) resp {
		return e.call("", "POST", "/api/login", map[string]string{"username": u, "password": p}, "X-Forwarded-For", from)
	}
	login := func(u, p string) resp {
		e.s.limiter.m = map[string]*window{}
		return try(u, p)
	}
	r := login(" ROOT ", pw)
	if r.code != 204 || r.cookie == nil || !r.cookie.HttpOnly || !r.cookie.Secure || r.cookie.SameSite != http.SameSiteLaxMode || r.cookie.Path != "/" {
		t.Fatalf("%d %s %+v", r.code, r.raw, r.cookie)
	}
	first := r.cookie.Value
	if me := e.ok(first, "GET", "/api/me", nil); me.body["username"] != "root" || me.body["top"] != true {
		t.Fatal(me.raw)
	}
	e.refused(401, "unauthenticated", e.call("", "GET", "/api/me", nil))
	e.refused(401, "unauthenticated", e.call("nonsense", "GET", "/api/me", nil))
	e.refused(401, "wrong_login", login("nobody", pw))
	e.refused(401, "wrong_login", login("a b", pw))

	// Signing in again in the same browser ends the session it had; signing out ends the new one.
	e.s.limiter.m = map[string]*window{}
	second := e.ok(first, "POST", "/api/login", map[string]string{"username": "root", "password": pw}).cookie.Value
	e.refused(401, "unauthenticated", e.call(first, "GET", "/api/me", nil))
	if out := e.ok(second, "POST", "/api/logout", nil); out.cookie == nil || out.cookie.MaxAge >= 0 {
		t.Fatal("cookie not cleared")
	}
	e.refused(401, "unauthenticated", e.call(second, "GET", "/api/me", nil))

	// Cross-site requests are refused, whichever way the browser tells.
	for _, h := range [][]string{{"Sec-Fetch-Site", "cross-site"}, {"Sec-Fetch-Site", "same-site"}, {"Origin", "https://evil.test"}} {
		e.refused(403, "cross_site", e.call("", "POST", "/api/login", map[string]string{"username": "root", "password": pw}, h...))
	}
	e.refused(403, "cross_site", e.call("", "GET", "/app/orders/api/ws", nil, "Upgrade", "websocket", "Connection", "Upgrade", "Origin", "https://evil.test"))

	// Five attempts a minute for one name, then a lock after ten wrong ones. Both only where they come from.
	e.s.limiter.m = map[string]*window{}
	for range 5 {
		e.refused(401, "wrong_login", try("root", "wrong"))
	}
	e.refused(429, "rate_limited", try("root", pw))
	elsewhere := func() string {
		t.Helper()
		from = "198.51.100.7"
		defer func() { from = "203.0.113.1" }()
		r := try("root", pw)
		if r.code != 204 {
			t.Fatal("the owner is kept out by a stranger:", r.raw)
		}
		return r.cookie.Value
	}
	elsewhere()
	for range 5 {
		e.refused(401, "wrong_login", login("root", "wrong"))
	}
	e.refused(423, "account_locked", login("root", pw))
	root := elsewhere()
	if list := e.ok(root, "GET", "/api/admins", nil); !strings.Contains(list.raw, `"locked":true`) {
		t.Fatal(list.raw)
	}
	e.refused(423, "account_locked", login("root", pw)) // signing in elsewhere does not open it here

	// However many addresses there are, together they get 60 a minute.
	e.s.limiter.m = map[string]*window{}
	for range 60 {
		e.s.limiter.allow("user:root", 60)
	}
	from = "198.51.100.8"
	e.refused(429, "rate_limited", try("root", pw))
	from = "203.0.113.1"

	// init-admin is the way back in.
	if err := initAdmin(context.Background(), e.s.db, []string{"--username", "Root"}); err != nil {
		t.Fatal(err)
	}
	e.refused(401, "wrong_login", login("root", pw)) // no longer locked
}

func TestRemovedUser(t *testing.T) {
	e := newEnv(t)
	e.system(e.login("root"), "orders", "http://127.0.0.1:1", "")
	boss := e.login("orders-admin")
	id := e.user(boss, "orders", "ann")
	add := func(body map[string]any) resp { return e.call(boss, "POST", "/api/systems/orders/users", body) }
	e.refused(409, "username_taken", add(map[string]any{"username": "ann", "password": pw}))
	e.ok(boss, "DELETE", fmt.Sprintf("/api/systems/orders/users/%d", id), nil)
	e.refused(409, "was_removed", add(map[string]any{"username": "ann", "password": pw}))
	if r := add(map[string]any{"username": "ann"}); r.code != 201 || r.body["id"] != float64(id) {
		t.Fatal(r.raw)
	}
}

func TestRequestLog(t *testing.T) {
	var buf bytes.Buffer
	e := newEnv(t)
	root := e.login("root")
	e.s.log = slog.New(slog.NewTextHandler(&buf, nil))
	e.ok(root, "GET", "/api/systems", nil)
	e.call(root, "GET", "/app/orders/api/x", nil)
	e.call("", "GET", "/api/systems", nil)
	e.srv.Close() // the last line is written after its answer
	if lines := strings.Split(strings.TrimSpace(buf.String()), "\n"); len(lines) != 3 || !strings.HasSuffix(lines[0], " user=root") || !strings.HasSuffix(lines[1], " user=root") || !strings.HasSuffix(lines[2], ` user=""`) {
		t.Fatal(buf.String())
	}
}

func TestSessionExpiry(t *testing.T) {
	e := newEnv(t)
	for _, sql := range []string{"update sessions set expires_at = now()", "update sessions set last_active_at = now() - interval '2 hours'"} {
		tok := e.login("root")
		e.exec(sql)
		e.s.sessions.clear()
		e.refused(401, "unauthenticated", e.call(tok, "GET", "/api/me", nil))
	}
}

func TestPassword(t *testing.T) {
	e := newEnv(t)
	tok, other := e.login("root"), e.login("root")
	e.refused(400, "password_too_short", e.call(tok, "POST", "/api/password", map[string]string{"old": pw, "new": "short"}))
	e.refused(400, "wrong_password", e.call(tok, "POST", "/api/password", map[string]string{"old": "x", "new": "a-new-password"}))
	e.ok(tok, "POST", "/api/password", map[string]string{"old": pw, "new": "a-new-password"})
	e.ok(tok, "GET", "/api/me", nil)
	e.refused(401, "unauthenticated", e.call(other, "GET", "/api/me", nil))
}

func TestSystems(t *testing.T) {
	e := newEnv(t)
	root := e.login("root")
	b := backend(t, "orders", "order:view")
	add := func(over map[string]any) resp {
		req := map[string]any{"code": "orders", "name": "Orders", "web_url": b.URL, "api_url": b.URL, "admin_password": pw}
		for k, v := range over {
			req[k] = v
		}
		return e.call(root, "POST", "/api/systems", req)
	}
	for _, c := range []string{"", "A", "o", "app", "login", "systems", "_x", "a/b"} {
		e.refused(400, "invalid_code", add(map[string]any{"code": c}))
	}
	for _, u := range []string{"", "ftp://x", "http://", "http://u:p@x", "http://x?a=1", "javascript:alert(1)"} {
		e.refused(400, "invalid_url", add(map[string]any{"web_url": u}))
	}
	e.refused(400, "password_too_short", add(map[string]any{"admin_password": "short"}))

	// orders-admin belongs to someone already: it must not be handed the system.
	e.ok(root, "POST", "/api/admins", map[string]any{"username": "orders-admin", "password": pw})
	r := add(nil)
	if r.code != 201 || !strings.HasPrefix(r.body["admin"].(string), "orders-admin-") {
		t.Fatal(r.raw)
	}
	e.refused(409, "code_taken", add(nil))
	boss := e.login(r.body["admin"].(string))
	if me := e.ok(boss, "GET", "/api/me", nil); !strings.Contains(me.raw, `"code":"orders","name":"Orders","icon":"","color":1,"admin":true`) {
		t.Fatal(me.raw)
	}
	if list := e.ok(root, "GET", "/api/systems", nil); !strings.Contains(list.raw, `"web_url"`) || !strings.Contains(list.raw, `"admins":["orders-admin-`) {
		t.Fatal(list.raw)
	}

	// Disabled: nobody gets in. Deleting wants that first, and takes the users along.
	e.user(boss, "orders", "ann")
	e.refused(409, "still_enabled", e.call(root, "DELETE", "/api/systems/orders", nil))
	e.ok(root, "PATCH", "/api/systems/orders", map[string]any{"enabled": false})
	e.refused(403, "forbidden", e.call(boss, "GET", "/app/orders/api/x", nil))
	e.refused(403, "forbidden", e.call(boss, "GET", "/api/systems/orders/users", nil))
	e.ok(root, "DELETE", "/api/systems/orders", nil)
	e.refused(401, "wrong_login", e.call("", "POST", "/api/login", map[string]string{"username": "ann", "password": pw}))

	// The account made with the system went with it; the one that only had a similar name did not.
	accounts := func() string {
		s := ""
		for _, a := range e.ok(root, "GET", "/api/admins", nil).body["items"].([]any) {
			s += a.(map[string]any)["username"].(string) + " "
		}
		return s
	}
	if got := accounts(); got != "root orders-admin " {
		t.Fatal(got)
	}
	// One that runs another system by now stays too.
	r = add(map[string]any{"code": "shop"})
	add(map[string]any{"code": "stock"})
	var id any
	for _, a := range e.ok(root, "GET", "/api/admins", nil).body["items"].([]any) {
		if a := a.(map[string]any); a["username"] == "shop-admin" {
			id = a["id"]
		}
	}
	at := fmt.Sprintf("/api/admins/%v", id)
	e.ok(root, "PATCH", at, map[string]any{"admin_of": []string{"shop", "stock"}})
	e.ok(root, "PATCH", "/api/systems/shop", map[string]any{"enabled": false})
	e.ok(root, "DELETE", "/api/systems/shop", nil)
	if got := accounts(); !strings.Contains(got, "shop-admin") {
		t.Fatal(got)
	}

	// An account of the top level can be deleted once disabled; its name is free again.
	e.refused(403, "forbidden", e.call(e.login("shop-admin"), "DELETE", at, nil))
	e.refused(409, "account_enabled", e.call(root, "DELETE", at, nil))
	e.ok(root, "PATCH", at, map[string]any{"enabled": false})
	e.ok(root, "DELETE", at, nil)
	e.refused(404, "not_found", e.call(root, "DELETE", at, nil))
	e.ok(root, "POST", "/api/admins", map[string]any{"username": "shop-admin", "password": pw})
	if log := e.ok(root, "GET", "/api/audit", nil); strings.Count(log.raw, `"admin.deleted"`) != 2 {
		t.Fatal(log.raw)
	}
}

// Who may do what: the top level, the admin of one system, its users, and the admin of another.
func TestBoundaries(t *testing.T) {
	e := newEnv(t)
	root := e.login("root")
	o, b := backend(t, "orders", "order:view", "order:edit"), backend(t, "billing", "bill:view")
	oAdmin, bAdmin := e.system(root, "orders", o.URL, o.URL), e.system(root, "billing", b.URL, b.URL)
	for _, c := range []struct{ tok, code string }{{oAdmin, "orders"}, {bAdmin, "billing"}} {
		e.ok(c.tok, "GET", "/api/systems/"+c.code+"/perms", nil)
	}
	view, bill := e.role(oAdmin, "orders", "viewer", "order:view"), e.role(bAdmin, "billing", "biller", "bill:view")
	annID := e.user(oAdmin, "orders", "ann", view)
	ann := e.login("ann")

	topOnly := [][2]string{{"GET", "/api/systems"}, {"POST", "/api/systems"}, {"PATCH", "/api/systems/orders"}, {"DELETE", "/api/systems/orders"},
		{"POST", "/api/systems/orders/check"}, {"GET", "/api/admins"}, {"POST", "/api/admins"}, {"PATCH", "/api/admins/1"}, {"GET", "/api/audit"}}
	for _, x := range topOnly {
		for _, tok := range []string{oAdmin, ann} {
			e.refused(403, "forbidden", e.call(tok, x[0], x[1], map[string]any{}))
		}
		e.refused(401, "unauthenticated", e.call("", x[0], x[1], nil))
	}
	ofSystem := [][2]string{{"GET", "/users"}, {"POST", "/users"}, {"PATCH", fmt.Sprint("/users/", annID)}, {"DELETE", fmt.Sprint("/users/", annID)}, {"GET", "/perms"},
		{"GET", "/roles"}, {"POST", "/roles"}, {"PATCH", fmt.Sprint("/roles/", view)}, {"DELETE", fmt.Sprint("/roles/", view)}, {"GET", "/audit"}}
	for _, x := range ofSystem {
		for _, tok := range []string{bAdmin, ann} {
			e.refused(403, "forbidden", e.call(tok, x[0], "/api/systems/orders"+x[1], map[string]any{}))
		}
	}
	// The top level is an admin of every system that is on; its own lists do not show the systems' users.
	if r := e.ok(root, "GET", "/api/systems/orders/users", nil); !strings.Contains(r.raw, "ann") || strings.Contains(r.raw, `"root"`) {
		t.Fatal(r.raw)
	}
	for _, code := range []string{"orders", "billing"} {
		r := e.ok(root, "GET", "/app/"+code+"/api/x", nil)
		if c := e.claims(r.body["header"].(map[string]any)["X-Admingate-User"].([]any)[0].(string)); c["admin"] != true || c["username"] != "root" || c["aud"] != code {
			t.Fatal(c)
		}
	}
	e.ok(root, "PATCH", "/api/systems/billing", map[string]any{"enabled": false})
	e.refused(403, "forbidden", e.call(root, "GET", "/app/billing/api/x", nil))
	e.refused(403, "forbidden", e.call(root, "GET", "/api/systems/billing/users", nil))
	e.ok(root, "PATCH", "/api/systems/billing", map[string]any{"enabled": true})
	if r := e.ok(root, "GET", "/api/admins", nil); strings.Contains(r.raw, "ann") || !strings.Contains(r.raw, "orders-admin") {
		t.Fatal(r.raw)
	}
	if r := e.ok(root, "GET", "/api/audit", nil); strings.Contains(r.raw, "ann") {
		t.Fatal(r.raw)
	}
	e.refused(404, "not_found", e.call(root, "PATCH", fmt.Sprint("/api/admins/", annID), map[string]any{"password": pw}))

	// Another system's user, role or id is out of reach.
	e.refused(404, "not_found", e.call(bAdmin, "PATCH", fmt.Sprint("/api/systems/billing/users/", annID), map[string]any{"password": pw}))
	e.refused(404, "not_found", e.call(bAdmin, "PATCH", fmt.Sprint("/api/systems/billing/roles/", view), map[string]any{"name": "x"}))
	e.refused(404, "no_such_account", e.call(bAdmin, "POST", "/api/systems/billing/users", map[string]any{"username": "ann"}))
	e.refused(404, "no_such_account", e.call(bAdmin, "POST", "/api/systems/billing/users", map[string]any{"username": "root"}))
	e.refused(400, "bad_request", e.call(oAdmin, "PATCH", fmt.Sprint("/api/systems/orders/users/", annID), map[string]any{"role_ids": []any{bill}}))
	e.refused(403, "forbidden", e.call(ann, "GET", "/app/billing/api/x", nil))

	// A system admin is appointed by the top level and out of reach for colleagues and itself.
	var adminID float64
	for _, u := range e.ok(oAdmin, "GET", "/api/systems/orders/users", nil).body["items"].([]any) {
		if m := u.(map[string]any); m["admin"] == true {
			adminID = m["id"].(float64)
		}
	}
	e.refused(403, "is_admin", e.call(oAdmin, "PATCH", fmt.Sprint("/api/systems/orders/users/", adminID), map[string]any{"enabled": false}))
	e.refused(403, "is_admin", e.call(oAdmin, "DELETE", fmt.Sprint("/api/systems/orders/users/", adminID), nil))
	rootID := e.ok(root, "GET", "/api/me", nil).body["id"]
	e.refused(403, "yourself", e.call(root, "PATCH", fmt.Sprint("/api/admins/", rootID), map[string]any{"enabled": false}))
	e.refused(400, "bad_request", e.call(root, "PATCH", fmt.Sprint("/api/admins/", rootID), map[string]any{"admin_of": []string{"orders"}}))
}

// An account several systems share: the top level has its password, each system its roles there.
func TestSharedAccount(t *testing.T) {
	e := newEnv(t)
	root := e.login("root")
	o, b := backend(t, "orders", "order:view"), backend(t, "billing", "bill:view")
	oAdmin, bAdmin := e.system(root, "orders", o.URL, o.URL), e.system(root, "billing", b.URL, b.URL)
	e.ok(oAdmin, "GET", "/api/systems/orders/perms", nil)
	view := e.role(oAdmin, "orders", "viewer", "order:view")
	id := int64(e.ok(root, "POST", "/api/admins", map[string]any{"username": "sam", "name": "Sam", "password": pw}).body["id"].(float64))
	sam := e.login("sam")
	if me := e.ok(sam, "GET", "/api/me", nil); !strings.Contains(me.raw, `"systems":[]`) {
		t.Fatal(me.raw)
	}
	e.ok(oAdmin, "POST", "/api/systems/orders/users", map[string]any{"username": "sam", "role_ids": []any{view}})
	e.refused(409, "already_member", e.call(oAdmin, "POST", "/api/systems/orders/users", map[string]any{"username": "sam"}))
	e.refused(409, "username_taken", e.call(bAdmin, "POST", "/api/systems/billing/users", map[string]any{"username": "sam", "password": pw}))
	e.ok(bAdmin, "POST", "/api/systems/billing/users", map[string]any{"username": "sam"})
	path := fmt.Sprint("/api/systems/orders/users/", id)
	e.refused(403, "shared_account", e.call(oAdmin, "PATCH", path, map[string]any{"password": "another-password"}))
	e.refused(403, "shared_account", e.call(oAdmin, "PATCH", path, map[string]any{"name": "Sammy"}))
	e.ok(sam, "GET", "/app/orders/api/x", nil)

	// Disabled in one system, the other goes on; enabled again, the roles are still there.
	e.ok(oAdmin, "PATCH", path, map[string]any{"enabled": false})
	e.refused(403, "forbidden", e.call(sam, "GET", "/app/orders/api/x", nil))
	e.ok(sam, "GET", "/app/billing/api/x", nil)
	if r := e.ok(oAdmin, "PATCH", path, map[string]any{"enabled": true}); len(r.body["role_ids"].([]any)) != 1 {
		t.Fatal(r.raw)
	}
	// Removed, they are gone for good.
	e.ok(oAdmin, "DELETE", path, nil)
	e.refused(403, "forbidden", e.call(sam, "GET", "/app/orders/api/x", nil))
	if r := e.ok(oAdmin, "POST", "/api/systems/orders/users", map[string]any{"username": "sam"}); len(r.body["role_ids"].([]any)) != 0 {
		t.Fatal(r.raw)
	}
	// Admin of a system and back: nothing is left of it.
	e.ok(root, "PATCH", fmt.Sprint("/api/admins/", id), map[string]any{"admin_of": []string{"orders"}})
	e.ok(sam, "GET", "/api/systems/orders/users", nil)
	e.ok(root, "PATCH", fmt.Sprint("/api/admins/", id), map[string]any{"admin_of": []string{}})
	e.refused(403, "forbidden", e.call(sam, "GET", "/app/orders/api/x", nil))
	e.ok(sam, "GET", "/app/billing/api/x", nil)

	// Disabled at the top, the account is out everywhere.
	e.ok(root, "PATCH", fmt.Sprint("/api/admins/", id), map[string]any{"enabled": false})
	e.refused(401, "unauthenticated", e.call(sam, "GET", "/api/me", nil))
}

func TestUsersAndRoles(t *testing.T) {
	e := newEnv(t)
	root := e.login("root")
	b := backend(t, "orders", "order:view", "kyc:evidence:read")
	boss := e.system(root, "orders", b.URL, b.URL)
	e.refused(400, "unknown_perm", e.call(boss, "POST", "/api/systems/orders/roles", map[string]any{"name": "r", "perms": []string{"order:view"}})) // not read yet
	if r := e.ok(boss, "GET", "/api/systems/orders/perms", nil); r.body["problem"] != nil || len(r.body["items"].([]any)) != 2 {
		t.Fatal(r.raw)
	}
	role := e.role(boss, "orders", "r", "kyc:evidence:read", "order:view")
	e.refused(409, "role_taken", e.call(boss, "POST", "/api/systems/orders/roles", map[string]any{"name": "r"}))
	id := e.user(boss, "orders", "ann", role)
	ann := e.login("ann")
	perms := func() []any {
		t.Helper()
		r := e.ok(ann, "GET", "/app/orders/api/x", nil)
		return e.claims(r.body["header"].(map[string]any)["X-Admingate-User"].([]any)[0].(string))["perms"].([]any)
	}
	if !slices.Equal(perms(), []any{"kyc:evidence:read", "order:view"}) {
		t.Fatal(perms())
	}
	rolePath := fmt.Sprint("/api/systems/orders/roles/", role)

	// The backend is rolled back and no longer declares a permission: the role keeps it, but nobody can give it anew.
	old := backend(t, "orders", "order:view")
	e.ok(root, "PATCH", "/api/systems/orders", map[string]any{"api_url": old.URL})
	e.ok(boss, "GET", "/api/systems/orders/perms", nil)
	e.ok(boss, "PATCH", rolePath, map[string]any{"name": "r2", "perms": []string{"kyc:evidence:read", "order:view"}})
	e.refused(400, "unknown_perm", e.call(boss, "POST", "/api/systems/orders/roles", map[string]any{"name": "x", "perms": []string{"kyc:evidence:read"}}))

	// The backend does not answer: what was read before stays, with the reason.
	e.ok(root, "PATCH", "/api/systems/orders", map[string]any{"api_url": "http://127.0.0.1:1"})
	if r := e.ok(boss, "GET", "/api/systems/orders/perms", nil); len(r.body["items"].([]any)) != 1 || r.body["problem"].(map[string]any)["code"] != "unreachable" {
		t.Fatal(r.raw)
	}
	e.ok(root, "PATCH", "/api/systems/orders", map[string]any{"api_url": b.URL})

	e.ok(boss, "PATCH", rolePath, map[string]any{"perms": []string{"order:view"}})
	if !slices.Equal(perms(), []any{"order:view"}) {
		t.Fatal(perms())
	}
	e.ok(boss, "DELETE", rolePath, nil)
	if len(perms()) != 0 {
		t.Fatal(perms())
	}
	userPath := fmt.Sprint("/api/systems/orders/users/", id)
	e.ok(boss, "PATCH", userPath, map[string]any{"password": "another-password", "name": "Ann B"})
	e.refused(401, "unauthenticated", e.call(ann, "GET", "/api/me", nil))
	e.ok(boss, "PATCH", userPath, map[string]any{"enabled": false})
	e.refused(401, "wrong_login", e.call("", "POST", "/api/login", map[string]string{"username": "ann", "password": "another-password"}))
	// Enabling the user again does not bring back where they were signed in, on a lost laptop for example.
	e.ok(boss, "PATCH", userPath, map[string]any{"enabled": true, "password": pw})
	for _, out := range []func(){
		func() {
			e.ok(boss, "PATCH", userPath, map[string]any{"enabled": false})
			e.ok(boss, "PATCH", userPath, map[string]any{"enabled": true})
		},
		func() {
			e.ok(boss, "DELETE", userPath, nil)
			e.ok(boss, "POST", "/api/systems/orders/users", map[string]any{"username": "ann"})
		},
	} {
		ann = e.login("ann")
		out()
		e.refused(401, "unauthenticated", e.call(ann, "GET", "/api/me", nil))
	}
	log := e.ok(boss, "GET", "/api/systems/orders/audit", nil)
	for _, want := range []string{"user.created", "role.updated", "role.deleted", "password_reset", "login.failed"} {
		if !strings.Contains(log.raw, want) {
			t.Errorf("log lacks %s", want)
		}
	}
	if strings.Contains(log.raw, "argon2") || strings.Contains(log.raw, "another-password") {
		t.Error("the log holds a secret")
	}
	if r := e.ok(boss, "GET", "/api/systems/orders/audit?q=r2", nil); len(r.body["items"].([]any)) == 0 || strings.Contains(r.raw, "user.created") {
		t.Fatal(r.raw)
	}
	// A new system that takes the code of a deleted one does not see what happened there.
	e.ok(root, "PATCH", "/api/systems/orders", map[string]any{"enabled": false})
	e.ok(root, "DELETE", "/api/systems/orders", nil)
	boss = e.login(e.ok(root, "POST", "/api/systems", map[string]any{"code": "orders", "name": "O", "web_url": b.URL, "admin_password": pw}).body["admin"].(string))
	if r := e.ok(boss, "GET", "/api/systems/orders/audit", nil); strings.Contains(r.raw, "ann") {
		t.Fatal(r.raw)
	}
}

func TestGateway(t *testing.T) {
	e := newEnv(t)
	root := e.login("root")
	web, api := backend(t, "orders"), backend(t, "orders", "order:view")
	boss := e.system(root, "orders", web.URL, api.URL+"/base")

	r := e.ok(boss, "GET", "/app/orders/api/list/a%2Fb?x=1&y=%20", nil, "X-Admingate-User", "forged", "X-Admingate-Other", "forged", "X-Forwarded-For", "6.6.6.6")
	h := r.body["header"].(map[string]any)
	if r.body["uri"] != "/base/list/a%2Fb?x=1&y=%20" || r.body["host"] != strings.TrimPrefix(api.URL, "http://") {
		t.Fatal(r.raw)
	}
	if c := fmt.Sprint(h["Cookie"]); c != "[theme=dark; a=b]" {
		t.Fatal("cookie: ", c)
	}
	if h["X-Admingate-Other"] != nil || strings.Contains(fmt.Sprint(h["X-Forwarded-For"]), "6.6.6.6") {
		t.Fatal(h)
	}
	c := e.claims(h["X-Admingate-User"].([]any)[0].(string))
	if c["aud"] != "orders" || c["iss"] != "admingate" || c["username"] != "orders-admin" || c["admin"] != true || c["exp"].(float64)-c["iat"].(float64) != 60 {
		t.Fatal(c)
	}
	// The answer cannot touch the session, escape its path, or be framed elsewhere.
	if r.cookie != nil || !strings.Contains(fmt.Sprint(r.header["Set-Cookie"]), "csrf=1") || r.header.Get("X-Frame-Options") != "" || r.header.Get("Service-Worker-Allowed") != "" ||
		!slices.Equal(r.header["Content-Security-Policy"], []string{"default-src 'self'", "frame-ancestors 'self'"}) {
		t.Fatal(r.header)
	}
	// The frontend keeps the whole path.
	if r := e.ok(boss, "GET", "/app/orders/list/7?q=1", nil); r.body["uri"] != "/app/orders/list/7?q=1" {
		t.Fatal(r.raw)
	}

	redirect := func(tok, path, dest, want string) {
		t.Helper()
		r := e.call(tok, "GET", path, nil, "Sec-Fetch-Mode", "navigate", "Sec-Fetch-Dest", dest)
		if r.code != 302 || r.header.Get("Location") != want {
			t.Fatalf("%s: %d %s", path, r.code, r.header.Get("Location"))
		}
	}
	redirect(boss, "/app/orders/list/7?q=1", "document", "/orders/list/7?q=1") // a new tab gets its shell
	redirect("", "/app/orders/list?q=1", "iframe", "/login?next="+url.QueryEscape("/orders/list?q=1"))
	e.ok(boss, "GET", "/app/orders/list", nil, "Sec-Fetch-Mode", "navigate", "Sec-Fetch-Dest", "iframe")
	e.ok(boss, "GET", "/app/orders/api/export.csv", nil, "Sec-Fetch-Mode", "navigate", "Sec-Fetch-Dest", "document") // a download
	e.refused(401, "unauthenticated", e.call("", "GET", "/app/orders/api/x", nil))
	e.refused(403, "forbidden", e.call(boss, "GET", "/app/nothing/api/x", nil))
	if r := e.call(boss, "GET", "/app/nothing/x", nil, "Sec-Fetch-Mode", "navigate", "Sec-Fetch-Dest", "iframe", "Accept-Language", "zh-CN"); r.code != 403 || !strings.Contains(r.raw, "没有进入这个系统的权限") {
		t.Fatal(r.raw)
	}

	api.Close()
	e.refused(502, "unreachable", e.call(boss, "GET", "/app/orders/api/x", nil))
	e.ok(root, "PATCH", "/api/systems/orders", map[string]any{"api_url": ""})
	e.refused(404, "no_backend", e.call(boss, "GET", "/app/orders/api/x", nil))
	// Whatever name leads there, the metadata service is out of reach.
	for _, u := range []string{"http://169.254.169.254", "http://[fe80::1]", "http://100.100.100.200", "http://[::ffff:169.254.169.254]"} {
		e.ok(root, "PATCH", "/api/systems/orders", map[string]any{"api_url": u})
		e.refused(502, "unreachable", e.call(boss, "GET", "/app/orders/api/latest/meta-data", nil))
		if r := e.ok(root, "POST", "/api/systems/orders/check", nil); !strings.Contains(r.raw, "address not allowed") {
			t.Fatal(r.raw)
		}
	}
}

// A stream that is open ends when its session does, when the user is put out, and when a permission is withdrawn.
// A system on another server, across the internet: https, and reached by the name it has there.
func TestPublicSystem(t *testing.T) {
	e := newEnv(t)
	inner := backend(t, "orders", "order:view")
	hosts := make(chan string, 9)
	far := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hosts <- r.Host + " " + r.TLS.ServerName
		inner.Config.Handler.ServeHTTP(w, r)
	}))
	defer far.Close()
	tr := far.Client().Transport.(*http.Transport).Clone() // trusts its certificate, which is for example.com
	tr.DialContext = func(ctx context.Context, network, _ string) (net.Conn, error) {
		return new(net.Dialer).DialContext(ctx, network, far.Listener.Addr().String())
	}
	e.s.proxy, e.s.client.Transport = e.s.newProxy(tr), tr
	root := e.login("root")
	e.system(root, "orders", "https://example.com", "https://example.com")
	if r := e.ok(root, "POST", "/api/systems/orders/check", nil); r.body["api"] != nil || r.body["perms"] != 1.0 {
		t.Fatal(r.raw)
	}
	e.ok(e.login("orders-admin"), "GET", "/app/orders/api/x", nil)
	for len(hosts) > 0 {
		if h := <-hosts; h != "example.com example.com" {
			t.Fatal(h)
		}
	}
}

func TestOpenStreams(t *testing.T) {
	e := newEnv(t)
	root := e.login("root")
	b := backend(t, "orders", "order:view")
	boss := e.system(root, "orders", b.URL, b.URL)
	e.ok(boss, "GET", "/api/systems/orders/perms", nil)
	role := e.role(boss, "orders", "r", "order:view")
	id := e.user(boss, "orders", "ann", role)
	userPath := fmt.Sprint("/api/systems/orders/users/", id)
	for name, end := range map[string]func(tok string){
		"logout":    func(tok string) { e.ok(tok, "POST", "/api/logout", nil) },
		"disabled":  func(string) { e.ok(boss, "PATCH", userPath, map[string]any{"enabled": false}) },
		"role gone": func(string) { e.ok(boss, "PATCH", userPath, map[string]any{"role_ids": []any{}}) },
	} {
		e.ok(boss, "PATCH", userPath, map[string]any{"enabled": true, "role_ids": []any{role}})
		tok := e.login("ann")
		req, _ := http.NewRequest("GET", e.srv.URL+"/app/orders/api/stream", nil)
		req.Header.Set("Cookie", cookieName+"="+tok)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		rd := bufio.NewReader(res.Body)
		if line, _ := rd.ReadString('\n'); line != "hello\n" {
			t.Fatalf("%s: %q", name, line)
		}
		done := make(chan struct{})
		go func() { io.Copy(io.Discard, rd); close(done) }()
		select {
		case <-done:
			t.Fatalf("%s: ended too early", name)
		case <-time.After(200 * time.Millisecond):
		}
		end(tok)
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Fatalf("%s: still open", name)
		}
		res.Body.Close()
	}
}

func TestWebSocket(t *testing.T) {
	e := newEnv(t)
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Upgrade") != "websocket" || r.Header.Get(identityHeader) == "" {
			w.WriteHeader(400)
			return
		}
		conn, rw, _ := http.NewResponseController(w).Hijack()
		defer conn.Close()
		fmt.Fprint(conn, "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n")
		io.Copy(conn, rw)
	}))
	defer up.Close()
	boss := e.system(e.login("root"), "orders", up.URL, up.URL)
	conn, err := net.Dial("tcp", strings.TrimPrefix(e.srv.URL, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	host := strings.TrimPrefix(e.srv.URL, "http://")
	fmt.Fprintf(conn, "GET /app/orders/api/ws HTTP/1.1\r\nHost: %s\r\nOrigin: http://%s\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nCookie: %s=%s\r\n\r\n", host, host, cookieName, boss)
	rd := bufio.NewReader(conn)
	res, err := http.ReadResponse(rd, nil)
	if err != nil || res.StatusCode != 101 {
		t.Fatal(res, err)
	}
	fmt.Fprint(conn, "ping\n")
	if line, _ := rd.ReadString('\n'); line != "ping\n" {
		t.Fatalf("%q", line)
	}
	e.ok(boss, "POST", "/api/logout", nil)
	conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	if _, err := rd.ReadByte(); err != io.EOF {
		t.Fatalf("still open: %v", err)
	}
}

func TestCheck(t *testing.T) {
	e := newEnv(t)
	root := e.login("root")
	api := backend(t, "orders", "order:view")
	status, ctype, body := 200, "application/json", `{"pages":[{"path":"list","title":"L","perm":"order:view"},{"title":"F","children":[{"path":"x","title":"X","perm":"order:gone"}]}]}`
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/app/orders/admin.json" {
			t.Error(r.URL.Path)
		}
		w.Header().Set("Content-Type", ctype)
		w.WriteHeader(status)
		io.WriteString(w, body)
	}))
	defer web.Close()
	e.system(root, "orders", web.URL, api.URL)
	check := func() resp { return e.ok(root, "POST", "/api/systems/orders/check", nil) }
	if r := check(); r.body["web"] != nil || r.body["api"] != nil || r.body["pages"] != 2.0 || r.body["perms"] != 1.0 || fmt.Sprint(r.body["unknown_perms"]) != "[order:gone]" {
		t.Fatal(r.raw)
	}
	bad := func(side, code string) {
		t.Helper()
		r := check()
		if p, _ := r.body[side].(map[string]any); p == nil || p["code"] != code {
			t.Fatalf("want %s %s, got %s", side, code, r.raw)
		}
	}
	ctype = "text/html"
	bad("web", "not_found")
	// What the shell would not take is not called fine here.
	ctype = "application/json"
	for _, body = range []string{"{", `{}`, `{"menu":[]}`, `{"pages":[{"path":"x"}]}`, `{"pages":[{"title":"X"}]}`, `{"pages":[{"title":"X","path":"/x"}]}`,
		`{"pages":[{"title":"1","children":[{"title":"2","children":[{"title":"3","children":[]}]}]}]}`} {
		bad("web", "invalid")
	}
	status = 404
	bad("web", "not_found")
	e.ok(root, "PATCH", "/api/systems/orders", map[string]any{"api_url": backend(t, "billing").URL})
	bad("api", "invalid")
	deny := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(401) }))
	defer deny.Close()
	e.ok(root, "PATCH", "/api/systems/orders", map[string]any{"api_url": deny.URL})
	bad("api", "unauthorized")
}

func TestPortal(t *testing.T) {
	e := newEnv(t)
	for _, p := range []string{"/", "/orders/list", "/login"} {
		r := e.ok("", "GET", p, nil)
		if !strings.Contains(r.raw, "<!doctype html>") || r.header.Get("Content-Security-Policy") != "frame-ancestors 'self'" || r.header.Get("Cache-Control") != "no-store" {
			t.Fatal(p, r.header, r.raw)
		}
	}
	if r := e.call("", "GET", "/assets/none.js", nil); r.code != 404 {
		t.Fatal(r.code)
	}
	e.refused(404, "not_found", e.call("", "GET", "/api/nothing", nil))
	e.ok("", "GET", "/readyz", nil)
}

// Two copies on one database sign with the same key.
func TestCopiesShareTheKey(t *testing.T) {
	e := newEnv(t)
	s2, err := newServer(context.Background(), e.s.cfg, e.s.db, e.s.log)
	if err != nil || s2.kid != e.s.kid || !s2.key.Equal(e.s.key) {
		t.Fatal(err)
	}
}

// What a backend answers is fit for one person at one address: nobody else's cache, and redirects a browser can follow.
func TestAnswers(t *testing.T) {
	e := newEnv(t)
	var location, cache string
	var seen http.Header
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = r.Header
		if cache != "" {
			w.Header().Set("Cache-Control", cache)
		}
		if location != "" {
			w.Header().Set("Location", location)
			w.WriteHeader(307)
		}
	}))
	defer up.Close()
	boss := e.system(e.login("root"), "orders", up.URL, up.URL+"/base")

	for _, c := range []struct{ path, sent, want string }{
		{"/app/orders/api/x", "", "private, no-store"}, {"/app/orders/api/x", "max-age=60", "max-age=60"}, {"/app/orders/x.js", "", ""},
	} {
		cache = c.sent
		if got := e.ok(boss, "GET", c.path, nil).header.Get("Cache-Control"); got != c.want {
			t.Errorf("%s sent %q: cache %q", c.path, c.sent, got)
		}
	}
	// Only backends learn who is asking.
	if e.ok(boss, "GET", "/app/orders/x.js", nil, identityHeader, "forged"); seen.Get(identityHeader) != "" {
		t.Error("the frontend got an identity")
	}
	for _, c := range []struct{ path, sent, want string }{
		{"/app/orders/api/list", "/base/list/", "/app/orders/api/list/"},
		{"/app/orders/api/list", up.URL + "/base/list/?a=1%202#x", "/app/orders/api/list/?a=1%202#x"},
		{"/app/orders/api/list", "/app/orders/done", "/app/orders/done"}, // it knows where it is
		{"/app/orders/api/list", "/elsewhere", "/elsewhere"},
		{"/app/orders/api/list", "next", "next"},
		{"/app/orders/api/list", "https://example.com/a", "https://example.com/a"},
		{"/app/orders/api/list", "//example.com/a", "//example.com/a"},
		{"/app/orders/reports", up.URL + "/app/orders/reports/", "/app/orders/reports/"},
		{"/app/orders/reports", "/app/orders/reports/", "/app/orders/reports/"},
		{"/app/orders/reports", "http://127.0.0.1/app/orders/reports/", "/app/orders/reports/"}, // nginx names the port it listens on
	} {
		location = c.sent
		if got := e.call(boss, "GET", c.path, nil).header.Get("Location"); got != c.want {
			t.Errorf("%s -> %s: got %s, want %s", c.path, c.sent, got, c.want)
		}
	}
	location = ""
	for _, p := range []string{"/app/orders/api/%2e%2e/x", "/app/orders/%2E%2e/other/", "/app/orders/api/a%2f..%2f..%2fx", "/app/orders/api/.%2e%5cx"} {
		e.refused(400, "bad_path", e.call(boss, "GET", p, nil))
	}
	e.ok(boss, "GET", "/app/orders/api/a..b/...", nil)
}

// A page left open asks who is signed in all the time; that alone does not keep the session.
func TestIdle(t *testing.T) {
	e := newEnv(t)
	b := backend(t, "orders")
	boss := e.system(e.login("root"), "orders", b.URL, b.URL)
	idle := func() (secs float64) {
		t.Helper()
		if err := e.s.db.QueryRow(context.Background(), "select extract(epoch from now() - last_active_at)::float8 from sessions where token_hash = $1", sha256hex(boss)).Scan(&secs); err != nil {
			t.Fatal(err)
		}
		return secs
	}
	e.exec("update sessions set last_active_at = now() - interval '10 minutes'")
	e.s.sessions.clear()
	e.ok(boss, "GET", "/api/me", nil)
	if idle() < 500 {
		t.Fatal("asking who is signed in counts as activity")
	}
	e.ok(boss, "GET", "/app/orders/api/x", nil) // with the session in the cache
	if idle() > 5 {
		t.Fatal("using a system does not count as activity")
	}
}

// A tab that still shows one person must not act for the next who signed in.
func TestAnotherPerson(t *testing.T) {
	e := newEnv(t)
	root := e.login("root")
	id := e.ok(root, "GET", "/api/me", nil).body["id"].(string)
	body := map[string]any{"username": "new", "password": pw, "top": true}
	e.refused(409, "someone_else", e.call(root, "POST", "/api/admins", body, "X-Admingate-As", id+"0"))
	first := e.ok(root, "POST", "/api/admins", body, "X-Admingate-As", id)

	// Two top-level admins disable each other at the same moment: one of them stays.
	other := e.login("new")
	codes := make(chan int, 2)
	go func() {
		codes <- e.call(root, "PATCH", fmt.Sprint("/api/admins/", first.body["id"]), map[string]any{"enabled": false}).code
	}()
	go func() { codes <- e.call(other, "PATCH", "/api/admins/"+id, map[string]any{"enabled": false}).code }()
	<-codes
	<-codes
	var left int
	if err := e.s.db.QueryRow(context.Background(), "select count(*) from accounts where is_top and enabled").Scan(&left); err != nil || left != 1 {
		t.Fatal("top-level admins left:", left, err)
	}
}

func TestClientIP(t *testing.T) {
	s := &Server{cfg: &Config{TrustProxy: true}}
	for in, want := range map[string]string{"1.1.1.1, 2.2.2.2": "2.2.2.2", "2.2.2.2:4711": "2.2.2.2", "[2001:db8::1]:4711": "2001:db8::1", "2001:db8::1": "2001:db8::1", "": "9.9.9.9"} {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = "9.9.9.9:80"
		r.Header.Set("X-Forwarded-For", in)
		if got := s.clientIP(r); got != want {
			t.Errorf("%q: %s", in, got)
		}
	}
	if network("2001:db8:1:2:3::4") != network("2001:db8:1:2:ffff::1") || network("1.2.3.4") == network("1.2.3.5") {
		t.Error("network")
	}
}
