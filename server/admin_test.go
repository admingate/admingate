package main

import (
	"context"
	"fmt"
	"strings"
	"testing"
)

func TestAdminPermissionChecks(t *testing.T) {
	e := newEnv(t)
	e.admin("nobody", false)
	tok, _ := e.login("nobody")
	for _, c := range []struct{ method, path string }{
		{"GET", "/v1/admin/apps"}, {"POST", "/v1/admin/apps"}, {"PATCH", "/v1/admin/apps/x"}, {"GET", "/v1/admin/apps/x/versions"},
		{"GET", "/v1/admin/apps/x/keys"}, {"POST", "/v1/admin/apps/x/keys"}, {"DELETE", "/v1/admin/apps/x/keys/1"},
		{"GET", "/v1/admin/admins"}, {"POST", "/v1/admin/admins"}, {"PATCH", "/v1/admin/admins/1"},
		{"GET", "/v1/admin/admins/1/sessions"}, {"DELETE", "/v1/admin/admins/1/sessions/x"}, {"DELETE", "/v1/admin/admins/1/sessions"},
		{"GET", "/v1/admin/roles"}, {"POST", "/v1/admin/roles"}, {"PATCH", "/v1/admin/roles/1"}, {"DELETE", "/v1/admin/roles/1"},
		{"GET", "/v1/admin/permissions"}, {"DELETE", "/v1/admin/permissions?code=a/b:c"}, {"GET", "/v1/admin/audit"},
	} {
		expect(t, e.pubCall(c.method, c.path, map[string]any{}, bearerHdr(tok)...), 403, "forbidden")
		expect(t, e.pubCall(c.method, c.path, map[string]any{}), 401, "unauthenticated")
	}
	expect(t, e.pubCall("POST", "/v1/apps/register", map[string]any{"code": "orders", "name": "O", "version": "1",
		"entry": "/apps/orders/1/index.js", "protocol": 1}, bearerHdr(tok)...), 403, "forbidden")
}

