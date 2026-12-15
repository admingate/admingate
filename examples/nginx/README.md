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
2. Adjust `resolver` and the two upstream addresses (`$adminhub_internal`, `$orders_backend`),
   `server_name`, and the portal origin in the `map`.
3. `nginx -t && nginx -s reload`.

The backend must not be reachable except through nginx in this mode.

### Try it with docker compose

`deploy/docker-compose.yml` runs this exact file in the `gateway` profile: nginx on
<http://localhost:9001> in front of a second copy of the orders backend in gateway mode.
The service key comes from `ORDERS_SERVICE_KEY` (in `deploy/.env`, as for the `example`
profile) through `orders-service-key.conf.template`:

```sh
docker compose -f deploy/docker-compose.yml --profile gateway up -d orders-gateway
curl -H "Authorization: Bearer $TOKEN" http://localhost:9001/admin/orders
```

`scripts/e2e.sh` checks the same allow/deny answers through this gateway in CI.
## Traefik and Caddy

AdminHub also reads `X-Forwarded-Method` / `X-Forwarded-Uri` (what Traefik and Caddy
send). Whatever the gateway, two rules keep it safe:

- The client must not be able to choose the method/URI AdminHub decides on. AdminHub
  rejects an authz request carrying both `X-Original-*` and `X-Forwarded-Method/Uri` (400).
  - **Traefik** `forwardAuth`: set `authRequestHeaders` to an allow-list,
    `["Authorization"]`, so client-sent `X-Original-*` headers never reach AdminHub
    (Traefik adds `X-Forwarded-Method/Uri` itself). Traefik cannot add a static header to
    the auth request only, so point `address` at a small internal proxy that adds
    `X-Adminhub-Service-Key` (do not add the key with a `headers` middleware: it would
    also reach the backend).
  - **Caddy** `forward_auth`: add `header_up -X-Original-Method` and
    `header_up -X-Original-URI` (Caddy sets `X-Forwarded-Method/Uri` itself), plus
    `header_up X-Adminhub-Service-Key <key>`.
- The gateway must **overwrite** the four `X-Adminhub-*` headers on the upstream request
  with AdminHub's answer, so a client-sent `X-Adminhub-Admin-Id` never reaches the
  backend — including on public routes, where AdminHub returns none of them. Traefik's
  `authResponseHeaders` removes the listed headers before copying AdminHub's values;
  in Caddy, strip them first with `request_header -X-Adminhub-*` before `forward_auth`,
  then `copy_headers X-Adminhub-Admin-Id X-Adminhub-Admin-Name X-Adminhub-Permissions X-Adminhub-Super`.
