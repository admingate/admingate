package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func do(t *testing.T, h http.Handler, method, url string, out any) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	r := httptest.NewRequest(method, url, nil)
	r.Header.Set("Origin", "https://admin.example.com")
	h.ServeHTTP(rec, r)
	if out != nil {
		json.Unmarshal(rec.Body.Bytes(), out)
	}
	return rec
}

func TestOrdersAPI(t *testing.T) {
	h := cors([]string{"https://admin.example.com"}, newStore().routes())

	var list struct {
		Items []order
		Total int
	}
	do(t, h, "GET", "/admin/orders?page=3&page_size=20", &list)
	if list.Total != 42 || len(list.Items) != 2 || list.Items[0].ID != "1002" {
		t.Fatalf("page 3: %+v", list)
	}
	do(t, h, "GET", "/admin/orders?q=alice&page_size=500", &list)
	if list.Total != 6 || len(list.Items) != 6 || list.Items[0].Customer != "Alice Chen" {
		t.Fatalf("search: %+v", list)
	}

	var o order
	if rec := do(t, h, "GET", "/admin/orders/1003", &o); rec.Code != 200 || o.Status != "refund_requested" {
		t.Fatalf("get: %d %+v", rec.Code, o)
	}
	if rec := do(t, h, "GET", "/admin/orders/9", nil); rec.Code != 404 {
		t.Fatalf("missing: %d", rec.Code)
	}
	if rec := do(t, h, "POST", "/admin/refunds/1003/approve", &o); rec.Code != 200 || o.Status != "refunded" {
		t.Fatalf("approve: %d %+v", rec.Code, o)
	}
	if rec := do(t, h, "POST", "/admin/refunds/1003/approve", nil); rec.Code != 409 {
		t.Fatalf("approve twice: %d", rec.Code)
	}

	rec := do(t, h, "OPTIONS", "/admin/orders", nil)
	if rec.Code != 204 || rec.Header().Get("Access-Control-Allow-Origin") != "https://admin.example.com" ||
		rec.Header().Get("Access-Control-Allow-Headers") != "Authorization, Content-Type" {
		t.Fatalf("preflight: %d %v", rec.Code, rec.Header())
	}
	rec = httptest.NewRecorder()
	r := httptest.NewRequest("GET", "/admin/health", nil)
	r.Header.Set("Origin", "https://evil.example.com")
	h.ServeHTTP(rec, r)
	if rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("unknown origin must not get CORS headers")
	}
}
