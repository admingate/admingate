package main

import (
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
)

func decl(app string, perms ...string) map[string]any {
	ps := []map[string]any{}
	for _, p := range perms {
		ps = append(ps, map[string]any{"code": p, "name": p})
	}
	return map[string]any{"version": 1, "app": app, "name": "The " + app, "permissions": ps,
		"routes": []map[string]any{{"match": "POST /" + app + "/approve", "perm": perms[0]}}}
}

// TestAppScope: a system's super admin governs its own roles and grants, and nothing else.
func TestAppScope(t *testing.T) {
	e := newEnv(t)
	rootID, aliceID, bobID := e.admin("root", true), e.admin("alice", false), e.admin("bob", false)
	root, _ := e.login("root")
	as := func(tok, method, path string, body any) resp { return e.pubCall(method, path, body, bearerHdr(tok)...) }
	fresh := func(user string) string { e.s.tokens.clear(); tok, _ := e.login(user); return tok }

	// A new system gets an account of its own as super admin; the top level may appoint others.
	expect(t, as(root, "POST", "/v1/admin/apps", map[string]any{"code": "orders", "name": "Orders"}), 201, "")
	expect(t, as(root, "PUT", fmt.Sprintf("/v1/admin/apps/orders/super-admins/%d", aliceID), nil), 200, "")
	expect(t, as(root, "POST", "/v1/admin/apps", map[string]any{"code": "billing", "name": "Billing"}), 201, "")
	expect(t, as(root, "POST", "/v1/admin/apps", map[string]any{"code": "orders", "name": "again"}), 409, "conflict")
	e.exec(`insert into permissions(code, app_code, name, type) values ('orders/refund:approve','orders','x','api'),
		('orders/order:view','orders','x','api'), ('billing/invoice:view','billing','x','api')`)

	alice := fresh("alice")
	prof := as(alice, "GET", "/v1/auth/profile", nil)
	if fmt.Sprint(prof.body["super_apps"]) != "[map[code:orders name:Orders]]" || prof.body["is_super"] != false {
		t.Fatalf("profile: %s", prof.raw)
	}

	// Own system: full control. Role permissions stay inside the system.
	o := "/v1/admin/apps/orders"
	r := as(alice, "POST", o+"/roles", map[string]any{"name": "Clerk", "permissions": []string{"orders/refund:approve"}})
	expect(t, r, 201, "")
	clerk := int64(r.body["id"].(float64))
	if r.body["app_code"] != "orders" {
		t.Fatal(r.raw)
	}
	for _, perm := range []string{"billing/invoice:view", "admingate/apps:write"} {
		expect(t, as(alice, "POST", o+"/roles", map[string]any{"name": "Evil", "permissions": []string{perm}}), 400, "bad_request")
		expect(t, as(alice, "PATCH", fmt.Sprintf("%s/roles/%d", o, clerk), map[string]any{"permissions": []string{perm}}), 400, "bad_request")
	}
	// The same role name may exist in another system and at the top level.
	r = as(root, "POST", "/v1/admin/apps/billing/roles", map[string]any{"name": "Clerk", "permissions": []string{"billing/invoice:view"}})
	expect(t, r, 201, "")
	billingClerk := int64(r.body["id"].(float64))
	r = as(root, "POST", "/v1/admin/roles", map[string]any{"name": "Clerk", "permissions": []string{"orders/order:view"}})
	expect(t, r, 201, "")
	topClerk := int64(r.body["id"].(float64))
	expect(t, as(alice, "POST", o+"/roles", map[string]any{"name": "Clerk"}), 409, "conflict")
	// The top level lists every role, its own first; a system only its own.
	owners := func(r resp) (out []any) {
		for _, x := range r.body["items"].([]any) {
			out = append(out, x.(map[string]any)["app_code"])
		}
		return out
	}
	if got := owners(as(root, "GET", "/v1/admin/roles", nil)); fmt.Sprint(got) != "[ billing orders]" {
		t.Fatal(got)
	}
	if got := owners(as(alice, "GET", o+"/roles", nil)); fmt.Sprint(got) != "[orders]" {
		t.Fatal(got)
	}

	// Other systems, the top level and appointing super admins are out of reach, also through foreign ids.
	for _, c := range []struct{ method, path string }{
		{"GET", "/v1/admin/apps/billing/roles"}, {"GET", "/v1/admin/apps/billing/members"}, {"GET", "/v1/admin/apps/billing/permissions"},
		{"PUT", fmt.Sprintf("/v1/admin/apps/billing/members/%d", bobID)}, {"GET", "/v1/admin/apps/missing/roles"}, {"GET", "/v1/admin/apps/admingate/roles"},
		{"GET", "/v1/admin/roles"}, {"GET", "/v1/admin/admins"}, {"GET", "/v1/admin/apps"}, {"GET", "/v1/admin/audit"},
		{"PATCH", "/v1/admin/apps/orders"}, {"GET", o + "/keys"}, {"POST", o + "/keys"}, {"GET", o + "/versions"},
		{"PUT", fmt.Sprintf("%s/super-admins/%d", o, bobID)}, {"DELETE", fmt.Sprintf("%s/super-admins/%d", o, aliceID)},
	} {
		expect(t, as(alice, c.method, c.path, map[string]any{"role_ids": []int64{}, "name": "x", "kind": "publish"}), 403, "forbidden")
	}
	for _, id := range []int64{billingClerk, topClerk} {
		expect(t, as(alice, "PATCH", fmt.Sprintf("%s/roles/%d", o, id), map[string]any{"name": "x"}), 404, "not_found")
		expect(t, as(alice, "DELETE", fmt.Sprintf("%s/roles/%d", o, id), nil), 404, "not_found")
		expect(t, as(alice, "PUT", fmt.Sprintf("%s/members/%d", o, bobID), map[string]any{"role_ids": []int64{id}}), 400, "bad_request")
	}
	expect(t, as(alice, "POST", "/v1/apps/register", map[string]any{"code": "orders", "name": "x", "version": "1", "protocol": 1, "entry": "/apps/orders/1/a.js"}), 403, "forbidden")

	// Granting touches only this system's roles; the top-level form only top-level ones.
	expect(t, as(root, "PATCH", fmt.Sprintf("/v1/admin/admins/%d", bobID), map[string]any{"role_ids": []int64{topClerk}}), 200, "")
	expect(t, as(root, "PUT", fmt.Sprintf("/v1/admin/apps/billing/members/%d", bobID), map[string]any{"role_ids": []int64{billingClerk}}), 200, "")
	r = as(alice, "PUT", fmt.Sprintf("%s/members/%d", o, bobID), map[string]any{"role_ids": []int64{clerk}})
	expect(t, r, 200, "")
	if fmt.Sprint(r.body["role_ids"]) != fmt.Sprintf("[%v]", clerk) || r.body["via_top"] != true || r.body["is_app_super"] != false {
		t.Fatal(r.raw)
	}
	expect(t, as(root, "PATCH", fmt.Sprintf("/v1/admin/admins/%d", bobID), map[string]any{"role_ids": []int64{clerk}}), 400, "bad_request")
	r = as(root, "PATCH", fmt.Sprintf("/v1/admin/admins/%d", bobID), map[string]any{"role_ids": []int64{}})
	if fmt.Sprint(r.body["app_roles"]) != "[billing/Clerk orders/Clerk]" {
		t.Fatalf("top-level edit dropped system roles: %s", r.raw)
	}
	expect(t, as(alice, "PUT", fmt.Sprintf("%s/members/%d", o, bobID), map[string]any{}), 400, "bad_request")
	expect(t, as(alice, "PUT", o+"/members/999", map[string]any{"role_ids": []int64{}}), 404, "not_found")

	// Backends see alice as super in orders (also for codes declared later), not in billing.
	e.exec("insert into routes(app_code, idx, method, path, perm) values ('orders',0,'POST','/new','orders/just:added'), ('billing',0,'GET','/i','billing/invoice:view')")
	keyO, keyB := e.serviceKey("orders"), e.serviceKey("billing")
	authz := func(app, key, method, uri, tok string) resp {
		return e.call(e.int, "GET", "/internal/v1/authz?app="+app, nil, "X-Admingate-Service-Key", key, "X-Original-Method", method, "X-Original-URI", uri, "Authorization", "Bearer "+tok)
	}
	r = authz("orders", keyO, "POST", "/new", alice)
	expect(t, r, 200, "")
	if r.header.Get("X-Admingate-Super") != "true" {
		t.Fatal(r.header)
	}
	expect(t, authz("billing", keyB, "GET", "/i", alice), 403, "forbidden")
	for key, want := range map[string]bool{keyO: true, keyB: false} {
		r = e.call(e.int, "POST", "/internal/v1/introspect", map[string]any{"token": alice}, "X-Admingate-Service-Key", key)
		if r.body["is_super"] != want {
			t.Fatal(r.raw)
		}
	}

	// An account manager must not take over a system's super admin by resetting the password.
	e.admin("mgr", false, "admingate/admins:read", "admingate/admins:write", "admingate/sessions:write")
	mgr := fresh("mgr")
	expect(t, as(mgr, "PATCH", fmt.Sprintf("/v1/admin/admins/%d", aliceID), map[string]any{"password": "taken-over-123"}), 403, "forbidden")
	expect(t, as(mgr, "DELETE", fmt.Sprintf("/v1/admin/admins/%d/sessions", aliceID), nil), 403, "forbidden")

	// Roles granted by a system never keep an account manager from shutting the account, but still protect it from takeover.
	bobURL := fmt.Sprintf("/v1/admin/admins/%d", bobID)
	expect(t, as(mgr, "PATCH", bobURL, map[string]any{"password": "taken-over-123"}), 403, "forbidden")
	expect(t, as(mgr, "PATCH", bobURL, map[string]any{"enabled": false, "password": "taken-over-123"}), 403, "forbidden")
	expect(t, as(mgr, "DELETE", bobURL+"/sessions", nil), 204, "")
	expect(t, as(mgr, "PATCH", bobURL, map[string]any{"enabled": false, "name": "Name bob"}), 200, "")
	expect(t, as(mgr, "PATCH", bobURL, map[string]any{"enabled": true}), 403, "forbidden")
	expect(t, as(root, "PATCH", bobURL, map[string]any{"enabled": true}), 200, "")

	// A system cleans up its own roles only: a permission a top-level role still grants stays.
	e.exec("update permissions set unused = true where app_code = 'orders'")
	expect(t, as(alice, "DELETE", o+"/permissions?code=orders/order:view", nil), 409, "permission_in_use")
	expect(t, as(alice, "DELETE", o+"/permissions?code=orders/refund:approve", nil), 204, "")
	if r = as(root, "GET", "/v1/admin/audit?action=permission.deleted", nil); !strings.Contains(r.raw, "orders/Clerk") {
		t.Fatal(r.raw)
	}

	// Only a top-level super admin appoints and removes; removal takes effect, and it is audited.
	expect(t, as(root, "PUT", fmt.Sprintf("%s/super-admins/%d", o, bobID), nil), 200, "")
	expect(t, as(root, "PUT", fmt.Sprintf("%s/super-admins/%d", o, bobID), nil), 200, "") // idempotent
	expect(t, as(root, "PUT", o+"/super-admins/999", nil), 404, "not_found")
	expect(t, as(fresh("bob"), "GET", o+"/roles", nil), 200, "")
	expect(t, as(alice, "GET", o+"/roles", nil), 200, "") // cached from here on
	expect(t, as(root, "DELETE", fmt.Sprintf("%s/super-admins/%d", o, aliceID), nil), 200, "")
	expect(t, as(alice, "PUT", fmt.Sprintf("%s/members/%d", o, aliceID), map[string]any{"role_ids": []int64{clerk}}), 403, "forbidden") // no last change
	expect(t, as(fresh("alice"), "GET", o+"/roles", nil), 403, "forbidden")
	if r = as(root, "GET", "/v1/admin/audit?action=app.super_revoked", nil); len(r.body["items"].([]any)) != 1 {
		t.Fatal(r.raw)
	}
	_ = rootID
}

