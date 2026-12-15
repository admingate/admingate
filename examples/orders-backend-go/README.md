# orders-backend-go

A tiny in-memory orders API protected by AdminGate with the Go SDK (`sdk/go`).
The React example sub-app calls these endpoints.

| Route | Permission | Response |
| --- | --- | --- |
| `GET /admin/orders?q=&page=&page_size=` | `order:view` | `{"items":[{"id","customer","amount","status","created_at"}],"total":n}` — `q` matches id or customer, `page` from 1, `page_size` default 20, max 100, newest first |
| `GET /admin/orders/{id}` | `order:view` | one order, or 404 `{"error":"not_found"}` |
| `POST /admin/refunds/{id}/approve` | `refund:approve` | the order with `status: "refunded"`, or 409 `{"error":"conflict"}` unless it was `refund_requested` |
| `GET /admin/health` | public | `{"ok":true}` |

`id` is a string, `amount` a number, `status` one of `pending`, `paid`, `refund_requested`, `refunded`, `created_at` RFC 3339.

## Run

1. In the portal: create the app `orders` (Apps), then create a **service** key for it and copy the `ags_...` secret.
2. Push the declaration (permissions + route table):

   ```sh
   ADMINGATE_URL=http://localhost:8081 ADMINGATE_SERVICE_KEY=ags_... admingate push --file admingate.yaml
   ```

3. Start the backend:

   ```sh
   ADMINGATE_URL=http://localhost:8081 \
   ADMINGATE_SERVICE_KEY=ags_... \
   PORTAL_ORIGINS=http://localhost:5173,https://admin.example.com \
   go run .
   ```

| Variable | Default | Meaning |
| --- | --- | --- |
| `ADMINGATE_URL` | — | AdminGate **internal** port (`/internal/v1/authz`) |
| `ADMINGATE_SERVICE_KEY` | — | service key of app `orders` |
| `PORTAL_ORIGINS` | empty | comma list of browser origins allowed by CORS (portal, local dev server) |
| `LISTEN` | `:9000` | listen address |
| `AUTH_MODE` | — | `gateway`: trust `X-Admingate-*` headers set by a gateway (see `../nginx`) instead of calling AdminGate. Never expose the backend directly in this mode. |

4. Give a role `orders/order:view` (and `orders/refund:approve`) in the portal; requests with that admin's access token now pass:

   ```sh
   curl -H "Authorization: Bearer $TOKEN" http://localhost:9000/admin/orders?q=alice
   ```

`go test ./...` runs the handler tests without AdminGate.
