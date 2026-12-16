# AdminGate Design

> This document explains the approach and its trade-offs. Interfaces, data formats and protocol details are defined by [`docs/spec.md`](../spec.md); where the two disagree, the spec wins.

## Goals and principles

AdminGate is an open-source solution for a unified admin back office: one portal address and one account and permission center, with many business admin apps developed and deployed independently and used together in the same back office.

- **One entry point**: users visit one address, log in once, and see the systems and menus their permissions allow.
- **No coupling between systems**: each business admin app (sub-app) is its own repository. Its frontend depends only on the shell library; its backend depends only on a declaration file and the HTTP API of the account and permission center.
- **Any frontend framework**: sub-apps can use React, Vue, Svelte, Angular or plain JS, mixed in the same portal; the portal only defines a manifest plus `mount` / `unmount`.
- **Any backend language**: a backend can integrate with zero code through a gateway, through an official SDK, or by calling the API directly; the authorization rules are implemented once, in the account and permission center.
- **One login, shared accounts**: login, accounts, sessions and system registration belong to the account and permission center, which hosts no business API.
- **Every system governs itself**: each system declares its own permissions, defines its own roles and decides who gets them. It has a super admin from the moment it is registered, who runs all of that without the top level; the top-level super admin can step in anywhere and appoints or replaces a system's super admin.
- **Relative paths and short codes**: a sub-app writes only relative paths and its own short permission codes; the portal adds the route prefix and the permission prefix.
- **New systems register themselves**: the first deploy of a backend registers the system in the portal and creates an account for its super admin. No keys to hand out, and no portal code, reverse proxy or CDN change.
- **Independent local development**: `bun dev` in a sub-app runs only that app, with the same login page and frame as production, against the staging API, with hot reload.
- **Independent upgrades**: each sub-app bundles its own framework; the portal, the shell library and every sub-app can be upgraded separately, without a joint release.

Not in 1.0: a runtime JS sandbox, several sub-apps running on one page at the same time, third-party login (OIDC), multi-tenancy, official SDKs for languages other than Go.

## Core concepts

Items marked "open source" in the table are parts provided by AdminGate; sub-apps and business backends are the adopter's own code.

| Name | What it is | Owner |
| --- | --- | --- |
| Portal | The single back-office address: login page, one menu panel with every system and page, dynamic sub-app loading, plus admin pages for admins, roles and systems. Written in React + Chakra UI 3; that is only the portal's own implementation and does not constrain the framework a sub-app chooses | Open source |
| Shell library (`admingate`) | Framework-agnostic frontend library that sub-apps depend on: manifest definition, login and tokens, request wrapper, permission checks, standalone local run | Open source |
| Framework adapter (`admingate/react`) | Generates `mount` / `unmount` and provides React-style hooks and components; 1.0 has React only, Vue and others are added on demand, and other frameworks can integrate without an adapter | Open source |
| Theme (`admingate/chakra`) | The portal's Chakra UI theme; sub-apps using Chakra import it to match the portal's look | Open source |
| Sub-app template (`create-admingate`) | `bun create admingate` generates a sub-app that runs and publishes out of the box, React + Chakra UI 3 by default | Open source |
| CLI (`admingate`) | A single Go binary: publishing and rolling back sub-apps, pushing business backends' declaration files; the `admingate` npm package downloads and verifies it, so frontend projects can run `bunx admingate` | Open source |
| Account and permission center (`admingate-server`) | A standalone Go service: login and tokens, admins, roles, permission codes, route tables, the system registry and versions, auditing, and the single decision point for every admin request | Open source |
| Official SDK | Thin library a business backend integrates in code; 1.0 has Go only, and every future language SDK must pass the conformance tests | Open source |
| Sub-app (app) | The frontend of one business admin, any framework, own repository, own releases, identified by a system code `code`, e.g. `orders` | Adopter |
| Business backend | Each system's own backend; serves that system's admin API and has an `admingate.yaml` declaration file in its repository | Adopter |

This document uses two example systems: the order system `orders` and the billing system `billing`.

## Architecture

The browser talks to only two kinds of address: the single domain the portal lives on, and each business system's own API. Every admin request is handed by the gateway or SDK to the internal port of the account and permission center for a decision; business backends hold no signing key and read no account data.

```mermaid
flowchart TB
  browser["Browser"]

  subgraph domain["One domain (the only entry point)"]
    portal["/ portal: login, menus, admin pages"]
    files["/apps/ static files of the sub-apps"]
    pub["/api/ public port"]
  end

  subgraph hub["admingate-server"]
    server["Accounts, roles, permission codes, route tables, app registry, audit"]
    internal["Internal port /internal/"]
  end
  db[("PostgreSQL")]

  subgraph backends["Business backends (deployed separately)"]
    orders["orders backend"]
    billing["billing backend"]
  end

  browser --> portal
  portal -->|"loads on entering a system"| files
  portal -->|"login, menus, administration"| pub
  pub --> server
  internal --> server
  server --> db
  browser -->|"API calls with the access token"| orders
  browser --> billing
  orders -->|"asks about every admin request"| internal
  billing --> internal
```

The portal is the only entry point: a shell that contains every business admin app. There is one set of accounts too, created and handed out at the top level; business systems have no accounts of their own and nobody signs up. There are two levels of administration:

| | Top-level super admin | Super admin of a system |
| --- | --- | --- |
| Where they come from | `admingate-server init-admin`, or appointed by another top-level super admin | The account `<code>-admin` is created when the system registers; the top level sets its password and hands it over, and appoints or replaces super admins later |
| What they manage | Accounts, sessions, systems, keys, releases, audit, and the permissions of every system | Roles, members and permission codes of their system |

### Key flows

**Login and sub-app loading.** The portal loads a sub-app only when the user enters that system; menus and route prefixes are generated by the portal from the registry and the permission codes.

