# AdminGate 1.0 — Implementation Spec

This file is the single source of truth for every contract between AdminGate parts
(server, CLI, SDK, shell, portal, templates). Product-level design lives in
`docs/zh/design.md`. If code and this file disagree, fix one of them in the same PR.

Names used below:

| Thing | Value |
| --- | --- |
| Go module (server + CLI) | `github.com/admingate/admingate` (root `go.mod`) |
| Go SDK module | `github.com/admingate/admingate/sdk/go` (own `go.mod`, stdlib only), package name `admingate` |
| npm packages | `admingate` (shell library, `admingate/react`, `admingate/chakra`, `admingate/standalone`, CLI command), `create-admingate` (templates) |
| Binaries | `admingate-server`, `admingate` (CLI) |
| Protocol version (sub-app ⇄ portal) | `1` |
| Declaration file version | `1` |

## 1. Implementation constraints

- Server: Go stdlib `net/http` + `log/slog`. Third-party deps: `github.com/jackc/pgx/v5` and `golang.org/x/crypto` (argon2id) only. No web framework, no ORM, plain SQL.
- SDK: stdlib only.
- CLI: stdlib + `gopkg.in/yaml.v3`. S3 upload = hand-written SigV4 PUT/DELETE/LIST (no AWS SDK). SSH upload = exec the system `ssh` binary (`tar` stream), so `~/.ssh/config` host aliases work.
- Shell: zero runtime dependencies. Portal/templates: React 19, `@chakra-ui/react` 3 (+ its `@emotion/react` peer), react-router 7 (templates only; portal does not need it). Nothing else at runtime.
- No interface with one implementation, no config knob for a value nobody changes. Every new dependency is justified in the PR.
- All user-visible strings in portal/shell come from an `en` / `zh-CN` message table, overridable by config.

## 2. Permission codes

- Full code: `<app>/<module>:<action>`, e.g. `orders/refund:approve`. Regex for the short part: `^[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*$`.
- App code regex: `^[a-z][a-z0-9-]{1,31}$`. Reserved: `admingate`, `api`, `apps`, `assets`, `login` — every top-level portal path an app code could collide with (`/api/`, `/apps/`, `/assets/`, `/login`; `/_admin` and `/_account` cannot match the regex). Server, CLI, shell, portal, `create-admingate` and the JSON Schemas use this same list.
- Short codes are written in sub-apps, declaration files and SDK calls; they are prefixed with the app code. A string that already contains `/` is treated as a full code.
- Route perm value `public` = no login needed.
- AdminGate's own codes (app `admingate`, built in, seeded at startup, `type=api`):
  `admingate/admins:read`, `admingate/admins:write`, `admingate/sessions:write`,
  `admingate/roles:read`, `admingate/roles:write`, `admingate/permissions:write`,
  `admingate/apps:read`, `admingate/apps:write`, `admingate/apps:publish`,
  `admingate/keys:write`, `admingate/audit:read`.
- Super admins (`admins.is_super`, "top-level") pass every check. Only a super admin can create/modify another super admin or grant `is_super`.
- Delegation rules for non-super admins at the top level (super admins are unrestricted); a violation → 403 `forbidden`:
  - create/update/delete only roles whose permission set (before and after the change) ⊆ the actor's own effective permissions;
  - assign (create admin / `role_ids`) only roles whose permissions ⊆ the actor's own;
  - modify, reset the password of, disable, or kick sessions of only admins whose effective permissions ⊆ the actor's own. For disabling alone and for kicking, roles granted within an app do not count: they give the actor nothing, and an app must not be able to keep an account from being shut;
  - never change their own (top-level) `role_ids`, `enabled`, `is_super` or password through `PATCH /v1/admin/admins/{id}` (own password: `POST /v1/auth/password`).
  - a PATCH field equal to its current value (`role_ids` compared as a set) is not a change and is not checked.
