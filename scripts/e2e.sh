#!/usr/bin/env bash
# The whole of deploy/docker-compose.yml, started from nothing and used the way people do: two systems, their admins,
# roles and users, and every way through the gateway. Removes what it started. Needs docker, curl and jq.
set -euo pipefail
cd "$(dirname "$0")/.."
export ADMINGATE_PORT=${ADMINGATE_PORT:-18000}
B=http://localhost:$ADMINGATE_PORT
compose() { docker compose -p admingate-e2e -f deploy/docker-compose.yml "$@"; }
T=$(mktemp -d)
trap 'status=$?; [ $status = 0 ] || compose logs --tail 30; compose down -v --rmi local >/dev/null 2>&1; rm -rf "$T"' EXIT

# req <who> <expected status> <method> <path> [json]: the body is in $T/body, the headers are in $T/head.
req() {
  local who=$1 want=$2 method=$3 path=$4 got; shift 4
  got=$(curl -s -o "$T/body" -D "$T/head" -w '%{http_code}' -b "$T/$who" -c "$T/$who" -X "$method" "$B$path" \
    -H 'Content-Type: application/json' ${1:+-d "$1"})
  [ "$got" = "$want" ] || { echo "FAILED: $method $path as $who: $got, expected $want: $(head -c 300 "$T/body")"; exit 1; }
}
has() { grep -q -- "$1" "$T/body" || { echo "FAILED: expected \"$1\" in: $(head -c 300 "$T/body")"; exit 1; }; }
login() { req "$1" 204 POST /api/login "{\"username\":\"$1\",\"password\":\"$2\"}"; }
step() { echo "- $*"; }

compose up -d --build --quiet-pull
for _ in $(seq 60); do curl -sf "$B/readyz" >/dev/null && break; sleep 1; done

step "the first admin adds two systems, and both answer"
PW=$(compose exec -T admingate admingate init-admin --username root | sed -n 's/^Password.*: //p')
login root "$PW"
NEW=e2e-password
req root 201 POST /api/systems "{\"code\":\"orders\",\"name\":\"Orders\",\"web_url\":\"http://orders-web\",\"api_url\":\"http://orders-api:9000\",\"admin_password\":\"$NEW\"}"
req root 201 POST /api/systems "{\"code\":\"billing\",\"name\":\"Billing\",\"web_url\":\"http://billing-web\",\"api_url\":\"http://billing-api:9100\",\"admin_password\":\"$NEW\"}"
for s in orders billing; do
  req root 200 POST "/api/systems/$s/check"
  jq -e '.web == null and .api == null and .pages == 2 and .perms > 0 and .unknown_perms == []' "$T/body" >/dev/null || { cat "$T/body"; exit 1; }
done

step "the admin of a system makes a role and a user"
login orders-admin $NEW
req orders-admin 200 GET /api/systems/orders/perms
req orders-admin 201 POST /api/systems/orders/roles '{"name":"viewer","perms":["order:view","refund:view"]}'
ROLE=$(jq .id "$T/body")
req orders-admin 201 POST /api/systems/orders/users "{\"username\":\"ann\",\"name\":\"Ann\",\"password\":\"$NEW\",\"role_ids\":[$ROLE]}"
ANN=$(jq .id "$T/body")
req orders-admin 403 GET /api/systems/billing/users
req root 200 GET /api/systems/orders/users; has ann   # the top level runs every system
req root 200 GET /app/orders/api/_admingate/me; has '"admin":true'

step "the backend knows who asks, and refuses what the role does not grant"
login ann $NEW
req ann 200 GET /app/orders/api/_admingate/me; has '"username":"ann"'
req ann 200 GET /app/orders/api/orders; has A1027
req ann 403 POST /app/orders/api/refunds/A1026/approve
req ann 403 GET /app/billing/api/bills
req orders-admin 200 POST /app/orders/api/refunds/A1026/approve
req nobody 401 GET /app/orders/api/orders

step "a backend without the SDK"
login billing-admin $NEW
req billing-admin 200 GET /app/billing/api/bills; has INV-2291
req billing-admin 200 GET /app/billing/api/bills.csv

step "the pages"
req ann 200 GET /app/orders/admin.json; has order:view
req ann 200 GET /app/orders/refunds; has '<div id="root">'
req billing-admin 200 GET /app/billing/bills.html; has common.js
req ann 200 GET /orders/refunds; has '/assets/'   # the shell
req ann 403 GET /app/billing/bills.html

step "a change of a role, a removed user and a signed-out session count at once"
req orders-admin 200 PATCH "/api/systems/orders/roles/$ROLE" '{"perms":["order:view"]}'
req ann 403 GET /app/orders/api/refunds
req orders-admin 204 DELETE "/api/systems/orders/users/$ANN"
req ann 401 GET /app/orders/api/orders
req orders-admin 204 POST /api/logout
req orders-admin 401 GET /app/orders/api/orders
echo "e2e: ok"
