package admingate

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"sync/atomic"
	"testing"
	"time"
)

// Runner parameters, fixed by conformance/README.md.
const (
	confTimeout  = 200 * time.Millisecond
	confCacheTTL = 500 * time.Millisecond
	confSlow     = 1000 * time.Millisecond
	confApp      = "orders"
	confKey      = "ags_conformance"
)

// confGroups are the conformance groups (protocol/contract versions, conformance/README.md) this SDK passes.
var confGroups = []string{"1"}

type confCase struct {
	Name   string
	Route  struct{ Method, Path string }
	Token  string
	Hub    json.RawMessage
	Expect struct {
		Status  int
		Error   string
		AdminID *int64 `json:"admin_id"`
		Can     map[string]bool
	}
	Repeat *struct {
		AfterMS        int    `json:"after_ms"`
		Path           string `json:"path"`
		ExpectHubCalls int    `json:"expect_hub_calls"`
	}
}

func TestConformance(t *testing.T) {
	raw, err := os.ReadFile("../../conformance/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var file struct{ Groups map[string][]confCase }
	if err := json.Unmarshal(raw, &file); err != nil {
		t.Fatal(err)
	}
	var cases []confCase
	for _, g := range confGroups {
		if len(file.Groups[g]) == 0 {
			t.Fatalf("conformance group %q is missing or empty", g)
		}
		cases = append(cases, file.Groups[g]...)
	}
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			t.Parallel()
			var calls atomic.Int32
			var wantURI atomic.Value // path of the request in flight
			wantURI.Store(c.Route.Path)
			var hub struct {
				Status int
				Body   json.RawMessage
			}
			var mode string
			if json.Unmarshal(c.Hub, &mode) != nil {
				if err := json.Unmarshal(c.Hub, &hub); err != nil {
					t.Fatal(err)
				}
			}
			fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				if r.URL.Path != "/internal/v1/authz" || r.URL.Query().Get("app") != confApp ||
					r.Header.Get("X-Admingate-Service-Key") != confKey ||
					r.Header.Get("X-Original-Method") != c.Route.Method ||
					r.Header.Get("X-Original-URI") != wantURI.Load() ||
					r.Header.Get("Authorization") != map[bool]string{true: "Bearer " + c.Token}[c.Token != ""] {
					t.Errorf("bad authz request: %s %s %v", r.Method, r.URL, r.Header)
					w.WriteHeader(500)
					return
				}
				if mode == "slow" {
					select {
					case <-time.After(confSlow):
					case <-r.Context().Done():
					}
				}
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(hub.Status)
				w.Write(hub.Body)
			}))
			defer fake.Close()
			base := fake.URL
			if mode == "down" {
				fake.Close()
			}

			h := New(Config{BaseURL: base, AppCode: confApp, ServiceKey: confKey, Timeout: confTimeout, CacheTTL: confCacheTTL})
			app := h.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				res := map[string]any{"can": map[string]bool{}}
				if a := FromContext(r.Context()); a != nil {
					res["admin_id"] = a.ID
				}
				for p := range c.Expect.Can {
					res["can"].(map[string]bool)[p] = Can(r.Context(), p)
				}
				json.NewEncoder(w).Encode(res)
			}))

			check := func(path string) {
				wantURI.Store(path)
				req := httptest.NewRequest(c.Route.Method, path, nil)
				if c.Token != "" {
					req.Header.Set("Authorization", "Bearer "+c.Token)
				}
				rec := httptest.NewRecorder()
				app.ServeHTTP(rec, req)
				if rec.Code != c.Expect.Status {
					t.Fatalf("status %d, want %d (body %s)", rec.Code, c.Expect.Status, rec.Body)
				}
				var got struct {
					Error   string
					AdminID *int64 `json:"admin_id"`
					Can     map[string]bool
				}
				if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
					t.Fatalf("body %q: %v", rec.Body, err)
				}
				if got.Error != c.Expect.Error {
					t.Errorf("error %q, want %q", got.Error, c.Expect.Error)
				}
				if c.Expect.AdminID != nil && (got.AdminID == nil || *got.AdminID != *c.Expect.AdminID) {
					t.Errorf("admin_id %v, want %d", got.AdminID, *c.Expect.AdminID)
				}
				for p, want := range c.Expect.Can {
					if got.Can[p] != want {
						t.Errorf("Can(%q) = %v, want %v", p, got.Can[p], want)
					}
				}
			}
			check(c.Route.Path)
			if c.Repeat != nil {
				time.Sleep(time.Duration(c.Repeat.AfterMS) * time.Millisecond)
				path := c.Route.Path
				if c.Repeat.Path != "" {
					path = c.Repeat.Path
				}
				check(path)
				if n := int(calls.Load()); n != c.Repeat.ExpectHubCalls {
					t.Errorf("hub calls %d, want %d", n, c.Repeat.ExpectHubCalls)
				}
			}
		})
	}
}
