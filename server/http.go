package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"html"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// The portal, built by `bun run build`.
//
//go:embed all:web
var web embed.FS

type Server struct {
	cfg        *Config
	db         *pgxpool.Pool
	log        *slog.Logger
	key        ed25519.PrivateKey
	kid        string
	sessions   *cache[*identity]
	registry   *cache[[]system] // one entry
	limiter    *limiter
	argonSlots chan struct{} // caps concurrent argon2 hashes (64 MiB each)
	dummyHash  string        // checked for unknown usernames
	proxy      *httputil.ReverseProxy
	client     *http.Client
	recheck    time.Duration // how often an open stream's session is checked again
}

func newServer(ctx context.Context, cfg *Config, db *pgxpool.Pool, log *slog.Logger) (*Server, error) {
	key, err := signingKey(ctx, db)
	if err != nil {
		return nil, err
	}
	s := &Server{cfg: cfg, db: db, log: log, key: key, kid: sha256hex(string(key.Public().(ed25519.PublicKey)))[:16],
		sessions: newCache[*identity](), registry: newCache[[]system](), limiter: &limiter{m: map[string]*window{}},
		argonSlots: make(chan struct{}, 4), dummyHash: hashPassword(randToken(16)), recheck: 15 * time.Second}
	transport := upstreamTransport()
	s.proxy = s.newProxy(transport)
	s.client = &http.Client{Transport: transport, Timeout: 5 * time.Second}
	return s, nil
}

func (s *Server) handler() http.Handler {
	mux := http.NewServeMux()
	// Everyone.
	mux.HandleFunc("POST /api/login", s.api(s.handleLogin))
	mux.HandleFunc("POST /api/logout", s.api(s.handleLogout))
	mux.HandleFunc("GET /api/jwks.json", s.handleKeys)
	// Whoever is signed in.
	mux.HandleFunc("GET /api/me", s.signedIn(s.handleMe))
	mux.HandleFunc("POST /api/password", s.signedIn(s.handlePassword))
	// The top level: systems and their admins.
	mux.HandleFunc("GET /api/systems", s.top(s.handleSystems))
	mux.HandleFunc("POST /api/systems", s.top(s.handleCreateSystem))
	mux.HandleFunc("PATCH /api/systems/{code}", s.top(s.handleUpdateSystem))
	mux.HandleFunc("DELETE /api/systems/{code}", s.top(s.handleDeleteSystem))
	mux.HandleFunc("POST /api/systems/{code}/check", s.top(s.handleCheck))
	mux.HandleFunc("GET /api/admins", s.top(s.handleAdmins))
	mux.HandleFunc("POST /api/admins", s.top(s.handleCreateAdmin))
	mux.HandleFunc("PATCH /api/admins/{id}", s.top(s.handleUpdateAdmin))
	mux.HandleFunc("DELETE /api/admins/{id}", s.top(s.handleDeleteAdmin))
	mux.HandleFunc("GET /api/audit", s.top(s.handleAudit))
	// The admins of one system: its users and roles.
	mux.HandleFunc("GET /api/systems/{code}/users", s.systemAdmin(s.handleUsers))
	mux.HandleFunc("POST /api/systems/{code}/users", s.systemAdmin(s.handleAddUser))
	mux.HandleFunc("PATCH /api/systems/{code}/users/{id}", s.systemAdmin(s.handleUpdateUser))
	mux.HandleFunc("DELETE /api/systems/{code}/users/{id}", s.systemAdmin(s.handleRemoveUser))
	mux.HandleFunc("GET /api/systems/{code}/perms", s.systemAdmin(s.handlePerms))
	mux.HandleFunc("GET /api/systems/{code}/roles", s.systemAdmin(s.handleRoles))
	mux.HandleFunc("POST /api/systems/{code}/roles", s.systemAdmin(s.handleSaveRole))
	mux.HandleFunc("PATCH /api/systems/{code}/roles/{id}", s.systemAdmin(s.handleSaveRole))
	mux.HandleFunc("DELETE /api/systems/{code}/roles/{id}", s.systemAdmin(s.handleDeleteRole))
	mux.HandleFunc("GET /api/systems/{code}/audit", s.systemAdmin(s.handleAudit))
	mux.HandleFunc("/api/", s.api(func(http.ResponseWriter, *http.Request) error { return errf(404, "not_found", "not found") }))
	// The systems themselves.
	mux.HandleFunc("/app/{code}/", s.handleWeb)
	mux.HandleFunc("/app/{code}/api/", s.handleAPI)

	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok")) })
	mux.HandleFunc("GET /readyz", s.handleReady)
	mux.Handle("/", s.portal())
	return s.wrap(mux)
}

func (s *Server) handleReady(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := s.db.Ping(ctx); err != nil {
		http.Error(w, "database unreachable", 503)
		return
	}
	w.Write([]byte("ok"))
}

