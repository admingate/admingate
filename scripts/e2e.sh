#!/usr/bin/env bash
# End-to-end test of the try-out stack (deploy/docker-compose.yml) on a fresh docker compose project:
# orders registers itself on its first push and is governed by its own super admin, billing is
# created in the portal; both example sub-apps published into one portal, the Go SDK backend and the
# nginx forward-auth gateway (examples/nginx) checked for allow/deny, publish + rollback via the CLI,
# and a server container recreated mid-run without restarting the web nginx.
#
# The CLI is built from this checkout and run through the npm package's wrapper (packages/admingate/cli.js).
#
# Needs: docker compose, go, bun, node, curl. Build the JS first: bun install && bun run build
# Env: ADMINGATE_WEB_PORT (8000) ADMINGATE_INTERNAL_PORT (8081) ORDERS_API_PORT (9000)
#      ORDERS_GATEWAY_PORT (9001) E2E_PROJECT (admingate-e2e)
#      E2E_KEEP=1 leaves the stack running and prints the variables for scripts/bench.sh.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
export ADMINGATE_WEB_PORT=${ADMINGATE_WEB_PORT:-8000} ADMINGATE_INTERNAL_PORT=${ADMINGATE_INTERNAL_PORT:-8081}
export ORDERS_API_PORT=${ORDERS_API_PORT:-9000} ORDERS_GATEWAY_PORT=${ORDERS_GATEWAY_PORT:-9001}
PROJECT=${E2E_PROJECT:-admingate-e2e}
WEB=http://localhost:$ADMINGATE_WEB_PORT
INTERNAL=http://localhost:$ADMINGATE_INTERNAL_PORT
SDK=http://localhost:$ORDERS_API_PORT
GW=http://localhost:$ORDERS_GATEWAY_PORT
WORK=$(mktemp -d)
export ADMINGATE_APPS_DIR=$WORK/apps
mkdir -p "$ADMINGATE_APPS_DIR"

