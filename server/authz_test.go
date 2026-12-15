package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"
)

// key creates an app (if missing) and a key of kind for it, returning the secret.
func (e *env) key(app, kind string) string {
	e.t.Helper()
	e.exec("insert into apps(code, name) values ($1, $1) on conflict do nothing", app)
	secret := map[string]string{"service": "ags_", "publish": "agp_"}[kind] + randToken(32)
	e.exec("insert into app_keys(app_code, kind, name, key_hash, key_prefix, created_by) values ($1,$2,'test',$3,$4,'test')",
		app, kind, sha256hex(secret), secret[:12])
	return secret
}

var ordersManifest = map[string]any{
	"version": 1, "app": "orders",
	"permissions": []map[string]any{
		{"code": "order:view", "name": "View orders"},
		{"code": "refund:approve", "name": "Approve refunds", "type": "api", "sort": 20},
		{"code": "report:menu", "name": "Reports", "type": "menu"},
	},
	"routes": []map[string]any{
		{"match": "GET /admin/orders", "perm": "order:view"},
		{"match": "POST /admin/refunds/{id}/approve", "perm": "refund:approve"},
		{"match": "GET /admin/health", "perm": "public"},
		{"match": "ANY /admin/files/{rest...}", "perm": "order:view"},
	},
}

func (e *env) push(svcKey, app string, m any) resp {
	return e.call(e.int, "PUT", "/internal/v1/apps/"+app+"/manifest", m, "X-Admingate-Service-Key", svcKey)
}

