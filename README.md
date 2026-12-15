# AdminGate

**One admin portal for many independently built back-office apps.** Each admin frontend
lives in its own repository and deploys on its own; each backend deploys on its own, in any
language. Users get one address, one login, and the menus they are allowed to see.

[中文说明](README.zh-CN.md) · [Docs](docs/README.md) · [Design](docs/en/design.md) · [Spec](docs/spec.md) · [Security](SECURITY.md)

- **Micro-frontends without lock-in.** A sub-app is any ES module exporting
  `defineApp({ code, name, pages, mount, unmount })`. React, Vue, Svelte or plain JS —
  each app brings its own framework, so apps upgrade independently.
- **Central accounts and permissions.** Admins, roles, permission codes, sessions and an
  audit log in one small Go service. Every admin request is decided there, once, with
  deny-by-default routing.
- **Zero configuration for new apps.** `admingate publish` uploads a build and registers it;
  the portal picks it up. No portal redeploy, no reverse-proxy change, no CDN.
- **Local development that looks like production.** `bun dev` runs one app inside the
  real portal frame, logged in against your staging server.
- **Light.** The server depends on PostgreSQL's driver and `x/crypto` only; the Go SDK and
  the shell library have no dependencies.

## Parts

| Part | What it is |
| --- | --- |
| `server/` — `admingate-server` | Accounts, roles, permission codes, route tables, app registry and versions, audit; `/internal/v1/authz` decides every admin request |
| `apps/portal/` — `@admingate/portal` | The portal (React + Chakra UI 3): login, app switcher, menus, sub-app loading, admin pages |
| `packages/shell/` — `@admingate/shell` | Framework-agnostic library for sub-apps: `defineApp`, tokens, `ctx.request()`, `ctx.can()` |
| `packages/shell-react/` | React adapter: `reactMount`, `useShell`, `usePermission`, `<Can>` |
| `packages/chakra-theme/` | The portal's Chakra UI theme for sub-apps that want the same look |
| `packages/create-admingate/` | `bun create admingate` — React + Chakra (default) or plain JS template |
| `cli/` — `admingate` CLI (npm `admingate`, Go binary) | `publish`, `rollback`, `versions`, `push` |
| `sdk/go/` | Go middleware for business backends (stdlib only) |
| `conformance/` | Language-neutral test suite every SDK must pass |
| `examples/` | React and plain-JS sub-apps, a Go backend, an nginx gateway |

## Quick start (local, Docker)