func TestAdminsAndSessions(t *testing.T) {
	e := newEnv(t)
	e.admin("root", true)
	e.admin("mgr", false, "admingate/admins:read", "admingate/admins:write", "admingate/sessions:write", "admingate/apps:read")
	root, _ := e.login("root")
	mgr, _ := e.login("mgr")
	var rootID int64
	e.s.db.QueryRow(context.Background(), "select id from admins where username = 'root'").Scan(&rootID)

	// Role to assign.
	r := e.pubCall("POST", "/v1/admin/roles", map[string]any{"name": "viewers", "description": "d", "permissions": []string{"admingate/apps:read"}}, bearerHdr(root)...)
	expect(t, r, 201, "")
	roleID := r.body["id"]

	create := func(tok string, body map[string]any) resp {
		return e.pubCall("POST", "/v1/admin/admins", body, bearerHdr(tok)...)
	}
	expect(t, create(mgr, map[string]any{"username": "bad name", "name": "x", "password": "long-enough-pw"}), 400, "invalid_username")
	expect(t, create(mgr, map[string]any{"username": "carol", "name": "x", "password": "short"}), 400, "password_too_short")
	expect(t, create(mgr, map[string]any{"username": "carol", "name": "x", "password": "long-enough-pw", "is_super": true}), 403, "forbidden")
	expect(t, create(mgr, map[string]any{"username": "carol", "name": "x", "password": "long-enough-pw", "role_ids": []int{999}}), 400, "bad_request")
	r = create(mgr, map[string]any{"username": "carol", "name": "Carol", "password": "carol-password", "role_ids": []any{roleID}})
	expect(t, r, 201, "")
	if r.body["enabled"] != true || r.body["is_super"] != false || fmt.Sprint(r.body["role_ids"]) != fmt.Sprintf("[%v]", roleID) || r.body["password_hash"] != nil {
		t.Fatal(r.raw)
	}
	carolID := int64(r.body["id"].(float64))
	expect(t, create(mgr, map[string]any{"username": "Carol", "name": "x", "password": "long-enough-pw"}), 409, "username_taken") // case-insensitive
	if r := create(mgr, map[string]any{"username": "Dave.X", "name": "D", "password": "long-enough-pw"}); r.code != 201 || r.body["username"] != "dave.x" {
		t.Fatal("usernames are stored lower-case:", r.raw)
	}
	expect(t, create(root, map[string]any{"username": "super2", "name": "S", "password": "long-enough-pw", "is_super": true}), 201, "")

	patch := func(tok string, id int64, body map[string]any) resp {
		return e.pubCall("PATCH", fmt.Sprintf("/v1/admin/admins/%d", id), body, bearerHdr(tok)...)
	}
	expect(t, patch(mgr, rootID, map[string]any{"name": "x"}), 403, "forbidden") // cannot modify a super admin
	expect(t, patch(mgr, carolID, map[string]any{"is_super": true}), 403, "forbidden")
	expect(t, patch(mgr, 99999, map[string]any{"name": "x"}), 404, "not_found")
	r = patch(mgr, carolID, map[string]any{"name": "Carol B", "role_ids": []int{}})
	if r.code != 200 || r.body["name"] != "Carol B" || len(r.body["role_ids"].([]any)) != 0 {
		t.Fatal(r.raw)
	}

	// Sessions: list, kick one, kick all; password reset revokes everything.
	carol := func() string {
		r := e.pubCall("POST", "/v1/auth/login", map[string]string{"username": "carol", "password": "carol-password"})
		expect(t, r, 200, "")
		return r.body["access_token"].(string)
	}
	carol()
	carol()
	r = e.pubCall("GET", fmt.Sprintf("/v1/admin/admins/%d/sessions", carolID), nil, bearerHdr(mgr)...)
	items := r.body["items"].([]any)
	if len(items) != 2 || items[0].(map[string]any)["user_agent"] == nil {
		t.Fatal(r.raw)
	}
	sid := items[0].(map[string]any)["id"].(string)
	expect(t, e.pubCall("DELETE", fmt.Sprintf("/v1/admin/admins/%d/sessions/%s", carolID, sid), nil, bearerHdr(mgr)...), 204, "")
	expect(t, e.pubCall("DELETE", fmt.Sprintf("/v1/admin/admins/%d/sessions/%s", carolID, sid), nil, bearerHdr(mgr)...), 404, "not_found")
	expect(t, e.pubCall("DELETE", fmt.Sprintf("/v1/admin/admins/%d/sessions", carolID), nil, bearerHdr(mgr)...), 204, "")
	expect(t, e.pubCall("DELETE", fmt.Sprintf("/v1/admin/admins/%d/sessions", rootID), nil, bearerHdr(mgr)...), 403, "forbidden")
	if r := e.pubCall("GET", fmt.Sprintf("/v1/admin/admins/%d/sessions", carolID), nil, bearerHdr(mgr)...); len(r.body["items"].([]any)) != 0 {
		t.Fatal("sessions not revoked:", r.raw)
	}
	carolTok := carol()
	e.exec("update admins set failed_logins = 3, locked_until = now() + interval '1 hour' where id = $1", carolID)
	r = patch(mgr, carolID, map[string]any{"password": "brand-new-password"})
	if r.code != 200 || r.body["locked_until"] != nil {
		t.Fatal("password reset must unlock:", r.raw)
	}
	e.s.tokens.clear()
	expect(t, e.pubCall("GET", "/v1/auth/profile", nil, bearerHdr(carolTok)...), 401, "unauthenticated")

	r = e.pubCall("GET", "/v1/admin/admins", nil, bearerHdr(mgr)...)
	if len(r.body["items"].([]any)) != 5 || strings.Contains(r.raw, "argon2") {
		t.Fatal(r.raw)
	}
}