func TestAuthz(t *testing.T) {
	e := newEnv(t)
	svc := e.key("orders", "service")
	otherSvc := e.key("billing", "service")
	expect(t, e.push(svc, "orders", ordersManifest), 200, "")
	e.admin("alice", false, "orders/order:view", "billing/invoice:view")
	e.admin("root", true)
	alice, _ := e.login("alice")
	root, _ := e.login("root")

	authz := func(method, uri, tok string, extra ...string) resp {
		h := append([]string{"X-Admingate-Service-Key", svc, "X-Original-Method", method, "X-Original-URI", uri}, extra...)
		if tok != "" {
			h = append(h, bearerHdr(tok)...)
		}
		return e.call(e.int, "GET", "/internal/v1/authz?app=orders", nil, h...)
	}
	cases := []struct {
		name, method, uri, tok string
		code                   int
		err                    string
	}{
		{"allow", "GET", "/admin/orders?page=2", alice, 200, ""},
		{"HEAD matches GET", "HEAD", "/admin/orders", alice, 200, ""},
		{"wildcard rest any method", "DELETE", "/admin/files/a/b.txt", alice, 200, ""},
		{"forbidden", "POST", "/admin/refunds/7/approve", alice, 403, "forbidden"},
		{"super admin", "POST", "/admin/refunds/7/approve", root, 200, ""},
		{"route not declared", "GET", "/admin/secret", alice, 403, "route_not_declared"},
		{"method not declared", "POST", "/admin/orders", alice, 403, "route_not_declared"},
		{"unclean dotdot", "GET", "/admin/x/../orders", alice, 403, "route_not_declared"},
		{"unclean double slash", "GET", "/admin//orders", alice, 403, "route_not_declared"},
		{"public without token", "GET", "/admin/health", "", 200, ""},
		{"OPTIONS without token", "OPTIONS", "/admin/anything", "", 200, ""},
		{"unauthenticated", "GET", "/admin/orders", "", 401, "unauthenticated"},
		{"garbage token", "GET", "/admin/orders", "not-a-jwt", 401, "unauthenticated"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := authz(c.method, c.uri, c.tok)
			expect(t, r, c.code, c.err)
			if r.body["allow"] != (c.code == 200) {
				t.Fatal("allow flag:", r.raw)
			}
			hasAdmin := r.header.Get("X-Admingate-Admin-Id") != ""
			if wantAdmin := c.code == 200 && c.tok != "" && c.method != "OPTIONS" && c.uri != "/admin/health"; hasAdmin != wantAdmin || (r.body["admin"] != nil) != wantAdmin {
				t.Fatalf("admin headers/body presence wrong: %v %s", r.header, r.raw)
			}
		})
	}

	r := authz("GET", "/admin/orders", alice)
	if r.header.Get("X-Admingate-Permissions") != "order:view" || r.header.Get("X-Admingate-Super") != "false" ||
		r.header.Get("X-Admingate-Admin-Name") != "Name+alice" {
		t.Fatalf("gateway headers: %v", r.header)
	}
	if a := r.body["admin"].(map[string]any); a["username"] != "alice" || fmt.Sprint(a["permissions"]) != "[order:view]" {
		t.Fatal("admin body:", r.raw)
	}
	r = authz("POST", "/admin/refunds/1/approve", root)
	if r.header.Get("X-Admingate-Super") != "true" || r.header.Get("X-Admingate-Permissions") != "" {
		t.Fatalf("super headers: %v", r.header)
	}

	// Both header families at once (a client injecting X-Original-* through Traefik/Caddy) → 400.
	for _, inj := range [][]string{{"X-Original-Method", "OPTIONS"}, {"X-Original-URI", "/admin/health"}, {"X-Original-URI", ""}} {
		hdr := append([]string{"X-Admingate-Service-Key", svc, "X-Forwarded-Method", "POST", "X-Forwarded-Uri", "/admin/refunds/1/approve"}, inj...)
		r := e.call(e.int, "GET", "/internal/v1/authz?app=orders", nil, append(hdr, bearerHdr(alice)...)...)
		if r.code != 400 || r.body["allow"] != false || r.body["error"] != "bad_request" {
			t.Fatalf("injected %v: %d %s", inj, r.code, r.raw)
		}
	}

	// Traefik/Caddy headers and the uri query fallback.
	h := []string{"X-Admingate-Service-Key", svc, "X-Forwarded-Method", "GET", "X-Forwarded-Uri", "/admin/orders"}
	expect(t, e.call(e.int, "POST", "/internal/v1/authz?app=orders", nil, append(h, bearerHdr(alice)...)...), 200, "")
	expect(t, e.call(e.int, "GET", "/internal/v1/authz?app=orders&uri=/admin/orders", nil, append([]string{"X-Admingate-Service-Key", svc}, bearerHdr(alice)...)...), 200, "")
	expect(t, e.call(e.int, "GET", "/internal/v1/authz?app=orders", nil, "X-Admingate-Service-Key", svc), 400, "bad_request")

	// Service key problems are 500, never 401/403.
	expect(t, authz("GET", "/admin/orders", alice, "X-Admingate-Service-Key", ""), 500, "invalid_service_key")
	expect(t, authz("GET", "/admin/orders", alice, "X-Admingate-Service-Key", "ags_unknown"), 500, "invalid_service_key")
	expect(t, authz("GET", "/admin/orders", alice, "X-Admingate-Service-Key", otherSvc), 500, "invalid_service_key")
	e.exec("update app_keys set revoked_at = now() where app_code = 'orders'")
	e.s.svcKeys.clear()
	expect(t, authz("GET", "/admin/orders", alice), 500, "invalid_service_key")
	// Unknown keys are negatively cached: a key that appears in the DB later stays rejected ≤ 30 s.
	late := "ags_" + randToken(32)
	expect(t, authz("GET", "/admin/orders", alice, "X-Admingate-Service-Key", late), 500, "invalid_service_key")
	e.exec("insert into app_keys(app_code, kind, name, key_hash, key_prefix, created_by) values ('orders','service','late',$1,'x','t')", sha256hex(late))
	expect(t, authz("GET", "/admin/orders", alice, "X-Admingate-Service-Key", late), 500, "invalid_service_key")
	e.s.svcKeys.clear()
	expect(t, authz("GET", "/admin/orders", alice, "X-Admingate-Service-Key", late), 200, "")

	m := e.call(e.int, "GET", "/metrics", nil).raw
	for _, want := range []string{`admingate_authz_total{app="orders",result="allow"}`, `result="forbidden"`, `result="route_not_declared"`,
		`result="unauthenticated"`, `result="invalid_service_key"`, `admingate_token_cache_total{result="hit"}`, "admingate_authz_duration_seconds_count"} {
		if !strings.Contains(m, want) {
			t.Error("metrics missing", want)
		}
	}
}