Requires Docker, [bun](https://bun.sh) and Go 1.24+.

```bash
bun install && bun run build                         # packages, portal, examples
docker compose -f deploy/docker-compose.yml up -d --build
docker compose -f deploy/docker-compose.yml exec server /admingate-server init-admin --username admin
```

Open <http://localhost:8000> and sign in with the printed password.

Publish the two example apps:

1. In the portal, **Admin → Apps → New app**: create `orders` and `billing`. For each,
   create a **service key** and a **publish key** (shown once).
2. Declare their permissions and routes (normally done when a backend deploys):
   ```bash
   go build -o bin/admingate ./cli
   ADMINGATE_SERVICE_KEY=<orders service key> ./bin/admingate push --file examples/orders-backend-go/admingate.yaml --server http://localhost:8081
   ADMINGATE_SERVICE_KEY=<billing service key> ./bin/admingate push --file examples/billing-vanilla/admingate.yaml --server http://localhost:8081
   ```
3. Publish the frontends (each one builds, uploads to `deploy/data/apps/` and registers):
   ```bash
   cd examples/orders-react && ADMINGATE_PUBLISH_KEY=<orders publish key> ../../bin/admingate publish --env local
   cd ../billing-vanilla && ADMINGATE_PUBLISH_KEY=<billing publish key> ../../bin/admingate publish --env local
   ```
4. Start the example orders backend (protected by the Go SDK):
   ```bash
   echo "ORDERS_SERVICE_KEY=<orders service key>" > deploy/.env
   docker compose -f deploy/docker-compose.yml --profile example up -d orders-api
   ```
   The first start compiles the Go backend; wait until `docker compose -f deploy/docker-compose.yml logs orders-api`
   shows `orders backend on :9000`.

Reload the portal: **Orders** and **Billing** appear in the app switcher. Create a role with
only `orders/order:view` and an admin with that role to see menus, buttons and API calls
being restricted.

## Writing a sub-app

```bash
bun create admingate my-app --code inventory --name "Inventory"
cd my-app && bun install
bun dev            # runs inside the portal frame against VITE_ADMINGATE_SERVER
bunx admingate publish --env staging
```

```ts
// src/app.ts
import { defineApp } from '@admingate/shell'
import { reactMount } from '@admingate/shell-react'
import config from '../admingate.config'
import App from './App.tsx'

export default defineApp({ ...config.app, ...reactMount(App) })
```

Inside the app, `useShell()` (or the `ctx` passed to `mount`) gives `basePath`, `user`,
`can('refund:approve')`, `request('/admin/orders')` with the user's token, and `navigate()`.

To try it on the quick-start stack, add a `local` environment like the one in
`examples/orders-react/admingate.config.ts` (`server: 'http://localhost:8000/api'` and
`upload: { type: 'dir', dir: '<admingate checkout>/deploy/data/apps' }`) and run
`bunx admingate publish --env local`. Without `ADMINGATE_PUBLISH_KEY` the CLI asks for an
admin login with the `admingate/apps:publish` permission and creates the app on first publish.

## Protecting a backend

Declare permissions and routes in `admingate.yaml` (undeclared routes are rejected):

```yaml
version: 1
app: orders
permissions:
  - { code: "order:view", name: "View orders" }
  - { code: "refund:approve", name: "Approve refunds" }
routes:
  - { match: "GET /admin/orders", perm: "order:view" }
  - { match: "POST /admin/refunds/{id}/approve", perm: "refund:approve" }
```

Push it on deploy with `admingate push`, then either put the Go SDK in front of your handlers

```go
hub := admingate.New(admingate.Config{BaseURL: os.Getenv("ADMINGATE_URL"), AppCode: "orders",
    ServiceKey: os.Getenv("ADMINGATE_SERVICE_KEY")})
mux.Handle("/admin/", hub.Middleware(adminHandler))
```

or let your gateway call `/internal/v1/authz` (see `examples/nginx/`). Any other language can
call the same HTTP endpoint; `conformance/` describes the expected behaviour.

## Security model

- **No JavaScript sandbox between sub-apps.** Sub-apps run in the portal's page and
  JavaScript realm and can read the user's access token. Sub-apps are trusted code:
  publishing one is equivalent to changing the portal. Control it with publish keys and
  the `admingate/apps:publish` permission.
- **Safe defaults.** Routes not declared in `admingate.yaml` are rejected; the SDK and
  gateways fail closed when AdminGate is unreachable; access tokens live only in memory and
  the refresh credential is an `HttpOnly`, `SameSite=Strict` cookie; passwords are
  argon2id with rate limits and lockout; keys are stored hashed and shown once;
  revocation reaches every system within 30 seconds.
- **Gateway prerequisites.** Business backends must be reachable only through the gateway
  (or protected by the SDK in code). The gateway must overwrite every `X-Admingate-*`
  request header with AdminGate's answer and never pass client-sent ones through.
- **Three permissions are super-admin level.** `admingate/apps:write`,
  `admingate/keys:write` and `admingate/apps:publish` let their holder run JavaScript in the
  portal or redirect users' tokens to another server. Grant them only to fully trusted
  people.

Details and the vulnerability reporting process: [SECURITY.md](SECURITY.md).

## Production

- Run `admingate-server` (binary or `deploy/Dockerfile.server`) with at least two instances
  against PostgreSQL. Configuration is environment variables only — see `docs/spec.md` §4.
- Serve the portal build (`apps/portal/dist/site`), `/apps/` (sub-app files) and `/api/`
  (the server's public port) from one domain; `deploy/nginx.conf` is a complete example.
- Keep the internal port (`/internal/*`, `/metrics`) off the internet.
- Read [SECURITY.md](SECURITY.md) first.

## License

Apache-2.0
