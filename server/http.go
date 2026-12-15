package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type Server struct {
	cfg        *Config
	db         *pgxpool.Pool
	log        *slog.Logger
	m          *metrics
	tokens     *cache[*principal]     // sha256(access token) -> principal, tokenCacheTTL
	svcKeys    *cache[keyInfo]        // sha256(service key) -> key, 30 s
	routes     *cache[*http.ServeMux] // app code -> route table, 5 s
	limiter    *limiter
	argonSlots chan struct{} // caps concurrent argon2 hashes (64 MiB each)
	dummyHash  string        // burned for unknown usernames
}

func newServer(cfg *Config, db *pgxpool.Pool, log *slog.Logger) *Server {
	return &Server{cfg: cfg, db: db, log: log, m: newMetrics(),
		tokens: newCache[*principal](), svcKeys: newCache[keyInfo](), routes: newCache[*http.ServeMux](),
		limiter: &limiter{m: map[string]*window{}}, argonSlots: make(chan struct{}, 4), dummyHash: hashPassword(randToken(16))}
}

func (s *Server) publicHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /v1/auth/login", s.handleLogin)
	mux.HandleFunc("POST /v1/auth/refresh", s.handleRefresh)
	mux.HandleFunc("POST /v1/auth/logout", s.handleLogout)
	mux.HandleFunc("GET /v1/auth/profile", s.authed("", s.handleProfile))
	mux.HandleFunc("POST /v1/auth/password", s.authed("", s.handlePassword))
	mux.HandleFunc("GET /v1/apps", s.authed("", s.handleMyApps))
	mux.HandleFunc("POST /v1/apps/register", s.handleRegister)
	mux.HandleFunc("POST /v1/apps/rollback", s.handleRollback)
	mux.HandleFunc("GET /v1/admin/apps", s.authed("admingate/apps:read", s.handleListApps))
	mux.HandleFunc("POST /v1/admin/apps", s.authed("admingate/apps:write", s.handleCreateApp))
	mux.HandleFunc("PATCH /v1/admin/apps/{code}", s.authed("admingate/apps:write", s.handleUpdateApp))
	mux.HandleFunc("GET /v1/admin/apps/{code}/versions", s.handleVersions)
	mux.HandleFunc("GET /v1/admin/apps/{code}/keys", s.authed("admingate/apps:read", s.handleListKeys))
	mux.HandleFunc("POST /v1/admin/apps/{code}/keys", s.authed("admingate/keys:write", s.handleCreateKey))
	mux.HandleFunc("DELETE /v1/admin/apps/{code}/keys/{id}", s.authed("admingate/keys:write", s.handleRevokeKey))
	// Within one system, for its super admins (§2.1).
	mux.HandleFunc("GET /v1/admin/apps/{code}/roles", s.scoped(s.handleListRoles))
	mux.HandleFunc("POST /v1/admin/apps/{code}/roles", s.scoped(s.handleCreateRole))
	mux.HandleFunc("PATCH /v1/admin/apps/{code}/roles/{id}", s.scoped(s.handleUpdateRole))
	mux.HandleFunc("DELETE /v1/admin/apps/{code}/roles/{id}", s.scoped(s.handleDeleteRole))
	mux.HandleFunc("GET /v1/admin/apps/{code}/permissions", s.scoped(s.handleListPermissions))
	mux.HandleFunc("DELETE /v1/admin/apps/{code}/permissions", s.scoped(s.handleDeletePermission))
	mux.HandleFunc("GET /v1/admin/apps/{code}/members", s.scoped(s.handleListMembers))
	mux.HandleFunc("PUT /v1/admin/apps/{code}/members/{id}", s.scoped(s.handleUpdateMember))
	mux.HandleFunc("PUT /v1/admin/apps/{code}/super-admins/{id}", s.scoped(s.handleAppSuper))
	mux.HandleFunc("DELETE /v1/admin/apps/{code}/super-admins/{id}", s.scoped(s.handleAppSuper))
	mux.HandleFunc("GET /v1/admin/register-keys", s.authed("admingate/apps:read", s.handleListRegisterKeys))
	mux.HandleFunc("POST /v1/admin/register-keys", s.authed("admingate/keys:write", s.handleCreateRegisterKey))
	mux.HandleFunc("POST /v1/admin/register-keys/{id}/rotate", s.authed("admingate/keys:write", s.handleRotateRegisterKey))
	mux.HandleFunc("DELETE /v1/admin/register-keys/{id}", s.authed("admingate/keys:write", s.handleRevokeRegisterKey))
	mux.HandleFunc("GET /v1/admin/admins", s.authed("admingate/admins:read", s.handleListAdmins))
	mux.HandleFunc("POST /v1/admin/admins", s.authed("admingate/admins:write", s.handleCreateAdmin))
	mux.HandleFunc("PATCH /v1/admin/admins/{id}", s.authed("admingate/admins:write", s.handleUpdateAdmin))
	mux.HandleFunc("GET /v1/admin/admins/{id}/sessions", s.authed("admingate/admins:read", s.handleListSessions))
	mux.HandleFunc("DELETE /v1/admin/admins/{id}/sessions/{sid}", s.authed("admingate/sessions:write", s.handleRevokeSessions))
	mux.HandleFunc("DELETE /v1/admin/admins/{id}/sessions", s.authed("admingate/sessions:write", s.handleRevokeSessions))
	mux.HandleFunc("GET /v1/admin/roles", s.authed("admingate/roles:read", s.handleListRoles))
	mux.HandleFunc("POST /v1/admin/roles", s.authed("admingate/roles:write", s.handleCreateRole))
	mux.HandleFunc("PATCH /v1/admin/roles/{id}", s.authed("admingate/roles:write", s.handleUpdateRole))
	mux.HandleFunc("DELETE /v1/admin/roles/{id}", s.authed("admingate/roles:write", s.handleDeleteRole))
	mux.HandleFunc("GET /v1/admin/permissions", s.authed("admingate/roles:read", s.handleListPermissions))
	mux.HandleFunc("DELETE /v1/admin/permissions", s.authed("admingate/permissions:write", s.handleDeletePermission))
	mux.HandleFunc("GET /v1/admin/audit", s.authed("admingate/audit:read", s.handleAudit))
	mux.HandleFunc("/", notFound)
	return s.wrap("public", mux)
}

