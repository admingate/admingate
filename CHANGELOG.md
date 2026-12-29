# Changelog

The project follows [Semantic Versioning](https://semver.org/). Until 1.0.0 is out, candidates may differ from each other.

## 1.0.0-rc.8 (2026-12-29)

- Top-level admins enter every system that is on, with all permissions, and manage its users and roles: from the list of systems or the panel. Before, they only looked after the systems.

## 1.0.0-rc.7 (2026-12-29)

- The panel lists the systems on the left and the pages of one of them side by side, so a system with many pages fits on one screen. On a phone its folders open one at a time.
- The documentation says how to connect a system on another server, across the internet.

## 1.0.0-rc.6 (2026-12-29)

- A Rust SDK for axum, `sdk/rust`: permissions declared in code and named at each route, as with the one for Go.

## 1.0.0-rc.5 (2026-12-29)

Upgrades 1.0.0-rc.4: the tables are migrated at the start, forward only, so back up the database first.

- A Vite plugin, `sdk/vite/admingate.ts`, writes `admin.json` from the routes of React Router (`handle`) or Vue Router (`meta`), so the menu is kept in one place. The orders example uses it.
- The shell asks before a form with unsaved changes is closed, and keeps a password that is shown only once from being closed with Escape.
- Many permissions are grouped in a role by the first part of their code (`order` of `order:view`), and a group can be taken as a whole.
- On a phone everything to tap is 44 px high, and details and forms come up from below.
- Opening the panel reads the menus again, so an updated system shows its new pages without a reload.
- Wrong passwords lock an account only for the address they came from, so a stranger who knows a username cannot keep its owner out from one address. Behind a proxy this needs `ADMINGATE_TRUST_PROXY`, as the limits did before.
- Accounts of the top level can be deleted once disabled, and deleting a system deletes the admin account made with it unless that is used elsewhere. Adding a user who was removed before now says how to bring them back.
- The check of a system finds faults in `admin.json` that keep its menu from showing, and the log of requests names the user.
- Go SDK: `Require` names the permission of a route in a router of your own.
- Vite plugin: `vite build` reads the routes with the config of the project, so aliases and plugins work; pages with a parameter in their path stay out of the menu instead of failing.

## 1.0.0-rc.4 (2026-12-21)

A new design, much smaller than the one of the earlier candidates. **It does not upgrade them**: start with an empty database (the server refuses an old one) and connect the systems again.

- One program instead of a server, a portal and a command-line tool: the shell, the sign-in and a gateway in one container.
- Systems are added by their addresses. Gone are service and publish keys, `admingate.yaml`, the `admingate` command and the npm packages `admingate` and `create-admingate`.
- A frontend is an ordinary website under `/app/<code>/` with a menu in `admin.json`, shown in an iframe. It is deployed where you like, not uploaded.
- Backends get a signed identity (a JWT, EdDSA) with each request and check it with a public key. The Go SDK is new; permissions are declared in code.
- Three kinds of accounts: top-level admins look after systems and admins, system admins after the users and roles of their system, and shared accounts work in several systems.
- One panel lists every system with its pages, a column each, searchable and opened with Ctrl/⌘ K; the top bar shows where one is. A menu entry may be a folder (`children`), up to three levels.
- Local development against staging with a few lines of Vite configuration, or alone with `ADMINGATE_DEV`.

## 1.0.0-rc.1 to 1.0.0-rc.3

Earlier design, no longer developed.