- `admingate/apps:write`, `admingate/keys:write` and `admingate/apps:publish` are effectively super-admin level (published JavaScript runs in the portal origin; `api_base` receives users' tokens).

### 2.1 Each app governs itself

Accounts and login are shared; permissions are not administered centrally. Two levels:

- **App super admin** (`app_admins`): passes every check of that app, including codes declared later, and nothing elsewhere. Every app gets one when it is created: a new account `<code>-admin` (§2.2), however the app is created. Only a top-level super admin appoints or removes them, at any time.
- **App roles** (`roles.app_code` = the app): contain only codes of that app; created, changed and granted by the app's super admins through `/v1/admin/apps/{code}/…`. Names are unique per app.
- **Top-level roles** (`roles.app_code` = `''`): may contain codes of any app and of AdminGate; managed through `/v1/admin/roles` and an admin's `role_ids`. An admin's effective permissions are the union of both kinds; changing one kind never touches the other.
- An app super admin sees every account (id, username, name, enabled) because access is granted to existing accounts, but cannot create, change, disable or kick accounts, and cannot manage keys, versions or app settings: each of those would reach beyond the app (see the previous bullet).
- `is_super` in authz, introspect, `ctx.user.isSuper` and the SDK means "super admin of this app": true for its app super admins and for top-level super admins.
- The delegation rules above count app super admins as holding every code of their app; a non-super admin cannot modify or kick an admin who is super admin of an app they are not super admin of.

### 2.2 Registering

The portal is the only entry point, and accounts exist only there: the top level creates them, systems have none of their own and nobody signs up. A system registers itself when its backend is first deployed; nothing has to be prepared.

`admingate push --service-key-file <file>` generates a service key, stores it in the file and sends it with the declaration to `PUT /internal/v1/apps/{code}/manifest?register=1`. If the app has no service key yet, one transaction

- creates the app, named by the declaration's `name` (unless it exists already, created in the portal or by publishing its frontend),
- creates the account `<code>-admin` and makes it the app's super admin (with a random suffix if that username is taken). Nobody knows its password; the top level sets one in the portal and hands the account over,
- makes the key the app's service key and applies the declaration.

Later deploys run the same command and just push. Rules:

- Once an app has a service key, even a revoked one, registering with another key fails with **500** `invalid_service_key`. Further keys are created in the portal.
- Only `register=1` registers; without it an unknown key fails, so a mistyped key is noticed. The key must be `ags_` + 43 base64url characters.
- The internal port is the trust boundary: whoever reaches it can register an unused code. They gain nothing beyond that code, and cannot publish anything into the portal. Registering is limited to 30 per minute and IP and 128 KiB per declaration, and is audited.

## 3. Tokens and sessions

- Access token: JWT HS256, header `{"alg":"HS256","typ":"JWT","kid":"<kid>"}`, claims `{"iss":"admingate","sub":"<admin id>","sid":"<session id>","iat":..,"exp":..}`. TTL `ADMINGATE_ACCESS_TTL` (default `15m`).
- Signing keys: `ADMINGATE_JWT_KEYS="kid1:<base64 secret>,kid2:<base64 secret>"`. First = signing key; all verify. Secrets ≥ 32 bytes after base64 decode or startup fails.
- Refresh credential: 32 random bytes, base64url (no padding). Stored as sha256 hex. Cookie `admingate_refresh`, `HttpOnly; SameSite=Strict; Path=$ADMINGATE_COOKIE_PATH (default /api/v1/auth/)`, `Secure` unless `ADMINGATE_COOKIE_SECURE=false`. Max-Age = session absolute expiry.
- Session: absolute lifetime `ADMINGATE_SESSION_TTL` (default `168h`), idle timeout `ADMINGATE_SESSION_IDLE` (default `24h`). `last_active_at` is updated on refresh and on authz/introspect cache misses, at most once per minute per session.
- Rotation: every successful refresh issues a new refresh credential; previous hash kept in `prev_refresh_hash` with `rotated_at`. Presenting the previous credential within 10 s of `rotated_at` returns a new access token and **does not** set a cookie (the browser already holds the newest one from the concurrent call). Presenting it later, or any older credential that matches `prev_refresh_hash`, revokes the whole session (`revoke_reason = 'refresh_reuse'`) and returns 401.
- Revocation triggers: logout, admin disabled, password changed (all sessions of that admin except the one that changed it), kick from portal. Every authz/introspect checks session not revoked, not expired, not idle, admin enabled. Results are cached 20 s per token on each server instance, and SDKs cache allow decisions 10 s by default (§11), so revocation and permission changes take effect within 30 s end to end.
- Origin check: `ADMINGATE_PORTAL_ORIGINS` (comma list, e.g. `https://admin.example.com`). `POST /v1/auth/refresh` and `/v1/auth/logout` require an `Origin` header in `PORTAL_ORIGINS ∪ DEV_LOGIN_ORIGINS`, else 403. `POST /v1/auth/login` rejects an `Origin` that is present and not in that union; no Origin (CLI) is allowed.
- Dev login: `ADMINGATE_DEV_LOGIN_ORIGINS` (comma list, e.g. `http://localhost:5173`). For requests whose Origin is in this list: CORS is allowed on all `/v1/*` endpoints (`Access-Control-Allow-Origin: <origin>`, `Allow-Credentials: true`, `Allow-Headers: Authorization, Content-Type`, methods GET POST PUT PATCH DELETE), login and refresh responses include `refresh_token` in the JSON body, and refresh/logout accept `{"refresh_token": "..."}` in the body instead of the cookie. The shell keeps that dev-login refresh credential in `sessionStorage` (per tab, gone when the browser closes), never `localStorage`. If `ADMINGATE_ENV=production` and `ADMINGATE_DEV_LOGIN_ORIGINS` is non-empty, the server refuses to start.
- Login protection: passwords are argon2id (`m=64MiB, t=3, p=2`, 16-byte salt, 32-byte key, PHC string `$argon2id$v=19$m=65536,t=3,p=2$<salt>$<hash>`). In-memory rate limit per instance: 10 attempts / minute / IP and 5 / minute / username → 429. 10 consecutive failures lock the account 15 minutes (`locked_until`) → 423 with `error=account_locked`. Unknown username still burns an argon2 hash (constant-ish timing). Minimum password length 10.
  Order: a username not matching `^[A-Za-z0-9._@-]{1,64}$` → 401 (counted against the IP only); IP over its limit → 429 without touching the username counter. A disabled account gets the same 401 `invalid username or password` as a wrong password; a locked account still burns one argon2 hash before 423. At most 4 argon2 operations run at once per instance; a caller waiting more than 3 s gets 429. `POST /v1/auth/password` is limited to 5 / minute / admin, and a wrong `old_password` counts toward the same lockout as login (423 once locked).
- Usernames are case-insensitive: stored lower-case, unique on `lower(username)`, compared lower-case at login.
- Client IP: `RemoteAddr`, or the right-most `X-Forwarded-For` hop (the one appended by the trusted proxy) when `ADMINGATE_TRUST_PROXY=true`. The proxy should overwrite the header (`proxy_set_header X-Forwarded-For $remote_addr;`).

## 4. Server configuration (environment variables)

| Var | Default | Meaning |
| --- | --- | --- |
| `ADMINGATE_DATABASE_URL` | — (required) | PostgreSQL DSN |
| `ADMINGATE_DB_SCHEMA` | `admingate` | Schema for all tables (created if missing) |
| `ADMINGATE_LISTEN` | `:8080` | Public port: `/v1/*` |
| `ADMINGATE_INTERNAL_LISTEN` | `:8081` | Internal port: `/internal/v1/*`, `/healthz`, `/readyz`, `/metrics` |
| `ADMINGATE_JWT_KEYS` | — (required) | See §3 |
| `ADMINGATE_ACCESS_TTL` / `_SESSION_TTL` / `_SESSION_IDLE` | `15m` / `168h` / `24h` | Go durations |
| `ADMINGATE_COOKIE_PATH` / `_COOKIE_SECURE` | `/api/v1/auth/` / `true` | |
| `ADMINGATE_PORTAL_ORIGINS` | — (required) | |
| `ADMINGATE_DEV_LOGIN_ORIGINS` | empty | |
| `ADMINGATE_ENV` | `production` | exactly `production`, `staging`, `development` or `test`; anything else refuses to start |
| `ADMINGATE_TRUST_PROXY` | `false` | |
| `ADMINGATE_VERSION_KEEP` | `10` | App versions kept per app |
| `ADMINGATE_LOG_LEVEL` | `info` | |

Subcommands: `admingate-server` (serve), `admingate-server init-admin --username <u> [--name <n>]` (creates a super admin with a random 20-char password printed once; fails if the username exists), `admingate-server version`. Migrations run automatically on serve and init-admin under a PostgreSQL advisory lock; they are forward-only and additive.

## 5. Data model (PostgreSQL, schema `$ADMINGATE_DB_SCHEMA`)

```
admins(id bigserial pk, username text unique, name text, password_hash text, enabled bool, is_super bool,
       failed_logins int default 0, locked_until timestamptz, created_at, updated_at)
sessions(id text pk /* 22-char random */, admin_id → admins, refresh_hash text unique, prev_refresh_hash text,
         rotated_at timestamptz, created_at, last_active_at, expires_at, ip text, user_agent text,
         revoked_at timestamptz, revoke_reason text)
roles(id bigserial pk, app_code text default '' /* '' = top-level role */, name text, description text, created_at, updated_at,
      unique(app_code, name))
role_permissions(role_id → roles on delete cascade, perm text, pk(role_id, perm))
admin_roles(admin_id → admins on delete cascade, role_id → roles on delete cascade, pk(admin_id, role_id))
apps(code text pk, name text, entry text null, styles jsonb default '[]', version text null, protocol int null,
     api_base text default '', pages jsonb default '[]', sort int default 0, group_name text default '', enabled bool default true,
     published_by text, published_at timestamptz, created_at, updated_at)
app_admins(app_code → apps on delete cascade, admin_id → admins on delete cascade, created_at,
           pk(app_code, admin_id)) /* super admins of one app */
app_versions(id bigserial pk, app_code → apps on delete cascade, version text, name text, entry text, styles jsonb,
             protocol int, api_base text, pages jsonb, published_by text, created_at, unique(app_code, version))
permissions(code text pk /* full */, app_code text, name text, type text /* 'menu'|'api' */, sort int,
            unused bool default false, created_at, updated_at)
routes(app_code text, idx int, method text /* '' = any */, path text, perm text /* full code or 'public' */,
       pk(app_code, idx))
app_keys(id bigserial pk, app_code → apps on delete cascade, kind text /* 'service'|'publish' */, name text,
         key_hash text unique, key_prefix text /* first 12 chars, for display */, created_by text,
         created_at, last_used_at, revoked_at)
audit_log(id bigserial pk, at timestamptz, actor_type text /* 'admin'|'key'|'system' */, actor_id text,
          actor_name text, action text, target_type text, target_id text, before jsonb, after jsonb, ip text)
```

Keys: `ags_` + 32 random bytes base64url for service keys, `agp_` + … for publish keys. Keys created in the portal are shown once; a backend that registers generates its own (§2.2). Both are stored as sha256 hex.

Audit actions (at least): `auth.login`, `auth.login_failed`, `auth.logout`, `auth.password_changed`, `session.revoked`, `admin.created`, `admin.updated`, `role.created`, `role.updated`, `role.deleted`, `permission.deleted`, `app.created`, `app.updated`, `app.published`, `app.rolled_back`, `app.manifest_pushed`, `app.member_updated`, `app.super_granted`, `app.super_revoked`, `key.created`, `key.revoked`. `before`/`after` never contain password hashes or keys.

## 6. HTTP API

All bodies are JSON (`Content-Type: application/json`). Errors: `{"error":"<code>","message":"<human readable, English>"}`. Common error codes: `bad_request` 400, `unauthenticated` 401, `forbidden` 403, `not_found` 404, `conflict` 409, `account_locked` 423, `rate_limited` 429, `internal` 500. Specific codes for problems a user can fix: `invalid_app_code` 400 (create app, register), `invalid_username` 400 and `username_taken` 409 (create admin), `permission_in_use` 409 (delete a permission within an app), `password_too_short` 400 (create/update admin, change password), `wrong_password` 400 (change password: `old_password` is incorrect), `unsupported_protocol` 400 (register); internal port: `invalid_service_key` 500, `route_not_declared` 403. Clients show their own localized text per code (the portal has every code in its `en`/`zh-CN` tables and a generic text for unknown codes); `message` is for logs and CLIs. New codes may be added in 1.x; clients must handle unknown ones generically. Timestamps are RFC 3339 strings. IDs of admins/roles/keys are JSON numbers. List endpoints return `{"items":[...]}`.

`Authorization: Bearer <token>` where token is an access JWT, or (only where stated) an `agp_` publish key.

### 6.1 Public port (`/v1`, reverse-proxied under `/api/`)

| Method & path | Auth | Request → Response |
| --- | --- | --- |
| `POST /v1/auth/login` | none | `{username,password}` → `{access_token, expires_at, refresh_token?}` + Set-Cookie |
| `POST /v1/auth/refresh` | cookie (or body in dev) | `{refresh_token?}` → `{access_token, expires_at, refresh_token?}` (+ Set-Cookie on rotation) |
| `POST /v1/auth/logout` | cookie (or body in dev) | → 204, clears cookie, revokes session. Always 204 even if already invalid. |
| `GET /v1/auth/profile` | JWT | → `Profile` |
| `POST /v1/auth/password` | JWT | `{old_password,new_password}` → 204; revokes the admin's other sessions |
| `GET /v1/apps` | JWT | → `{"items":[App]}`: enabled, published apps where the user has ≥1 permission of that app or is its super admin (super: all). Sorted by `sort, code`. |
| `GET /v1/admin/apps` | `apps:read` | → all apps incl. disabled/unpublished, `AppAdmin` |
| `POST /v1/admin/apps` | `apps:write` | `{code,name,group?,sort?,api_base?}` → `AppAdmin` + `"super_admin":"<username>"` 201: the account created as its super admin (§2.2) |
| `PATCH /v1/admin/apps/{code}` | `apps:write` | `{name?,group?,sort?,enabled?,api_base?}` → `AppAdmin` |
| `GET /v1/admin/apps/{code}/versions` | `apps:read`, or publish key of `code` | → `{"items":[AppVersion]}` newest first (`admingate versions` uses it with `ADMINGATE_PUBLISH_KEY`) |
| `POST /v1/apps/register` | publish key of `code`, or JWT + `apps:publish` | `RegisterRequest` → `{"app":AppAdmin,"pruned":["<version>",...]}`. Creates the app if missing (JWT only) with its super admin `<code>-admin` (§2.2). 409 if that version already exists. 400 `unsupported_protocol` unless `protocol` = 1. |
| `POST /v1/apps/rollback` | publish key of `code`, or JWT + `apps:publish` | `{code,version}` → `AppAdmin` |
| `GET /v1/admin/apps/{code}/keys` | `apps:read` | → `{"items":[Key]}` (no secrets) |
| `POST /v1/admin/apps/{code}/keys` | `keys:write` | `{kind:"service"|"publish",name}` → `Key` + `"secret":"ags_..."` 201 |
| `DELETE /v1/admin/apps/{code}/keys/{id}` | `keys:write` | → 204 (sets `revoked_at`) |
| `GET /v1/admin/apps/{code}/members` | super admin of `code` | → `{"items":[Member]}`: every account with its access to this app |
| `PUT /v1/admin/apps/{code}/members/{id}` | super admin of `code` | `{role_ids}` (roles of this app, replaces the set) → `Member` |
| `PUT`, `DELETE /v1/admin/apps/{code}/super-admins/{id}` | top-level super admin | appoint / remove → `Member`; idempotent |
| `GET`, `POST /v1/admin/apps/{code}/roles`, `PATCH`, `DELETE …/roles/{id}` | super admin of `code` | like `/v1/admin/roles` below, for the roles of this app; a code of another app → 400 |
| `GET`, `DELETE /v1/admin/apps/{code}/permissions` | super admin of `code` | like `/v1/admin/permissions` below, for this app; `DELETE` → 409 `permission_in_use` while a top-level role still contains it |
| `GET /v1/admin/admins` | `admins:read` | → `{"items":[AdminInfo]}` |
| `POST /v1/admin/admins` | `admins:write` | `{username,name,password,role_ids?,is_super?}` → `AdminInfo` 201 |
| `PATCH /v1/admin/admins/{id}` | `admins:write` | `{name?,enabled?,role_ids?,password?,is_super?}` → `AdminInfo`. Disabling or resetting password revokes all sessions of that admin. |
| `GET /v1/admin/admins/{id}/sessions` | `admins:read` | → `{"items":[Session]}` active sessions |
| `DELETE /v1/admin/admins/{id}/sessions/{sid}` | `sessions:write` | → 204 |
| `DELETE /v1/admin/admins/{id}/sessions` | `sessions:write` | → 204 (all) |
| `GET /v1/admin/roles` | `roles:read` | → `{"items":[Role]}`: every role, the top-level ones (`app_code` = `""`) first; `PATCH` and `DELETE` below touch top-level roles only |
| `POST /v1/admin/roles` | `roles:write` | `{name,description?,permissions:[fullcode]}` → `Role` 201 |
| `PATCH /v1/admin/roles/{id}` | `roles:write` | same fields optional → `Role` |
| `DELETE /v1/admin/roles/{id}` | `roles:write` | → 204 |
| `GET /v1/admin/permissions` | `roles:read` | `?app=` optional → `{"items":[Permission]}` sorted by app, sort, code |
| `DELETE /v1/admin/permissions?code=<full>` | `permissions:write` | only when `unused=true` (else 409); also removes it from roles → 204 |
| `GET /v1/admin/audit` | `audit:read` | `?before_id=&limit=(≤200, default 50)&action=&actor=&target_type=&target_id=` → `{"items":[AuditEntry],"next_before_id":n|null}` |

Shapes:

```
Profile     {id, username, name, is_super, super_apps:[{code,name}], roles:[{id,app_code,name}], permissions:[fullcode]}   // super: permissions = []
App         {code, name, entry, styles:[url], version, protocol, api_base, pages:[Page], sort, group}   // group: heading in the menu panel, "" = none
AppAdmin    App + {enabled, published_by, published_at, created_at, updated_at}   // entry/version/protocol may be null
AppVersion  {version, name, entry, styles, protocol, api_base, pages, published_by, created_at, current:bool}
Page        {path, title, perm?, menu?, icon?}       // perm is a SHORT code, as written in the sub-app
RegisterRequest {code, name, version, entry, styles:[url], protocol, api_base, pages:[Page]}
Key         {id, app_code, kind, name, key_prefix, created_by, created_at, last_used_at, revoked_at}
AdminInfo   {id, username, name, enabled, is_super, role_ids:[id], super_apps:[code], app_roles:["<app>/<role>"], locked_until, created_at, updated_at}   // role_ids: top-level roles
Session     {id, created_at, last_active_at, expires_at, ip, user_agent}
Role        {id, app_code, name, description, permissions:[fullcode], created_at, updated_at}
Permission  {code, app_code, name, type, sort, unused}
Member      {id, username, name, enabled, is_super, is_app_super, role_ids:[id], via_top}   // role_ids: roles of this app; via_top: a top-level role also grants codes of it
AuditEntry  {id, at, actor_type, actor_id, actor_name, action, target_type, target_id, before, after, ip}
```

`version` format: free string matching `^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$` (CLI uses `<package.json version>-<git short sha>`, or `<timestamp>` when not in git). `entry`/`styles` must match `^/apps/<code>/<version>/[A-Za-z0-9._/-]+$` and be clean paths (no `.`/`..` segments, no `//`).

Version retention: after register, keep the newest `ADMINGATE_VERSION_KEEP` versions plus the current one; delete the rest from `app_versions` and return their version strings in `pruned` (the CLI deletes their files).

### 6.2 Internal port

| Method & path | Auth | Behaviour |
| --- | --- | --- |
| any `/internal/v1/authz?app=<code>` | `X-Admingate-Service-Key: ags_...` | see §6.3 |
| `POST /internal/v1/introspect` | service key | `{token}` → `{active:false}` or `{active:true, admin_id, username, name, is_super, permissions:[SHORT codes of the key's app]}` |
| `PUT /internal/v1/apps/{code}/manifest` | service key of `{code}` | body = declaration as JSON (§7) → `{"permissions":n,"routes":n,"unused":["fullcode",...]}`; also `"registered":bool` and `"super_admin":"<username>"` (if this call created the account). `?register=1` registers an app without a service key (§2.2) |
| `GET /healthz` | none | 200 `ok` (process alive) |
| `GET /readyz` | none | 200 if DB ping < 1 s, else 503 |
| `GET /metrics` | none | Prometheus text format |

A service key that is missing, unknown, revoked, or belongs to another app than `app` / `{code}` → **500** `{"error":"invalid_service_key"}` (a configuration error; must never look like a user 401/403 to a gateway).

### 6.3 authz decision (implemented once, in the server)

Input: app code, original method, original path, `Authorization` header.

1. Original method/URI from `X-Original-Method` + `X-Original-URI` (nginx) or `X-Forwarded-Method` + `X-Forwarded-Uri` (Traefik, Caddy); fall back to the authz request's own method and the `uri` query parameter. Strip the query string. Missing → 400. If any `X-Original-*` header and any `X-Forwarded-Method`/`X-Forwarded-Uri` header are both present → 400 `bad_request` (Traefik/Caddy pass client headers through, so a client could inject `X-Original-*`).
2. `OPTIONS` → 200 with no admin headers (CORS preflight never carries credentials).
3. Match `<METHOD> <path>` against the app's route table. Matching uses a per-app `net/http.ServeMux` built from the routes (Go 1.22 pattern syntax: `{id}` one segment, `{rest...}` remainder, `GET` also matches `HEAD`, method-less pattern matches any method). Built when routes change; held in memory and refreshed from the DB at most every 5 s (so pushes reach every instance within 5 s). No match, or ServeMux would redirect (unclean path) → 403 `route_not_declared`. Also `route_not_declared`, before matching: the escaped path contains `%2f`, `%2e` or `%5c` (any case), the path contains `;` or `\`, or `path.Clean(path) != path` (a trailing `/` is kept).
4. Route perm `public` → 200, no admin headers.
5. Validate token (signature, exp, session row valid, admin enabled). Invalid/missing → 401 `unauthenticated`. Token validation result is cached per token for 20 s (only positive results; cache key = sha256 of token; together with the SDK's 10 s allow cache this keeps the 30 s revocation promise of §3; write requests on the public port skip this cache). Service keys are cached 30 s, unknown/revoked ones too (negative cache).
6. Super admin (top-level or of this app), or the required full code is in the admin's permission set → 200, else 403 `forbidden`.

200 response headers (the frozen gateway contract):

| Header | Value |
| --- | --- |
| `X-Admingate-Admin-Id` | admin id |
| `X-Admingate-Admin-Name` | display name, `url.QueryEscape`d |
| `X-Admingate-Permissions` | admin's permissions in this app, SHORT codes, comma separated, sorted (empty for super admins) |
| `X-Admingate-Super` | `true` or `false` |

Body of every authz response: `{"allow":bool,"error"?:code,"admin"?:{id,name,username,is_super,permissions:[short]}}`.

### 6.4 Metrics (names are part of the contract)

`admingate_authz_total{app,result}` (result: `allow`, `unauthenticated`, `forbidden`, `route_not_declared`, `invalid_service_key`, `error`), `admingate_authz_duration_seconds` histogram, `admingate_token_cache_total{result="hit"|"miss"}`, `admingate_login_total{result="ok"|"failed"|"locked"|"rate_limited"}`, `admingate_publish_total{app,action="publish"|"rollback"}`, `admingate_http_requests_total{port="public"|"internal",code}`. Logs: JSON via slog, one line per request with `request_id` (from `X-Request-Id` or generated), method, path, status, duration.

## 7. Declaration file `admingate.yaml`

```yaml
version: 1
app: orders
name: Orders              # optional; display name when the app registers (§2.2)
permissions:
  - { code: "order:view",     name: "View orders" }              # type defaults to api
  - { code: "refund:approve", name: "Approve refunds", type: api, sort: 20 }
  - { code: "report:menu",    name: "Reports menu", type: menu }
routes:
  - { match: "GET /admin/orders",                perm: "order:view" }
  - { match: "POST /admin/refunds/{id}/approve", perm: "refund:approve" }
  - { match: "GET /admin/health",                perm: "public" }
```

Rules: `match` is `"<METHOD> <path>"` or `"ANY <path>"`; METHOD ∈ GET HEAD POST PUT PATCH DELETE; path starts with `/` and is a valid ServeMux path. `perm` is a declared short code or `public`. Duplicate/conflicting patterns → 400; the server names the offending entries by index (`routes[2] "GET /a/{name}" conflicts with routes[0] ...`, `permissions[1] ...`) and the CLI maps every index back to its YAML line, printing `admingate.yaml:<line>: <message>` (local validation errors use the same format). The CLI converts YAML → JSON (same field names, `perm` and `code` still short) and PUTs it; the server prefixes codes, upserts permissions (name/type/sort updated, `unused=false`), marks absent permissions of that app `unused=true` (never deletes), and replaces the route table in one transaction. JSON Schema: `schema/admingate.schema.json`.

## 8. Sub-app protocol 1 (frozen)

TypeScript types live in `packages/admingate/src/types.ts` (authoritative). Summary:

```ts
defineApp({ code, name, pages, mount(el, ctx), unmount(el) }) // returns the same object + protocol: 1
```

- Built output: one ES module entry (`index.js`) whose default export is the `defineApp(...)` result, chunks loaded by relative paths (Vite `base: './'`), CSS emitted as files. The CLI reads `dist/.vite/manifest.json` to find the entry file and its CSS (`styles`).
- `code`, `name`, `pages` also live in `admingate.config.ts` under `app` (pure data, evaluated by the CLI at publish time). Templates import them from there so they are written once.
- Portal loading order for `/orders/...`: registry entry → if the current page has `perm` the user lacks → no-permission view, nothing loaded. Else add `<link rel=stylesheet>` for `styles` (once) → `import(entry)` → `mod.default` → `mount(container, ctx)`. Leaving the app: `unmount(container)`, then every `<link>`/`<style>` that was added to `document.head` while the app was mounted is set `disabled = true` (re-enabled on next mount; never removed, so CSS-in-JS rules survive).
- Page matching: page `path` `list` matches `/orders/list` and `/orders/list/...`. Root `/orders` redirects to the first menu page the user can see.
- `ctx.request(path, init)` = `fetch(apiBase + path)` with `Authorization: Bearer`; on 401 refresh once and retry once; if refresh fails the portal shows the login screen and, after login, returns to the same URL. Returns the `Response`.
- `ctx.navigate(path)`: `history.pushState` then dispatch `popstate`, so any router (react-router, vue-router) re-reads the URL. The portal patches `pushState`/`replaceState` to observe sub-app navigation.
- Events: `logout`, `token` (new access token), `profile` (permissions changed after a refresh of profile; portal refetches profile every 60 s and on focus).
- `ctx.getToken()` refreshes when the token expires within 60 s or a quarter of its lifetime (`exp − iat`), whichever is shorter; concurrent callers share one refresh.
- Missing capabilities: `defineApp` hands `mount` a `ctx` that throws `admingate: ctx.<name> is not provided by this portal (protocol <n>); upgrade the portal` when the app reads an `AppContext` member its shell knows but the portal's `ctx` lacks (a sub-app built against a newer shell on an older portal). Other unknown properties read as `undefined`.
- `Page.icon` names the portal knows: `home`, `list`, `form`, `file`, `users`, `shield`, `key`, `box`, `chart`, `clock`, `settings`, `menu`, `down`, `eye`, `eye-off`, `more`. Unknown names render no icon; names are only ever added.

`/admingate-portal.json` (served next to the portal's index.html): `{"name":"admingate-portal","version":"<portal version>","protocols":[1]}`.

## 9. Portal

- React + Chakra UI 3, rendered inside a Shadow DOM (`#admingate` host). Chakra config: `cssVarsRoot: ":host"`, preflight scoped to the shadow root, emotion cache `container` = shadow root, portals/toasts rendered inside the shadow root.
- The sub-app container is a light-DOM child of the host, projected through a `<slot>`; sub-app styles stay in the light DOM.
- Runtime config `GET /config.json`: `{ "title": "AdminGate", "logo": "/logo.svg", "primaryColor": "#2563eb", "locale": "zh-CN"|"en", "server": "/api", "messages": { "<locale>": { key: text } } }` — all optional. `primaryColor` is also exposed to sub-apps as the CSS variable `--admingate-primary` on `document.documentElement`.
- Navigation: a top bar and one menu panel, no sidebar. The bar shows the current app and its pages as tabs (on narrow screens only the current page); the button with the app's name opens the panel: apps under the headings of their `group` (those without one last), each with the pages with `menu: true` the user may see, and the top-level administration on a row of its own, with a search field. Every app has its own mark (first letter of its name) and colour, derived from its code; inside an app the top bar wears a pale tint of it and the browser tab shows the app's name.
- Lists of accounts, roles, permissions and apps are split into sections in that same order. An account with access to several apps is listed under each of them.
- Reserved routes (never app codes, §2): `/login`, `/_admin/*` (accounts, roles, apps — settings, versions, rollback, keys —, permissions, audit), `/_account` (change password). Admin pages only show sections the user has permissions for; `/<code>/_access` is the portal's own page inside every app: members, roles and permissions for the app's super admins, the only place they are managed app by app, opened from the people icon beside the app's name in the panel; a sub-app cannot use that path.
- Sign-in page: "Remember username and password" keeps the username in `localStorage` and hands the password to the browser's password manager (Credential Management API where available, otherwise the browser's own offer to save). The password is never written to `localStorage`, which every sub-app can read.
- Library build `admingate/portal` exports `start({ container, config, localApp? })` (prebuilt, bundles React/Chakra). `runStandalone(app, opts?)` from `admingate/standalone` (a separate entry, so production builds never reference the portal) does `import('admingate/portal')` and calls `start` with `localApp = app`: the frame shows only that app, uses `opts.server` (default `import.meta.env.VITE_ADMINGATE_SERVER`) and `opts.apiBase` (default `import.meta.env.VITE_API_BASE`), and logs in through the dev-login flow (§3).
- CSP (set by the web server, see `deploy/nginx.conf`): `script-src https://$host/assets/ https://$host/apps/; object-src 'none'; base-uri 'self'`.

## 10. CLI

```
admingate publish  --env <name> [--config admingate.config.ts] [--skip-build] [--dir dist]
admingate rollback --env <name> <version>
admingate versions --env <name>
admingate push     [--file admingate.yaml] [--server $ADMINGATE_URL] [--service-key-file <file>]
admingate version
```

- Config `admingate.config.ts` (default export), evaluated with `bun` (fallback `node --experimental-strip-types`):
  ```ts
  export default {
    app: { code: 'orders', name: 'Orders', pages: [...] },
    build: 'bun run build',            // optional, default
    outDir: 'dist',                    // optional, default
    environments: {
      staging: {
        server: 'https://admin-staging.example.com/api',
        portal: 'https://admin-staging.example.com',   // optional, default = origin of server
        apiBase: 'https://orders-api-staging.example.com',
        insecure: false,                 // optional; true allows plain http to non-loopback hosts (CI in a docker network)
        upload: { type: 'ssh', host: 'static-staging', dir: '/srv/admin/apps' },
        // or { type: 's3', bucket, prefix?, region, endpoint? }  creds: AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY
        // or { type: 'dir', dir: '/srv/admin/apps' }               local filesystem (quick start, CI)
      },
    },
  }
  ```
- publish: GET `<portal>/admingate-portal.json`, abort if protocol 1 unsupported → run build → read Vite manifest → upload `outDir/*` to `<root>/<code>/<version>/` (never overwrite: abort if the target exists) → `POST /v1/apps/register` → delete pruned versions' directories → print the new entry.
- `server` and `portal` must be `https://`; plain `http://` is accepted only for `localhost`, `127.0.0.1`, `::1`, or for any host when the environment sets `insecure: true` (the CLI then prints a one-line warning). Otherwise the CLI aborts before sending credentials.
- push: `--service-key-file` names the file that holds the app's service key; it takes precedence over `ADMINGATE_SERVICE_KEY`. If the file is missing, push creates it (mode 0600) with a new key before sending anything; it never overwrites one. Every deploy runs the same command: the first one registers the app (§2.2) and prints the username of its super admin, later ones just push. The backend reads its key from the same file, so keep the file across deploys.
- The build command and the config file run without the `ADMINGATE_*_KEY` variables.
- Credentials: `ADMINGATE_PUBLISH_KEY` (publish) and `--service-key-file` or `ADMINGATE_SERVICE_KEY` (push). publish without a key: prompt for username/password on the TTY (echo off via `stty`) and use a fresh access token for this run only. Nothing but the service key file is written to disk.
- npm distribution: `bunx admingate` is a wrapper in the `admingate` package. Its first run downloads the binary of its own version and platform (darwin/linux/windows × amd64/arm64) from the GitHub release into the user cache directory; every run checks it against the SHA-256 table shipped inside the package and executes nothing that does not match. `ADMINGATE_CLI_BASE_URL` points to a mirror (still checked), `ADMINGATE_CLI_BINARY` to a local binary (no download, no check).

## 11. Go SDK

```go
hub := admingate.New(admingate.Config{
    BaseURL:    os.Getenv("ADMINGATE_URL"),          // internal port
    AppCode:    "orders",
    ServiceKey: os.Getenv("ADMINGATE_SERVICE_KEY"),
    // Timeout (default 2s), CacheTTL (default 10s), HTTPClient optional
})
mux.Handle("/admin/", hub.Middleware(adminHandler))
admingate.FromHeaders(next)        // behind a gateway that already called authz
me := admingate.FromContext(ctx)   // *admingate.Admin{ID, Username, Name, IsSuper, Permissions []string}
admingate.Can(ctx, "refund:approve")
hub.Introspect(ctx, token) (*Admin, error)
```

- Middleware calls `/internal/v1/authz?app=` with `X-Original-Method`, `X-Original-URI`, the request's `Authorization`, and the service key. 200 → admin into context (from the JSON body), next. 401/403 → same status and JSON body to the client. Anything else (5xx, timeout, network) → 503 `{"error":"authz_unavailable"}`; never allow.
- Caches only allows, keyed by sha256(token)+method+path, for CacheTTL. Server token cache (20 s) + CacheTTL must stay ≤ 30 s (the §3 revocation promise); SDKs in other languages use the same 10 s default. Bounded map (10 000 entries; cleared when full). OPTIONS passes through without a call.
- `FromHeaders` strips nothing and trusts `X-Admingate-*` — documented as gateway-only.
- Must pass `conformance/` (§12).

## 12. Conformance

`conformance/cases.json`: `{"groups": {"<version>": [case, ...]}}`. Cases are grouped by contract version (group `"1"` = AdminGate 1.x); a later version adds a group, existing groups never change meaning. Each SDK declares the groups it passes (Go: `confGroups` in `sdk/go/conformance_test.go`) and its runner runs exactly those, failing if a declared group is missing.

A case: `{name, route:{method,path}, token, hub:{status, body} | "down" | "slow", expect:{status, error?, admin_id?, can?:{"<short>":bool}}, repeat?:{after_ms, path?, expect_hub_calls}}`. `expect.error` is the `error` field of the JSON body the client receives (`""` when absent). `repeat` sends the request again after `after_ms`, to `repeat.path` instead of `route.path` when given (the fake hub then expects that path in `X-Original-URI`), runs the same checks, then compares the hub call count. A runner per SDK starts a fake hub that answers authz with the case's `hub` response and counts calls. Covers: allow, forbidden, route_not_declared, unauthenticated (disabled account), hub down, hub slow (timeout), super admin `Can` anything, public route, cache hit within TTL, cache expiry, cache keyed by escaped path, denied results not cached, OPTIONS passthrough. Runner details: `conformance/README.md`.