func TestRolesAndAudit(t *testing.T) {
	e := newEnv(t)
	e.admin("root", true)
	e.admin("auditor", false, "admingate/audit:read", "admingate/roles:read")
	root, _ := e.login("root")
	aud, _ := e.login("auditor")
	call := func(method, path string, body any) resp { return e.pubCall(method, path, body, bearerHdr(root)...) }

	expect(t, call("POST", "/v1/admin/roles", map[string]any{"name": "r1", "permissions": []string{"orders/nope:x"}}), 400, "bad_request")
	expect(t, call("POST", "/v1/admin/roles", map[string]any{"permissions": []string{}}), 400, "bad_request")
	r := call("POST", "/v1/admin/roles", map[string]any{"name": "r1", "permissions": []string{"admingate/audit:read"}})
	expect(t, r, 201, "")
	id := int64(r.body["id"].(float64))
	expect(t, call("POST", "/v1/admin/roles", map[string]any{"name": "r1"}), 409, "conflict")
	r = call("PATCH", fmt.Sprintf("/v1/admin/roles/%d", id), map[string]any{"description": "desc", "permissions": []string{"admingate/apps:read", "admingate/keys:write"}})
	if r.code != 200 || r.body["name"] != "r1" || r.body["description"] != "desc" || len(r.body["permissions"].([]any)) != 2 {
		t.Fatal(r.raw)
	}
	expect(t, call("PATCH", "/v1/admin/roles/9999", map[string]any{"name": "x"}), 404, "not_found")
	expect(t, call("DELETE", fmt.Sprintf("/v1/admin/roles/%d", id), nil), 204, "")
	expect(t, call("DELETE", fmt.Sprintf("/v1/admin/roles/%d", id), nil), 404, "not_found")

	r = e.pubCall("GET", "/v1/admin/permissions", nil, bearerHdr(aud)...)
	if len(r.body["items"].([]any)) != len(builtinPerms) {
		t.Fatal("seeded permissions:", r.raw)
	}

	// Audit: filters and paging; no secrets.
	r = e.pubCall("GET", "/v1/admin/audit?action=role.created", nil, bearerHdr(aud)...)
	if items := r.body["items"].([]any); len(items) != 1 || items[0].(map[string]any)["actor_name"] != "root" || r.body["next_before_id"] != nil {
		t.Fatal(r.raw)
	}
	r = e.pubCall("GET", "/v1/admin/audit?limit=2", nil, bearerHdr(aud)...)
	if len(r.body["items"].([]any)) != 2 || r.body["next_before_id"] == nil {
		t.Fatal(r.raw)
	}
	next := r.body["next_before_id"].(float64)
	r = e.pubCall("GET", fmt.Sprintf("/v1/admin/audit?limit=200&before_id=%v", next), nil, bearerHdr(aud)...)
	for _, it := range r.body["items"].([]any) {
		if it.(map[string]any)["id"].(float64) >= next {
			t.Fatal("before_id not applied")
		}
	}
	r = e.pubCall("GET", "/v1/admin/audit?actor=root&target_type=role&limit=200", nil, bearerHdr(aud)...)
	if len(r.body["items"].([]any)) != 3 { // created, updated, deleted
		t.Fatal(r.raw)
	}
	expect(t, e.pubCall("GET", "/v1/admin/audit?limit=x", nil, bearerHdr(aud)...), 400, "bad_request")
	all := e.pubCall("GET", "/v1/admin/audit?limit=200", nil, bearerHdr(aud)...).raw
	if strings.Contains(all, "argon2") || strings.Contains(all, "password-") || !strings.Contains(all, "auth.login") {
		t.Fatal("audit leaks secrets or misses login:", all)
	}
}