```mermaid
sequenceDiagram
  participant B as Portal (browser)
  participant S as admingate-server
  participant F as /apps/
  B->>S: log in, or exchange the refresh cookie
  S-->>B: access token
  B->>S: GET /v1/auth/profile, GET /v1/apps
  S-->>B: permission codes, visible systems and their pages
  Note over B: renders the menu panel<br/>stops here without the page permission
  B->>F: load the entry file on entering /orders/
  F-->>B: ES module of the sub-app
  Note over B: mount(el, ctx)
```

**Authorizing one admin request.** Solid lines are requests, dashed lines are responses. Steps ② to ④ are identical for all three integration modes (gateway, SDK, direct API call); the decision happens only in the account and permission center.

```mermaid
sequenceDiagram
  participant B as Browser
  participant G as Gateway / SDK / the backend itself
  participant S as admingate-server
  participant H as Business handler
  B->>G: ① admin request + access token
  G->>S: ② /internal/v1/authz (original method, path, token, service key)
  Note over S: ③ check session and account, look up the route, compare permission codes
  S-->>G: ④ 200 + admin identity, or 401 / 403
  alt 200
    G->>H: ⑤ request + admin identity
    H-->>B: ⑥ business response
  else anything else, including a timeout
    G-->>B: rejected
  end
```

**Publishing and deployment.** Business backends and sub-apps each have their own pipeline and do not wait for each other; the only rule is that a new API goes live before the sub-app that uses it is published.

```mermaid
flowchart LR
  subgraph be["Business backend deploy"]
    push["admingate push"]
  end
  subgraph fe["Sub-app release"]
    publish["admingate publish"]
  end
  push -->|"declaration: permission codes, route table<br/>the first push registers the system and creates its super admin"| internal["Internal port"]
  publish -->|"uploads a new version directory"| files["/apps/"]
  publish -->|"registers the new version"| pub["Public port"]
```

## Repository layout

The open-source parts live in one monorepo and are released together; sub-apps and business backends live in the adopter's own repositories.

```
admingate/
├── server/                     Account and permission center (Go)
├── cli/                        CLI admingate (Go, single binary)
├── sdk/go/                     Go SDK (own go.mod, stdlib only)
├── apps/portal/                Portal (React + Chakra UI 3)
├── packages/admingate/         npm package: shell library, React adapter, Chakra theme, local portal frame, CLI command
├── packages/create-admingate/   Sub-app templates: React + Chakra UI (default), plain JS
├── api/openapi.yaml            API definition of the account and permission center
├── schema/                     Formats of the declaration file and the sub-app manifest
├── conformance/                Language-neutral SDK conformance tests
├── examples/                   Example sub-apps, example backend, gateway configuration
├── deploy/docker-compose.yml   One-command try-out environment
└── docs/                       Documentation in Chinese and English
```

- Two npm packages: `admingate` (everything a sub-app needs, split into entry points so an app bundles only what it imports) and `create-admingate` (templates). The portal is packaged as static files and an image, not on npm. The main entry depends on no frontend framework; React and Chakra are optional peer dependencies of their own entries.
- The account and permission center and the CLI ship binaries for each platform and images. The CLI does not depend on Node, so CI for a backend in any language can use it directly; frontend projects use the same binary through the npm wrapper.
- The Go SDK is released with its own tag (`sdk/go/vX.Y.Z`); business backends pull only this small module and none of the server's dependencies. SDKs for other languages will live under `sdk/<language>/`.

## Sub-app development

A sub-app can use any frontend framework: React, Vue, Svelte, Angular, Solid or plain JS. The portal and a sub-app share exactly one contract: the sub-app exports a manifest (which pages and menus it has and what permission each page needs) plus two functions, `mount` and `unmount`. The portal does not care which framework the sub-app uses internally, and the sub-app handles neither its route prefix nor login.

```ts
// src/app.ts — the sub-app entry, imported by the portal at runtime
import { defineApp } from 'admingate'

export default defineApp({
  code: 'orders',          // system code: route prefix /orders, permission prefix orders/
  name: 'Orders',
  pages: [                 // pure data: the portal renders menus and blocks pages without permission
    { path: 'list',   title: 'Orders',         perm: 'order:view',     menu: true },
    { path: 'refund', title: 'Approve refund', perm: 'refund:approve', menu: true },
  ],
  mount(el, ctx) { /* render the pages into el with any framework */ },
  unmount(el)    { /* destroy the instance, clear timers and global listeners */ },
})
```

When the portal calls `mount` it passes `ctx`; everything a page needs comes from it, and the code contains no environment-specific configuration:

| `ctx` provides | Purpose |
| --- | --- |
| `basePath` | This system's route prefix, e.g. `/orders`; the sub-app's own router uses it as basename |
| `user`, `can(perm)` | The current user; permission checks use short codes like `refund:approve`, which the shell expands to `orders/refund:approve` by code |
| `request()` | Request wrapper: prefixes `apiBase`, sends the access token, refreshes and retries automatically on 401 |
| `apiBase`, `getToken()` | For sending requests yourself |
| `navigate(path)` | Jump to another system, e.g. `/billing/invoices` |
| `on(event)` | Subscribe to logout, token refresh and other events |

### Framework adapters

An adapter generates `mount` / `unmount` and wraps `ctx` in the idioms of its framework. 1.0 ships the React adapter only; a Vue adapter `admingate/vue` is planned for 1.x, and the Vue code below shows the intended shape, subject to change at release:

```tsx
// React: admingate/react, provides useShell(), usePermission(), <Can>
import { defineApp } from 'admingate'
import { reactMount } from 'admingate/react'
import App from './App'   // App uses react-router with basename = useShell().basePath

export default defineApp({ code: 'orders', name: 'Orders', pages, ...reactMount(App) })
```

```ts
// Vue (planned for 1.x): admingate/vue, provides useShell() and a v-can directive
import { defineApp } from 'admingate'
import { vueMount } from 'admingate/vue'
import { createRouter, createWebHistory } from 'vue-router'
import App from './App.vue'

export default defineApp({
  code: 'billing', name: 'Billing', pages,
  ...vueMount(App, { router: base => createRouter({ history: createWebHistory(base), routes }) }),
})
```