// serviceKey inserts a service key for app and returns it.
func (e *env) serviceKey(app string) string {
	k := "ags_test-" + app
	e.exec("insert into app_keys(app_code, kind, name, key_hash, key_prefix, created_by) values ($1,'service','t',$2,'ags_test','t')", app, sha256hex(k))
	return k
}

// TestRegister: the first push of a backend creates the system, its key and its super admin's account.
func TestRegister(t *testing.T) {
	e := newEnv(t)
	e.admin("root", true)
	root, _ := e.login("root")
	as := func(tok, method, path string, body any) resp { return e.pubCall(method, path, body, bearerHdr(tok)...) }
	const path = "/internal/v1/apps/%s/manifest%s"
	put := func(key, app string, body any) resp {
		return e.call(e.int, "PUT", fmt.Sprintf(path, app, "?register=1"), body, "X-Admingate-Service-Key", key)
	}
	push := func(key, app string, perms ...string) resp { return put(key, app, decl(app, perms...)) }
	newKey := func() string { return "ags_" + randToken(32) }
	count := func(sql string) (n int) {
		if err := e.s.db.QueryRow(t.Context(), sql).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return
	}
	works := func(k string) int {
		return e.call(e.int, "POST", "/internal/v1/introspect", map[string]any{"token": "x"}, "X-Admingate-Service-Key", k).code
	}
	key := newKey()

	// Refused without any effect: no register=1 (a mistyped key must fail), weak keys, bad names and declarations.
	expect(t, e.call(e.int, "PUT", fmt.Sprintf(path, "orders", ""), decl("orders", "a:b"), "X-Admingate-Service-Key", key), 500, "invalid_service_key")
	for _, k := range []string{"", "ags_short", "agp_" + randToken(32), "x" + key} {
		expect(t, push(k, "orders", "a:b"), 500, "invalid_service_key")
	}
	expect(t, push(key, "login", "a:b"), 400, "invalid_app_code")
	expect(t, push(key, "admingate", "a:b"), 400, "invalid_app_code")
	expect(t, push(key, "orders", "BAD"), 400, "bad_request")
	for k, v := range map[string]string{"name": "a\x00b", "Name": strings.Repeat("x", 201), "filler": strings.Repeat("x", 128<<10)} {
		m := decl("orders", "a:b")
		delete(m, "name")
		m[k] = v
		expect(t, put(key, "orders", m), 400, "bad_request")
	}
	if count("select count(*) from apps where code <> 'admingate'")+count("select count(*) from app_keys")+count("select count(*) from admins") != 1 {
		t.Fatal("a refused registration has effects")
	}

	// The first push does it all; later ones are ordinary pushes.
	r := push(key, "orders", "a:b", "c:d")
	expect(t, r, 200, "")
	if r.body["registered"] != true || r.body["super_admin"] != "orders-admin" || r.body["permissions"] != 2.0 || works(key) != 200 {
		t.Fatal(r.raw)
	}
	r = push(key, "orders", "a:b", "c:d")
	expect(t, r, 200, "")
	if r.body["registered"] != false || r.body["super_admin"] != "" || count("select count(*) from app_keys") != 1 {
		t.Fatal(r.raw)
	}

	// The account is unusable until the top level sets a password; then it governs its system only.
	expect(t, e.pubCall("POST", "/v1/auth/login", map[string]any{"username": "orders-admin", "password": "orders-admin"}, "Origin", portal), 401, "unauthenticated")
	var id int64
	if err := e.s.db.QueryRow(t.Context(), "select id from admins where username = 'orders-admin'").Scan(&id); err != nil {
		t.Fatal(err)
	}
	expect(t, as(root, "PATCH", fmt.Sprint("/v1/admin/admins/", id), map[string]any{"password": "password-orders-admin"}), 200, "")
	lead, _ := e.login("orders-admin")
	if r = as(lead, "GET", "/v1/auth/profile", nil); fmt.Sprint(r.body["super_apps"]) != "[map[code:orders name:The orders]]" || r.body["is_super"] != false {
		t.Fatal(r.raw)
	}
	expect(t, as(lead, "GET", "/v1/admin/apps/orders/members", nil), 200, "")
	expect(t, as(lead, "POST", "/v1/admin/admins", map[string]any{"username": "x", "password": "password-orders-admin"}), 403, "forbidden") // accounts come from the top level

	// No second key by registering, not even after the first is revoked; the key cannot register elsewhere either.
	other := newKey()
	expect(t, push(other, "orders", "evil:x"), 500, "invalid_service_key")
	expect(t, push(key, "billing", "a:b"), 500, "invalid_service_key")
	e.exec("update app_keys set revoked_at = now()")
	e.s.svcKeys.clear()
	expect(t, push(other, "orders", "evil:x"), 500, "invalid_service_key")
	expect(t, push(key, "orders", "evil:x"), 500, "invalid_service_key")
	expect(t, push(key, "billing", "a:b"), 500, "invalid_service_key")
	if count("select count(*) from permissions where code like '%evil%'")+count("select count(*) from apps where code = 'billing'") != 0 {
		t.Fatal("refused push has effects")
	}

	// A system created in the portal takes the key of its backend's first push. An existing account
	// that happens to have the default name does not become its super admin.
	e.admin("billing-admin", false)
	r = as(root, "POST", "/v1/admin/apps", map[string]any{"code": "billing", "name": "Billing"})
	expect(t, r, 201, "")
	if name := fmt.Sprint(r.body["super_admin"]); !strings.HasPrefix(name, "billing-admin-") {
		t.Fatal(r.raw)
	}
	r = push(other, "billing", "a:b")
	expect(t, r, 200, "")
	if r.body["super_admin"] != "" || works(other) != 200 || count("select count(*) from app_admins where app_code = 'billing'") != 1 ||
		count("select count(*) from app_admins m join admins a on a.id = m.admin_id where username = 'billing-admin'") != 0 {
		t.Fatal(r.raw)
	}

	// Two backends at once: one wins.
	codes := make([]int, 6)
	var wg sync.WaitGroup
	for i := range codes {
		wg.Add(1)
		go func() { defer wg.Done(); codes[i] = push(newKey(), "race", "a:b").code }()
	}
	wg.Wait()
	slices.Sort(codes)
	if fmt.Sprint(codes) != "[200 500 500 500 500 500]" || count("select count(*) from app_keys where app_code = 'race'") != 1 {
		t.Fatal(codes)
	}
	// Replicas deploying at once share one key: all succeed.
	same := newKey()
	for i := range codes {
		wg.Add(1)
		go func() { defer wg.Done(); codes[i] = push(same, "replicas", "a:b").code }()
	}
	wg.Wait()
	if fmt.Sprint(codes) != "[200 200 200 200 200 200]" || count("select count(*) from app_keys where app_code = 'replicas'") != 1 {
		t.Fatal(codes)
	}
	for range 30 {
		r = push(newKey(), "race", "a:b")
	}
	expect(t, r, 429, "rate_limited")
}
