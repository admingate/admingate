# AdminGate

**One sign-in and one top bar for all your admin systems.** Each system keeps its own repository, framework, backend and deployment. AdminGate is one program in front of them.

[中文说明](README.zh-CN.md) · [Connect a system](docs/connect.md) · [Deploy](docs/deploy.md) · [Design](docs/design.md) · [Security](SECURITY.md)

![Every system and page in one panel](docs/images/switch.en.jpg)

- **One way in.** People sign in once and find every system and page they may open in one panel, the systems on the left and the pages of each side by side, searchable and opened with Ctrl/⌘ K. Every system has its own colour, icon and menu, up to three levels.
- **Easy to connect.** A frontend is an ordinary website with one menu file. A Go or Rust backend adds a few lines, any other language checks a standard JWT. No keys, no registration, no publish command.
- **Every system runs itself.** It declares its permissions in its code, and its own admins manage its users and roles. The top level looks after the systems and their admins, and can open every system.
- **Developed apart.** Frontend and backend run on your machine alone, together, or against staging, with hot reload and without installing AdminGate.
- **Easy to run.** One container and a PostgreSQL. One required setting.

## Try it

With Docker:

```bash
git clone https://github.com/admingate/admingate && cd admingate
docker compose -f deploy/docker-compose.yml up -d --build
docker compose -f deploy/docker-compose.yml exec admingate admingate init-admin --username admin
```

Open <http://localhost:8000>, sign in with the printed password and add the two example systems:

| Name | Code | Frontend address | Backend address |
| --- | --- | --- | --- |
| Orders | `orders` | `http://orders-web` | `http://orders-api:9000` |
| Billing | `billing` | `http://billing-web` | `http://billing-api:9100` |

Each comes with an admin, `orders-admin` and `billing-admin`. Sign in as one of them to see the system, make a role and add a user. `docker compose -f deploy/docker-compose.yml down -v` removes everything again.

## Connect a system

The frontend, in any framework, lives under `/app/orders/` and has a file `admin.json`:

```json
{ "pages": [{ "path": "list", "title": "Orders", "perm": "order:view" }] }
```

The backend, here in Go:

```go
gate := admingate.New("orders")
gate.Perm("order:view", "View orders")
gate.HandleFunc("GET /orders", "order:view", listOrders)
http.ListenAndServe(":9000", gate)
```

Then a top-level admin adds the system with its two addresses. That is all. [Connect a system](docs/connect.md) has the details, other languages and local development.


## Status

1.0 is in pre-release. 1.0.0-rc.4 replaces the design of the earlier candidates entirely and does not upgrade their databases; see the [changelog](CHANGELOG.md).

[Contributing](CONTRIBUTING.md) · [Apache-2.0](LICENSE)
