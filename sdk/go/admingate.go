// Package admingate protects a Go HTTP backend with AdminGate.
//
// Two modes:
//
//   - Direct: wrap handlers with [Hub.Middleware]. Every request is checked against
//     AdminGate's authz endpoint (internal port) using the app's service key.
//   - Behind a gateway that already called authz (nginx auth_request, Traefik/Caddy
//     forward auth): wrap handlers with [FromHeaders].
//
// Either way the handler reads the caller with [FromContext] and checks extra
// permissions with [Can]. The SDK never fails open: if AdminGate cannot be reached
// or answers unexpectedly, the request is rejected with 503.
package admingate

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Config configures a [Hub].
type Config struct {
	// BaseURL of AdminGate's internal port, e.g. "http://admingate:8081".
	BaseURL string
	// AppCode is this backend's app code, e.g. "orders".
	AppCode string
	// ServiceKey is the app's service key ("ags_...").
	ServiceKey string
	// Timeout for each call to AdminGate. Default 2s.
	Timeout time.Duration
	// CacheTTL is how long an allow decision is reused. Default 10s. The server caches token
	// checks for 20 s, so a revocation (disable, kick, permission change) reaches this backend
	// within CacheTTL + 20 s; keep the sum ≤ 30 s to honour AdminGate's 30 s promise.
	CacheTTL time.Duration
	// HTTPClient is optional; default is a plain *http.Client.
	HTTPClient *http.Client
}

// Admin is the authenticated administrator of a request.
type Admin struct {
	ID       int64  `json:"id"`
	Username string `json:"username"` // empty when read by FromHeaders
	Name     string `json:"name"`
	IsSuper  bool   `json:"is_super"` // super admin of this app, or a top-level one
	// Permissions are SHORT codes of this app ("refund:approve"). Empty for super admins.
	Permissions []string `json:"permissions"`
}

// Hub talks to AdminGate's internal API. Create it with [New]; it is safe for concurrent use.
type Hub struct {
	cfg    Config
	client *http.Client

	mu    sync.Mutex
	cache map[string]cached
}

type cached struct {
	admin   *Admin // nil for public routes
	expires time.Time
}

// maxCache bounds the allow cache; it is cleared when full.
const maxCache = 10000

// ErrInactive is returned by [Hub.Introspect] when the token is not active.
var ErrInactive = errors.New("admingate: token is not active")

// New returns a Hub. Zero Timeout and CacheTTL get their defaults.
func New(cfg Config) *Hub {
	if cfg.Timeout <= 0 {
		cfg.Timeout = 2 * time.Second
	}
	if cfg.CacheTTL <= 0 {
		cfg.CacheTTL = 10 * time.Second
	}
	cfg.BaseURL = strings.TrimRight(cfg.BaseURL, "/")
	c := cfg.HTTPClient
	if c == nil {
		c = &http.Client{}
	}
	return &Hub{cfg: cfg, client: c, cache: map[string]cached{}}
}

type ctxKey struct{}

// WithAdmin returns a copy of ctx carrying a. Useful in tests of your handlers.
func WithAdmin(ctx context.Context, a *Admin) context.Context {
	return context.WithValue(ctx, ctxKey{}, a)
}

// FromContext returns the request's admin, or nil (public route, OPTIONS, or no AdminGate middleware).
func FromContext(ctx context.Context) *Admin {
	a, _ := ctx.Value(ctxKey{}).(*Admin)
	return a
}

// Can reports whether the request's admin holds perm, a SHORT code of this app
// ("refund:approve"). Super admins can do anything; no admin can do nothing.
func Can(ctx context.Context, perm string) bool {
	a := FromContext(ctx)
	return a != nil && (a.IsSuper || slices.Contains(a.Permissions, perm))
}

