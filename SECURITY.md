# Security Policy

## Reporting a vulnerability

Please do **not** open a public issue. Use GitHub's private vulnerability reporting
("Security" tab → "Report a vulnerability"). We acknowledge reports within 3 working
days and publish a fix and advisory as soon as one is available.

## Supported versions

The latest minor release of the current major version receives security fixes.

## What AdminGate does and does not protect against

Read this before deploying.

- **Every sub-app runs with the portal's full privileges.** Sub-apps share one page and
  one JavaScript realm with the portal and can read the user's access token. Publishing
  a sub-app is equivalent to changing the portal's code; control it with registration
  and publish keys and the `admingate/apps:publish` permission. 1.0 has no JavaScript sandbox.
- **Three permissions are effectively super-admin level.** `admingate/apps:write`,
  `admingate/keys:write` and `admingate/apps:publish` let their holder run JavaScript in
  the portal origin (a published sub-app) or point an app's `api_base` at a server that
  then receives users' access tokens. Grant them only to fully trusted people.
  `api_base` is deliberately not checked against an allow-list: anyone who can set it can
  already publish JavaScript into the portal, so an allow-list would add nothing. The
  protection is restricting these three permissions.
- **Joining needs a person.** Any caller that reaches the internal port can ask to join under any
  name; that stores a request and has no other effect. Before approving, compare the key prefix in the portal with
  the one the deployment printed, and look at the routes open to anyone. Approving a request for an
  app that already exists lets that backend change its permissions and routes. A service key can
  never publish code into the portal. If one leaks, revoke it on the app's Keys tab, delete the
  backend's key file and deploy again.
- **An app's super admin is confined to the app.** They hold all of its permissions and manage
  its roles and members. They cannot publish, issue keys, change `api_base`, touch accounts or
  appoint super admins, because each of those would reach every user of the portal. They do
  see the list of accounts (username, name, status) in order to grant access.
- **Delegation is bounded.** A non-super admin can only create or edit roles, assign
  roles, and modify, disable, reset or kick admins within the permissions they hold
  themselves, and cannot change their own roles, `enabled` or `is_super`. Disabling or kicking alone ignores roles granted
  within an app, so no app can keep an account from being shut. Super admins
  are unrestricted; only a super admin manages another super admin.
- **Deny by default.** Routes not declared in `admingate.yaml` are rejected. If the
  AdminGate server is unreachable, the SDK and gateways reject requests (fail closed).
- **Gateway mode prerequisites.** When a gateway calls `/internal/v1/authz`
  (forward auth): the business backend must accept traffic only from the gateway, and
  the gateway must overwrite every `X-Admingate-*` request header with the values
  returned by AdminGate, never pass through client-supplied ones. The gateway must also
  set (overwrite) the original-request headers it uses (`X-Original-Method` +
  `X-Original-URI`, or `X-Forwarded-Method` + `X-Forwarded-Uri`); a request carrying both
  families is rejected. ingress-nginx sets `X-Original-URL`/`X-Original-Method`, not
  `X-Original-URI`, so with ingress-nginx set `X-Original-URI` and `X-Original-Method`
  explicitly in the auth snippet.
- **Internal port.** `/internal/*` and `/metrics` listen on a separate port that must not
  be reachable from the internet.
- **Secrets.** Passwords are argon2id hashes; refresh credentials, service keys
  and publish keys are stored as SHA-256 hashes; keys created in the portal are shown once.
- **CLI download.** `bunx admingate` downloads the Go binary of its own version from the GitHub
  release and runs it only if its SHA-256 matches the table inside the npm package.
- **Revocation latency.** Revocation (logout, disabled account, password change, kicked
  session, role or permission change) reaches every system within 30 seconds, in gateway
  mode and SDK mode alike: the server caches a token's validation result for up to 20 s,
  and the Go SDK caches allow decisions for up to 10 s on top of that. A gateway that calls
  `/internal/v1/authz` on every request sees only the 20 s server cache; if your gateway
  or your own integration caches authz answers, keep that cache at 10 s or less.
- **Login protection.** argon2id with at most 4 concurrent hashes per instance; per-IP and
  per-username rate limits; 10 consecutive wrong passwords (login or password change)
  lock the account for 15 minutes. Usernames are case-insensitive. Behind a proxy, set
  `ADMINGATE_TRUST_PROXY=true` only if the proxy overwrites `X-Forwarded-For` (the server
  uses its right-most hop). If a load balancer or CDN sits in front of nginx, restore the
  real client IP in nginx first (`set_real_ip_from <lb cidr>; real_ip_header
  X-Forwarded-For; real_ip_recursive on;`), otherwise every user shares one login
  rate-limit bucket.
- **Known behaviour: refresh reuse detection covers one generation.** Presenting the
  previous refresh credential after the 10-second grace window revokes the session;
  a credential two or more rotations old is simply rejected (401) without revoking.
