# Security Policy

## Reporting a vulnerability

Please do **not** open a public issue. Use GitHub's private vulnerability reporting
("Security" tab → "Report a vulnerability"). We acknowledge reports within 3 working
days and publish a fix and advisory as soon as one is available.

## Supported versions

The latest minor release of the current major version receives security fixes.

## What AdminHub does and does not protect against

Read this before deploying.

- **Every sub-app runs with the portal's full privileges.** Sub-apps share one page and
  one JavaScript realm with the portal and can read the user's access token. Publishing
  a sub-app is equivalent to changing the portal's code; control it with publish keys
  and the `adminhub/apps:publish` permission. 1.0 has no JavaScript sandbox.
- **Three permissions are effectively super-admin level.** `adminhub/apps:write`,
  `adminhub/keys:write` and `adminhub/apps:publish` let their holder run JavaScript in
  the portal origin (a published sub-app) or point an app's `api_base` at a server that
  then receives users' access tokens. Grant them only to fully trusted people.
- **Delegation is bounded.** A non-super admin can only create or edit roles, assign
  roles, and modify, disable, reset or kick admins within the permissions they hold
  themselves, and cannot change their own roles, `enabled` or `is_super`. Super admins
  are unrestricted; only a super admin manages another super admin.
- **Deny by default.** Routes not declared in `adminhub.yaml` are rejected. If the
  AdminHub server is unreachable, the SDK and gateways reject requests (fail closed).
- **Gateway mode prerequisites.** When a gateway calls `/internal/v1/authz`
  (forward auth): the business backend must accept traffic only from the gateway, and
  the gateway must overwrite every `X-Adminhub-*` request header with the values
  returned by AdminHub, never pass through client-supplied ones.
- **Internal port.** `/internal/*` and `/metrics` listen on a separate port that must not
  be reachable from the internet.
- **Secrets.** Passwords are argon2id hashes; refresh credentials, service keys and
  publish keys are stored as SHA-256 hashes and shown once. Revocation (logout, disabled
  account, password change, kicked session, permission change) reaches every system
  within 30 seconds.
- **Login protection.** argon2id with at most 4 concurrent hashes per instance; per-IP and
  per-username rate limits; 10 consecutive wrong passwords (login or password change)
  lock the account for 15 minutes. Usernames are case-insensitive. Behind a proxy, set
  `ADMINHUB_TRUST_PROXY=true` only if the proxy overwrites `X-Forwarded-For` (the server
  uses its right-most hop).
- **Known behaviour: refresh reuse detection covers one generation.** Presenting the
  previous refresh credential after the 10-second grace window revokes the session;
  a credential two or more rotations old is simply rejected (401) without revoking.