// Middleware asks AdminGate whether each request may reach next.
//
// Allowed → the admin is put into the context and next runs. 401/403 from AdminGate
// are passed to the client unchanged. Anything else (5xx, timeout, network error,
// malformed answer) → 503 {"error":"authz_unavailable"}; the request never reaches next.
// OPTIONS requests (CORS preflight) go straight to next. Allow decisions are cached
// for CacheTTL per token, method and escaped path; denials are never cached.
func (h *Hub) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			next.ServeHTTP(w, r)
			return
		}
		auth := r.Header.Get("Authorization")
		sum := sha256.Sum256([]byte(auth))
		// The key uses exactly the (escaped) path sent to the hub: keying on the decoded
		// r.URL.Path would let "/a/1%2Fb" (one segment) share a decision with "/a/1/b".
		key := hex.EncodeToString(sum[:]) + " " + r.Method + " " + r.URL.EscapedPath()

		h.mu.Lock()
		c, ok := h.cache[key]
		h.mu.Unlock()
		if ok && time.Now().Before(c.expires) {
			next.ServeHTTP(w, r.WithContext(WithAdmin(r.Context(), c.admin)))
			return
		}

		status, body, err := h.call(r.Context(), http.MethodGet,
			"/internal/v1/authz?app="+url.QueryEscape(h.cfg.AppCode), nil, func(q *http.Request) {
				q.Header.Set("X-Original-Method", r.Method)
				q.Header.Set("X-Original-URI", r.URL.RequestURI())
				if auth != "" {
					q.Header.Set("Authorization", auth)
				}
			})
		var res struct {
			Allow bool   `json:"allow"`
			Admin *Admin `json:"admin"`
		}
		switch {
		case err == nil && status == http.StatusOK && json.Unmarshal(body, &res) == nil && res.Allow:
			h.mu.Lock()
			if len(h.cache) >= maxCache {
				clear(h.cache)
			}
			h.cache[key] = cached{res.Admin, time.Now().Add(h.cfg.CacheTTL)}
			h.mu.Unlock()
			next.ServeHTTP(w, r.WithContext(WithAdmin(r.Context(), res.Admin)))
		case err == nil && (status == http.StatusUnauthorized || status == http.StatusForbidden):
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(status)
			w.Write(body)
		default:
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusServiceUnavailable)
			io.WriteString(w, `{"error":"authz_unavailable","message":"AdminGate authorization is unavailable"}`)
		}
	})
}

// Introspect validates an access token with AdminGate and returns its admin, with
// Permissions as SHORT codes of this app. It returns [ErrInactive] for an invalid,
// expired or revoked token, and another error when AdminGate cannot answer.
func (h *Hub) Introspect(ctx context.Context, token string) (*Admin, error) {
	req, _ := json.Marshal(map[string]string{"token": token})
	status, body, err := h.call(ctx, http.MethodPost, "/internal/v1/introspect", req, nil)
	if err != nil {
		return nil, err
	}
	if status != http.StatusOK {
		return nil, fmt.Errorf("admingate: introspect: HTTP %d: %s", status, bytes.TrimSpace(body))
	}
	var res struct {
		Active  bool  `json:"active"`
		AdminID int64 `json:"admin_id"`
		Admin
	}
	if err := json.Unmarshal(body, &res); err != nil {
		return nil, fmt.Errorf("admingate: introspect: %w", err)
	}
	if !res.Active {
		return nil, ErrInactive
	}
	res.Admin.ID = res.AdminID
	return &res.Admin, nil
}

func (h *Hub) call(ctx context.Context, method, path string, body []byte, edit func(*http.Request)) (int, []byte, error) {
	ctx, cancel := context.WithTimeout(ctx, h.cfg.Timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, h.cfg.BaseURL+path, bytes.NewReader(body))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("X-Admingate-Service-Key", h.cfg.ServiceKey)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if edit != nil {
		edit(req)
	}
	resp, err := h.client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	return resp.StatusCode, b, err
}

// FromHeaders puts the admin described by the X-Admingate-* headers into the context.
//
// Use it ONLY behind a gateway that calls AdminGate authz for every request and
// overwrites these headers (see examples/nginx). Exposed directly, any client could
// forge them. Requests without X-Admingate-Admin-Id (public routes, preflight) get no admin.
func FromHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if id, err := strconv.ParseInt(r.Header.Get("X-Admingate-Admin-Id"), 10, 64); err == nil {
			a := &Admin{ID: id, IsSuper: r.Header.Get("X-Admingate-Super") == "true"}
			a.Name, _ = url.QueryUnescape(r.Header.Get("X-Admingate-Admin-Name"))
			if p := r.Header.Get("X-Admingate-Permissions"); p != "" {
				a.Permissions = strings.Split(p, ",")
			}
			r = r.WithContext(WithAdmin(r.Context(), a))
		}
		next.ServeHTTP(w, r)
	})
}