Frameworks without an adapter (in 1.0, every framework except React) write `mount` / `unmount` by hand, about ten lines. 1.0's `examples/billing-vanilla` and the plain JS template show this style; Svelte, Angular and Solid examples follow in 1.x.

### Running standalone locally

```ts
// src/main.ts — entry for local bun dev
import { runStandalone } from 'admingate/standalone'
import app from './app'

runStandalone(app)   // starts the same frame as production (login page, menu, top bar) and mounts only this app
```

`runStandalone` loads the build output of the portal frame on demand, so the frame you see locally is the same one as in production. The frame runs inside a Shadow DOM and does not interfere with the sub-app's framework or global styles; the shell library itself still has no third-party runtime dependency. The portal owns only the frame; the sub-app picks its own component library for the content area. Sub-apps using Chakra UI import `admingate/chakra` to match the portal.

The manifest only references permission codes, it does not register them; the backend is the source of truth for permission codes, see "Account and permission center".

Local development: configure the addresses of the account and permission center and of this system's backend in `.env.development`, usually pointing to staging. `bun dev` opens the local page; log in with a test account. There is no need to start the portal or any other sub-app.

There are only two build requirements: produce one ES module entry, and load chunks by paths relative to the entry. The official templates use Vite: 1.0 ships React and plain JS templates, Vue and Svelte templates follow in 1.x. With any other build tool, meeting these two requirements is enough.

### Sub-app templates

Creating a sub-app takes one command:

```bash
bun create admingate orders
```

The default template uses the same stack as the portal: Vite, React 19, Chakra UI 3, react-router 7. Right after generation `bun dev` runs it and `bunx admingate publish` publishes it. It already contains:

- `src/app.ts`: `defineApp` and `reactMount`; the manifest is read from `app` in `admingate.config.ts`.
- `src/main.tsx`: local entry, calls `runStandalone`.
- `src/theme.ts`: imports `admingate/chakra`; `src/App.tsx` wraps the app in a Chakra Provider with it and sets up the router, with basename taken from `basePath`.
- An example list page: table, pagination, search; fetches data with `ctx.request()` and shows buttons with `<Can>`.
- An example form page: validation and submit, plus handling of missing permissions.
- `admingate.config.ts`: the manifest (`code` and `name` filled from the command arguments, pages and permissions) and the staging and production addresses; credentials are read from environment variables.
- `.env.development`: local development against staging.
- Build configuration: ES module entry and relative-path chunks already set up.

There is also a plain JS template (`bun create admingate orders --template vanilla`) as a reference for sub-apps that don't use React and write `mount` / `unmount` by hand.

## Portal

The portal is the single back-office address. At runtime it loads sub-apps dynamically from the registry; once deployed, it does not change when sub-apps change.

### Registry

Each sub-app has one row in the registry, written automatically by the publish tool:

| Field | Example | Meaning |
| --- | --- | --- |
| `code` | `orders` | System code, unique; also the route prefix and permission prefix. `admingate`, `api`, `apps`, `assets` and `login` collide with the portal's top-level paths and are reserved |
| `name` | Orders | Name in the menu panel |
| `entry` | `/apps/orders/1.4.0-a1b2c3/index.js` | Entry of the active version |
| `version` | `1.4.0-a1b2c3` | Version plus git short SHA |
| `protocol` | `1` | Sub-app protocol version, written automatically by the shell |
| `api_base` | `https://orders-api.example.com` | Address of this system's backend, used by `ctx.request()` |
| `pages` | Pages from the manifest | The portal renders menus and blocks pages without permission from it |
| `group` | Trading | Heading the system is listed under in the menu panel and the admin lists; empty for none |
| `sort`, `enabled` | `20`, `true` | Order in the menu panel; disabled systems are no longer shown |

### Loading

1. When the portal opens, it first exchanges the refresh cookie for an access token; if that fails, it shows the login page.
2. It calls `GET /v1/apps` for the systems visible to the current user and `GET /v1/auth/profile` for the permission codes, then renders the menu panel.
3. On entering `/orders/...`, it first checks the page list in the registry: if the user lacks permission for the current page, it shows the no-permission page directly and loads nothing.
4. Otherwise it loads the style files, `import`s the orders entry and calls `mount(content container, ctx)`; the sub-app's own router (basename `/orders`) takes over the rest of the path.
5. When switching to `/billing/...`, it first calls orders' `unmount` and disables (`disabled`) the styles orders added to the page while mounted, then loads billing. The styles are not removed and are re-enabled the next time orders is entered, so rules generated by CSS-in-JS are not lost either. Only one sub-app is mounted at a time.

If a sub-app fails to load, only that system shows an error page with a retry button; the other systems are unaffected.

### Frameworks and isolation

The portal provides no React, Vue or any other framework to sub-apps; each sub-app bundles its own framework and component library. Sub-apps can therefore use different frameworks and versions, and upgrading the portal or the shell does not require republishing sub-apps. The cost is that each system downloads its own framework code the first time it is opened; files live in versioned directories and can be cached long-term.

- **Styles**: the portal frame lives in a Shadow DOM and is unaffected by sub-apps' global styles. When a sub-app is unmounted, the portal disables the styles it added to the page (not removed; re-enabled when it is entered again); inside a sub-app, CSS Modules or prefixed class names are recommended.
- **JS**: the portal and sub-apps share one page and one global environment; 1.0 has no sandbox. Sub-apps clear timers and global listeners in `unmount`, which the templates already do.
- **Shared dependencies**: sharing one copy of a framework between sub-apps on the same framework (for example through an import map) is left as a later optimization, not a prerequisite for integration.
- **Legacy systems**: for systems that cannot be turned into an ES module entry (server-rendered pages, old admin UIs on other domains), 1.x provides an iframe mode: declare `type: iframe` at registration, and the portal passes the access token via `postMessage` and verifies the message origin.

