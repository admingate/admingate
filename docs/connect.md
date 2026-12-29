# Connect a system

[中文](zh/connect.md)

A system has a frontend and a backend, each in its own repository, each deployed on its own. Connecting it takes three things:

1. The frontend lives under `/app/<code>/` and brings a menu file, `admin.json`.
2. The backend checks the identity in each request and declares its permissions.
3. A top-level admin chooses "Add system" in AdminGate and enters the two addresses.

There are no keys to exchange and no command to register or publish with. Deploy new versions the way you always do; nothing changes in AdminGate.

Examples to start from: [orders-web](../examples/orders-web) (React), [orders-api](../examples/orders-api) (Go), [billing-web](../examples/billing-web) (plain HTML), [billing-api](../examples/billing-api) (Node, without an SDK).

## Addresses

For the code `orders`:

| In the address bar | What is requested | Where it goes |
| --- | --- | --- |
| `/orders/list` | `/app/orders/list`, in an iframe | frontend address + `/app/orders/list`, path unchanged |
| | `/app/orders/api/refunds` | backend address + `/refunds`, without `/app/orders/api` |

## The frontend

Any framework will do: it is an ordinary website with two requirements.

**1. All files and routes are under `/app/<code>/`.** In Vite set `base: '/app/orders/'`, in React Router `basename={import.meta.env.BASE_URL}`; Vue Router, Next.js (`basePath`) and others have the same setting. Call the backend at `/app/orders/api/…`. The browser sends the session by itself, so there is nothing to do about signing in.

**2. There is a file `/app/<code>/admin.json`** with its pages (in Vite, put it in `public/`). The shell has one panel with the systems on the left and the pages of each side by side, and shows where one is in the top bar:

```json
{
  "pages": [
    { "path": "list", "title": "Orders", "perm": "order:view" },
    { "path": "refunds", "title": "Refunds", "perm": "refund:view" },
    {
      "title": "Settings",
      "children": [
        { "path": "settings/shop", "title": "Shop" },
        { "title": "Printing", "children": [
          { "path": "settings/print", "title": "Templates" },
          { "path": "settings/printers", "title": "Printers" }
        ] }
      ]
    }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `path` | The address after `/app/<code>/`. `list` also covers `list/12`. With a hash router write `#/list`, with pages told apart by a query `index.php?page=list` |
| `title` | The name shown |
| `perm` | The permission it takes; without one, everybody who may enter the system sees it |
| `children` | Instead of `path`: a folder, shown as a heading over its pages. Three levels at most. A folder whose pages someone may not open is hidden from them |

If the frontend is not a single-page app (each page is an HTML file), add `"reload": true` next to `pages`; changing the page then loads it.

**With Vite the file can be written from your routes.** Copy [sdk/vite/admingate.ts](../sdk/vite/admingate.ts) into the project (one file, nothing but Vite) and add `admingate({ routes: './src/routes.tsx' })` to the plugins in `vite.config.ts`. Titles and permissions go on the routes: in `handle` for React Router, in `meta` for Vue Router:

```tsx
export const routes: RouteObject[] = [
  { path: 'list', element: <List />, handle: { title: 'Orders', perm: 'order:view' } },
  { path: 'list/:id', element: <Detail /> }, // no title: not in the menu
]
```

A route with a title is a page; one with titled routes under it is a folder. Routes without a title, such as layouts, are left out and their pages move up a level. A path with a parameter (`list/:id`) stays out of the menu even with a title. `bun dev` writes the file from the routes as they are at each request, `vite build` puts it in the output. The routes module is loaded outside a browser: keep `window` and `document` inside components. [orders-web](../examples/orders-web) does it this way.

To know who is signed in, for example to decide which buttons to show, request `/app/<code>/api/_admingate/me`:

```json
{ "id": "12", "username": "ann", "name": "Ann", "admin": false, "perms": ["order:view"] }
```

`admin` means all permissions. Use this only to decide what to show; the backend does the checking.

Leave out a sign-in page, a system switcher and a sign-out button: the shell has them. A dialog of your page covers the area below the top bar, not the whole window.

## The backend in Go

```bash
go get github.com/admingate/admingate/sdk/go
```

```go
gate := admingate.New("orders") // the code the system has in AdminGate

gate.Perm("order:view", "View orders")
gate.Perm("refund:approve", "Approve refunds")

gate.HandleFunc("GET /orders", "order:view", listOrders)
gate.HandleFunc("POST /refunds/{id}/approve", "refund:approve", approveRefund)

log.Fatal(http.ListenAndServe(":9000", gate))
```

Run it with `ADMINGATE_URL`, the address at which the backend reaches AdminGate, such as `http://admingate:8080`.

- Permissions live in the code. The admins of the system see exactly these names when they make a role. A route with a permission that was not declared stops the program at the start.
- In a handler, `admingate.UserOf(r.Context())` is the user and `admingate.Can(r.Context(), "refund:approve")` checks a permission.
- Instead of a permission, `admingate.SignedIn` lets in everybody who may enter the system, and `admingate.Public` everybody at all, for a health check for example.
- With a router of your own (gin, echo, chi and so on) wrap it in `gate.Middleware(next)` and name the permission at each route, with chi for example `r.With(gate.Require("order:view")).Get("/orders", listOrders)`. `Middleware` alone lets in everybody who may enter the system, so a route without `Require` is open to all of them.

## The backend in Rust

