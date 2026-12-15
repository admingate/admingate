#!/bin/sh
# Start-up step of deploy/Dockerfile.portal (busybox sh): nginx config from env, and
# /config.json from ADMINGATE_PORTAL_* when any is set.
set -eu

resolver=${NGINX_RESOLVER:-$(awk '/^nameserver/ { print $2; exit }' /etc/resolv.conf)}
case $resolver in *:*) resolver="[$resolver]" ;; esac   # IPv6 address
sed -e "s|^\( *resolver \)127.0.0.11 |\1${resolver:-127.0.0.11} |" \
    -e "s|^\( *set \$admingate_server \)server:8080;|\1${ADMINGATE_SERVER_ADDR:-server:8080};|" \
    /etc/nginx/admingate.conf > /etc/nginx/conf.d/default.conf

# JSON string: escape \ and ", turn tabs/newlines into escapes, drop other control characters.
str() {
  printf '%s' "$1" | tr -d '\000-\010\013-\037' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\t/\\t/g' |
    awk 'BEGIN { ORS = "" } { if (NR > 1) print "\\n"; print }'
}
json=""
add() { [ -n "$2" ] && json="$json${json:+,}\"$1\":$2" || true; }
[ -n "${ADMINGATE_PORTAL_TITLE:-}" ] && add title "\"$(str "$ADMINGATE_PORTAL_TITLE")\""
[ -n "${ADMINGATE_PORTAL_LOGO:-}" ] && add logo "\"$(str "$ADMINGATE_PORTAL_LOGO")\""
[ -n "${ADMINGATE_PORTAL_PRIMARY_COLOR:-}" ] && add primaryColor "\"$(str "$ADMINGATE_PORTAL_PRIMARY_COLOR")\""
[ -n "${ADMINGATE_PORTAL_LOCALE:-}" ] && add locale "\"$(str "$ADMINGATE_PORTAL_LOCALE")\""
[ -n "${ADMINGATE_PORTAL_SERVER:-}" ] && add server "\"$(str "$ADMINGATE_PORTAL_SERVER")\""
if [ -n "${ADMINGATE_PORTAL_MESSAGES:-}" ]; then
  case $ADMINGATE_PORTAL_MESSAGES in
    "{"*"}") add messages "$ADMINGATE_PORTAL_MESSAGES" ;;
    *) echo "ADMINGATE_PORTAL_MESSAGES must be a JSON object" >&2; exit 1 ;;
  esac
fi
if [ -n "$json" ]; then
  printf '{%s}\n' "$json" > /usr/share/nginx/html/config.json
  echo "$0: wrote /config.json from ADMINGATE_PORTAL_*"
fi