func TestRouteMatchUnit(t *testing.T) {
	m, err := buildMux([]route{{"GET", "/a/{id}", "x/a:b"}, {"", "/b/", "public"}})
	if err != nil {
		t.Fatal(err)
	}
	for uri, want := range map[string]bool{
		"/a/1": true, "/a/1?x=%2f": true, "/b/deep/x": true, "/b/deep/": true, "/b/": true, "/a/caf%C3%A9": true,
		"/a/1/": false, "/b": false, "a/1": false,
		"/a/%2e%2e/x": false, "/a/%2E": false, "/a/x%2fy": false, "/a/x%2Fy": false, "/a/x%5cy": false, "/a/x%5Cy": false,
		"/a/x;y": false, "/b/x;jsessionid=1": false, `/a/x\y`: false, "/b/./x": false, "/b/x/../y": false, "//b/x": false, "/b//x": false,
	} {
		if _, ok := matchRoute(m, "GET", uri); ok != want {
			t.Errorf("%s: got %v want %v", uri, ok, want)
		}
	}
	if _, err := buildMux([]route{{"GET", "/a/{id}", ""}, {"", "/x", ""}, {"GET", "/a/{name}", ""}}); err == nil ||
		!strings.Contains(err.Error(), "routes[2]") || !strings.Contains(err.Error(), "routes[0]") {
		t.Fatal("conflict not reported with both indexes:", err)
	}
	if _, err := buildMux([]route{{"GET", "/a/{", ""}}); err == nil || !strings.Contains(err.Error(), "routes[0]") {
		t.Fatal("invalid pattern:", err)
	}
}

func TestDisabledAdminWithinCache(t *testing.T) {
	e := newEnv(t)
	svc := e.key("orders", "service")
	expect(t, e.push(svc, "orders", ordersManifest), 200, "")
	id := e.admin("alice", false, "orders/order:view")
	e.admin("root", true)
	alice, _ := e.login("alice")
	root, _ := e.login("root")
	authz := func() resp {
		return e.call(e.int, "GET", "/internal/v1/authz?app=orders", nil, append([]string{"X-Admingate-Service-Key", svc,
			"X-Original-Method", "GET", "X-Original-URI", "/admin/orders"}, bearerHdr(alice)...)...)
	}
	expect(t, authz(), 200, "")
	expect(t, e.pubCall("PATCH", fmt.Sprintf("/v1/admin/admins/%d", id), map[string]any{"enabled": false}, bearerHdr(root)...), 200, "")
	expect(t, authz(), 200, "") // still cached (≤ tokenCacheTTL = 20 s by contract)
	e.s.tokens.clear()
	expect(t, authz(), 401, "unauthenticated")
	var n int
	e.s.db.QueryRow(context.Background(), "select count(*) from sessions where admin_id = $1 and revoke_reason = 'admin_disabled'", id).Scan(&n)
	if n != 1 {
		t.Fatal("disabling must revoke sessions, got", n)
	}
}