### Asset addresses

A sub-app builds into one ES module entry `index.js` plus chunk files; chunks are loaded by paths relative to the entry (Vite `base: './'`), so the build does not need to know where it will be deployed. Files live by default under `/apps/` on the portal's own domain: no cross-origin requests and no CDN.

### Branding and configuration

Portal name, logo, primary color (CSS variables), default language and the address of the account and permission center are all set through a configuration file or environment variables, without code changes.

## Account and permission center

`admingate-server` is a standalone Go service. It manages only accounts and permissions and hosts no business API; the token signing keys exist only here.

### Data model

- **Admins**: one account per person, shared by all systems: username, name, password hash, enabled flag.
- **Sessions**: one per login, recording the refresh credential hash, creation and last activity time, expiry, source IP and browser, and whether it is revoked; see "Sessions and tokens".
- **Roles**: a set of permission codes; an admin can have several. A system's roles contain only its own codes and are managed by that system's super admins. Top-level roles, managed at the top, may span systems.
- **Super admins**: the top-level one holds every permission everywhere. A system's super admin holds every permission of that system, including ones added later, manages its roles and members, and has no say in other systems, accounts, keys or publishing.
- **Permission codes**: belong to a system, with a name, a type (menu or API) and a sort order.
- **Route tables**: each system's "method path → permission code" mapping, taken from the backend's declaration file and used to decide API permissions centrally.
- **Systems and versions**: the registry and the history of every publish; rollback picks from the version history.
- **Service keys and publish keys**: issued per system; several can be valid at once for rotation. Service keys let backends and gateways call the internal API; publish keys let CI publish sub-apps. Each can act only on its own system.
- **Registering**: on the first deploy a backend generates its own service key and sends it with its declaration. The system is created, the key becomes its service key, and the account `<code>-admin` is created as its super admin. The top level sets that account's password and hands it over. Accounts come only from the top level; systems have none of their own.
- **Audit log**: every change to the data above, plus logins, publishes, rollbacks and kicked sessions, with actor, time, and before and after values.

Storage: the first version supports PostgreSQL only, with tables in a configurable schema.

### Permission codes

- **Format**: `system/module:action`, e.g. `orders/refund:approve`. The account and permission center's own codes use the `admingate/` prefix, e.g. `admingate/roles:write`.
- **Short codes in code**: sub-apps, declaration files and SDKs write only `refund:approve`; the prefix is added from the system code.
- **The backend is the source of truth**: the backend is what blocks API calls, so the permission catalogue and the route table are written in the backend's `admingate.yaml` and pushed on deploy; the frontend manifest only references them.
- **Own system only**: a service key can push only its own system's permission codes and route table.
- **Undeclared means denied**: a route not found in the route table is always rejected. This rule is implemented once, in the account and permission center, and shared by all integration modes.
- **Never deleted automatically**: permission codes removed from a declaration are only marked unused and taken offline manually in the admin pages, so one deploy cannot wipe out role grants by mistake.

### API

`api/openapi.yaml` is authoritative; paths carry the version `/v1`.

| Endpoint | Caller | Auth | Purpose |
| --- | --- | --- | --- |
| `POST /v1/auth/login` | Portal, sub-app local login page | None | Login: returns an access token and sets the refresh cookie |
| `POST /v1/auth/refresh` | Shell | Refresh cookie | Gets a new access token and rotates the refresh credential |
| `POST /v1/auth/logout` | Shell | Refresh cookie | Revokes the current session |
| `GET /v1/auth/profile` | Portal, shell | Access token | Current user, roles, permission codes, super admin flag |
| `POST /v1/auth/password` | Portal | Access token | Changes one's own password and revokes one's other sessions |
| `GET /v1/apps` | Portal | Access token | Systems in which the current user has at least one permission code or is super admin |
| `/v1/admin/admins`, `/v1/admin/admins/{id}/sessions`, `/v1/admin/roles`, `/v1/admin/permissions`, `/v1/admin/apps` (including `/{code}/versions`, `/{code}/keys`), `/v1/admin/audit` | Portal admin pages | Access token + `admingate/*` permissions | Admins, sessions (kick), roles, permission codes, systems and versions, keys, audit log |
| `/v1/admin/apps/{code}/members`, `/roles`, `/permissions` | Portal, a system's own management pages | Access token of a super admin of that system | That system's members, roles and permission codes |
| `POST /v1/apps/register`, `POST /v1/apps/rollback` | CLI | Publish key, or access token + `admingate/apps:publish` | Register a new sub-app version, roll back |
| `PUT /internal/v1/apps/{code}/manifest` | CLI (`admingate push`) | Service key | Push the declaration file: permission catalogue and route table; the first push registers the system |
| `/internal/v1/authz` (any method) | Gateways, SDKs, directly integrated backends | Service key | Decides one request by its original method and path: 200 with admin headers if allowed, otherwise 401 or 403 |
| `POST /internal/v1/introspect` | Backends that need to look up the admin separately | Service key | Validates an access token and returns admin ID, name, permission codes, super admin flag |
| `GET /healthz`, `GET /readyz`, `GET /metrics` | Load balancers, monitoring | None, internal port only | Liveness, readiness, Prometheus metrics |

`/internal/v1/authz` understands both gateway conventions for the original request headers: `X-Original-Method` / `X-Original-URI` (Nginx) and `X-Forwarded-Method` / `X-Forwarded-Uri` (Traefik, Caddy).

### Secure defaults

- Passwords are hashed with argon2id; failed logins are rate-limited per account and per IP.
- The `/internal/` endpoints listen on a separate internal port that is not behind the public reverse proxy.
- The database stores only hashes of keys. Keys created in the portal are shown once; the service key a backend generates on its first deploy exists only in the backend's own file.
- An admin without any permission can log in and read their own profile but sees no system.

