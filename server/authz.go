package main

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

type keyInfo struct {
	ID        int64
	App, Name string
}

// serviceKey resolves an ags_ key. ok=false means missing/unknown/revoked. Both known and
// unknown keys are cached 30 s (unknown as ID 0), so bad keys don't hit the DB on every call.
func (s *Server) serviceKey(ctx context.Context, raw string) (k keyInfo, ok bool, err error) {
	if !strings.HasPrefix(raw, "ags_") {
		return k, false, nil
	}
	hash := sha256hex(raw)
	if k, ok := s.svcKeys.get(hash); ok {
		return k, k.ID != 0, nil
	}
	err = s.db.QueryRow(ctx, `update app_keys set last_used_at = now()
		where key_hash = $1 and kind = 'service' and revoked_at is null returning id, app_code, name`, hash).Scan(&k.ID, &k.App, &k.Name)
	if err != nil && !isNoRows(err) {
		return k, false, err
	}
	s.svcKeys.put(hash, k, time.Now().Add(30*time.Second))
	return k, k.ID != 0, nil
}

// ---- route tables: one ServeMux per app ----

// routePerm is the handler registered for a route; its value is the route's perm.
type routePerm string

func (routePerm) ServeHTTP(http.ResponseWriter, *http.Request) {}

type route struct{ Method, Path, Perm string } // Method "" = any

func (rt route) pattern() string { return strings.TrimSpace(rt.Method + " " + rt.Path) }

func tryHandle(m *http.ServeMux, rt route) (err error) {
	defer func() {
		if e := recover(); e != nil {
			err = fmt.Errorf("%v", e)
		}
	}()
	m.Handle(rt.pattern(), routePerm(rt.Perm))
	return nil
}

// buildMux registers routes; an invalid or conflicting pattern is reported by index.
func buildMux(routes []route) (*http.ServeMux, error) {
	mux := http.NewServeMux()
	for i, rt := range routes {
		err := tryHandle(mux, rt)
		if err == nil {
			continue
		}
		if tryHandle(http.NewServeMux(), rt) == nil { // valid alone, so it conflicts with an earlier one
			for j := range i {
				m := http.NewServeMux()
				tryHandle(m, routes[j])
				if tryHandle(m, rt) != nil {
					return nil, fmt.Errorf("routes[%d] %q conflicts with routes[%d] %q", i, rt.pattern(), j, routes[j].pattern())
				}
			}
		}
		return nil, fmt.Errorf("routes[%d] %q: %v", i, rt.pattern(), err)
	}
	return mux, nil
}

// routeTable returns the app's ServeMux, rebuilt from the DB at most every 5 s.
func (s *Server) routeTable(ctx context.Context, app string) (*http.ServeMux, error) {
	if m, ok := s.routes.get(app); ok {
		return m, nil
	}
	routes, err := collect[route](ctx, s.db, "select method, path, perm from routes where app_code = $1 order by idx", app)
	if err != nil {
		return nil, err
	}
	m, err := buildMux(routes)
	if err != nil {
		return nil, err
	}
	s.routes.put(app, m, time.Now().Add(5*time.Second))
	return m, nil
}

// matchRoute returns the perm of the route matching method+uri. Unknown routes and
// ambiguous paths do not match: encoded '/', '.', '\' (backends may decode them),
// ';' or '\', and unclean paths (dot segments, '//'; ServeMux would redirect).
func matchRoute(m *http.ServeMux, method, uri string) (string, bool) {
	u, err := url.ParseRequestURI(uri)
	if err != nil {
		return "", false
	}
	raw, p := strings.ToLower(u.EscapedPath()), u.Path
	clean := path.Clean(p)
	if strings.HasSuffix(p, "/") && clean != "/" {
		clean += "/"
	}
	if strings.Contains(raw, "%2f") || strings.Contains(raw, "%2e") || strings.Contains(raw, "%5c") ||
		strings.ContainsAny(p, ";\\") || clean != p {
		return "", false
	}
	h, _ := m.Handler(&http.Request{Method: method, URL: u})
	perm, ok := h.(routePerm)
	return string(perm), ok
}

// ---- authz (§6.3) ----

func firstNonEmpty(vs ...string) string {
	for _, v := range vs {
		if v != "" {
			return v
		}
	}
	return ""
}