func TestIntrospect(t *testing.T) {
	e := newEnv(t)
	svc := e.key("orders", "service")
	e.admin("alice", false, "orders/order:view", "billing/x:y")
	alice, _ := e.login("alice")
	intro := func(tok, key string) resp {
		return e.call(e.int, "POST", "/internal/v1/introspect", map[string]string{"token": tok}, "X-Admingate-Service-Key", key)
	}
	r := intro(alice, svc)
	if r.code != 200 || r.body["active"] != true || r.body["username"] != "alice" || fmt.Sprint(r.body["permissions"]) != "[order:view]" {
		t.Fatal(r.raw)
	}
	if r := intro("bogus", svc); r.code != 200 || r.body["active"] != false {
		t.Fatal(r.raw)
	}
	expect(t, intro(alice, "ags_nope"), 500, "invalid_service_key")
}

func TestManifest(t *testing.T) {
	e := newEnv(t)
	svc := e.key("orders", "service")
	other := e.key("billing", "service")
	expect(t, e.push(other, "orders", ordersManifest), 500, "invalid_service_key")

	bad := []struct {
		m    map[string]any
		want string
	}{
		{map[string]any{"version": 2, "app": "orders"}, "version"},
		{map[string]any{"version": 1, "app": "billing"}, "does not match"},
		{map[string]any{"version": 1, "app": "orders", "permissions": []map[string]any{{"code": "Bad"}}}, "permissions[0]"},
		{map[string]any{"version": 1, "app": "orders", "permissions": []map[string]any{{"code": "a:b"}, {"code": "orders/a:b"}}}, "permissions[1]: duplicate"},
		{map[string]any{"version": 1, "app": "orders", "permissions": []map[string]any{{"code": "a:b", "type": "page"}}}, "type"},
		{map[string]any{"version": 1, "app": "orders", "permissions": []map[string]any{{"code": "billing/a:b"}}}, "invalid code"},
		{map[string]any{"version": 1, "app": "orders", "routes": []map[string]any{{"match": "GET /x", "perm": "a:b"}}}, "routes[0]: perm"},
		{map[string]any{"version": 1, "app": "orders", "routes": []map[string]any{{"match": "FETCH /x", "perm": "public"}}}, "routes[0]: match"},
		{map[string]any{"version": 1, "app": "orders", "routes": []map[string]any{{"match": "GET x", "perm": "public"}}}, "routes[0]: match"},
		{map[string]any{"version": 1, "app": "orders", "routes": []map[string]any{
			{"match": "GET /x/{id}", "perm": "public"}, {"match": "GET /x/{name}", "perm": "public"}}}, "routes[1]"},
	}
	for _, b := range bad {
		r := e.push(svc, "orders", b.m)
		if r.code != 400 || !strings.Contains(r.body["message"].(string), b.want) {
			t.Errorf("want 400 containing %q, got %d %s", b.want, r.code, r.raw)
		}
	}

	r := e.push(svc, "orders", ordersManifest)
	if r.code != 200 || r.body["permissions"] != 3.0 || r.body["routes"] != 4.0 || len(r.body["unused"].([]any)) != 0 {
		t.Fatal(r.raw)
	}
	e.admin("root", true)
	root, _ := e.login("root")
	// Role referencing refund:approve, then a push without it marks it unused (never deleted).
	role := e.pubCall("POST", "/v1/admin/roles", map[string]any{"name": "refunders", "permissions": []string{"orders/refund:approve", "orders/order:view"}}, bearerHdr(root)...)
	expect(t, role, 201, "")
	m2 := map[string]any{"version": 1, "app": "orders",
		"permissions": []map[string]any{{"code": "order:view", "name": "View orders v2"}},
		"routes":      []map[string]any{{"match": "GET /admin/orders", "perm": "order:view"}}}
	r = e.push(svc, "orders", m2)
	if r.code != 200 || fmt.Sprint(r.body["unused"]) != "[orders/refund:approve orders/report:menu]" {
		t.Fatal(r.raw)
	}
	r = e.pubCall("GET", "/v1/admin/permissions?app=orders", nil, bearerHdr(root)...)
	got := map[string]bool{}
	for _, p := range r.body["items"].([]any) {
		pm := p.(map[string]any)
		got[pm["code"].(string)] = pm["unused"].(bool)
		if pm["code"] == "orders/order:view" && pm["name"] != "View orders v2" {
			t.Fatal("name not updated")
		}
	}
	if len(got) != 3 || got["orders/order:view"] || !got["orders/refund:approve"] {
		t.Fatal("permissions after push:", r.raw)
	}
	// New route table takes effect (local cache invalidated on push).
	e.admin("alice", false, "orders/order:view")
	alice, _ := e.login("alice")
	expect(t, e.call(e.int, "GET", "/internal/v1/authz?app=orders", nil, append([]string{"X-Admingate-Service-Key", svc,
		"X-Original-Method", "GET", "X-Original-URI", "/admin/health"}, bearerHdr(alice)...)...), 403, "route_not_declared")

	// Deleting: in-use → 409; unused → 204 and removed from roles.
	expect(t, e.pubCall("DELETE", "/v1/admin/permissions?code=orders/order:view", nil, bearerHdr(root)...), 409, "conflict")
	expect(t, e.pubCall("DELETE", "/v1/admin/permissions?code=orders/nope:x", nil, bearerHdr(root)...), 404, "not_found")
	expect(t, e.pubCall("DELETE", "/v1/admin/permissions?code=orders/refund:approve", nil, bearerHdr(root)...), 204, "")
	r = e.pubCall("GET", "/v1/admin/roles", nil, bearerHdr(root)...)
	if fmt.Sprint(r.body["items"].([]any)[0].(map[string]any)["permissions"]) != "[orders/order:view]" {
		t.Fatal("role permissions after delete:", r.raw)
	}
	// Re-declaring an unused permission clears the flag.
	r = e.push(svc, "orders", ordersManifest)
	if r.code != 200 || len(r.body["unused"].([]any)) != 0 {
		t.Fatal(r.raw)
	}
}

