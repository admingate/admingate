# Contributing

AdminGate is meant to stay small. A change that makes connecting or running a system simpler is welcome; for a new feature or setting, please open an issue first. The standard library comes before a dependency.

## Development

You need Go 1.25, [bun](https://bun.sh) and Docker, and Rust for `sdk/rust`.

```bash
bun install
docker compose -f deploy/docker-compose.yml up -d --build   # AdminGate and the examples on :8000

bun run --cwd portal dev       # the shell with hot reload, on top of the AdminGate on :8000
bun run typecheck && bun run test

docker run -d --rm -p 127.0.0.1:55432:5432 -e POSTGRES_PASSWORD=test postgres:17-alpine
export ADMINGATE_TEST_DATABASE_URL='postgres://postgres:test@localhost:55432/postgres?sslmode=disable'
go vet ./... && go test ./...  # each test makes its own schema
(cd sdk/go && go test ./...)
(cd sdk/rust && cargo test)

scripts/e2e.sh                 # everything from nothing, in containers of its own
```

The server embeds the shell: run `bun run build` before `go build ./server`.

[Design](docs/design.md) explains how the parts fit together. What systems rely on, which is the addresses under `/app/<code>/`, `admin.json`, the identity and the two `/_admingate/` endpoints, changes only in compatible ways once 1.0.0 is out.

## Pull requests

Small ones, with a test where there is logic. Update both languages of the documentation, and `CHANGELOG.md` if users will notice. Contributions are licensed under Apache-2.0.

## Releasing

Push a tag on `main`: `vX.Y.Z` or `vX.Y.Z-rc.N` publishes the image and the binaries, `sdk/go/vX.Y.Z` the Go SDK. The Rust SDK is taken from the repository at the first of them: set its version in `sdk/rust/Cargo.toml` before.