func (s *Server) internalHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/internal/v1/authz", s.handleAuthz)
	mux.HandleFunc("POST /internal/v1/introspect", s.handleIntrospect)
	mux.HandleFunc("PUT /internal/v1/apps/{code}/manifest", s.handleManifest)
	mux.HandleFunc("POST /internal/v1/apps/{code}/service-keys", s.handleIssueServiceKey)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok")) })
	mux.HandleFunc("GET /readyz", s.handleReady)
	mux.HandleFunc("GET /metrics", s.m.handler)
	mux.HandleFunc("/", notFound)
	return s.wrap("internal", mux)
}

func notFound(w http.ResponseWriter, _ *http.Request) { writeErr(w, 404, "not_found", "not found") }

type statusWriter struct {
	http.ResponseWriter
	code int
}

func (w *statusWriter) WriteHeader(code int) { w.code = code; w.ResponseWriter.WriteHeader(code) }

// wrap adds request id, JSON request log, request metrics and dev-login CORS.
func (s *Server) wrap(port string, h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rid := r.Header.Get("X-Request-Id")
		if rid == "" || len(rid) > 128 {
			rid = randToken(12)
		}
		w.Header().Set("X-Request-Id", rid)
		sw := &statusWriter{ResponseWriter: w, code: 200}
		next := h
		if origin := r.Header.Get("Origin"); port == "public" && s.cfg.DevOrigins[origin] {
			hd := w.Header()
			hd.Set("Access-Control-Allow-Origin", origin)
			hd.Set("Access-Control-Allow-Credentials", "true")
			hd.Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			hd.Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE")
			hd.Add("Vary", "Origin")
			if r.Method == http.MethodOptions {
				sw.WriteHeader(204)
				next = nil // preflight answered here
			}
		}
		if next != nil {
			next.ServeHTTP(sw, r)
		}
		s.m.inc("admingate_http_requests_total", "port", port, "code", strconv.Itoa(sw.code))
		s.log.Info("request", "request_id", rid, "port", port, "method", r.Method, "path", r.URL.Path,
			"status", sw.code, "duration_ms", float64(time.Since(start).Microseconds())/1000)
	})
}

// ---- JSON helpers ----

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, map[string]string{"error": code, "message": msg})
}

func badRequest(w http.ResponseWriter, msg string) { writeErr(w, 400, "bad_request", msg) }

