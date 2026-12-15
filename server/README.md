# admingate-server

The account & permission center: one Go binary (`net/http`, PostgreSQL), a public port
(`/v1/*`, put behind `/api/` on the admin domain) and an internal port (`/internal/v1/*`,
`/healthz`, `/readyz`, `/metrics`). The contract it implements is [`docs/spec.md`](../docs/spec.md).

## Run locally

```sh
docker run -d --name admingate-pg -e POSTGRES_PASSWORD=dev -p 55433:5432 postgres:17-alpine

export ADMINGATE_DATABASE_URL='postgres://postgres:dev@localhost:55433/postgres?sslmode=disable'
export ADMINGATE_JWT_KEYS="local:$(head -c 32 /dev/urandom | base64)"
export ADMINGATE_PORTAL_ORIGINS=http://localhost:8000
export ADMINGATE_DEV_LOGIN_ORIGINS=http://localhost:5173 ADMINGATE_ENV=development ADMINGATE_COOKIE_SECURE=false

go run ./server init-admin --username admin   # prints the password once
go run ./server                               # public :8080, internal :8081
```

Migrations run automatically on start. All configuration is environment variables, listed in
[spec §4](../docs/spec.md#4-server-configuration-environment-variables). For the whole stack
(portal, nginx, example backends) use `deploy/docker-compose.yml` instead, see the main README.

## Tests

The tests need PostgreSQL; each test runs in its own random schema, dropped afterwards.
The default database is `postgres://postgres:test@localhost:55432/postgres?sslmode=disable`:

```sh
docker run -d --rm --name admingate-test-pg -e POSTGRES_PASSWORD=test -p 55432:5432 postgres:17-alpine
go test ./server
```

Point `ADMINGATE_TEST_DATABASE_URL` at another database to use it instead.

## Benchmark

In-process authz benchmark (token cache hit and miss, reports `authz/s` and `p99-ms`):

```sh
go test -run x -bench BenchmarkAuthz -benchtime 2s ./server
```

Over the network against a running server: `scripts/bench.sh` (see its header; `E2E_KEEP=1
scripts/e2e.sh` starts a stack and writes the variables it needs). Targets and reference
numbers: `scripts/BENCH-RESULTS.md`.
