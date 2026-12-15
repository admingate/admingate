# Contributing

Thanks for helping! Before you start:

1. Read `docs/spec.md`. It is the contract between the server, SDKs, CLI, shell and
   portal. A change to a contract updates the spec in the same pull request.
2. Keep it light: every feature in scope, the fewest lines and dependencies. Standard
   library first; a new dependency needs a sentence in the PR saying why the standard
   library or existing code cannot do it.
3. Compatibility: `/v1`, the declaration file format, the `X-Admingate-*` gateway headers
   and sub-app protocol 1 only change in backwards-compatible ways.

## Development

- Go: `go vet ./...`, `go test ./...` (server tests need PostgreSQL; see `server/README.md`).
- JavaScript: we use [bun](https://bun.sh): `bun install`, `bun run build`, `bun test`.

## New language SDKs and framework adapters

- An SDK is accepted when it passes the suite in `conformance/`.
- A framework adapter is accepted with an example sub-app that runs in the same portal
  as the existing examples.

## Releasing

Push an annotated tag `vX.Y.Z` (or `vX.Y.Z-rc.N`) on `main`. `.github/workflows/release.yml` builds
the binaries and the GitHub release, publishes both npm packages (`latest`, or `next` for a
pre-release) and pushes the images. A failed run can be re-run. The Go SDK has its own tag,
`sdk/go/vX.Y.Z`. No version number is edited by hand.

## Pull requests

Small, focused PRs with tests. Describe user-visible changes in `CHANGELOG.md`.
By contributing you agree that your contributions are licensed under Apache-2.0.