## Business backend integration

A business backend in any language can integrate in one of three ways. All three are decided by the account and permission center, so the rules are implemented once and behave identically; the business backend holds no JWT key and does not read the account and permission center's database.

| Mode | Code the backend writes | Suited for |
| --- | --- | --- |
| Gateway forward auth (recommended default) | 0 lines, only reads request headers | Any language behind Nginx, Traefik, Caddy, Envoy or a K8s Ingress |
| Official SDK | A few lines | Fine-grained checks in code, or no gateway in front |
| Direct HTTP API call | About 50 lines | Languages without an official SDK |

### Declaration file admingate.yaml

Each backend repository has one declaration file with that system's permission catalogue and route table. On deploy, `admingate push` sends it to the account and permission center with its service key. All three integration modes share this one file.

```yaml
version: 1
app: orders
permissions:
  - { code: "order:view",     name: "View orders" }
  - { code: "refund:approve", name: "Approve refunds" }
routes:
  - { match: "GET /admin/orders",                perm: "order:view" }
  - { match: "POST /admin/refunds/{id}/approve", perm: "refund:approve" }
  - { match: "GET /admin/health",                perm: "public" }
```

- Routes match on "method path" and support path parameters such as `{id}`.
- Undeclared routes are always rejected; routes that explicitly need no permission use `public`.
- Permission codes are short codes; the system prefix is added on push.

### Mode 1: gateway forward auth

1. The request reaches the business system's gateway, which forwards the original method, path and `Authorization` to the account and permission center at `/internal/v1/authz?app=orders`.
2. The account and permission center validates the token, looks up the required permission code in the route table and decides. The validation result for a token is cached for 20 seconds in the account and permission center.
3. If allowed, it returns 200 with admin headers; not logged in returns 401, no permission returns 403, and the gateway returns the rejection to the browser as is.
4. The gateway adds the admin headers to the request and forwards it to the business backend.

The business backend reads the admin from the request headers:

| Header | Content |
| --- | --- |
| `X-Admingate-Admin-Id` | Admin ID |
| `X-Admingate-Admin-Name` | Admin name (URL-encoded) |
| `X-Admingate-Permissions` | The admin's permission codes in this system, short codes, comma-separated |
| `X-Admingate-Super` | Whether the admin is a super admin |

Nginx example:

```nginx
location /admin/ {
    auth_request /_admingate_authz;
    auth_request_set $hub_admin $upstream_http_x_admingate_admin_id;
    auth_request_set $hub_perms $upstream_http_x_admingate_permissions;
    proxy_set_header X-Admingate-Admin-Id    $hub_admin;   # overwrites any header of the same name sent by the client
    proxy_set_header X-Admingate-Permissions $hub_perms;
    proxy_pass http://orders_backend;
}

location = /_admingate_authz {
    internal;
    proxy_pass http://admingate_internal/internal/v1/authz?app=orders;
    proxy_pass_request_body off;
    proxy_set_header Content-Length "";
    proxy_set_header X-Original-Method $request_method;
    proxy_set_header X-Original-URI    $request_uri;
    proxy_set_header X-Admingate-Service-Key $admingate_service_key;
}
```

Traefik `forwardAuth`, Caddy `forward_auth`, Envoy `ext_authz` and the ingress-nginx `auth-url` annotation all follow the same pattern. 1.0's `examples/nginx/` provides a complete Nginx configuration, and its README covers the key points for Traefik and Caddy; complete example configurations for Traefik, Caddy, Envoy and ingress-nginx follow in 1.x.

Security prerequisites, mandatory:

- The business backend accepts traffic only from the gateway and cannot be reached directly.
- The gateway must overwrite the `X-Admingate-*` request headers with the values returned by the account and permission center and must never pass through client-supplied headers of the same name.
- Browser `OPTIONS` preflight requests skip authorization; the gateway or the business backend allows cross-origin requests from the portal's domain.

### Mode 2: official SDK

The SDK is thin: its middleware calls the same `/internal/v1/authz` endpoint and caches by token, method and path for 10 seconds, caching only allowed results; the route table comes from the declaration file and is not written again in code.

```go
hub := admingate.New(admingate.Config{
	BaseURL:    os.Getenv("ADMINGATE_URL"),         // internal address of the account and permission center
	AppCode:    "orders",
	ServiceKey: os.Getenv("ADMINGATE_SERVICE_KEY"),
})
mux.Handle("/admin/", hub.Middleware(adminHandler)) // decides by the route table in admingate.yaml

// in a handler
me := admingate.FromContext(ctx)              // admin ID, name, permission codes, super admin flag
if !admingate.Can(ctx, "refund:approve") { /* fine-grained check */ }
```

- If the account and permission center times out, is unavailable or returns an error, the request is always rejected, never allowed.
- When a gateway in front already does forward auth, use the `admingate.FromHeaders` middleware instead; it only parses the headers and does not check again.
- The first version has an official SDK for Go only; Node/TS, Java and Python are added on demand.

### Conformance tests

The repository's `conformance/` directory provides a language-neutral test suite: a fake account and permission center plus a set of JSON test cases covering undeclared routes, missing permissions, disabled accounts, an unavailable account and permission center, super admins and cache expiry. Every language SDK must pass this suite before release, and community SDKs are accepted by the same standard.

### Mode 3: direct HTTP API call

1. On deploy, push the declaration file with `admingate push`; this step is language-independent.
2. For every admin API request, send the original method, path and `Authorization` to `/internal/v1/authz?app=<code>` with the service key.
3. Allow only on 200 and read the admin from the response headers; reject in every other case, including timeouts and network errors. Results may be cached, only 200s, for no more than 10 seconds (the account and permission center already caches for 20 seconds, so the total stays within 30 seconds).

### Approaches not taken

Local signature verification with a public key in the business backend, with permission codes inside the token: disabling an account or changing permissions would only take effect when the token expires, and the token grows with the number of permissions. Not in the first version; kept as a possible later option.

