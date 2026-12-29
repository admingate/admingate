package admingate

import (
	"crypto/ed25519"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// hub is a fake AdminGate: it publishes a key and signs with it.
type hub struct {
	*httptest.Server
	key  ed25519.PrivateKey
	kid  string
	hits int
	down bool
}

func newHub(t *testing.T) *hub {
	h := &hub{kid: "k1"}
	_, h.key, _ = ed25519.GenerateKey(nil)
	h.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h.hits++
		if h.down || r.URL.Path != "/api/jwks.json" {
			w.WriteHeader(500)
			return
		}
		reply(w, 200, map[string]any{"keys": []any{map[string]string{"kty": "OKP", "crv": "Ed25519", "kid": h.kid, "x": b64.EncodeToString(h.key.Public().(ed25519.PublicKey))}}})
	}))
	t.Cleanup(h.Close)
	return h
}

func (h *hub) sign(over map[string]any) string {
	c := map[string]any{"iss": "admingate", "aud": "orders", "sub": "7", "username": "ann", "name": "Ann", "admin": false, "perms": []string{"order:view"}, "exp": time.Now().Add(time.Minute).Unix()}
	alg := "EdDSA"
	for k, v := range over {
		if k == "alg" {
			alg = v.(string)
			continue
		}
		c[k] = v
	}
	head, _ := json.Marshal(map[string]string{"alg": alg, "kid": h.kid})
	body, _ := json.Marshal(c)
	s := b64.EncodeToString(head) + "." + b64.EncodeToString(body)
	return s + "." + b64.EncodeToString(ed25519.Sign(h.key, []byte(s)))
}

func gate(t *testing.T, url, dev string) *Gate {
	t.Setenv("ADMINGATE_URL", url)
	t.Setenv("ADMINGATE_DEV", dev)
	g := New("orders")
	g.Perm("order:view", "View orders")
	g.Perm("order:edit", "Edit orders")
	hello := func(w http.ResponseWriter, r *http.Request) {
		if u := UserOf(r.Context()); u != nil {
			fmt.Fprintf(w, "hello %s %s", u.ID, u.Username)
		}
	}
	g.HandleFunc("GET /orders", "order:view", hello)
	g.HandleFunc("POST /orders", "order:edit", hello)
	g.HandleFunc("GET /any", SignedIn, hello)
	g.HandleFunc("GET /ping", Public, hello)
	return g
}