// BenchmarkAuthz measures the handler in-process (no network): token-cache hit and miss.
// Miss = HMAC verify + one SQL round trip per call.
func BenchmarkAuthz(b *testing.B) {
	e := newEnv(b)
	svc := e.key("orders", "service")
	expect(b, e.push(svc, "orders", ordersManifest), 200, "")
	e.admin("alice", false, "orders/order:view")
	alice, _ := e.login("alice")
	h := e.s.internalHandler()
	run := func(b *testing.B, clear bool) {
		var mu sync.Mutex
		lat := make([]time.Duration, 0, b.N)
		b.ResetTimer()
		b.RunParallel(func(pb *testing.PB) {
			for pb.Next() {
				if clear {
					e.s.tokens.clear()
				}
				req := httptest.NewRequest("GET", "/internal/v1/authz?app=orders", nil)
				req.Header.Set("X-Admingate-Service-Key", svc)
				req.Header.Set("X-Original-Method", "GET")
				req.Header.Set("X-Original-URI", "/admin/orders")
				req.Header.Set("Authorization", "Bearer "+alice)
				w := httptest.NewRecorder()
				t0 := time.Now()
				h.ServeHTTP(w, req)
				d := time.Since(t0)
				if w.Code != http.StatusOK {
					b.Fatal(w.Code, w.Body.String())
				}
				mu.Lock()
				lat = append(lat, d)
				mu.Unlock()
			}
		})
		b.StopTimer()
		sort.Slice(lat, func(i, j int) bool { return lat[i] < lat[j] })
		b.ReportMetric(float64(lat[len(lat)*99/100].Microseconds())/1000, "p99-ms")
		b.ReportMetric(float64(len(lat))/b.Elapsed().Seconds(), "authz/s")
	}
	b.Run("cache-hit", func(b *testing.B) { run(b, false) })
	b.Run("cache-miss", func(b *testing.B) { run(b, true) })
}
