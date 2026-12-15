#!/usr/bin/env bash
# Load test of /internal/v1/authz on a running server (design target: cache hit p99 < 2 ms,
# miss p99 < 20 ms, >= 3000 req/s per instance). Reports req/s and p50/p90/p99 for both cases.
#
# Needs: ADMINGATE_INTERNAL_URL, ADMINGATE_SERVICE_KEY (app orders), ADMINGATE_JWT_KEY (the server's
# signing key, kid:base64, used to mint distinct valid tokens for the miss case), and either
# ADMINGATE_TOKEN (an access token allowed GET /admin/orders) or ADMINGATE_URL (public, e.g.
# http://localhost:8000/api) + ADMINGATE_USERNAME + ADMINGATE_PASSWORD to log in.
# `E2E_KEEP=1 scripts/e2e.sh` writes these for the try-out stack into a file it prints:
#   set -a; . <that file>; set +a; scripts/bench.sh
#
# BENCH_NETWORK=<docker network> runs the load generator in a container on that network
# (ADMINGATE_INTERNAL_URL then uses the service name, e.g. http://server:8081), which keeps
# Docker Desktop's port forwarding out of the numbers.
# BENCH_C (32) concurrent connections, BENCH_D (10s) duration per case.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
: "${ADMINGATE_INTERNAL_URL:?}" "${ADMINGATE_SERVICE_KEY:?}" "${ADMINGATE_JWT_KEY:?}"
if [ -z "${ADMINGATE_TOKEN:-}" ]; then
  : "${ADMINGATE_URL:?set ADMINGATE_TOKEN, or ADMINGATE_URL + ADMINGATE_USERNAME + ADMINGATE_PASSWORD}"
  ADMINGATE_TOKEN=$(curl -sf -H 'Content-Type: application/json' \
    --data "{\"username\":\"$ADMINGATE_USERNAME\",\"password\":\"$ADMINGATE_PASSWORD\"}" \
    "$ADMINGATE_URL/v1/auth/login" | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')
  [ -n "$ADMINGATE_TOKEN" ] || { echo "login failed" >&2; exit 1; }
fi
export ADMINGATE_TOKEN
args=(-c "${BENCH_C:-32}" -d "${BENCH_D:-10s}")

if [ -n "${BENCH_NETWORK:-}" ]; then
  run() {
    docker run --rm --network "$BENCH_NETWORK" -v "$ROOT:/src:ro" -w /src \
      -e ADMINGATE_INTERNAL_URL -e ADMINGATE_SERVICE_KEY -e ADMINGATE_TOKEN -e ADMINGATE_JWT_KEY \
      -e GOFLAGS=-buildvcs=false golang:1.25-alpine go run ./scripts/loadgen "$@"
  }
else
  run() { (cd "$ROOT" && go run ./scripts/loadgen "$@"); }
fi
run -mode hit "${args[@]}"
run -mode miss "${args[@]}"