func get(h http.Handler, method, path string, hdr ...string) (int, string) {
	r := httptest.NewRequest(method, path, nil)
	r.RemoteAddr = "127.0.0.1:5000"
	for i := 0; i+1 < len(hdr); i += 2 {
		if hdr[i] == "from" {
			r.RemoteAddr = hdr[i+1]
			continue
		}
		r.Header.Set(hdr[i], hdr[i+1])
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w.Code, w.Body.String()
}

func want(t *testing.T, code int, part string) func(int, string) {
	t.Helper()
	return func(c int, body string) {
		t.Helper()
		if c != code || !strings.Contains(body, part) {
			t.Fatalf("want %d %q, got %d %q", code, part, c, body)
		}
	}
}

func TestGate(t *testing.T) {
	h := newHub(t)
	g := gate(t, h.URL+"/", "")
	ann := h.sign(nil)
	want(t, 200, "hello 7 ann")(get(g, "GET", "/orders", header, ann))
	want(t, 403, "order:edit")(get(g, "POST", "/orders", header, ann))
	want(t, 200, "hello")(get(g, "POST", "/orders", header, h.sign(map[string]any{"admin": true, "perms": nil})))
	want(t, 200, "hello")(get(g, "GET", "/any", header, h.sign(map[string]any{"perms": nil})))
	want(t, 200, "")(get(g, "GET", "/ping"))
	want(t, 404, "")(get(g, "GET", "/nothing", header, ann))
	want(t, 200, `{"id":"7","username":"ann","name":"Ann","admin":false,"perms":["order:view"]}`)(get(g, "GET", "/_admingate/me", header, ann))
	want(t, 200, `{"app":"orders","perms":[{"code":"order:view","name":"View orders"}`)(get(g, "GET", "/_admingate/manifest", header, ann))
	for _, p := range []string{"/orders", "/any", "/_admingate/me", "/_admingate/manifest"} {
		want(t, 401, "unauthenticated")(get(g, "GET", p))
	}
	if h.hits != 1 {
		t.Fatal("key fetched", h.hits, "times")
	}
}

func TestForged(t *testing.T) {
	h, evil := newHub(t), newHub(t)
	g := gate(t, h.URL, "")
	good := h.sign(nil)
	parts := strings.Split(good, ".")
	admin := strings.Split(h.sign(map[string]any{"admin": true}), ".")
	for name, tok := range map[string]string{
		"garbage": "a.b.c", "empty": "", "other key": evil.sign(nil), "swapped body": parts[0] + "." + admin[1] + "." + parts[2], "no signature": parts[0] + "." + parts[1] + ".",
		"alg none": h.sign(map[string]any{"alg": "none"}), "alg HS256": h.sign(map[string]any{"alg": "HS256"}),
		"issuer": h.sign(map[string]any{"iss": "x"}), "nobody": h.sign(map[string]any{"sub": ""}),
		"expired": h.sign(map[string]any{"exp": time.Now().Add(-time.Minute).Unix()}), "no expiry": h.sign(map[string]any{"exp": 0}),
	} {
		if c, body := get(g, "GET", "/orders", header, tok); c != 401 {
			t.Errorf("%s: %d %s", name, c, body)
		}
	}
	want(t, 401, `for the system \"billing\"`)(get(g, "GET", "/orders", header, h.sign(map[string]any{"aud": "billing"})))
}

func TestNewKeyAndOutage(t *testing.T) {
	h := newHub(t)
	g := gate(t, h.URL, "")
	h.down = true
	want(t, 503, "admingate_unreachable")(get(g, "GET", "/orders", header, h.sign(nil)))
	h.down = false
	want(t, 503, "")(get(g, "GET", "/orders", header, h.sign(nil))) // asked a moment ago
	g.fetched = time.Time{}
	want(t, 200, "")(get(g, "GET", "/orders", header, h.sign(nil)))
	h.down = true // known keys go on working
	want(t, 200, "")(get(g, "GET", "/orders", header, h.sign(nil)))
	h.down = false
	_, h.key, _ = ed25519.GenerateKey(nil)
	h.kid = "k2"
	g.fetched = time.Time{}
	want(t, 200, "")(get(g, "GET", "/orders", header, h.sign(nil)))
}

// While AdminGate is slow to answer about a key nobody knows, everyone else goes on.
func TestSlowKeys(t *testing.T) {
	h := newHub(t)
	g := gate(t, h.URL, "")
	ann := h.sign(nil)
	want(t, 200, "")(get(g, "GET", "/orders", header, ann))
	g.asking.Lock()
	defer g.asking.Unlock()
	want(t, 200, "")(get(g, "GET", "/orders", header, ann))
}

func TestMiddleware(t *testing.T) {
	h := newHub(t)
	g := gate(t, h.URL, "")
	m := g.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, UserOf(r.Context()).Username, Can(r.Context(), "order:view"), Can(r.Context(), "order:edit"))
	}))
	want(t, 200, "anntrue false")(get(m, "GET", "/whatever", header, h.sign(nil)))
	want(t, 401, "")(get(m, "GET", "/whatever"))
	want(t, 200, "order:edit")(get(m, "GET", "/_admingate/manifest", header, h.sign(nil)))
}

func TestRequire(t *testing.T) {
	h := newHub(t)
	g := gate(t, h.URL, "")
	hello := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "hello") })
	mux := http.NewServeMux() // stands for any router
	mux.Handle("GET /view", g.Require("order:view")(hello))
	mux.Handle("GET /edit", g.Require("order:edit")(hello))
	mux.Handle("GET /any", g.Require(SignedIn)(hello))
	for name, app := range map[string]http.Handler{"behind Middleware": g.Middleware(mux), "alone": mux} {
		t.Run(name, func(t *testing.T) {
			ann := h.sign(nil)
			want(t, 200, "hello")(get(app, "GET", "/view", header, ann))
			want(t, 403, "order:edit")(get(app, "GET", "/edit", header, ann))
			want(t, 200, "hello")(get(app, "GET", "/any", header, ann))
			want(t, 401, "unauthenticated")(get(app, "GET", "/view"))
		})
	}
}

func TestDev(t *testing.T) {
	g := gate(t, "", "all")
	want(t, 200, "hello 0 dev")(get(g, "POST", "/orders"))
	want(t, 401, "this machine")(get(g, "GET", "/orders", "from", "10.0.0.5:80"))
	want(t, 401, "forwarded")(get(g, "GET", "/orders", "X-Forwarded-For", "1.2.3.4"))
	want(t, 401, "forwarded")(get(g, "GET", "/orders", header, "x"))
	g = gate(t, "", "order:view, other")
	want(t, 200, "hello")(get(g, "GET", "/orders"))
	want(t, 403, "")(get(g, "POST", "/orders"))
}

func TestMistakes(t *testing.T) {
	panics := func(name string, f func()) {
		defer func() {
			if recover() == nil {
				t.Error(name, "accepted")
			}
		}()
		f()
	}
	panics("bad code", func() { gate(t, "", "all").Perm("order view", "x") })
	panics("no environment", func() { gate(t, "", "") })
	panics("both", func() { gate(t, "http://x", "all") })
	g := gate(t, "", "all")
	panics("undeclared permission", func() { g.HandleFunc("GET /x", "order:veiw", nil) })
	panics("undeclared in Require", func() { g.Require("order:veiw") })
	panics("declared twice", func() { g.Perm("order:view", "") })
	panics("no permission", func() { g.HandleFunc("GET /x", "", nil) })
}