## Sessions and tokens

Login yields two things: a short-lived access token and a long-lived refresh credential. The access token is used to call the account and permission center and the business backends; the refresh credential is used only to obtain new access tokens.

|  | Access token | Refresh credential |
| --- | --- | --- |
| Form | JWT carrying the session ID `sid` | Random string; the database stores only its hash |
| Lifetime | 15 minutes by default | 7 days by default, invalid after 24 hours idle; both configurable |
| Stored in | Page memory only, held by the shell | An httpOnly, Secure, SameSite=Strict cookie with path limited to `/api/v1/auth/` |
| Sent as | `Authorization: Bearer`, also works cross-origin to business backends | Sent by the browser automatically only on refresh and logout |

### Lifecycle

1. **Login**: `POST /v1/auth/login` checks the password, creates a session record, returns the access token and sets the refresh cookie.
2. **Page reload**: the in-memory token is lost; the shell first calls `POST /v1/auth/refresh`, and if the cookie is valid the user gets a new token without noticing.
3. **Refresh**: when the access token is about to expire, or a backend returns 401, the shell refreshes once and retries the original request; concurrent requests trigger only one refresh. Only if refresh fails does it go to the login page, returning to the original page after login.
4. **Rotation**: every refresh issues a new refresh credential. If the old credential is used again within 10 seconds, the same new set is returned (so several tabs can refresh at once); if the old credential is still used after 10 seconds, it is treated as stolen and the whole session is revoked.
5. **Logout**: `POST /v1/auth/logout` revokes the session and clears the cookie.

### Immediate revocation

- Every `authz` and `introspect` checks whether the session is revoked and the account disabled, not just the signature.
- Logout, disabling an account, changing a password and an admin kicking a session in the admin pages all revoke the affected sessions. Every system rejects within 30 seconds at the latest: the account and permission center caches a token's validation result for at most 20 seconds, and the SDK caches an allowed result for at most another 10 seconds. In gateway mode every request calls `authz`, so without gateway caching the latest is 20 seconds; if a gateway caches authorization results itself, keep that cache at 10 seconds or less.
- Changes to roles or permissions likewise take effect in every system within 30 seconds (the same in gateway and SDK mode), without logging in again.

### Local development

A sub-app running locally on `localhost` cannot get the refresh cookie for the staging domain. The account and permission center offers the switch `DEV_LOGIN_ORIGINS`: only for the listed local origins, the login and refresh responses include the refresh credential in the body, and the shell stores it in `sessionStorage` in standalone mode. The switch is for staging only; the server refuses to start if it is set in production.

## Trust boundaries and security

The system has four trust levels; each trusts only the level below it:

1. **Browser**: fully untrusted. Every header, parameter and token it sends is verified on the server.
2. **Frontend code of the portal and sub-apps**: they run on the same page in the same JS environment and can get the same access token, so **any sub-app is equivalent to the portal itself**. Whether a sub-app may go live is controlled by publish permissions.
3. **Gateways and business backends**: hold their system's service key and can only ask for authorization decisions and push declaration files on behalf of their own system.
4. **Account and permission center**: the only decision point, and the only place holding the signing keys and account data.

| Risk | Countermeasure |
| --- | --- |
| A malicious or vulnerable sub-app reads the token and calls other systems | Putting a sub-app live is equivalent to changing the portal's code: publishing requires the system's publish key or the `admingate/apps:publish` permission, every publish is audited, and the portal shows who published. The portal's CSP only allows scripts from `/apps/` on its own domain. The first version has no JS sandbox, and the documentation's front page says so |
| Static files are tampered with | Only the publish channel can write the `/apps/` storage; the web server only reads it. Every publish is a new directory and never overwrites old files |
| Access token stolen | Kept only in memory, expires in 15 minutes; the refresh credential is an httpOnly cookie that page scripts cannot read; a stolen refresh credential is caught by rotation detection and the whole session revoked |
| Cross-site requests against the refresh endpoint | The cookie is SameSite=Strict, and the refresh and logout endpoints also require `Origin` to be the portal's domain |
| Forged `X-Admingate-*` request headers | The gateway must overwrite these headers and the business backend accepts only gateway traffic; see "Mode 1: gateway forward auth" |
| Service key leaked | One key can only query its own system's authorization decisions and push its own system's declaration file, and cannot see other systems' permission codes. Several keys can be valid at once for rotation without downtime; the database stores only hashes |
| A system is registered under someone else's name | Only callers on the internal network can register, and only a code that has no service key yet; the real backend's deploy then fails visibly. The registration grants nothing outside that code and cannot publish into the portal. Revoke the key in the portal and create a new one |
| A system's super admin reaches beyond the system | Its roles can hold only that system's codes; accounts, keys, publishing and system settings stay at the top, because published code runs in the portal and could act as any user |
| One system accessing another beyond its rights | The `app` parameter of `authz` must match the system the service key belongs to; returned permission codes include only that system's |
| A backend forgets a declaration and an endpoint is left open | Undeclared routes are always rejected; there is no default allow |
| Brute-force login | argon2id hashes; rate limits per account and per IP; the account is locked temporarily after consecutive failures |
| Internal endpoints exposed to the internet | `/internal/` and `/metrics` listen only on the internal port, separate from the public port |
| After-the-fact investigation | Every change to accounts, roles, permissions, keys, publishes, rollbacks and sessions is written to the audit log, searchable in the portal |

## Publishing and rollback

Publishing a sub-app is one command, provided by the CLI `admingate`; frontend projects use it directly through the npm wrapper as `bunx admingate`, and no project writes its own deploy script.

```bash
bunx admingate publish --env staging
```

The command does the following in order:

