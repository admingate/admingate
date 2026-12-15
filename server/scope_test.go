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
		{"GET", "/v1/admin/roles"}, {"GET", "/v1/admin/admins"}, {"GET", "/v1/admin/apps"}, {"GET", "/v1/admin/audit"}, {"GET", "/v1/admin/register-keys"},
		{"PATCH", "/v1/admin/apps/orders"}, {"GET", o + "/keys"}, {"POST", o + "/keys"}, {"GET", o + "/versions"}, {"POST", "/v1/admin/register-keys"},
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

// TestRegisterKeys: a registration key registers systems on first contact and only ever touches its own.
func TestRegisterKeys(t *testing.T) {
	e := newEnv(t)
	aliceID := e.admin("alice", false)
	e.admin("root", true)
	root, _ := e.login("root")
	as := func(method, path string, body any) resp { return e.pubCall(method, path, body, bearerHdr(root)...) }
	newKey := func(name string, owner any) (float64, string) {
		r := as("POST", "/v1/admin/register-keys", map[string]any{"name": name, "owner_id": owner})
		expect(t, r, 201, "")
		return r.body["id"].(float64), r.body["secret"].(string)
	}
	push := func(key, app string, perms ...string) resp {
		return e.call(e.int, "PUT", "/internal/v1/apps/"+app+"/manifest", decl(app, perms...), "X-Admingate-Service-Key", key)
	}
	publish := func(key, app, ver string) resp {
		return e.pubCall("POST", "/v1/apps/register", map[string]any{"code": app, "name": "UI " + app, "version": ver, "protocol": 1,
			"entry": "/apps/" + app + "/" + ver + "/a.js"}, bearerHdr(key)...)
	}
	expect(t, as("POST", "/v1/admin/register-keys", map[string]any{"name": " "}), 400, "bad_request")
	id, team := newKey("team", aliceID)
	_, other := newKey("other", nil)
	if strings.Contains(as("GET", "/v1/admin/register-keys", nil).raw, team) {
		t.Fatal("secret listed")
	}

	// First push creates the system; the key's owner is its default super admin.
	expect(t, push(team, "orders", "a:b"), 200, "")
	expect(t, push(team, "orders", "a:b", "c:d"), 200, "")
	alice, _ := e.login("alice")
	r := e.pubCall("GET", "/v1/auth/profile", nil, bearerHdr(alice)...)
	if fmt.Sprint(r.body["super_apps"]) != "[map[code:orders name:The orders]]" {
		t.Fatal(r.raw)
	}
	// So does a first publish; later publishes and rollbacks work, versions are readable.
	expect(t, publish(team, "shop", "1"), 200, "")
	expect(t, publish(team, "orders", "1"), 200, "")
	expect(t, publish(team, "orders", "2"), 200, "")
	expect(t, e.pubCall("POST", "/v1/apps/rollback", map[string]any{"code": "orders", "version": "1"}, bearerHdr(team)...), 200, "")
	expect(t, e.pubCall("GET", "/v1/admin/apps/orders/versions", nil, bearerHdr(team)...), 200, "")
	expect(t, e.pubCall("GET", "/v1/admin/apps/unknown/versions", nil, bearerHdr(team)...), 404, "not_found")

	// Nobody else's system: not another key's, not one created in the portal.
	expect(t, as("POST", "/v1/admin/apps", map[string]any{"code": "manual", "name": "Manual"}), 201, "")
	issue := func(key, app string) resp {
		return e.call(e.int, "POST", "/internal/v1/apps/"+app+"/service-keys", nil, "X-Admingate-Service-Key", key)
	}
	for _, c := range [][2]string{{other, "orders"}, {team, "manual"}} {
		expect(t, push(c[0], c[1], "x:y"), 403, "forbidden")
		expect(t, publish(c[0], c[1], "9"), 403, "forbidden")
		expect(t, issue(c[0], c[1]), 403, "forbidden")
		expect(t, e.pubCall("POST", "/v1/apps/rollback", map[string]any{"code": c[1], "version": "2"}, bearerHdr(c[0])...), 403, "forbidden")
		expect(t, e.pubCall("GET", "/v1/admin/apps/"+c[1]+"/versions", nil, bearerHdr(c[0])...), 403, "forbidden")
	}
	expect(t, push(team, "admingate", "x:y"), 400, "invalid_app_code")
	expect(t, push(team, "login", "x:y"), 400, "invalid_app_code")

	// It gets backends a service key, but is not one itself and never an access token.
	r = issue(team, "orders")
	expect(t, r, 201, "")
	svc := r.body["secret"].(string)
	expect(t, e.call(e.int, "POST", "/internal/v1/introspect", map[string]any{"token": alice}, "X-Admingate-Service-Key", svc), 200, "")
	expect(t, e.call(e.int, "POST", "/internal/v1/introspect", map[string]any{"token": alice}, "X-Admingate-Service-Key", team), 500, "invalid_service_key")
	expect(t, e.call(e.int, "GET", "/internal/v1/authz?app=orders&uri=/orders/approve", nil, "X-Admingate-Service-Key", team), 500, "")
	expect(t, e.pubCall("GET", "/v1/admin/admins", nil, bearerHdr(team)...), 401, "unauthenticated")
	expect(t, issue(svc, "orders"), 401, "unauthenticated")
	expect(t, issue(team, "unknown"), 404, "not_found")

	// Rotation keeps the systems and kills the old secret; revocation kills the key.
	r = as("POST", fmt.Sprintf("/v1/admin/register-keys/%v/rotate", id), nil)
	expect(t, r, 200, "")
	rotated := r.body["secret"].(string)
	if fmt.Sprint(r.body["apps"]) != "[orders shop]" {
		t.Fatal(r.raw)
	}
	expect(t, push(team, "orders", "a:b"), 401, "unauthenticated")
	expect(t, push(rotated, "orders", "a:b"), 200, "")
	expect(t, as("DELETE", fmt.Sprintf("/v1/admin/register-keys/%v", id), nil), 204, "")
	expect(t, push(rotated, "orders", "a:b"), 401, "unauthenticated")
	expect(t, publish(rotated, "orders", "3"), 401, "unauthenticated")
	expect(t, as("POST", fmt.Sprintf("/v1/admin/register-keys/%v/rotate", id), nil), 404, "not_found")
	expect(t, e.call(e.int, "POST", "/internal/v1/introspect", map[string]any{"token": alice}, "X-Admingate-Service-Key", svc), 200, "") // the backend keeps running

	// Two keys racing for the same new code: exactly one wins.
	_, rival := newKey("rival", nil)
	var wg sync.WaitGroup
	codes := make([]int, 8)
	for i := range codes {
		wg.Add(1)
		go func() { defer wg.Done(); codes[i] = push([]string{other, rival}[i%2], "race", "a:b").code }()
	}
	wg.Wait()
	won := map[int]int{}
	for i, c := range codes {
		if c == 200 {
			won[i%2]++
		} else if c != 403 {
			t.Fatal(codes)
		}
	}
	if len(won) != 1 {
		t.Fatal("both keys own the system: ", codes)
	}
}