func TestAppsAndKeys(t *testing.T) {
	e := newEnv(t)
	e.admin("root", true)
	root, _ := e.login("root")
	call := func(method, path string, body any) resp { return e.pubCall(method, path, body, bearerHdr(root)...) }

	expect(t, call("POST", "/v1/admin/apps", map[string]any{"code": "api", "name": "x"}), 400, "invalid_app_code")   // reserved
	expect(t, call("POST", "/v1/admin/apps", map[string]any{"code": "login", "name": "x"}), 400, "invalid_app_code") // portal route /login
	expect(t, call("POST", "/v1/admin/apps", map[string]any{"code": "Orders", "name": "x"}), 400, "invalid_app_code")
	expect(t, call("POST", "/v1/admin/apps", map[string]any{"code": "orders"}), 400, "bad_request")
	r := call("POST", "/v1/admin/apps", map[string]any{"code": "orders", "name": "Orders", "sort": 5, "group": " Trade ", "api_base": "https://o.test"})
	if r.code != 201 || r.body["group"] != "Trade" || r.body["entry"] != nil || r.body["enabled"] != true || r.body["sort"] != 5.0 || fmt.Sprint(r.body["styles"]) != "[]" {
		t.Fatal(r.raw)
	}
	expect(t, call("POST", "/v1/admin/apps", map[string]any{"code": "orders", "name": "Orders"}), 409, "conflict")
	r = call("PATCH", "/v1/admin/apps/orders", map[string]any{"name": "Orders 2", "enabled": false})
	if r.code != 200 || r.body["name"] != "Orders 2" || r.body["enabled"] != false || r.body["api_base"] != "https://o.test" {
		t.Fatal(r.raw)
	}
	if r.body["group"] != "Trade" { // left alone unless sent
		t.Fatal(r.raw)
	}
	if r = call("PATCH", "/v1/admin/apps/orders", map[string]any{"group": ""}); r.code != 200 || r.body["group"] != "" {
		t.Fatal(r.raw)
	}
	expect(t, call("PATCH", "/v1/admin/apps/missing", map[string]any{"name": "x"}), 404, "not_found")

	// Keys: secret shown once, list without secrets, revoke.
	expect(t, call("POST", "/v1/admin/apps/orders/keys", map[string]any{"kind": "root", "name": "x"}), 400, "bad_request")
	expect(t, call("POST", "/v1/admin/apps/missing/keys", map[string]any{"kind": "service", "name": "x"}), 404, "not_found")
	r = call("POST", "/v1/admin/apps/orders/keys", map[string]any{"kind": "service", "name": "gateway"})
	secret, _ := r.body["secret"].(string)
	if r.code != 201 || !strings.HasPrefix(secret, "ags_") || r.body["key_prefix"] != secret[:12] || r.body["created_by"] != "root" {
		t.Fatal(r.raw)
	}
	kid := int64(r.body["id"].(float64))
	r = call("GET", "/v1/admin/apps/orders/keys", nil)
	if len(r.body["items"].([]any)) != 1 || strings.Contains(r.raw, secret) || strings.Contains(r.raw, "key_hash") {
		t.Fatal(r.raw)
	}
	expect(t, e.push(secret, "orders", ordersManifest), 200, "")
	expect(t, call("DELETE", fmt.Sprintf("/v1/admin/apps/orders/keys/%d", kid), nil), 204, "")
	expect(t, call("DELETE", fmt.Sprintf("/v1/admin/apps/orders/keys/%d", kid), nil), 404, "not_found")
	expect(t, e.push(secret, "orders", ordersManifest), 500, "invalid_service_key") // revoked: local cache dropped at once
	if all := call("GET", "/v1/admin/audit?limit=200", nil).raw; strings.Contains(all, secret) || !strings.Contains(all, "key.revoked") {
		t.Fatal("audit:", all)
	}
}

