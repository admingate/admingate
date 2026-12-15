package main

import (
	"fmt"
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

	// Portal-created systems get a default super admin: the caller, or whoever a top-level super admin names.
	expect(t, as(root, "POST", "/v1/admin/apps", map[string]any{"code": "orders", "name": "Orders", "owner_id": aliceID}), 201, "")
	expect(t, as(root, "POST", "/v1/admin/apps", map[string]any{"code": "billing", "name": "Billing"}), 201, "")
	expect(t, as(root, "POST", "/v1/admin/apps", map[string]any{"code": "nobody", "name": "x", "owner_id": 999}), 400, "bad_request")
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

	// Other systems, the top level and appointing super admins are out of reach, also through foreign ids.
	for _, c := range []struct{ method, path string }{
		{"GET", "/v1/admin/apps/billing/roles"}, {"GET", "/v1/admin/apps/billing/members"}, {"GET", "/v1/admin/apps/billing/permissions"},
		{"PUT", fmt.Sprintf("/v1/admin/apps/billing/members/%d", bobID)}, {"GET", "/v1/admin/apps/missing/roles"}, {"GET", "/v1/admin/apps/admingate/roles"},
		{"GET", "/v1/admin/roles"}, {"GET", "/v1/admin/admins"}, {"GET", "/v1/admin/apps"}, {"GET", "/v1/admin/audit"}, {"GET", "/v1/admin/registrations"},
		{"PATCH", "/v1/admin/apps/orders"}, {"GET", o + "/keys"}, {"POST", o + "/keys"}, {"GET", o + "/versions"}, {"POST", "/v1/admin/registrations/1/approve"},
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

// TestJoin: a backend asks to join with a key it made itself; nothing works until a top-level super admin approves.
func TestJoin(t *testing.T) {
	e := newEnv(t)
	aliceID := e.admin("alice", false, "admingate/apps:read", "admingate/apps:write", "admingate/keys:write")
	e.admin("root", true)
	root, _ := e.login("root")
	as := func(tok, method, path string, body any) resp { return e.pubCall(method, path, body, bearerHdr(tok)...) }
	push := func(key, app, query string, perms ...string) resp {
		return e.call(e.int, "PUT", "/internal/v1/apps/"+app+"/manifest"+query, decl(app, perms...), "X-Admingate-Service-Key", key)
	}
	const join, regs = "?register=1", "/v1/admin/registrations"
	newKey := func() string { return "ags_" + randToken(32) }
	pending := func() []any { return as(root, "GET", regs, nil).body["items"].([]any) }
	id := func(i int) string { return fmt.Sprint(regs, "/", pending()[i].(map[string]any)["id"]) }
	count := func(sql string) (n int) {
		if err := e.s.db.QueryRow(t.Context(), sql).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return
	}
	key := newKey()
	works := func(k string) int {
		return e.call(e.int, "POST", "/internal/v1/introspect", map[string]any{"token": "x"}, "X-Admingate-Service-Key", k).code
	}

	// A wrong key stays an error unless the caller asks to join; weak keys and bad declarations are refused.
	expect(t, push(key, "orders", "", "a:b"), 500, "invalid_service_key")
	for _, k := range []string{"", "ags_short", "agp_" + randToken(32), "x" + key} {
		expect(t, push(k, "orders", join, "a:b"), 500, "invalid_service_key")
	}
	expect(t, push(key, "login", join, "a:b"), 400, "invalid_app_code")
	expect(t, push(key, "admingate", join, "a:b"), 400, "invalid_app_code")
	expect(t, push(key, "orders", join, "BAD"), 400, "bad_request")
	if len(pending()) != 0 {
		t.Fatal("stored a refused request")
	}

	// Asking creates nothing; asking again updates the same request.
	expect(t, push(key, "orders", join, "a:b"), 202, "")
	expect(t, push(key, "orders", join, "a:b", "c:d"), 202, "")
	if r := as(root, "GET", regs, nil); len(r.body["items"].([]any)) != 1 || strings.Contains(r.raw, key) || !strings.Contains(r.raw, key[:12]) ||
		!strings.Contains(r.raw, `"permissions":["a:b","c:d"],"routes":["POST /orders/approve"],"public":[]`) || !strings.Contains(r.raw, `"app_exists":false`) {
		t.Fatal(r.raw)
	}
	if works(key) != 500 || count("select count(*) from apps where code <> 'admingate'")+count("select count(*) from app_keys") != 0 {
		t.Fatal("a pending request has effects")
	}
	expect(t, push(key, "billing", join, "a:b"), 500, "invalid_service_key") // one key, one app

	// Deciding takes a top-level super admin, whatever else someone may do.
	alice, _ := e.login("alice")
	expect(t, as(alice, "GET", regs, nil), 403, "forbidden")
	expect(t, as(alice, "POST", id(0)+"/approve", map[string]any{}), 403, "forbidden")
	expect(t, as(alice, "DELETE", id(0), nil), 403, "forbidden")

	// Approval: the app exists with its super admin, key and declaration, without another push.
	expect(t, as(root, "POST", id(0)+"/approve", map[string]any{"owner_id": 999}), 400, "bad_request")
	first := id(0)
	r := as(root, "POST", first+"/approve", map[string]any{"owner_id": aliceID})
	expect(t, r, 200, "")
	if r.body["code"] != "orders" || r.body["name"] != "The orders" || len(pending()) != 0 || works(key) != 200 ||
		count("select count(*) from permissions where app_code = 'orders' and not unused") != 2 || count("select count(*) from routes where app_code = 'orders'") != 1 {
		t.Fatal(r.raw)
	}
	e.s.tokens.clear()
	if r = as(alice, "GET", "/v1/auth/profile", nil); fmt.Sprint(r.body["super_apps"]) != "[map[code:orders name:The orders]]" {
		t.Fatal(r.raw)
	}
	expect(t, as(root, "POST", first+"/approve", map[string]any{}), 404, "not_found")
	expect(t, push(key, "orders", join, "a:b"), 200, "") // the same command from now on
	expect(t, push(key, "orders", "", "a:b"), 200, "")

	// A second backend for an existing app adds a key, not a super admin; rejecting leaves nothing behind.
	second := newKey()
	expect(t, push(second, "orders", join, "a:b"), 202, "")
	if pending()[0].(map[string]any)["app_exists"] != true {
		t.Fatal("must say that the app exists")
	}
	expect(t, as(root, "DELETE", id(0), nil), 204, "")
	if works(second) != 500 || len(pending()) != 0 {
		t.Fatal("rejected key works")
	}
	expect(t, push(second, "orders", join, "a:b"), 202, "")
	expect(t, as(root, "POST", id(0)+"/approve", map[string]any{}), 200, "")
	if works(second) != 200 || works(key) != 200 || count("select count(*) from app_admins where app_code = 'orders'") != 1 {
		t.Fatal("second key")
	}

	// A revoked key cannot come back by asking again.
	e.exec("update app_keys set revoked_at = now() where key_hash = $1", sha256hex(second))
	e.s.svcKeys.clear()
	expect(t, push(second, "orders", join, "a:b"), 500, "invalid_service_key")

	// Deciding twice at once: one wins.
	third := newKey()
	expect(t, push(third, "race", join, "a:b"), 202, "")
	url := id(0)
	var wg sync.WaitGroup
	codes := make([]int, 8)
	for i := range codes {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if i%2 == 0 {
				codes[i] = as(root, "POST", url+"/approve", map[string]any{}).code
			} else {
				codes[i] = push(third, "race", join, "a:b").code
			}
		}()
	}
	wg.Wait()
	approved := 0
	for i, c := range codes {
		if i%2 == 0 && c == 200 {
			approved++
		} else if c != 200 && c != 202 && c != 404 && !(i%2 == 1 && c == 500) {
			t.Fatal(codes)
		}
	}
	if approved != 1 || len(pending()) != 0 || works(third) != 200 {
		t.Fatal("not decided exactly once: ", codes)
	}

	// Callers without credentials cannot fill the database; known requests still update.
	e.exec("insert into registrations(app_code, name, key_hash, key_prefix, manifest, ip) select 'x'||i, 'x', 'h'||i, 'p', '{}', '' from generate_series(1, 99) i")
	last := newKey()
	expect(t, push(last, "last", join, "a:b"), 202, "")
	expect(t, push(newKey(), "over", join, "a:b"), 429, "rate_limited")
	expect(t, push(last, "last", join, "a:b"), 202, "")
	if r = as(root, "GET", "/v1/admin/audit?action=registration.approved", nil); len(r.body["items"].([]any)) != 3 {
		t.Fatal(r.raw)
	}
}
