# Changelog

All notable changes are documented here. The project follows [Semantic Versioning](https://semver.org/).

## Unreleased (1.0.0)

First release. Frozen contracts: the `/v1` API, the `admingate.yaml` declaration format
(version 1), the `X-Admingate-*` gateway headers and sub-app protocol 1 (manifest and `ctx`).

### Server (`admingate-server`)

- Login with argon2id passwords, per-IP and per-username rate limits, account lockout,
  case-insensitive usernames; password change.
- Sessions: 15-minute JWT access tokens (HS256, several signing keys by `kid`), rotating
  refresh credential in an `HttpOnly`, `SameSite=Strict` cookie with reuse detection,
  absolute and idle expiry, `Origin` checks, dev-login mode for local sub-app development
  (refused in production).
- Admins, roles, permission codes and delegation limits for non-super admins; app registry
  with versions, rollback and version retention; service and publish keys (hashed, shown
  once); audit log; admin session listing and kick.
- `/internal/v1/authz` (nginx and Traefik/Caddy header conventions, deny-by-default route
  tables, fail-closed), `/internal/v1/introspect`, declaration push; revocation reaches
  every system within 30 seconds.
- Separate internal port with `/healthz`, `/readyz`, Prometheus `/metrics`; JSON logs with
  request IDs; automatic forward-only migrations; `init-admin` subcommand.

### Frontend

- `@admingate/shell`: framework-agnostic `defineApp`, `ctx` (`request` with refresh-and-retry,
  `can`, `navigate`, events), `runStandalone` for local development inside the real portal frame.
- `@admingate/shell-react`: `reactMount`, `useShell`, `usePermission`, `<Can>`.
- `@admingate/chakra-theme`: the portal's Chakra UI 3 theme.
- `@admingate/portal`: login, app switcher, menus, sub-app loading with per-app error and
  no-permission views, admin pages (admins, roles, apps, versions, keys, permissions, audit),
  account page; Shadow DOM frame; English and Chinese UI; runtime `config.json` branding.
- `create-admingate`: React + Chakra UI 3 and plain JS templates.

### Tooling and backends

- `admingate` CLI: `publish`, `rollback`, `versions`, `push`; upload to an SSH directory,
  S3-compatible storage (SigV4) or a local directory; distributed as a Go binary and the
  `admingate` npm package.
- Go SDK (`sdk/go`, stdlib only): `Middleware`, `FromHeaders`, `FromContext`, `Can`,
  `Introspect`; passes the language-neutral `conformance/` suite.
- `api/openapi.yaml`, JSON Schemas for the declaration file and the sub-app manifest.
- Examples: React and plain JS sub-apps, a Go backend (SDK and gateway modes), an nginx
  forward-auth gateway; `deploy/docker-compose.yml` try-out environment and a production
  nginx configuration.
- Documentation in English and Chinese; GitHub Actions CI.
