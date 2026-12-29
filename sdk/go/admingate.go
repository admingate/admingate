// Package admingate connects a Go backend to AdminGate.
//
//	gate := admingate.New("orders")
//	gate.Perm("order:view", "View orders")
//	gate.HandleFunc("GET /orders", "order:view", listOrders)
//	http.ListenAndServe(":9000", gate)
//
// AdminGate signs in the users and forwards their requests with a signed identity. This package checks it, so a
// request that did not come through AdminGate, or was meant for another system, is refused.
//
// Set ADMINGATE_URL to where the backend reaches AdminGate, such as http://admingate:8080. To develop without
// AdminGate set ADMINGATE_DEV instead: "all" makes you an admin, "order:view,refund:approve" a user with just
// these permissions. Only requests made directly on this machine are then answered.
package admingate

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	// SignedIn in place of a permission lets in everyone who may enter the system.
	SignedIn = "@signed-in"
	// Public in place of a permission lets in everyone, even requests that do not come through AdminGate.
	Public = "@public"

	header = "X-Admingate-User"
	leeway = 30 * time.Second // clocks differ
)

// User is who a request comes from.
type User struct {
	ID       string   `json:"id"`
	Username string   `json:"username"`
	Name     string   `json:"name"`
	Admin    bool     `json:"admin"` // holds every permission of the system
	Perms    []string `json:"perms"` // of everyone else
}

// Can reports whether the user holds a permission.
func (u *User) Can(perm string) bool { return u != nil && (u.Admin || slices.Contains(u.Perms, perm)) }

type userKey struct{}

// UserOf returns who the request comes from, nil on a Public route.
func UserOf(ctx context.Context) *User {
	u, _ := ctx.Value(userKey{}).(*User)
	return u
}

// Can reports whether the user behind the request holds a permission.
func Can(ctx context.Context, perm string) bool { return UserOf(ctx).Can(perm) }

type permission struct {
	Code string `json:"code"`
	Name string `json:"name"`
}

// Gate is the http.Handler of a backend. Declare the permissions, then the routes, then serve it.
type Gate struct {
	app    string
	url    string
	dev    *User
	perms  []permission
	mux    *http.ServeMux
	client *http.Client

	mu      sync.RWMutex
	keys    map[string]ed25519.PublicKey
	asking  sync.Mutex // held while asking for keys; requests with a known one do not wait for it
	fetched time.Time
}

// New makes the gate of the system with this code, the one it has in AdminGate. It panics if the environment
// names neither ADMINGATE_URL nor ADMINGATE_DEV, or both.
func New(app string) *Gate {
	g := &Gate{app: app, url: strings.TrimRight(os.Getenv("ADMINGATE_URL"), "/"), mux: http.NewServeMux(),
		client: &http.Client{Timeout: 5 * time.Second}}
	switch dev := os.Getenv("ADMINGATE_DEV"); {
	case dev != "" && g.url != "":
		panic("admingate: ADMINGATE_DEV and ADMINGATE_URL are both set; ADMINGATE_DEV is for your own machine only")
	case dev == "" && g.url == "":
		panic("admingate: set ADMINGATE_URL to the address of AdminGate, or ADMINGATE_DEV=all to develop without it")
	case dev == "all" || dev == "1" || dev == "true":
		g.dev = &User{ID: "0", Username: "dev", Name: "Developer", Admin: true, Perms: []string{}}
	case dev != "":
		g.dev = &User{ID: "0", Username: "dev", Name: "Developer", Perms: strings.FieldsFunc(dev, func(r rune) bool { return r == ',' || r == ' ' })}
	}
	return g
}

var permRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,99}$`) // what AdminGate takes

// Perm declares a permission. The admins of the system put it into roles by its name.
func (g *Gate) Perm(code, name string) {
	if !permRe.MatchString(code) {
		panic(fmt.Sprintf("admingate: permission %q: a code is letters, digits and _ . : / -, at most 100", code))
	}
	if g.knows(code) {
		panic("admingate: permission " + code + " is declared twice")
	}
	g.perms = append(g.perms, permission{code, name})
}

func (g *Gate) knows(code string) bool {
	return slices.ContainsFunc(g.perms, func(p permission) bool { return p.Code == code })
}

// Handle registers a route, as http.ServeMux does, and who may use it: the holders of a permission, SignedIn or
// Public. It panics on a permission that was not declared, so that a typo does not wait for a user to find it.
func (g *Gate) Handle(pattern, perm string, h http.Handler) {
	if perm != Public && perm != SignedIn && !g.knows(perm) {
		panic(fmt.Sprintf("admingate: route %q asks for permission %q, which is not declared with Perm", pattern, perm))
	}
	g.mux.Handle(pattern, g.Require(perm)(h))
}

// Require is Handle for a router of your own: a middleware for one route or a group of them, such as
// r.With(gate.Require("order:view")).Get("/orders", list) with chi. It panics on a permission that was not declared.
// Keep Middleware around the router: it answers what AdminGate asks, and lets nobody in who did not come through it.
func (g *Gate) Require(perm string) func(http.Handler) http.Handler {
	if perm != Public && perm != SignedIn && !g.knows(perm) {
		panic(fmt.Sprintf("admingate: Require(%q): this permission is not declared with Perm", perm))
	}
	return func(next http.Handler) http.Handler {
		if perm == Public {
			return next
		}
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if UserOf(r.Context()) == nil { // not behind Middleware
				if r = g.authenticate(w, r); r == nil {
					return
				}
			}
			if perm != SignedIn && !Can(r.Context(), perm) {
				answer(w, 403, "forbidden", "missing permission "+perm)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// HandleFunc is Handle for a function.
func (g *Gate) HandleFunc(pattern, perm string, h func(http.ResponseWriter, *http.Request)) {
	g.Handle(pattern, perm, http.HandlerFunc(h))
}

// ServeHTTP serves the routes registered with Handle.
func (g *Gate) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !g.serveOwn(w, r) {
		g.mux.ServeHTTP(w, r)
	}
}

// Middleware is for a backend with a router of its own. It lets through only requests with a valid identity;
// which permission a route takes is then up to the backend, see Require, Can and UserOf. It also answers the paths under
// /_admingate/ that AdminGate and the frontend use: if the router runs middleware only for routes it knows,
// register GET /_admingate/me and GET /_admingate/manifest there.
func (g *Gate) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if g.serveOwn(w, r) {
			return
		}
		if r = g.authenticate(w, r); r != nil {
			next.ServeHTTP(w, r)
		}
	})
}

// serveOwn answers /_admingate/me, who is signed in, and /_admingate/manifest, the permissions.
func (g *Gate) serveOwn(w http.ResponseWriter, r *http.Request) bool {
	if r.URL.Path != "/_admingate/me" && r.URL.Path != "/_admingate/manifest" {
		return false
	}
	if r = g.authenticate(w, r); r == nil {
		return true
	}
	if r.URL.Path == "/_admingate/me" {
		reply(w, 200, UserOf(r.Context()))
		return true
	}
	perms := g.perms
	if perms == nil {
		perms = []permission{}
	}
	reply(w, 200, map[string]any{"app": g.app, "perms": perms})
	return true
}

// authenticate returns the request with its user, or answers it and returns nil.
func (g *Gate) authenticate(w http.ResponseWriter, r *http.Request) *http.Request {
	u, err := g.user(r)
	if err == nil {
		return r.WithContext(context.WithValue(r.Context(), userKey{}, u))
	}
	if errors.Is(err, errNoKeys) {
		answer(w, 503, "admingate_unreachable", err.Error())
	} else {
		answer(w, 401, "unauthenticated", err.Error())
	}
	return nil
}

func (g *Gate) user(r *http.Request) (*User, error) {
	if g.dev == nil {
		return g.verify(r.Context(), r.Header.Get(header))
	}
	// Anything that came through a proxy did not come from the developer.
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	if ip := net.ParseIP(host); ip == nil || !ip.IsLoopback() {
		return nil, errors.New("ADMINGATE_DEV is set: only requests from this machine are answered")
	}
	for _, h := range []string{header, "X-Forwarded-For", "X-Forwarded-Host", "X-Real-Ip", "Forwarded", "Via"} {
		if r.Header.Get(h) != "" {
			return nil, errors.New("ADMINGATE_DEV is set: forwarded requests are refused, set ADMINGATE_URL instead")
		}
	}
	u := *g.dev
	return &u, nil
}

// ---- the signed identity: a JWT, EdDSA ----

var (
	errInvalid = errors.New("no valid identity from AdminGate")
	errNoKeys  = errors.New("cannot read the key of AdminGate")
	b64        = base64.RawURLEncoding
)

func (g *Gate) verify(ctx context.Context, token string) (*User, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return nil, errInvalid
	}
	var head struct{ Alg, Kid string }
	if !unpack(parts[0], &head) || head.Alg != "EdDSA" {
		return nil, errInvalid
	}
	key, err := g.key(ctx, head.Kid)
	if err != nil {
		return nil, err
	}
	sig, err := b64.DecodeString(parts[2])
	if err != nil || !ed25519.Verify(key, []byte(parts[0]+"."+parts[1]), sig) {
		return nil, errInvalid
	}
	var c struct {
		User
		Iss, Aud, Sub string
		Exp           int64
	}
	if !unpack(parts[1], &c) || c.Iss != "admingate" || c.Sub == "" {
		return nil, errInvalid
	}
	if c.Aud != g.app {
		return nil, fmt.Errorf("this identity is for the system %q, this backend is %q", c.Aud, g.app)
	}
	if time.Now().After(time.Unix(c.Exp, 0).Add(leeway)) {
		return nil, errors.New("the identity has expired; check the clocks of both machines")
	}
	c.User.ID = c.Sub
	if c.User.Perms == nil {
		c.User.Perms = []string{}
	}
	return &c.User, nil
}

func unpack(part string, v any) bool {
	b, err := b64.DecodeString(part)
	return err == nil && json.Unmarshal(b, v) == nil
}

// key returns AdminGate's public key, asking for it when the id is new, at most once every 5 s.
func (g *Gate) key(ctx context.Context, kid string) (ed25519.PublicKey, error) {
	known := func() (ed25519.PublicKey, bool) {
		g.mu.RLock()
		defer g.mu.RUnlock()
		return g.keys[kid], g.keys != nil
	}
	if k, _ := known(); k != nil {
		return k, nil
	}
	g.asking.Lock()
	defer g.asking.Unlock()
	k, any := known() // another request may have asked meanwhile
	if k != nil {
		return k, nil
	}
	if time.Since(g.fetched) < 5*time.Second {
		if !any {
			return nil, errNoKeys
		}
		return nil, errInvalid
	}
	keys, err := g.fetchKeys(ctx)
	if ctx.Err() == nil { // a browser that gave up says nothing about AdminGate
		g.fetched = time.Now()
	}
	if err != nil {
		return nil, fmt.Errorf("%w at %s: %v", errNoKeys, g.url, err)
	}
	g.mu.Lock()
	g.keys = keys
	g.mu.Unlock()
	if k := keys[kid]; k != nil {
		return k, nil
	}
	return nil, errInvalid
}

func (g *Gate) fetchKeys(ctx context.Context) (map[string]ed25519.PublicKey, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.url+"/api/jwks.json", nil)
	if err != nil {
		return nil, err
	}
	res, err := g.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, errors.New(res.Status)
	}
	var set struct {
		Keys []struct{ Kty, Crv, Kid, X string }
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&set); err != nil {
		return nil, err
	}
	keys := map[string]ed25519.PublicKey{}
	for _, k := range set.Keys {
		if x, err := b64.DecodeString(k.X); err == nil && k.Kty == "OKP" && k.Crv == "Ed25519" && len(x) == ed25519.PublicKeySize {
			keys[k.Kid] = x
		}
	}
	if len(keys) == 0 {
		return nil, errors.New("no key in the answer")
	}
	return keys, nil
}

func reply(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func answer(w http.ResponseWriter, status int, code, msg string) {
	reply(w, status, map[string]string{"error": code, "message": msg})
}