func (s *Server) handleAuthz(w http.ResponseWriter, r *http.Request) {
	start, ctx := time.Now(), r.Context()
	app := r.URL.Query().Get("app")
	label, result := "", "error"
	if appCodeRe.MatchString(app) {
		label = app
	}
	defer func() {
		s.m.inc("admingate_authz_total", "app", label, "result", result)
		s.m.observeAuthz(time.Since(start))
	}()
	respond := func(status int, res string, body map[string]any) {
		result = res
		writeJSON(w, status, body)
	}
	deny := func(status int, code string) { respond(status, code, map[string]any{"allow": false, "error": code}) }

	key, ok, err := s.serviceKey(ctx, r.Header.Get("X-Admingate-Service-Key"))
	if err != nil {
		s.log.Error("authz service key", "err", err)
		respond(500, "error", map[string]any{"allow": false, "error": "internal"})
		return
	}
	if !ok || key.App != app {
		deny(500, "invalid_service_key")
		return
	}
	present := func(names ...string) bool {
		for _, n := range names {
			if _, ok := r.Header[http.CanonicalHeaderKey(n)]; ok {
				return true
			}
		}
		return false
	}
	method := firstNonEmpty(r.Header.Get("X-Original-Method"), r.Header.Get("X-Forwarded-Method"), r.Method)
	uri := firstNonEmpty(r.Header.Get("X-Original-URI"), r.Header.Get("X-Forwarded-Uri"), r.URL.Query().Get("uri"))
	// Traefik/Caddy set X-Forwarded-* but pass client headers through, so a client could
	// inject X-Original-*. Both families at once is ambiguous: refuse.
	if uri == "" || present("X-Original-Method", "X-Original-URI") && present("X-Forwarded-Method", "X-Forwarded-Uri") {
		respond(400, "error", map[string]any{"allow": false, "error": "bad_request"})
		return
	}
	if method == http.MethodOptions {
		respond(200, "allow", map[string]any{"allow": true})
		return
	}
	mux, err := s.routeTable(ctx, app)
	if err != nil {
		s.log.Error("authz route table", "app", app, "err", err)
		respond(500, "error", map[string]any{"allow": false, "error": "internal"})
		return
	}
	perm, ok := matchRoute(mux, method, uri)
	if !ok {
		deny(403, "route_not_declared")
		return
	}
	if perm == "public" {
		respond(200, "allow", map[string]any{"allow": true})
		return
	}
	p, err := s.authenticate(ctx, bearer(r), false)
	if err == errUnauthenticated {
		deny(401, "unauthenticated")
		return
	}
	if err != nil {
		s.log.Error("authz authenticate", "err", err)
		respond(500, "error", map[string]any{"allow": false, "error": "internal"})
		return
	}
	if !p.can(perm) {
		deny(403, "forbidden")
		return
	}
	short := p.shortPerms(app)
	h := w.Header()
	h.Set("X-Admingate-Admin-Id", strconv.FormatInt(p.ID, 10))
	h.Set("X-Admingate-Admin-Name", url.QueryEscape(p.Name))
	h.Set("X-Admingate-Permissions", strings.Join(short, ","))
	h.Set("X-Admingate-Super", strconv.FormatBool(p.superOf(app)))
	respond(200, "allow", map[string]any{"allow": true, "admin": map[string]any{
		"id": p.ID, "name": p.Name, "username": p.Username, "is_super": p.superOf(app), "permissions": short}})
}

