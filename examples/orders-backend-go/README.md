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

1. Push the declaration (permissions + route table). The first push creates the service key in
   `orders.key`, registers the app `orders` and creates its super admin `orders-admin`:

   ```sh
   admingate push --file admingate.yaml --server http://localhost:8081 --service-key-file orders.key
   ```

2. In the portal, set a password for `orders-admin` (Admin → Admins) and hand the account over.
   Keep `orders.key` out of git and across deploys.

3. Start the backend:

   ```sh
   ADMINGATE_URL=http://localhost:8081 \
   ADMINGATE_SERVICE_KEY=$(cat orders.key) \
   PORTAL_ORIGINS=http://localhost:5173,https://admin.example.com \
   go run .
   ```

| Variable | Default | Meaning |
| --- | --- | --- |
| `ADMINGATE_URL` | — | AdminGate **internal** port (`/internal/v1/authz`) |
| `ADMINGATE_SERVICE_KEY` | — | service key of app `orders`, the content of `orders.key` |
| `PORTAL_ORIGINS` | empty | comma list of browser origins allowed by CORS (portal, local dev server) |
| `LISTEN` | `:9000` | listen address |
| `AUTH_MODE` | — | `gateway`: trust `X-Admingate-*` headers set by a gateway (see `../nginx`) instead of calling AdminGate. Never expose the backend directly in this mode. |

4. In the portal, under Orders → Members and roles, add a role with `order:view` (and `refund:approve`) and give it to an admin; requests with that admin's access token now pass:

   ```sh
   curl -H "Authorization: Bearer $TOKEN" http://localhost:9000/admin/orders?q=alice
   ```

`go test ./...` runs the handler tests without AdminGate.
