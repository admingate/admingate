# nginx gateway (forward auth)

`orders-api.conf` puts nginx in front of `examples/orders-backend-go` and lets
AdminHub decide every request with `auth_request` — the backend runs with
`AUTH_MODE=gateway` and only reads the identity headers (`adminhub.FromHeaders`).

How it works:

- `auth_request /_adminhub_authz` sends the original method and URI
  (`X-Original-Method`, `X-Original-URI`), the caller's `Authorization` and the app's
  service key to `GET /internal/v1/authz?app=orders` on AdminHub's internal port.
- 2xx → the request is proxied; the four `X-Adminhub-*` answer headers are copied with
  `proxy_set_header`, which **overwrites** anything the client sent (an empty value drops
  the header, e.g. on public routes). 401/403 → JSON error with CORS headers, so the
  portal can read the status and refresh its token. Any other answer (AdminHub down,
  500 `invalid_service_key`) → 500; nginx never allows on error.
- `OPTIONS` (CORS preflight, never carries credentials) skips AdminHub and goes to the
  backend, which answers it.

Setup:

1. Copy `orders-service-key.conf.example` to `/etc/nginx/secrets/orders-service-key.conf`
   (mode 600) and put the app's service key in it.
2. Adjust the two `upstream` addresses, `server_name`, and the portal origin in the `map`.
3. `nginx -t && nginx -s reload`.

The backend must not be reachable except through nginx in this mode.
Traefik (`forwardAuth`) and Caddy (`forward_auth`) work the same way: AdminHub also reads
`X-Forwarded-Method` / `X-Forwarded-Uri`; copy the four `X-Adminhub-*` response headers
(`authResponseHeaders` / `copy_headers`).
