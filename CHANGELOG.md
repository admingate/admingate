# Changelog

All notable changes are documented here. The project follows [Semantic Versioning](https://semver.org/).

## Unreleased (1.0.0)

Latest pre-release: 1.0.0-rc.3. Skip 1.0.0-rc.2: it has no npm packages.

First release. Frozen contracts: the `/v1` API, the `admingate.yaml` declaration format
(version 1), the `X-Admingate-*` gateway headers and sub-app protocol 1 (manifest and `ctx`).

Upgrading from 1.0.0-rc.1: stop the old server instances before starting the new ones. Saving
an admin's roles on an old instance would also drop the roles granted within apps.
Existing roles become top-level roles and keep working. Existing apps have no super admin of
their own until a top-level super admin appoints one (Admin → Accounts → Edit access).

### Server (`admingate-server`)

- Login with argon2id passwords, per-IP and per-username rate limits, account lockout,
  case-insensitive usernames; password change.
- Sessions: 15-minute JWT access tokens (HS256, several signing keys by `kid`), rotating
  refresh credential in an `HttpOnly`, `SameSite=Strict` cookie with reuse detection,
  absolute and idle expiry, `Origin` checks, dev-login mode for local sub-app development
  (refused in production).
- Every app governs itself: its own roles (only its own codes), its own members and at least
  one super admin from the moment it is created, who holds every permission of the app,
  including later ones, and nothing outside it. Top-level super admins appoint them;
  top-level roles may span apps.
- Apps can be grouped (`group`, migration 004); `GET /v1/admin/roles` returns the roles of every app.
- Apps register themselves: the first deploy of a backend creates the app, its service key and
  the account `<code>-admin`, its super admin. Accounts are created at the top level only.
- Accounts, permission codes and delegation limits for non-super admins; app registry
  with versions, rollback and version retention; service and publish keys (hashed, shown
  once); audit log; admin session listing and kick.
- `/internal/v1/authz` (nginx and Traefik/Caddy header conventions, deny-by-default route
  tables, fail-closed), `/internal/v1/introspect`, declaration push; revocation reaches
  every system within 30 seconds.
- Separate internal port with `/healthz`, `/readyz`, Prometheus `/metrics`; JSON logs with
  request IDs; automatic forward-only migrations; `init-admin` subcommand.

### Frontend

- npm `admingate`, the one package a sub-app installs (it replaces the `@admingate/*` packages
  of 1.0.0-rc.1): framework-agnostic `defineApp` and `ctx` (`request` with refresh-and-retry,
  `can`, `navigate`, events); `admingate/react`: `reactMount`, `useShell`, `usePermission`,
  `<Can>`; `admingate/chakra`: the portal's Chakra UI 3 theme; `admingate/standalone`:
  `runStandalone` for local development inside the real portal frame.
- Portal (static files and image): login, a top bar with the pages of the current app and one
  menu panel (every app the user may enter, by group, with search), a mark and colour of its own
  for every app, sub-app loading with per-app error and no-permission views, admin pages
  (accounts, roles and permissions split by app, with filters; apps with settings, versions and
  keys; audit), members and roles inside every app,
  account page; Shadow DOM frame; English and Chinese UI; runtime `config.json` branding.
- Sign-in page: new layout, show password, and "Remember username and password" (the password is kept by
  the browser's password manager, never in `localStorage`).
- Members, roles and permissions of an app open inside the app (`/<code>/_access`).
- `create-admingate`: React + Chakra UI 3 and plain JS templates.

### Tooling and backends

- `admingate` CLI: `publish`, `rollback`, `versions`, `push`; upload to an SSH directory,
  S3-compatible storage (SigV4) or a local directory; distributed as a Go binary;
  `bunx admingate` downloads it once and checks it against the SHA-256 table in the npm package.
  `push --service-key-file` creates the backend's service key on the first deploy and registers the app.
- Go SDK (`sdk/go`, stdlib only): `Middleware`, `FromHeaders`, `FromContext`, `Can`,
  `Introspect`; passes the language-neutral `conformance/` suite.
- `api/openapi.yaml`, JSON Schemas for the declaration file and the sub-app manifest.
- Examples: React and plain JS sub-apps, a Go backend (SDK and gateway modes), an nginx
  forward-auth gateway; `deploy/docker-compose.yml` try-out environment and a production
  nginx configuration.
- Documentation in English and Chinese; GitHub Actions CI.
