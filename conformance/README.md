# AdminGate SDK conformance suite

`cases.json` describes how every AdminGate backend SDK must behave in front of the
authz endpoint (spec §11, §12). An SDK in any language passes when its runner
executes every case of the groups it declares and all checks hold. The Go runner is
[`sdk/go/conformance_test.go`](../sdk/go/conformance_test.go) — copy its shape.

## Groups

```jsonc
{ "groups": { "1": [ /* cases */ ] } }
```

Cases are grouped by contract version. Group `"1"` is the AdminGate 1.x authz contract. A later
version adds a new group with the cases for its new behaviour; existing groups never change meaning.
Each SDK declares the groups it passes in its runner (Go: `confGroups` in `conformance_test.go`);
the runner runs exactly those groups and fails when a declared group is missing.

## Runner parameters (fixed)

| Parameter | Value |
| --- | --- |
| App code | `orders` |
| Service key | `ags_conformance` |
| SDK timeout | 200 ms |
| SDK cache TTL | 500 ms |
| "slow" hub delay | 1000 ms |

## Case format

```jsonc
{
  "name": "allow",
  "route": { "method": "GET", "path": "/admin/orders?page=2" }, // request sent to the protected app (path may carry a query)
  "token": "tok-alice",            // sent as "Authorization: Bearer <token>"; "" = no Authorization header
  "hub": { "status": 200, "body": { ... } },  // what the fake hub answers to authz
         // or "down": nothing listens at the hub URL (start a server, close it, use its URL)
         // or "slow": answer after 1000 ms (longer than the SDK timeout)
  "expect": {
    "status": 200,                 // status the client receives
    "error": "forbidden",          // optional: "error" field of the JSON body the client receives
    "admin_id": 7,                 // optional: id of the admin the protected handler sees
    "can": { "order:view": true }  // optional: the SDK's Can(<short code>) inside the handler
  },
  "repeat": { "after_ms": 100, "path": "/admin/orders", "expect_hub_calls": 1 } // optional, see below; "path" optional
}
```

## What a runner does per case

1. Start a fake hub (HTTP server). For every request it increments a call counter, then
   **validates** it: path `/internal/v1/authz`, query `app=orders`,
   `X-Admingate-Service-Key: ags_conformance`, `X-Original-Method` = `route.method`,
   `X-Original-URI` = `route.path` (including the query), `Authorization` = `Bearer <token>`
   (absent when `token` is ""). A request that fails validation fails the case.
   Otherwise it answers `hub.status` with `hub.body` as JSON (after the delay for `"slow"`).
2. Create an SDK instance pointed at the hub with the parameters above.
3. Protect a handler with the SDK's middleware. The handler answers 200 with JSON
   `{"admin_id": <id of the admin in context, omitted if none>, "can": {"<code>": <Can(code)>, ...}}`
   for every code listed in `expect.can`.
4. Send `route.method route.path` with the token. Check `expect.status`, then parse the
   JSON body and check `error` (must equal `expect.error`, "" when absent), `admin_id`
   and `can` when present in `expect`.
5. If `repeat` is present: wait `after_ms`, send the same request again — to `repeat.path`
   instead of `route.path` when given (the fake hub then expects that path in
   `X-Original-URI`) — run the same checks, then the hub call counter must equal
   `expect_hub_calls`.

Cases are independent (fresh hub and SDK instance each) and may run in parallel.

## Required SDK behaviour the cases cover

- 200 with `"allow": true` → handler runs with the admin from the body (`admin` may be absent on public routes).
- 401/403 → same status and the hub's JSON body to the client; handler not run.
- Anything else (5xx, network error, timeout, 200 without `allow: true`) → 503 `{"error":"authz_unavailable"}`. Never allow.
- Allow decisions cached for the TTL per sha256(token) + method + the escaped path exactly as
  sent in `X-Original-URI` (without the query). Never key on a decoded path: `/a/1%2Fb` and
  `/a/1/b` are different routes to the hub and must not share a cache entry.
- Denials and failures are never cached.
- `OPTIONS` passes through without calling the hub.
- `Can` is true for any code when `is_super`, false when there is no admin.
