// Command orders-backend-go is a tiny orders API protected by AdminGate.
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	admingate "github.com/admingate/admingate/sdk/go"
)

type order struct {
	ID        string    `json:"id"`
	Customer  string    `json:"customer"`
	Amount    float64   `json:"amount"` // demo data only; use integer cents or decimals for real money
	Status    string    `json:"status"` // pending | paid | refund_requested | refunded
	CreatedAt time.Time `json:"created_at"`
}

type store struct {
	mu     sync.Mutex
	orders []order // newest first
}

func newStore() *store {
	names := []string{"Alice Chen", "Bob Li", "Carol Wang", "David Zhang", "Eve Liu", "Frank Wu", "Grace Xu"}
	statuses := []string{"paid", "pending", "refund_requested", "paid", "refunded", "paid"}
	start := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	s := &store{}
	for i := 41; i >= 0; i-- {
		s.orders = append(s.orders, order{
			ID:        strconv.Itoa(1001 + i),
			Customer:  names[i%len(names)],
			Amount:    float64(1999+i*1371%50000) / 100,
			Status:    statuses[i%len(statuses)],
			CreatedAt: start.Add(time.Duration(i) * 7 * time.Hour),
		})
	}
	return s
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func errJSON(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, map[string]string{"error": code, "message": msg})
}

func intParam(r *http.Request, name string, def, max int) int {
	n, err := strconv.Atoi(r.URL.Query().Get(name))
	if err != nil || n < 1 {
		return def
	}
	return min(n, max)
}

// routes returns the API without auth; main wraps it with AdminGate.
func (s *store) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /admin/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]bool{"ok": true})
	})
	mux.HandleFunc("GET /admin/orders", func(w http.ResponseWriter, r *http.Request) {
		q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
		page, size := intParam(r, "page", 1, 1<<30), intParam(r, "page_size", 20, 100)
		s.mu.Lock()
		items := []order{}
		for _, o := range s.orders {
			if q == "" || strings.Contains(o.ID, q) || strings.Contains(strings.ToLower(o.Customer), q) {
				items = append(items, o)
			}
		}
		s.mu.Unlock()
		total := len(items)
		from := min((page-1)*size, total)
		writeJSON(w, 200, map[string]any{"items": items[from:min(from+size, total)], "total": total})
	})
	mux.HandleFunc("GET /admin/orders/{id}", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		i := slices.IndexFunc(s.orders, func(o order) bool { return o.ID == r.PathValue("id") })
		if i < 0 {
			errJSON(w, 404, "not_found", "order not found")
			return
		}
		writeJSON(w, 200, s.orders[i])
	})
	mux.HandleFunc("POST /admin/refunds/{id}/approve", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		i := slices.IndexFunc(s.orders, func(o order) bool { return o.ID == r.PathValue("id") })
		switch {
		case i < 0:
			errJSON(w, 404, "not_found", "order not found")
		case s.orders[i].Status != "refund_requested":
			errJSON(w, 409, "conflict", "order has no pending refund request")
		default:
			s.orders[i].Status = "refunded"
			if a := admingate.FromContext(r.Context()); a != nil {
				log.Printf("refund of order %s approved by admin %d (%s)", s.orders[i].ID, a.ID, a.Name)
			}
			writeJSON(w, 200, s.orders[i])
		}
	})
	return mux
}

// cors allows the portal origins to call the API, and answers preflight itself.
func cors(origins []string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if o := r.Header.Get("Origin"); o != "" && slices.Contains(origins, o) {
			h := w.Header()
			h.Set("Access-Control-Allow-Origin", o)
			h.Add("Vary", "Origin")
			if r.Method == http.MethodOptions {
				h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE")
				h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
				h.Set("Access-Control-Max-Age", "600")
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func main() {
	api := newStore().routes()
	if os.Getenv("AUTH_MODE") == "gateway" {
		// Behind examples/nginx: the gateway already called authz and set X-Admingate-* headers.
		api = admingate.FromHeaders(api)
	} else {
		if os.Getenv("ADMINGATE_URL") == "" || os.Getenv("ADMINGATE_SERVICE_KEY") == "" {
			log.Fatal("set ADMINGATE_URL (AdminGate internal port) and ADMINGATE_SERVICE_KEY, or AUTH_MODE=gateway")
		}
		hub := admingate.New(admingate.Config{
			BaseURL:    os.Getenv("ADMINGATE_URL"),
			AppCode:    "orders",
			ServiceKey: os.Getenv("ADMINGATE_SERVICE_KEY"),
		})
		api = hub.Middleware(api)
	}
	var origins []string
	for _, o := range strings.Split(os.Getenv("PORTAL_ORIGINS"), ",") {
		if o = strings.TrimSpace(o); o != "" {
			origins = append(origins, o)
		}
	}
	mux := http.NewServeMux()
	mux.Handle("/admin/", cors(origins, api))

	addr := os.Getenv("LISTEN")
	if addr == "" {
		addr = ":9000"
	}
	fmt.Printf("orders backend on %s (portal origins: %v)\n", addr, origins)
	log.Fatal(http.ListenAndServe(addr, mux))
}
