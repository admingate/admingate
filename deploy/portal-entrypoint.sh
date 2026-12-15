#!/bin/sh
# Start-up step of deploy/Dockerfile.portal (busybox sh): nginx config from env, and
# /config.json from ADMINHUB_PORTAL_* when any is set.
set -eu

resolver=${NGINX_RESOLVER:-$(awk '/^nameserver/ { print $2; exit }' /etc/resolv.conf)}
case $resolver in *:*) resolver="[$resolver]" ;; esac   # IPv6 address
sed -e "s|^\( *resolver \)127.0.0.11 |\1${resolver:-127.0.0.11} |" \
    -e "s|^\( *set \$adminhub_server \)server:8080;|\1${ADMINHUB_SERVER_ADDR:-server:8080};|" \
    /etc/nginx/adminhub.conf > /etc/nginx/conf.d/default.conf

# JSON string: escape \ and ", turn tabs/newlines into escapes, drop other control characters.
str() {
  printf '%s' "$1" | tr -d '\000-\010\013-\037' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\t/\\t/g' |
    awk 'BEGIN { ORS = "" } { if (NR > 1) print "\\n"; print }'
}
json=""
add() { [ -n "$2" ] && json="$json${json:+,}\"$1\":$2" || true; }
[ -n "${ADMINHUB_PORTAL_TITLE:-}" ] && add title "\"$(str "$ADMINHUB_PORTAL_TITLE")\""
[ -n "${ADMINHUB_PORTAL_LOGO:-}" ] && add logo "\"$(str "$ADMINHUB_PORTAL_LOGO")\""
[ -n "${ADMINHUB_PORTAL_PRIMARY_COLOR:-}" ] && add primaryColor "\"$(str "$ADMINHUB_PORTAL_PRIMARY_COLOR")\""
[ -n "${ADMINHUB_PORTAL_LOCALE:-}" ] && add locale "\"$(str "$ADMINHUB_PORTAL_LOCALE")\""
[ -n "${ADMINHUB_PORTAL_SERVER:-}" ] && add server "\"$(str "$ADMINHUB_PORTAL_SERVER")\""
if [ -n "${ADMINHUB_PORTAL_MESSAGES:-}" ]; then
  case $ADMINHUB_PORTAL_MESSAGES in
    "{"*"}") add messages "$ADMINHUB_PORTAL_MESSAGES" ;;
    *) echo "ADMINHUB_PORTAL_MESSAGES must be a JSON object" >&2; exit 1 ;;
  esac
fi
if [ -n "$json" ]; then
  printf '{%s}\n' "$json" > /usr/share/nginx/html/config.json
  echo "$0: wrote /config.json from ADMINHUB_PORTAL_*"
fi
