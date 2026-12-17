// The backend of the example system "orders". Run it alone with
//
//	ADMINGATE_DEV=all go run .          every permission
//	ADMINGATE_DEV=order:view go run .   only this one
package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"

	admingate "github.com/admingate/admingate/sdk/go"
)

type order struct {
	ID        string `json:"id"`
	Customer  string `json:"customer"`
	Item      string `json:"item"`
	Cents     int64  `json:"cents"`
	Status    string `json:"status"` // paid, shipped, refunding, refunded
	At        string `json:"at"`
	Reason    string `json:"reason,omitempty"`
	HandledBy string `json:"handled_by,omitempty"`
}

// The data of a real system is in its database.
var (
	mu     sync.Mutex
	orders = []*order{
		{ID: "A1027", Customer: "林晓", Item: "无线耳机", Cents: 39900, Status: "paid", At: "2026-12-16 18:20"},
		{ID: "A1026", Customer: "周明远", Item: "机械键盘", Cents: 52900, Status: "refunding", At: "2026-12-16 15:04", Reason: "按键有两个失灵"},
		{ID: "A1025", Customer: "何静", Item: "保温杯", Cents: 12900, Status: "shipped", At: "2026-12-16 11:47"},
		{ID: "A1024", Customer: "许安", Item: "台灯", Cents: 23900, Status: "refunding", At: "2026-12-15 20:31", Reason: "收到时灯罩已破损"},
		{ID: "A1023", Customer: "沈若琳", Item: "双肩包", Cents: 31900, Status: "shipped", At: "2026-12-15 16:12"},
		{ID: "A1022", Customer: "马骏", Item: "移动电源", Cents: 15900, Status: "refunded", At: "2026-12-14 09:55", Reason: "买重了", HandledBy: "陈静"},
		{ID: "A1021", Customer: "罗薇", Item: "瑜伽垫", Cents: 8900, Status: "shipped", At: "2026-12-13 21:08"},
	}
)

func main() {
	gate := admingate.New("orders")
	gate.Perm("order:view", "查看订单")
	gate.Perm("refund:view", "查看退款")
	gate.Perm("refund:approve", "审批退款")

	gate.HandleFunc("GET /orders", "order:view", func(w http.ResponseWriter, r *http.Request) {
		list(w, func(o *order) bool { return strings.Contains(o.ID+o.Customer+o.Item, r.URL.Query().Get("q")) })
	})
	gate.HandleFunc("GET /orders/{id}", "order:view", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if o := find(r.PathValue("id")); o != nil {
			reply(w, 200, o)
			return
		}
		reply(w, 404, map[string]string{"message": "没有这个订单"})
	})
	gate.HandleFunc("GET /refunds", "refund:view", func(w http.ResponseWriter, r *http.Request) {
		list(w, func(o *order) bool { return o.Reason != "" })
	})
	gate.HandleFunc("POST /refunds/{id}/approve", "refund:approve", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		o := find(r.PathValue("id"))
		if o == nil || o.Status != "refunding" {
			reply(w, 409, map[string]string{"message": "这笔退款已经处理过了"})
			return
		}
		o.Status, o.HandledBy = "refunded", admingate.UserOf(r.Context()).Name
		reply(w, 200, o)
	})

	addr := ":9000"
	if os.Getenv("ADMINGATE_DEV") != "" {
		addr = "localhost:9000"
	}
	log.Println("orders-api on", addr)
	log.Fatal(http.ListenAndServe(addr, gate))
}

func find(id string) *order {
	for _, o := range orders {
		if o.ID == id {
			return o
		}
	}
	return nil
}

func list(w http.ResponseWriter, keep func(*order) bool) {
	mu.Lock()
	defer mu.Unlock()
	out := []*order{}
	for _, o := range orders {
		if keep(o) {
			out = append(out, o)
		}
	}
	reply(w, 200, map[string]any{"items": out})
}

func reply(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}
