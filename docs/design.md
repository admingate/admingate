# Design

[中文](zh/design.md)

Companies collect back offices: orders, billing, support and so on, each with its own sign-in, users and permissions. AdminGate gives them one way in and leaves each of them a project of its own.

## The way of a request

```mermaid
flowchart LR
  B[Browser<br/>one domain] -->|session cookie| G[AdminGate<br/>shell + sign-in + gateway]
  G --- D[(PostgreSQL)]
  G -->|/app/orders/…| OW[orders frontend]
  G -->|/app/orders/api/…<br/>+ signed identity| OA[orders backend]
  G -->|/app/billing/…| BW[billing frontend]
  G -->|/app/billing/api/…<br/>+ signed identity| BA[billing backend]
```

1. The browser opens `/orders/list` and gets the shell: the top bar, the panel with every system and its pages, the account menu.
2. The shell reads `/app/orders/admin.json`, draws the menu of the system and opens `/app/orders/list` in an iframe.
3. For every request to `/app/orders/…` the gateway checks the session and whether it may enter this system.
4. On the way to the backend the session cookie is replaced by a signed identity, valid for this one system and for 60 seconds.
5. The backend checks the signature and then, by the permissions it declares, whether to answer.

## Choices

**The pages of the systems are in an iframe.** Frameworks, styles and globals do not meet, and an old system can be connected without turning it into a micro-frontend. As everything has the same origin, the shell keeps the address bar in step: reload, bookmarks, back and forward work as on any site.

**Permissions are declared and checked by the backend; the gateway only decides who enters.** Only the code of a system knows what a route takes. A second list of routes in the gateway would sooner or later differ.

**There are no registration keys.** A top-level admin adds a system by its addresses, and AdminGate goes there. The backend checks the signature of AdminGate with a public key. Neither side has a shared secret to look after.

**One program.** The shell is built into it, and all state is in PostgreSQL.

## Who may do what

| | Top-level admin | System admin | User |
| --- | --- | --- | --- |
| Add, disable and delete systems | ✓ | | |
| Create top-level admins, system admins and shared accounts | ✓ | | |
| Enter a system | every one that is on, with all permissions | those they run, with all permissions | those they were added to, by role |
| Manage the users and roles of a system, see its activity | every one that is on | those they run | |

- A top-level admin counts as an admin in every system, without being listed among its users. What they change about its users and roles is in the activity of that system. The admin of a system does not see other systems.
- System admins are appointed by the top level. They cannot appoint or change other admins.
- **Users a system creates** belong to that system alone. **Shared accounts** are created by the top level for people who work in several systems: the admin of each adds them by username and gives them roles there, but cannot change their name or password.

The top-level admin is the highest trust, for those who need to see everything. Whoever looks after a few systems only needs to be their system admin.

## Security

- Passwords are stored as argon2id. Ten wrong ones in a row lock an account for 15 minutes, for the address they came from only: a stranger who knows a username cannot keep its owner out. Attempts are limited per address and per username.
- A session is a random value in a cookie that is `HttpOnly`, `Secure` and `SameSite=Lax`; the database has only its hash. Writes that come from another site are refused.
- Disabling an account, changing a role, removing a user and signing out take effect on all requests within 10 seconds, and open streams end after about 15. An identity already handed to a backend stays valid for up to 60 seconds.
- When somebody else signs in in one tab, the others lock at once and reload. Changes made in the shell also say whom the page shows, and are refused if that is no longer who is signed in.
- The gateway gives the session cookie to no system and lets none overwrite it. Identity headers sent by a client are removed.
- The gateway does not connect to the metadata addresses of cloud machines.

**Know this: the frontends share an origin with the shell, so they trust each other.** Malicious code in the frontend of one system could call the others as the person signed in. AdminGate is for the back offices your own company builds, not for frontends of unknown origin.

## Where things are

| Directory | Contents |
| --- | --- |
| `server/` | The program: accounts, systems, roles, gateway |
| `portal/` | The shell, React and Chakra UI, built into the program |
| `sdk/go/` | The package for Go backends, standard library only |
| `sdk/rust/` | The crate for Rust backends with axum |
| `sdk/vite/` | A Vite plugin that writes `admin.json` from a router's routes; one file to copy |
| `examples/` | Two example systems |
| `deploy/` | The image and an environment to try it |
| `scripts/e2e.sh` | Starts everything from nothing and walks through it |