1. **Check**: reads the portal's `/admingate-portal.json` and stops if the portal does not support this app's protocol version.
2. **Build**: runs the project's build command (default `bun run build`) and produces the entry `index.js` and chunk files.
3. **Upload**: uploads to `<root>/<code>/<version>/`; every publish is a new directory and never overwrites old files. Upload methods are pluggable: the first version supports an SSH directory, S3-compatible storage and a local directory (for the try-out environment and CI).
4. **Register**: calls `POST /v1/apps/register` with `code`, `name`, `entry`, `version`, `protocol`, `api_base` and the page list. The portal switches to the new version at once; users see it on reload.

When a business backend deploys, it runs `admingate push` with the same tool to push its declaration file; see "Business backend integration".

Differences between environments are written in the sub-app repository's `admingate.config.ts`:

```ts
export default {
  app: { code: 'orders', name: 'Orders', pages: [ /* the manifest */ ] },   // written once, shared by the sub-app and the publish command
  environments: {
    staging: {
      server: 'https://admin-staging.example.com/api',
      apiBase: 'https://orders-api-staging.example.com',
      upload: { type: 'ssh', host: 'static-staging', dir: '/srv/admin/apps' },
    },
    production: {
      server: 'https://admin.example.com/api',
      apiBase: 'https://orders-api.example.com',
      upload: { type: 's3', bucket: 'admin-apps', prefix: 'apps', region: 'us-east-1' },   // endpoint is optional, for S3-compatible storage
    },
  },
}
```

### Versions and rollback

- Every registration adds a version history entry; storage keeps the files of the last 10 versions by default.
- Rollback does not rebuild: pick a previous version in the portal's admin pages, or run `bunx admingate rollback --env production <version>`, which points `entry` back to the old address.

### Publish authorization

