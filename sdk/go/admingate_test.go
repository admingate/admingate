package admingate

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"
)

func TestFromHeaders(t *testing.T) {
	var got *Admin
	h := FromHeaders(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { got = FromContext(r.Context()) }))

	r := httptest.NewRequest("GET", "/", nil)
	r.Header.Set("X-Admingate-Admin-Id", "7")
	r.Header.Set("X-Admingate-Admin-Name", "Alice+Wong%21")
	r.Header.Set("X-Admingate-Permissions", "order:view,refund:approve")
	r.Header.Set("X-Admingate-Super", "false")
	h.ServeHTTP(httptest.NewRecorder(), r)
	if got == nil || got.ID != 7 || got.Name != "Alice Wong!" || got.IsSuper || len(got.Permissions) != 2 {
		t.Fatalf("got %+v", got)
	}
	ctx := WithAdmin(context.Background(), got)
	if !Can(ctx, "refund:approve") || Can(ctx, "refund:delete") {
		t.Fatal("Can mismatch")
	}

	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/", nil))
	if got != nil {
		t.Fatalf("no headers should mean no admin, got %+v", got)
	}
}

func TestIntrospect(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Token string }
		json.NewDecoder(r.Body).Decode(&in)
		if r.URL.Path != "/internal/v1/introspect" || r.Method != "POST" || r.Header.Get("X-Admingate-Service-Key") != "ags_k" {
			w.WriteHeader(500)
			return
		}
		switch in.Token {
		case "good":
			w.Write([]byte(`{"active":true,"admin_id":9,"username":"bob","name":"Bob","is_super":false,"permissions":["order:view"]}`))
		case "bad":
			w.Write([]byte(`{"active":false}`))
		default:
			w.WriteHeader(500)
		}
	}))
	defer srv.Close()
	h := New(Config{BaseURL: srv.URL + "/", AppCode: "orders", ServiceKey: "ags_k"})

	a, err := h.Introspect(context.Background(), "good")
	if err != nil || a.ID != 9 || a.Username != "bob" || a.Permissions[0] != "order:view" {
		t.Fatalf("good: %+v %v", a, err)
	}
	if a, err := h.Introspect(context.Background(), "bad"); a != nil || !errors.Is(err, ErrInactive) {
		t.Fatalf("bad: %+v %v", a, err)
	}
	if a, err := h.Introspect(context.Background(), "boom"); a != nil || err == nil || errors.Is(err, ErrInactive) {
		t.Fatalf("boom: %+v %v", a, err)
	}
}

func TestCacheBounded(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"allow":true,"admin":{"id":1}}`))
	}))
	defer srv.Close()
	h := New(Config{BaseURL: srv.URL, AppCode: "orders"})
	for i := range maxCache {
		h.cache[strconv.Itoa(i)] = cached{}
	}
	h.Middleware(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {})).
		ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/admin/x", nil))
	if len(h.cache) != 1 {
		t.Fatalf("cache not cleared when full: %d entries", len(h.cache))
	}
}

// Server token cache (20 s) + this default must stay ≤ 30 s: the revocation promise of spec §3.
func TestDefaultCacheTTL(t *testing.T) {
	if got := New(Config{}).cfg.CacheTTL; got != 10*time.Second {
		t.Fatalf("default CacheTTL = %v, want 10s", got)
	}
}