compose() { docker compose -p "$PROJECT" -f "$ROOT/deploy/docker-compose.yml" --profile example --profile gateway "$@"; }
cleanup() {
  if [ "${E2E_KEEP:-}" = 1 ]; then
    echo "E2E_KEEP=1: stack $PROJECT left running; bench variables in $WORK/bench.env"
    return
  fi
  docker rm -f "$PROJECT-ip-holder" >/dev/null 2>&1 || true
  compose down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

die() { echo "FATAL: $*" >&2; exit 1; }
PASSED=0 FAILED=0
check() { # name expected actual
  if [ "$2" = "$3" ]; then PASSED=$((PASSED + 1)); echo "ok   $1"
  else FAILED=$((FAILED + 1)); echo "FAIL $1: expected [$2], got [$3]"; [ -s "$WORK/body" ] && head -c 300 "$WORK/body" && echo; fi
}

# req METHOD URL [TOKEN] [JSON] -> prints the status code; body in $WORK/body
req() {
  local args=(-s -o "$WORK/body" -w '%{http_code}' -X "$1")
  [ -n "${3:-}" ] && args+=(-H "Authorization: Bearer $3")
  [ -n "${4:-}" ] && args+=(-H 'Content-Type: application/json' --data "$4")
  curl "${args[@]}" "$2" || true
}
# field NAME: first string or number value of "NAME" in $WORK/body (flat JSON is enough here)
field() { grep -o "\"$1\":\(\"[^\"]*\"\|[0-9]*\)" "$WORK/body" | head -1 | cut -d: -f2- | tr -d '"'; }
must() { # STATUS METHOD URL [TOKEN] [JSON]: request that setup depends on
  local want=$1 got; shift
  got=$(req "$@")
  [ "$got" = "$want" ] || die "$1 $2 -> $got (want $want): $(head -c 300 "$WORK/body")"
}
wait_for() { # SECONDS DESCRIPTION COMMAND...
  local n=$1 what=$2; shift 2
  for _ in $(seq "$n"); do "$@" >/dev/null 2>&1 && return 0; sleep 1; done
  die "timed out waiting for $what"
}

[ -f "$ROOT/apps/portal/dist/site/index.html" ] || die "portal not built: run bun install && bun run build"
echo "== building the CLI"
(cd "$ROOT" && go build -o "$WORK/admingate" ./cli)
export ADMINGATE_CLI_BINARY=$WORK/admingate
CLI=$ROOT/packages/admingate/cli.js
"$CLI" version

echo "== starting $PROJECT (web :$ADMINGATE_WEB_PORT, internal :$ADMINGATE_INTERNAL_PORT)"
compose down -v --remove-orphans >/dev/null 2>&1 || true
compose up -d --build db server web
wait_for 120 "server /readyz" curl -sf "$INTERNAL/readyz"
wait_for 30 "portal" curl -sf "$WEB/"

echo "== super admin, apps, keys"
PASSWORD=$(compose exec -T server /admingate-server init-admin --username e2e-admin | sed -n 's/^Password (shown only once): //p')
[ -n "$PASSWORD" ] || die "init-admin printed no password"
must 200 POST "$WEB/api/v1/auth/login" "" "{\"username\":\"e2e-admin\",\"password\":\"$PASSWORD\"}"
ADMIN=$(field access_token)
must 201 POST "$WEB/api/v1/admin/apps" "$ADMIN" '{"code":"billing","name":"Billing"}'
key() { must 201 POST "$WEB/api/v1/admin/apps/$1/keys" "$ADMIN" "{\"kind\":\"$2\",\"name\":\"e2e\"}"; field secret; }
BILLING_SVC=$(key billing service)
BILLING_AUTH=ADMINGATE_PUBLISH_KEY=$(key billing publish)

echo "== admingate push"
push_orders() { "$CLI" push --file "$ROOT/examples/orders-backend-go/admingate.yaml" --server "$INTERNAL" --service-key-file "$WORK/orders.key" | tee "$WORK/push.log"; }
orders_authz() { curl -s -o /dev/null -w '%{http_code}' -H "X-Admingate-Service-Key: $ORDERS_SVC" -H 'X-Original-Method: GET' -H 'X-Original-URI: /admin/health' "$INTERNAL/internal/v1/authz?app=orders"; }
push_orders
ORDERS_SVC=$(cat "$WORK/orders.key")
check "the first push registers orders" 1 "$(grep -c '^Registered orders' "$WORK/push.log")"
check "and names its super admin" 1 "$(grep -c 'new account orders-admin' "$WORK/push.log")"
check "key and routes work at once" 200 "$(orders_authz)"
check "another key cannot take orders over" 1 "$("$CLI" push --file "$ROOT/examples/orders-backend-go/admingate.yaml" --server "$INTERNAL" --service-key-file "$WORK/other.key" 2>&1 | grep -c 'already registered')"
must 200 GET "$WEB/api/v1/admin/admins" "$ADMIN"
LEAD_ID=$(grep -o '"id":[0-9]*,"username":"orders-admin"' "$WORK/body" | grep -o '[0-9][0-9]*' | head -1)
must 200 PATCH "$WEB/api/v1/admin/admins/$LEAD_ID" "$ADMIN" '{"password":"lead-password-1"}'
push_orders # every later deploy runs the same command
check "later pushes just apply" 1 "$(grep -c '^Pushed orders: 2 permissions' "$WORK/push.log")"
ORDERS_AUTH=ADMINGATE_PUBLISH_KEY=$(key orders publish)
ADMINGATE_SERVICE_KEY=$BILLING_SVC "$CLI" push --file "$ROOT/examples/billing-vanilla/admingate.yaml" --server "$INTERNAL"

# The examples' `local` environment points at the default ports and deploy/data/apps; this
# wrapper config keeps everything else and only swaps those (it lives outside git, so the
# CLI versions are timestamps).
config() { # app example-dir apiBase
  cat > "$WORK/$1.config.ts" <<EOF
import base from '$ROOT/examples/$2/admingate.config.ts'
export default {
  ...base,
  build: "bun run --cwd '$ROOT/examples/$2' build",
  outDir: '$ROOT/examples/$2/dist',
  environments: { local: { ...base.environments.local, server: '$WEB/api', apiBase: '$3', upload: { type: 'dir', dir: '$ADMINGATE_APPS_DIR' } } },
}
EOF
}
config orders orders-react "$SDK"
config billing billing-vanilla ""
publish() { # app KEY_VARIABLE=key -> version
  env "$2" "$CLI" publish --env local --config "$WORK/$1.config.ts" > "$WORK/publish.log" 2>&1 \
    || { cat "$WORK/publish.log"; die "publish $1 failed"; }
  sed -n "s/^Published $1 //p" "$WORK/publish.log"
}
echo "== admingate publish"
V1=$(publish orders "$ORDERS_AUTH")
publish billing "$BILLING_AUTH" >/dev/null
echo "orders $V1, billing published"

echo "== example backends (Go SDK on :$ORDERS_API_PORT, nginx gateway on :$ORDERS_GATEWAY_PORT)"
ORDERS_SERVICE_KEY=$ORDERS_SVC compose up -d orders-api orders-gateway
listening() { [[ $(compose logs "$1" 2>&1) == *"orders backend on :9000"* ]]; }
for svc in orders-api orders-api-behind-gateway; do # the first start compiles Go
  wait_for 300 "$svc to listen" listening "$svc"
done
wait_for 30 "SDK backend" curl -sf "$SDK/admin/health"
wait_for 30 "gateway" curl -sf "$GW/admin/health"

echo "== recreating the server container (web and gateway nginx keep running)"
server_ip() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$(compose ps -q server)"; }
OLD_IP=$(server_ip)
compose rm -sf server
# Occupy the freed address so the new container surely gets another IP (docker reuses it otherwise).
docker run -d --rm --name "$PROJECT-ip-holder" --network "${PROJECT}_default" nginx:1.27-alpine sleep 600 >/dev/null
compose up -d --no-deps server
docker rm -f "$PROJECT-ip-holder" >/dev/null
wait_for 60 "server /readyz after recreate" curl -sf "$INTERNAL/readyz"
NEW_IP=$(server_ip)
check "server got a new IP ($OLD_IP -> $NEW_IP)" yes "$([ "$OLD_IP" != "$NEW_IP" ] && echo yes || echo no)"
# Both nginx re-resolve the server name (resolver valid=10s); each worker process keeps its own
# cache, so wait that long before checking, then every worker must reach the new container.
sleep 11
recovers() { # name url [token]
  local secs=0
  until [ "$(req GET "$2" "${3:-}")" = 200 ] || [ $secs -ge 30 ]; do sleep 1; secs=$((secs + 1)); done
  check "$1 answers after server recreate (${secs}s)" 200 "$(req GET "$2" "${3:-}")"
}
recovers "portal API" "$WEB/api/v1/auth/profile" "$ADMIN"
recovers "gateway" "$GW/admin/health"

echo "== portal"
check "GET /" 200 "$(req GET "$WEB/")"
check "GET /config.json" 200 "$(req GET "$WEB/config.json")"
check "GET /admingate-portal.json" 200 "$(req GET "$WEB/admingate-portal.json")"
check "admingate-portal.json lists protocol 1" 1 "$(grep -c '"protocols":\[[0-9,]*1' "$WORK/body")"
check "super admin GET /v1/apps" 200 "$(req GET "$WEB/api/v1/apps" "$ADMIN")"
for app in orders billing; do
  entry=$(grep -o "\"code\":\"$app\"[^}]*" "$WORK/body" | grep -o '"entry":"[^"]*"' | cut -d'"' -f4)
  check "$app entry registered" yes "$([ -n "$entry" ] && echo yes || echo no)"
  check "$app entry serves JavaScript" "200 js" "$(curl -s -o /dev/null -w '%{http_code} %{content_type}' "$WEB$entry" | sed 's/ .*javascript.*/ js/')"
done

echo "== orders is governed by its own super admin"
must 200 POST "$WEB/api/v1/auth/login" "" '{"username":"orders-admin","password":"lead-password-1"}'
LEAD=$(field access_token)
must 201 POST "$WEB/api/v1/admin/admins" "$ADMIN" '{"username":"viewer","name":"Viewer","password":"viewer-password-1"}'
VIEWER_ID=$(field id)
check "lead creates an orders role" 201 "$(req POST "$WEB/api/v1/admin/apps/orders/roles" "$LEAD" '{"name":"viewer","permissions":["orders/order:view"]}')"
ROLE=$(field id)
check "lead grants it" 200 "$(req PUT "$WEB/api/v1/admin/apps/orders/members/$VIEWER_ID" "$LEAD" "{\"role_ids\":[$ROLE]}")"
check "lead passes every orders check without a role" 200 "$(req GET "$SDK/admin/orders" "$LEAD")"
check "lead cannot touch billing" 403 "$(req GET "$WEB/api/v1/admin/apps/billing/members" "$LEAD")"
check "lead cannot use the top level" 403 "$(req GET "$WEB/api/v1/admin/admins" "$LEAD")"
check "lead cannot issue keys" 403 "$(req POST "$WEB/api/v1/admin/apps/orders/keys" "$LEAD" '{"kind":"publish","name":"x"}')"
check "lead cannot appoint super admins" 403 "$(req PUT "$WEB/api/v1/admin/apps/orders/super-admins/$VIEWER_ID" "$LEAD")"

echo "== viewer with only orders/order:view"
must 200 POST "$WEB/api/v1/auth/login" "" '{"username":"viewer","password":"viewer-password-1"}'
VIEWER=$(field access_token)
check "viewer GET /v1/apps" 200 "$(req GET "$WEB/api/v1/apps" "$VIEWER")"
check "viewer sees orders" 1 "$(grep -c '"code":"orders"' "$WORK/body")"
check "viewer does not see billing" 0 "$(grep -c '"code":"billing"' "$WORK/body" || true)"
check "viewer cannot open admin pages" 403 "$(req GET "$WEB/api/v1/admin/admins" "$VIEWER")"

for side in "SDK:$SDK:1003" "gateway:$GW:1009"; do # 1003 / 1009: refund_requested in the demo data
  name=${side%%:*} rest=${side#*:}; base=${rest%:*} order=${rest##*:}
  check "$name: viewer GET /admin/orders" 200 "$(req GET "$base/admin/orders?q=alice" "$VIEWER")"
  check "$name: viewer approve refund" 403 "$(req POST "$base/admin/refunds/$order/approve" "$VIEWER")"
  check "$name: undeclared route" 403 "$(req GET "$base/admin/undeclared" "$VIEWER")"
  check "$name: no token" 401 "$(req GET "$base/admin/orders")"
  check "$name: bad token" 401 "$(req GET "$base/admin/orders" "not-a-token")"
  check "$name: public route without token" 200 "$(req GET "$base/admin/health")"
  check "$name: super admin approve refund" 200 "$(req POST "$base/admin/refunds/$order/approve" "$ADMIN")"
done

echo "== second version, rollback"
sleep 1 # CLI versions outside git are second-resolution timestamps
V2=$(publish orders "$ORDERS_AUTH")
check "second version differs" yes "$([ -n "$V2" ] && [ "$V2" != "$V1" ] && echo yes || echo no)"
current() { env "$ORDERS_AUTH" "$CLI" versions --env local --config "$WORK/orders.config.ts" | awk '$2 == "*" { print $1 }'; }
check "versions: $V2 current after publish" "$V2" "$(current)"
env "$ORDERS_AUTH" "$CLI" rollback --env local --config "$WORK/orders.config.ts" "$V1"
check "versions: $V1 current after rollback" "$V1" "$(current)"
req GET "$WEB/api/v1/apps" "$VIEWER" >/dev/null
check "portal serves the rolled-back entry" 1 "$(grep -c "\"entry\":\"/apps/orders/$V1/" "$WORK/body")"

cat > "$WORK/bench.env" <<EOF
ADMINGATE_INTERNAL_URL=$INTERNAL
ADMINGATE_SERVICE_KEY=$ORDERS_SVC
ADMINGATE_URL=$WEB/api
ADMINGATE_USERNAME=viewer
ADMINGATE_PASSWORD=viewer-password-1
ADMINGATE_JWT_KEY=local:bG9jYWwtb25seS1rZXktZG8tbm90LXVzZS1pbi1wcm9kdWN0aW9uIQ==
EOF

echo
if [ "$FAILED" -ne 0 ]; then echo "E2E FAIL: $FAILED failed, $PASSED passed"; exit 1; fi
echo "E2E PASS: $PASSED checks"