In CI, each system uses its own publish key (generated on the portal's system admin page; it can publish only that one system). Manual publishes and rollbacks use one's own account and need the `admingate/apps:publish` permission. The backend's `admingate push --service-key-file` needs no credential prepared in advance: it generates the service key itself and stores it next to the backend, see "Account and permission center". The CLI reads the other credentials from environment variables; they never go into the repository.

## Deployment

The recommended setup puts the portal, the account and permission center and the sub-app static files under three paths of one domain. These three are configured once; adding systems later never touches the reverse proxy.

| Path | Points to |
| --- | --- |
| `/` | Portal static files |
| `/api/` | Public port of `admingate-server` |
| `/apps/` | Storage of sub-app static files (directory or object storage) |

With a single domain, the portal, sub-apps and the account and permission center make no cross-origin requests to each other; the refresh cookie is sent only to `/api/v1/auth/` on this domain, and one login works for every system. Only business backends live on their own domains and allow cross-origin requests from the portal's domain; the access token travels in a header and does not rely on cookies.

### Quick try-out

`docker compose up` starts PostgreSQL, `admingate-server` and the portal (the same nginx also serves the sub-app files under `/apps/`); the example Go backend is started on demand with `--profile example`. The super admin is created with the `admingate-server init-admin` command; the password is shown only once, in the command output.

The README's quick start builds on this in a few steps: push the declaration files with `admingate push`, which registers the two systems, publish the two example sub-apps with `admingate publish --env local`, and start the example backend. After that you can create your own sub-app from the template, add a `local` environment pointing at the try-out environment, and publish it to the same portal.

### Production deployment

- `admingate-server` is a single binary or image, configured entirely through environment variables: database address, JWT keys, token lifetimes, and the public and internal listen addresses.
- Database migrations run automatically at startup; upgrades only apply backward-compatible migrations.
- The portal is static files and can be served by any web server or object storage; the portal configuration is read at startup, so changing it does not require a rebuild.
- Business backends reach the internal endpoints of `admingate-server` through an internal address.

### Availability and operations

The account and permission center sits on the path of every admin request; its availability is the availability of the whole back office.

- **Multiple instances**: `admingate-server` keeps no local state; production runs at least two instances. Sessions and data are in PostgreSQL; token validation results are cached in each instance's memory for 20 seconds, plus at most 10 seconds of allow caching in the SDK, so revocation takes effect within 30 seconds, with no Redis needed.
- **Signing key rotation**: several signing keys can coexist, distinguished by `kid`. New tokens are signed with the new key; the old key is kept until all old tokens have expired, then removed.
- **Database upgrades**: migrations only make backward-compatible changes, so old and new instances can run side by side during a rolling upgrade.

Behaviour under failure:

| Failure | Behaviour |
| --- | --- |
| Account and permission center fully unavailable | New logins fail; admin requests that miss the cache are always rejected (never allowed); open pages show an error message. Users of the business systems' customer-facing frontends are unaffected |
| Database unavailable | Same as above; requests whose cache entry is still valid (within 20 seconds in the account and permission center, 10 seconds in the SDK) still work |
| A sub-app's files are missing or broken | Only that system shows an error page, the others work normally; roll back to the previous version in the portal |
| A business backend is unavailable | Only that system's pages are affected |

Performance targets, verified by load testing before the 1.0 release:

- `authz` adds p99 latency under 2 ms on the gateway side on a cache hit, and under 20 ms on a miss.
- A single instance handles 3000 `authz` calls per second.

Monitoring: the internal port provides `/healthz`, `/readyz` and Prometheus-format `/metrics`, including per-system `authz` counts and results (allow, 401, 403, undeclared route), latency, cache hit rate, failed logins, and publish and rollback counts. Logs are JSON with a request ID. Recommended alerts: a rising `authz` error rate; a sudden jump in "undeclared route" rejections for a system, which usually means the declaration file was not updated.

## Version compatibility

Every part is released independently; the rules below ensure that upgrading one side does not break the other.

| Subject | Rule |
| --- | --- |
| Sub-app protocol | `protocol` in the manifest is written automatically by the shell. The portal build generates `/admingate-portal.json` listing the supported protocol versions; `admingate publish` reads this file first and refuses to publish if unsupported, avoiding a blank screen after publishing |
| Portal and shell upgrades | Sub-apps bundle their own framework, so upgrading the portal or the shell does not require republishing sub-apps; the portal supports at least the current and the previous protocol version |
| Sub-app manifest and `ctx` | Fields are only added, never changed; the portal ignores fields it does not know, and if a sub-app uses a `ctx` capability the portal does not provide yet, the shell reports a clear error |
| Account and permission center API | `/v1` only gains fields, endpoints and error codes, never changes meanings or removes anything, and clients treat unknown error codes as generic errors; breaking changes go to `/v2`, and the old version is kept for at least one major version cycle |
| Declaration file | Top level carries `version: 1`; the account and permission center accepts the current and the previous format version |
| Gateway headers | `X-Admingate-*` is frozen in 1.0; later only new headers are added, existing ones are never changed or removed |
| Language SDKs | Each states the minimum account and permission center version it supports; conformance tests are grouped by version, and an SDK declares which group it passes |

## Open-source conventions

The open-source repository holds only generic capabilities; no specific company's business, branding, domains, keys or deployment details go into it. Adopters plug in through configuration.

| Aspect | Requirement |
| --- | --- |
| License | Apache-2.0 (includes a patent grant, more comfortable for companies) |
| No business specifics | Code, default configuration and examples use only `example.com` and generic example systems; name, logo, primary color and default language are all configurable |
| Pluggable | Storage in 1.0 is PostgreSQL only; file upload supports an SSH directory, S3-compatible storage and a local directory; login in 1.0 is username and password only, with an extension point for OIDC |
| Any frontend framework | The shell depends on no frontend framework; the portal uses React + Chakra UI 3 as its own implementation only, and sub-apps are unconstrained. 1.0's `examples/` provides React and plain JS sub-apps, and CI mounts them in the same portal and runs them together |
| Backend integration | 1.0 provides the Go SDK and an Nginx gateway forward-auth example, both exercised in CI; `authz` is a plain HTTP endpoint, so other languages can integrate from the API documentation |
| Localized text | The portal and the shell ship English and Chinese, and the text can be overridden; documentation exists in both Chinese and English |
| API conventions | The account and permission center API is described with OpenAPI, the declaration file and the sub-app manifest with JSON Schema; paths carry `/v1`, and breaking changes happen only in major versions |
| Releases | npm packages, the server, the CLI and the SDK all follow semantic versioning, with every version recorded in the CHANGELOG |
| Getting started | The README's quick start: after `docker compose up`, publish the two example sub-apps and start the example backend; then create a sub-app from the template and publish it to the same portal |
| Security | SECURITY.md and a vulnerability reporting channel; the README's "Security model" section states that there is no JS sandbox between sub-apps, the secure defaults, the gateway forward-auth prerequisites and the three super-admin-level permissions |
| Quality | GitHub Actions runs tests and builds; official SDKs must pass the `conformance/` tests; every rejection rule of the account and permission center has a test |
| Community | CONTRIBUTING.md, issue and PR templates, code of conduct; community SDKs for new languages are accepted by the conformance tests, new framework adapters by an example sub-app that runs |

### Implementation constraints: full features, light code

Every capability described in this document is built in full; lightness shows in how it is built, and the following rules bound code size and dependencies:

- **Server**: Go standard library `net/http` only, no web framework and no ORM. The only third-party dependencies are the PostgreSQL driver and `golang.org/x/crypto` (argon2id).
- **Go SDK**: standard library only, so a business backend importing it gains no indirect dependencies.
- **CLI**: a single Go binary with one extra dependency, a YAML parser, used to turn the declaration file into JSON before pushing, so the server only handles JSON. S3-compatible upload implements only the signed requests it needs, without a full cloud vendor SDK.
- **Shell**: no third-party runtime dependencies; React and Chakra are only optional peer dependencies.
- **Portal and templates**: only React, Chakra UI 3 and react-router, no other UI or state management library; the first screen loads only the frame, and sub-apps load when used.
- **No speculative abstractions**: no interface layer where there is a single implementation; configuration exposes only values that really need changing; no extension structures for requirements nobody has raised.
- **Dependencies need a reason**: any new dependency must come with a note in the PR explaining why the standard library or existing code cannot do the job.

## Roadmap

Go straight to a stable 1.0: the API and the sub-app protocol are fixed once, and only compatible changes follow. The official backend SDK is Go only at first.

1. **1.0 stable (all at once)**
    - Account and permission center: login, sessions and refresh, admins, roles, permission codes, route tables, roles and super admins per system, system registration and versions, service and publish keys, the `authz` and `introspect` internal endpoints, auditing, health checks and metrics.
    - Frontend: the shell (framework-agnostic), the React adapter, the Chakra theme package, the portal (React + Chakra UI 3), sub-app templates (React + Chakra UI 3, plus a plain JS template that proves the protocol does not depend on a framework).
    - Backend: Go SDK, conformance tests (Go only at first), an Nginx gateway forward-auth example (with key points for Traefik and Caddy).
    - CLI: `publish`, `rollback`, `versions`, `push`; upload to an SSH directory, S3-compatible storage or a local directory.
    - Deployment: docker compose try-out environment, production deployment documentation.
    - Frozen: the account and permission center API `/v1`, the declaration file format, the gateway headers, the sub-app protocol (manifest and `ctx`).
    - Acceptance: a real admin frontend as a sub-app and a real Go backend integrated with the Go SDK run login, menus, API permission enforcement, publishing and rollback on staging; a sub-app created from the template and a plain JS sub-app are switched between in the same portal; the Go SDK passes the conformance tests; the performance targets in "Availability and operations" are met.
2. **1.x on demand (all compatible changes that do not affect integrated systems)**
    - Adapters for Vue and other frameworks, Vue, Svelte and other templates, Svelte, Angular and Solid example sub-apps; official Node/TS, Java and Python SDKs; complete example configurations for Traefik, Caddy, Envoy and ingress-nginx; iframe integration for legacy systems; OIDC login; shared dependencies between sub-apps on the same framework.