func TestRegisterAndRollback(t *testing.T) {
	e := newEnv(t) // VERSION_KEEP = 3
	e.admin("pub", false, "admingate/apps:publish", "orders/order:view")
	e.admin("root", true)
	pub, _ := e.login("pub")
	root, _ := e.login("root")
	reg := func(tok, code, version string, mod ...func(map[string]any)) resp {
		body := map[string]any{"code": code, "name": "Orders", "version": version, "protocol": 1, "api_base": "https://o.test",
			"entry":  "/apps/" + code + "/" + version + "/index.js",
			"styles": []string{"/apps/" + code + "/" + version + "/index.css"},
			"pages":  []map[string]any{{"path": "list", "title": "List", "perm": "order:view", "menu": true}}}
		for _, m := range mod {
			m(body)
		}
		return e.pubCall("POST", "/v1/apps/register", body, bearerHdr(tok)...)
	}
	set := func(k string, v any) func(map[string]any) { return func(m map[string]any) { m[k] = v } }

	expect(t, reg(pub, "orders", "1", set("protocol", 2)), 400, "unsupported_protocol")
	expect(t, reg(pub, "orders", "1", set("entry", "/apps/other/1/index.js")), 400, "bad_request")
	expect(t, reg(pub, "orders", "1", set("entry", "/apps/orders/1/../2/index.js")), 400, "bad_request")
	expect(t, reg(pub, "orders", "1", set("styles", []string{"https://cdn.test/x.css"})), 400, "bad_request")
	for _, bad := range []string{"/apps/orders/1/", "/apps/orders/1/a b.js", "/apps/orders/1/x.js?v=1", "/apps/orders/1/x.js#h",
		"/apps/orders/1/a//b.js", "/apps/orders/1/./a.js", "/apps/orders/1/%2e%2e/a.js", "/apps/orders/1/<x>.js", "/apps/orders/1/a\\b.js"} {
		expect(t, reg(pub, "orders", "1", set("entry", bad)), 400, "bad_request")
		expect(t, reg(pub, "orders", "1", set("styles", []string{bad})), 400, "bad_request")
	}
	expect(t, reg(pub, "orders", "bad version!"), 400, "bad_request")
	expect(t, reg(pub, "assets", "1"), 400, "invalid_app_code")
	expect(t, reg(pub, "orders", "1", set("pages", []map[string]any{{"path": "x"}})), 400, "bad_request")
	expect(t, reg("", "orders", "1"), 401, "unauthenticated")

	// JWT + apps:publish creates the app if missing.
	r := reg(pub, "orders", "1")
	expect(t, r, 200, "")
	if app := r.body["app"].(map[string]any); app["version"] != "1" || app["published_by"] != "pub" || fmt.Sprint(r.body["pruned"]) != "[]" {
		t.Fatal(r.raw)
	}
	expect(t, reg(pub, "orders", "1"), 409, "conflict")

	// Publish keys: only for their own app; cannot create apps.
	key := e.key("orders", "publish")
	otherKey := e.key("billing", "publish")
	expect(t, reg(key, "orders", "2"), 200, "")
	expect(t, reg(otherKey, "orders", "3"), 403, "forbidden")
	expect(t, reg(otherKey, "newapp", "1"), 403, "forbidden")
	expect(t, reg("agp_unknown", "orders", "3"), 401, "unauthenticated")
	expect(t, reg(e.key("orders", "service"), "orders", "3"), 401, "unauthenticated") // service key is not a JWT

	// Retention: keep newest 3 (+ current).
	expect(t, reg(key, "orders", "3"), 200, "")
	r = reg(key, "orders", "4")
	if fmt.Sprint(r.body["pruned"]) != "[1]" {
		t.Fatal("pruned:", r.raw)
	}
	r = e.pubCall("GET", "/v1/admin/apps/orders/versions", nil, bearerHdr(root)...)
	items := r.body["items"].([]any)
	if len(items) != 3 || items[0].(map[string]any)["version"] != "4" || items[0].(map[string]any)["current"] != true || items[1].(map[string]any)["current"] != false {
		t.Fatal(r.raw)
	}
	expect(t, e.pubCall("GET", "/v1/admin/apps/nope/versions", nil, bearerHdr(root)...), 404, "not_found")
	// Publish keys may list their own app's versions only; publish-only JWT lacks apps:read.
	if r := e.pubCall("GET", "/v1/admin/apps/orders/versions", nil, bearerHdr(key)...); r.code != 200 || len(r.body["items"].([]any)) != 3 {
		t.Fatal(r.raw)
	}
	expect(t, e.pubCall("GET", "/v1/admin/apps/orders/versions", nil, bearerHdr(otherKey)...), 403, "forbidden")
	expect(t, e.pubCall("GET", "/v1/admin/apps/orders/versions", nil, bearerHdr(pub)...), 403, "forbidden")
	expect(t, e.pubCall("GET", "/v1/admin/apps/orders/versions", nil), 401, "unauthenticated")

	// Rollback.
	rb := func(tok, code, version string) resp {
		return e.pubCall("POST", "/v1/apps/rollback", map[string]string{"code": code, "version": version}, bearerHdr(tok)...)
	}
	expect(t, rb(key, "orders", "1"), 404, "not_found") // pruned
	expect(t, rb(otherKey, "orders", "2"), 403, "forbidden")
	r = rb(key, "orders", "2")
	if r.code != 200 || r.body["version"] != "2" || r.body["entry"] != "/apps/orders/2/index.js" {
		t.Fatal(r.raw)
	}
	// After a rollback, a new publish keeps newest 3 versions; current (2) becomes 5.
	r = reg(pub, "orders", "5")
	if fmt.Sprint(r.body["pruned"]) != "[2]" {
		t.Fatal("pruned after rollback:", r.raw)
	}

	// GET /v1/apps: enabled + published + has a permission of the app; super sees all.
	e.exec("insert into apps(code, name, version, entry, protocol) values ('billing2', 'B', '1', '/apps/billing2/1/i.js', 1)")
	r = e.pubCall("GET", "/v1/apps", nil, bearerHdr(pub)...)
	if items := r.body["items"].([]any); len(items) != 1 || items[0].(map[string]any)["code"] != "orders" || items[0].(map[string]any)["enabled"] != nil {
		t.Fatal(r.raw)
	}
	r = e.pubCall("GET", "/v1/apps", nil, bearerHdr(root)...)
	if len(r.body["items"].([]any)) != 2 { // billing (key-created) is unpublished
		t.Fatal(r.raw)
	}
	e.exec("update apps set enabled = false where code = 'orders'")
	if r := e.pubCall("GET", "/v1/apps", nil, bearerHdr(pub)...); len(r.body["items"].([]any)) != 0 {
		t.Fatal(r.raw)
	}
	m := e.call(e.int, "GET", "/metrics", nil).raw
	if !strings.Contains(m, `admingate_publish_total{app="orders",action="publish"} 5`) || !strings.Contains(m, `action="rollback"} 1`) {
		t.Fatal(m)
	}
}