func (s *Server) handleIntrospect(w http.ResponseWriter, r *http.Request) {
	key, ok, err := s.serviceKey(r.Context(), r.Header.Get("X-Admingate-Service-Key"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if !ok {
		writeErr(w, 500, "invalid_service_key", "invalid service key")
		return
	}
	var req struct{ Token string }
	if !decode(w, r, &req) {
		return
	}
	p, err := s.authenticate(r.Context(), req.Token, false)
	if err == errUnauthenticated {
		writeJSON(w, 200, map[string]any{"active": false})
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, 200, map[string]any{"active": true, "admin_id": p.ID, "username": p.Username, "name": p.Name,
		"is_super": p.superOf(key.App), "permissions": p.shortPerms(key.App)})
}

// ---- manifest push (§7) ----

type declPerm struct {
	Code, Name, Type string
	Sort             int32
}

type manifest struct {
	Version     int
	App         string
	Name        string // display name, used when the system registers
	Permissions []declPerm
	Routes      []struct{ Match, Perm string }
}

var routeMethods = map[string]string{"GET": "GET", "HEAD": "HEAD", "POST": "POST", "PUT": "PUT", "PATCH": "PATCH", "DELETE": "DELETE", "ANY": ""}

// parse validates the declaration, turns permission codes into full codes and returns the routes.
func (m *manifest) parse(app string) ([]route, error) {
	bad := func(f string, a ...any) error { return errf(400, "bad_request", fmt.Sprintf(f, a...)) }
	if m.Version != 1 {
		return nil, bad("version must be 1")
	}
	if m.App != app {
		return nil, bad("app %q does not match %q", m.App, app)
	}
	nul := func(s string) bool { return strings.ContainsRune(s, 0) } // PostgreSQL cannot store it
	if len(m.Name) > 200 || nul(m.Name) {
		return nil, bad("name is too long or contains a NUL character")
	}
	declared := map[string]bool{}
	for i := range m.Permissions {
		p := &m.Permissions[i]
		full := fullCode(app, p.Code)
		switch {
		case !strings.HasPrefix(full, app+"/") || !validFullCode(full):
			return nil, bad("permissions[%d]: invalid code %q", i, p.Code)
		case declared[full]:
			return nil, bad("permissions[%d]: duplicate code %q", i, p.Code)
		case p.Type != "" && p.Type != "api" && p.Type != "menu":
			return nil, bad("permissions[%d]: type must be api or menu", i)
		case nul(p.Name):
			return nil, bad("permissions[%d]: name contains a NUL character", i)
		}
		declared[full] = true
		p.Code, p.Name, p.Type = full, firstNonEmpty(p.Name, p.Code), firstNonEmpty(p.Type, "api")
	}
	routes := []route{}
	for i, rt := range m.Routes {
		method, path, _ := strings.Cut(strings.TrimSpace(rt.Match), " ")
		method, okMethod := routeMethods[method]
		path = strings.TrimSpace(path)
		perm := rt.Perm
		if perm != "public" {
			perm = fullCode(app, perm)
		}
		switch {
		case !okMethod || !strings.HasPrefix(path, "/") || nul(path):
			return nil, bad("routes[%d]: match %q must be \"<METHOD> /path\" with METHOD in GET HEAD POST PUT PATCH DELETE ANY", i, rt.Match)
		case perm != "public" && !declared[perm]:
			return nil, bad("routes[%d]: perm %q is not declared", i, rt.Perm)
		}
		routes = append(routes, route{method, path, perm})
	}
	if _, err := buildMux(routes); err != nil {
		return nil, bad("%v", err)
	}
	return routes, nil
}

// handleManifest takes a system's declaration. With ?register=1 a key nobody knows yet is not an
// error if the system has none: it registers the system (§2.2).
func (s *Server) handleManifest(w http.ResponseWriter, r *http.Request) {
	app, ctx := r.PathValue("code"), r.Context()
	raw := r.Header.Get("X-Admingate-Service-Key")
	key, ok, err := s.serviceKey(ctx, raw)
	if err == nil && !ok { // maybe created a moment ago: "unknown" is cached for 30 s
		s.svcKeys.del(sha256hex(raw))
		key, ok, err = s.serviceKey(ctx, raw)
	}
	isNew := !ok && r.URL.Query().Get("register") == "1" && newKeyRe.MatchString(raw)
	if err == nil && !isNew && (!ok || key.App != app) {
		err = errf(500, "invalid_service_key", "invalid service key")
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if isNew { // anyone on the internal network gets here: bound the work they can cause
		if !validAppCode(app) {
			writeErr(w, 400, "invalid_app_code", "invalid app code")
			return
		}
		if !s.limiter.allow("register:"+s.clientIP(r), 30) {
			writeErr(w, 429, "rate_limited", "too many registrations, try again in a minute")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 128<<10)
	}
	var m manifest
	if !decode(w, r, &m) {
		return
	}
	routes, err := m.parse(app)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	who := actor{"key", strconv.FormatInt(key.ID, 10), "key:" + key.Name, s.clientIP(r)}
	var unused []string
	var admin string
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) (err error) {
		if isNew {
			who = actor{"key", "", "registration", who.IP}
			if admin, err = s.register(ctx, tx, who, app, m.Name, raw); err != nil {
				return err
			}
		}
		unused, err = applyManifest(ctx, tx, who, app, m, routes)
		return err
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if isNew {
		s.svcKeys.del(sha256hex(raw))
	}
	s.routes.del(app)
	writeJSON(w, 200, map[string]any{"permissions": len(m.Permissions), "routes": len(routes), "unused": unused,
		"registered": isNew, "super_admin": admin})
}

// applyManifest makes a parsed declaration the system's current one and returns the permissions it no longer lists.
func applyManifest(ctx context.Context, tx pgx.Tx, who actor, app string, m manifest, routes []route) ([]string, error) {
	codes, unused, public := []string{}, []string{}, []string{}
	for _, rt := range routes {
		if rt.Perm == "public" {
			public = append(public, rt.pattern())
		}
	}
	for _, p := range m.Permissions {
		codes = append(codes, p.Code)
		if _, err := tx.Exec(ctx, `insert into permissions(code, app_code, name, type, sort) values ($1,$2,$3,$4,$5)
			on conflict (code) do update set name = excluded.name, type = excluded.type, sort = excluded.sort,
				unused = false, updated_at = now()`, p.Code, app, p.Name, p.Type, p.Sort); err != nil {
			return nil, err
		}
	}
	// Absent permissions are marked unused, never deleted (roles may still reference them).
	if err := tx.QueryRow(ctx, `with u as (update permissions set unused = true,
			updated_at = case when unused then updated_at else now() end
		where app_code = $1 and code <> all($2::text[]) returning code) select array(select code from u order by 1)`,
		app, codes).Scan(&unused); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, "delete from routes where app_code = $1", app); err != nil {
		return nil, err
	}
	for i, rt := range routes {
		if _, err := tx.Exec(ctx, "insert into routes(app_code, idx, method, path, perm) values ($1,$2,$3,$4,$5)",
			app, i, rt.Method, rt.Path, rt.Perm); err != nil {
			return nil, err
		}
	}
	return unused, audit(ctx, tx, who, "app.manifest_pushed", "app", app, nil, map[string]any{"permissions": codes, "routes": len(routes), "public": public, "unused": unused})
}

func (s *Server) handleReady(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), time.Second)
	defer cancel()
	if err := s.db.Ping(ctx); err != nil {
		http.Error(w, "not ready", 503)
		return
	}
	w.Write([]byte("ok"))
}