For [axum](https://github.com/tokio-rs/axum) 0.8, with Rust 1.85 or later. It behaves as the one for Go, `ADMINGATE_URL` included.

```bash
cargo add admingate --git https://github.com/admingate/admingate
```

```rust
let app = Gate::new("orders") // the code the system has in AdminGate
    .perm("order:view", "View orders")
    .perm("refund:approve", "Approve refunds")
    .route("/orders", "order:view", get(list_orders))
    .route("/refunds/{id}/approve", "refund:approve", post(approve_refund))
    .into_router()
    .with_state(state);

axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await
```

- A handler takes the user as an argument, `user: User`; `user.can("refund:approve")` checks a permission. On a `PUBLIC` route take `Option<User>`.
- Instead of a permission, `SIGNED_IN` lets in everybody who may enter the system, and `PUBLIC` everybody at all. Where `GET` and `POST` of a path need different permissions, add the route once for each.
- For a `Router` that is there already: name the permissions with `.layer(gate.require("order:view"))`, then put the gate around it with `gate.wrap(router)`. A route without `require` is open to everybody who may enter the system. On a single route use `layer`, not `route_layer`, which leaves out handlers made with `any`.
- `into_make_service_with_connect_info` is needed for `ADMINGATE_DEV`, which answers only requests from your own machine.
- To stay on one version, add `--tag` with one of the [releases](https://github.com/admingate/admingate/releases) after 1.0.0-rc.5. If `ADMINGATE_URL` is `https`, it needs a certificate of a public authority.

[sdk/rust/examples/orders.rs](../sdk/rust/examples/orders.rs) is a complete example.

## The backend in other languages

Every request AdminGate forwards to a backend has a header `X-Admingate-User`, a standard JWT that any JWT library can check:

| Check | Value |
| --- | --- |
| Algorithm | only `EdDSA` (Ed25519); the public key is at `<ADMINGATE_URL>/api/jwks.json` |
| `iss` | `admingate` |
| `aud` | the code of your system. **Do not skip this**, or identities made for other systems work in yours |
| `exp` | 60 seconds ahead; allow 30 seconds for clocks that differ |

You then have `sub` (the id of the user, which never changes), `username`, `name`, `admin` and `perms`. `admin` means all permissions. Answer 401 if the header is missing or does not pass.

The header names all permissions of the user. For someone with several hundred it may exceed the default limit of the server for headers (nginx and Node have one); raise it then.

Two more endpoints are needed. They check the identity too:

- `GET /_admingate/manifest` answers the code and the permissions: `{"app": "orders", "perms": [{"code": "order:view", "name": "View orders"}]}`
- `GET /_admingate/me` answers the JSON shown in the frontend section

[billing-api/server.mjs](../examples/billing-api/server.mjs) is a complete example. The check takes about 30 lines and no dependencies.

## What the gateway does

- **Caching**: an answer of the backend without `Cache-Control` gets `private, no-store`, so that neither a CDN nor the next person to sign in sees it. Set the header yourself for what may be cached.
- **Redirects** of the backend to an address of its own, such as `/orders/`, are turned into the address the browser has for it.
- **Left alone** are uploads and downloads, WebSockets, event streams and the cookies of your system.

## Local development

Frontend and backend can be developed apart, and nobody needs AdminGate on their own machine. Copy the `server` part of [orders-web/vite.config.ts](../examples/orders-web/vite.config.ts) into your frontend and change the code.

| Working on | Start | Open |
| --- | --- | --- |
| the frontend, with the backend of staging | `ADMINGATE=https://admin.staging.example.com bun dev` | `http://localhost:5173/orders/list` |
| both on this machine | backend: `ADMINGATE_DEV=all go run .`, frontend: add `API=http://localhost:9000` | the same |
| both, without any AdminGate | as above | `http://localhost:5173/app/orders/` |
| the backend alone | `ADMINGATE_DEV=order:view,refund:view go run .` | `curl localhost:9000/orders` |

- In the first case the shell, the sign-in and the API are those of staging, and only the pages of this one system come from your machine, with hot reload. Nobody else on staging notices.
- With `ADMINGATE_DEV` the backend does not check identities and takes you for a developer: `all` is an admin, a list of permissions is a user with just these, to see what others see. It answers only requests from the same machine and cannot be combined with `ADMINGATE_URL`.
- To have staging show the frontend on your machine, start it with `bun dev --host` and set the frontend address of the system to your machine. That affects everybody, so better add a separate system for it.

## Add the system

A top-level admin chooses "Add system" on the Systems page. The addresses are those AdminGate itself can reach: internal ones, or `https` ones [across the internet](deploy.md#where-the-systems-run). An account `<code>-admin` is made along the way: hand it to whoever runs the system, who then manages its users and roles.

The list shows whether each system answers. Open one to see the reason if it does not:

| Message | Usually |
| --- | --- |
| cannot be reached | a wrong address, no network path, or the service is down |
| has no menu file admin.json | the frontend is not under `/app/<code>/`, or the file is missing and a single-page app answered with its `index.html` |
| admin.json is not valid | the message names the fault: no `pages`, an entry without `title` or `path`, a path that starts with `/`, more than three levels |
| the backend does not accept the signature | its `ADMINGATE_URL` leads to another AdminGate, the codes differ, or the clocks are far apart |
| the menu asks for permissions the backend does not declare | the two sides spell a permission differently |