func internalErr(w http.ResponseWriter, r *http.Request, s *Server, err error) {
	s.log.Error("internal error", "path", r.URL.Path, "err", err)
	writeErr(w, 500, "internal", "internal error")
}

// decode reads a JSON body (≤ 1 MiB); on failure it writes 400 and returns false.
func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(v); err != nil {
		badRequest(w, "invalid JSON body: "+err.Error())
		return false
	}
	return true
}

// decodeQuiet reads an optional JSON body; false if absent or invalid.
func decodeQuiet(r *http.Request, v any) bool {
	return json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(v) == nil
}

// apiError carries an HTTP status out of a transaction function.
type apiError struct {
	status    int
	code, msg string
}

func (e *apiError) Error() string { return e.msg }

func errf(status int, code, msg string) error { return &apiError{status, code, msg} }

// fail maps an error to the §6 error body: apiError as is, no rows → 404,
// unique violation → 409, foreign key violation → 400, else 500.
func (s *Server) fail(w http.ResponseWriter, r *http.Request, err error) {
	var ae *apiError
	switch {
	case errors.As(err, &ae):
		writeErr(w, ae.status, ae.code, ae.msg)
	case isNoRows(err):
		writeErr(w, 404, "not_found", "not found")
	case pgCode(err) == "23505":
		writeErr(w, 409, "conflict", "already exists")
	case pgCode(err) == "23503":
		badRequest(w, "references an unknown id")
	default:
		internalErr(w, r, s, err)
	}
}

// list writes {"items": rows} for a query whose columns match T's fields in order.
func list[T any](s *Server, w http.ResponseWriter, r *http.Request, sql string, args ...any) {
	items, err := collect[T](r.Context(), s.db, sql, args...)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, 200, map[string]any{"items": items})
}

func pathID(w http.ResponseWriter, r *http.Request, name string) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue(name), 10, 64)
	if err != nil {
		badRequest(w, "invalid "+name)
	}
	return id, err == nil
}

func (s *Server) clientIP(r *http.Request) string {
	// Behind a trusted proxy, the right-most hop is the one that proxy appended;
	// everything to its left is client-controlled.
	if xff := r.Header.Values("X-Forwarded-For"); s.cfg.TrustProxy && len(xff) > 0 {
		hops := strings.Split(xff[len(xff)-1], ",")
		if last := strings.TrimSpace(hops[len(hops)-1]); last != "" {
			return last
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func randBytes(n int) []byte {
	b := make([]byte, n)
	rand.Read(b)
	return b
}

func randToken(n int) string { return base64.RawURLEncoding.EncodeToString(randBytes(n)) }

func sha256hex(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

// ---- small TTL cache (bounded: cleared when it grows past 100k entries) ----

type cacheEntry[V any] struct {
	v   V
	exp time.Time
}

type cache[V any] struct {
	mu sync.RWMutex
	m  map[string]cacheEntry[V]
}

func newCache[V any]() *cache[V] { return &cache[V]{m: map[string]cacheEntry[V]{}} }

func (c *cache[V]) get(k string) (V, bool) {
	c.mu.RLock()
	e, ok := c.m[k]
	c.mu.RUnlock()
	if !ok || time.Now().After(e.exp) {
		var zero V
		return zero, false
	}
	return e.v, true
}

func (c *cache[V]) put(k string, v V, exp time.Time) {
	c.mu.Lock()
	if len(c.m) >= 100_000 {
		c.m = map[string]cacheEntry[V]{}
	}
	c.m[k] = cacheEntry[V]{v, exp}
	c.mu.Unlock()
}

func (c *cache[V]) del(k string) { c.mu.Lock(); delete(c.m, k); c.mu.Unlock() }

func (c *cache[V]) clear() { c.mu.Lock(); c.m = map[string]cacheEntry[V]{}; c.mu.Unlock() }

// ---- fixed-window rate limiter (per instance, per minute) ----

type window struct {
	start time.Time
	n     int
}

type limiter struct {
	mu sync.Mutex
	m  map[string]*window
}

func (l *limiter) allow(key string, limit int) bool {
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	w := l.m[key]
	if w == nil || now.Sub(w.start) >= time.Minute {
		if len(l.m) >= 100_000 {
			l.m = map[string]*window{}
		}
		w = &window{start: now}
		l.m[key] = w
	}
	w.n++
	return w.n <= limit
}