// portal serves the built shell; every unknown path is one of its pages.
func (s *Server) portal() http.Handler {
	dist, _ := fs.Sub(web, "web/dist")
	index, err := fs.ReadFile(dist, "index.html")
	if err != nil {
		index = []byte("<!doctype html><title>AdminGate</title><p>The portal is not built into this server. Run: <code>bun install && bun run build</code>, then build the server again.")
	}
	page := []byte(strings.Replace(string(index), "<title>AdminGate</title>", "<title>"+html.EscapeString(s.cfg.Title)+"</title>", 1))
	files := http.FileServerFS(dist)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			h.Set("Allow", "GET, HEAD")
			w.WriteHeader(405)
			return
		}
		h.Set("X-Content-Type-Options", "nosniff")
		if name := strings.TrimPrefix(r.URL.Path, "/"); name != "" && name != "index.html" {
			if st, err := fs.Stat(dist, name); err == nil && !st.IsDir() {
				if strings.HasPrefix(name, "assets/") { // hashed names
					h.Set("Cache-Control", "public, max-age=31536000, immutable")
				}
				files.ServeHTTP(w, r)
				return
			}
			if strings.HasPrefix(name, "assets/") {
				http.NotFound(w, r)
				return
			}
		}
		h.Set("Content-Type", "text/html; charset=utf-8")
		h.Set("Cache-Control", "no-store")
		h.Set("Content-Security-Policy", "frame-ancestors 'self'")
		h.Set("Referrer-Policy", "same-origin")
		w.Write(page)
	})
}

type statusWriter struct {
	http.ResponseWriter
	code int
}

func (w *statusWriter) WriteHeader(code int) {
	if code >= 200 || code == 101 {
		w.code = code
	}
	w.ResponseWriter.WriteHeader(code)
}

// Unwrap lets http.ResponseController flush, hijack and set deadlines.
func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

type whoKey struct{}

// note tells the log of requests who this one is from.
func note(r *http.Request, p *identity) {
	if who, ok := r.Context().Value(whoKey{}).(*string); ok {
		*who = p.Username
	}
}

// wrap refuses cross-site requests and logs every request but the health checks.
func (s *Server) wrap(next http.Handler) http.Handler {
	csrf := http.NewCrossOriginProtection()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w, code: 200}
		who := ""
		r = r.WithContext(context.WithValue(r.Context(), whoKey{}, &who))
		check := r
		if r.Header.Get("Upgrade") != "" { // a WebSocket opens with a GET, but can change things
			check = r.Clone(r.Context())
			check.Method = http.MethodPost
		}
		if err := csrf.Check(check); err != nil {
			writeErr(sw, 403, "cross_site", "cross-site request refused")
		} else {
			next.ServeHTTP(sw, r)
		}
		if r.URL.Path != "/healthz" && r.URL.Path != "/readyz" {
			s.log.Info("request", "method", r.Method, "path", r.URL.Path, "status", sw.code,
				"duration_ms", float64(time.Since(start).Microseconds())/1000, "ip", s.clientIP(r), "user", who)
		}
	})
}

// ---- JSON ----

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, map[string]string{"error": code, "message": msg})
}

// decode reads a JSON body of at most 1 MiB.
func decode(w http.ResponseWriter, r *http.Request, v any) error {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(v); err != nil {
		return errf(400, "bad_request", "invalid JSON body: "+err.Error())
	}
	return nil
}

// apiError is an error the client is told about.
type apiError struct {
	status    int
	code, msg string
}

func (e *apiError) Error() string { return e.msg }

func errf(status int, code, msg string) error { return &apiError{status, code, msg} }

// fail maps an error to an answer: an apiError as it is, no rows to 404, a violated key to 409 or 400, else 500.
func (s *Server) fail(w http.ResponseWriter, r *http.Request, err error) {
	var ae *apiError
	switch {
	case errors.As(err, &ae):
		writeErr(w, ae.status, ae.code, ae.msg)
	case isNoRows(err):
		writeErr(w, 404, "not_found", "not found")
	case pgCode(err) == "23505":
		writeErr(w, 409, "taken", "already exists")
	case pgCode(err) == "23503":
		writeErr(w, 400, "bad_request", "refers to something that does not exist")
	default:
		s.log.Error("internal error", "path", r.URL.Path, "err", err)
		writeErr(w, 500, "internal", "internal error")
	}
}

func pathID(r *http.Request) (int64, error) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		return 0, errf(404, "not_found", "not found")
	}
	return id, nil
}

func (s *Server) clientIP(r *http.Request) string {
	// Behind a trusted proxy the right-most hop is the one it added; the client may have made up the others.
	if xff := r.Header.Values("X-Forwarded-For"); s.cfg.TrustProxy && len(xff) > 0 {
		hops := strings.Split(xff[len(xff)-1], ",")
		if last := strings.TrimSpace(hops[len(hops)-1]); last != "" {
			if ap, err := netip.ParseAddrPort(last); err == nil { // some load balancers add the port
				return ap.Addr().String()
			}
			return last
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// network is what attempts are counted by: with IPv6 everyone has a /64 to pick addresses from.
func network(ip string) string {
	if a, err := netip.ParseAddr(ip); err == nil && a.Is6() && !a.Is4In6() {
		p, _ := a.WithZone("").Prefix(64)
		return p.String()
	}
	return ip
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

// ---- a small cache, emptied on every change made through this copy ----

type cacheEntry[V any] struct {
	v   V
	exp time.Time
}

type cache[V any] struct {
	mu  sync.RWMutex
	m   map[string]cacheEntry[V]
	gen uint64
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

// generation is read before loading a value: put drops it if the cache was cleared meanwhile.
func (c *cache[V]) generation() uint64 {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.gen
}

func (c *cache[V]) put(k string, v V, ttl time.Duration, gen uint64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if gen != c.gen {
		return
	}
	if len(c.m) >= 100_000 {
		c.m = map[string]cacheEntry[V]{}
	}
	c.m[k] = cacheEntry[V]{v, time.Now().Add(ttl)}
}

func (c *cache[V]) clear() {
	c.mu.Lock()
	c.m = map[string]cacheEntry[V]{}
	c.gen++
	c.mu.Unlock()
}

// ---- attempts per minute, per copy ----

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