// TestDelegation covers the §2 rules for non-super admins.
func TestDelegation(t *testing.T) {
	e := newEnv(t)
	e.admin("root", true)
	mgrPerms := []string{"admingate/admins:read", "admingate/admins:write", "admingate/sessions:write",
		"admingate/roles:read", "admingate/roles:write", "admingate/apps:read"}
	mgrID := e.admin("mgr", false, mgrPerms...)
	weakID := e.admin("weak", false, "admingate/apps:read")                             // ⊆ mgr
	strongID := e.admin("strong", false, "admingate/apps:read", "admingate/keys:write") // ⊄ mgr
	root, _ := e.login("root")
	mgr, _ := e.login("mgr")
	call := func(tok, method, path string, body any) resp { return e.pubCall(method, path, body, bearerHdr(tok)...) }
	role := func(tok, name string, perms ...string) resp {
		return call(tok, "POST", "/v1/admin/roles", map[string]any{"name": name, "permissions": perms})
	}
	id := func(r resp) int64 { return int64(r.body["id"].(float64)) }

	// Roles: create/update only with permissions the actor holds.
	expect(t, role(mgr, "too-strong", "admingate/keys:write"), 403, "forbidden")
	small := id(role(mgr, "small", "admingate/apps:read"))
	expect(t, call(mgr, "PATCH", fmt.Sprintf("/v1/admin/roles/%d", small), map[string]any{"permissions": []string{"admingate/apps:publish"}}), 403, "forbidden")
	big := id(role(root, "big", "admingate/keys:write"))
	expect(t, call(mgr, "PATCH", fmt.Sprintf("/v1/admin/roles/%d", big), map[string]any{"permissions": []string{}}), 403, "forbidden") // existing set ⊄ actor
	expect(t, call(mgr, "PATCH", fmt.Sprintf("/v1/admin/roles/%d", small), map[string]any{"description": "ok"}), 200, "")

	// Assigning roles: only roles whose permissions ⊆ actor's.
	newAdmin := func(roles ...int64) resp {
		return call(mgr, "POST", "/v1/admin/admins", map[string]any{"username": "n" + randToken(4), "password": "long-enough-pw", "role_ids": roles})
	}
	expect(t, newAdmin(big), 403, "forbidden")
	expect(t, newAdmin(small), 201, "")
	patch := func(target int64, body map[string]any) resp {
		return call(mgr, "PATCH", fmt.Sprintf("/v1/admin/admins/%d", target), body)
	}
	expect(t, patch(weakID, map[string]any{"role_ids": []int64{big}}), 403, "forbidden")
	expect(t, patch(weakID, map[string]any{"role_ids": []int64{small}}), 200, "")

	// Acting on admins: only those whose effective permissions ⊆ actor's.
	for _, body := range []map[string]any{{"name": "x"}, {"password": "another-password"}, {"enabled": false}} {
		expect(t, patch(strongID, body), 403, "forbidden")
	}
	expect(t, call(mgr, "DELETE", fmt.Sprintf("/v1/admin/admins/%d/sessions", strongID), nil), 403, "forbidden")
	expect(t, call(mgr, "DELETE", fmt.Sprintf("/v1/admin/admins/%d/sessions", weakID), nil), 204, "")
	expect(t, patch(weakID, map[string]any{"password": "another-password"}), 200, "")
	expect(t, patch(weakID, map[string]any{"enabled": false}), 200, "")

	// Never on yourself: role_ids, enabled, is_super, password (use /v1/auth/password).
	for _, body := range []map[string]any{{"role_ids": []int64{}}, {"enabled": false}, {"is_super": true}, {"password": "another-password"}} {
		expect(t, patch(mgrID, body), 403, "forbidden")
	}
	expect(t, patch(mgrID, map[string]any{"name": "Manager"}), 200, "")
	// Unchanged values are not changes (the portal form sends every field).
	var mgrRoles []int64
	e.s.db.QueryRow(context.Background(), "select array(select role_id from admin_roles where admin_id = $1)", mgrID).Scan(&mgrRoles)
	expect(t, patch(mgrID, map[string]any{"name": "Mgr", "role_ids": mgrRoles, "enabled": true, "is_super": false}), 200, "")
	expect(t, patch(weakID, map[string]any{"name": "Weak", "is_super": false}), 200, "")
	expect(t, patch(mgrID, map[string]any{"name": "Mgr", "role_ids": append(mgrRoles, small), "enabled": true}), 403, "forbidden")
	expect(t, patch(mgrID, map[string]any{"name": "Mgr", "role_ids": mgrRoles, "enabled": false}), 403, "forbidden")

	// Deleting a role follows the same rule as updating it.
	expect(t, call(mgr, "DELETE", fmt.Sprintf("/v1/admin/roles/%d", big), nil), 403, "forbidden")
	if r := call(root, "GET", "/v1/admin/roles", nil); !strings.Contains(r.raw, `"big"`) {
		t.Fatal("forbidden delete must not remove the role")
	}
	tmp := id(role(mgr, "tmp", "admingate/apps:read"))
	expect(t, call(mgr, "DELETE", fmt.Sprintf("/v1/admin/roles/%d", tmp), nil), 204, "")

	// Super admins are unrestricted.
	expect(t, call(root, "PATCH", fmt.Sprintf("/v1/admin/admins/%d", strongID), map[string]any{"role_ids": []int64{big}, "enabled": false}), 200, "")
	expect(t, call(root, "PATCH", fmt.Sprintf("/v1/admin/roles/%d", big), map[string]any{"permissions": []string{"admingate/apps:publish"}}), 200, "")
}
