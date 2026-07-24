#!/usr/bin/env bash
set -Eeuo pipefail

APP_NAME="${APP_NAME:-ultimulfinal}"
APP_PORT="${PORT:-3000}"
PUBLIC_URL="${PUBLIC_URL:-https://ebtedge.net}"

OK=0
BAD=0
WARN=0

ok() { OK=$((OK + 1)); printf '✅ %s\n' "$*"; }
bad() { BAD=$((BAD + 1)); printf '❌ %s\n' "$*" >&2; }
warn() { WARN=$((WARN + 1)); printf '⚠️  %s\n' "$*" >&2; }

as_root() {
  if [ "$(id -u)" = "0" ]; then "$@"; else sudo "$@"; fi
}

header_value() {
  local header_file="$1"
  local header_name="$2"
  awk -v header_name="$header_name" '
    BEGIN { IGNORECASE = 1 }
    index(tolower($0), tolower(header_name) ":") == 1 {
      sub(/^[^:]+:[[:space:]]*/, "")
      value = $0
    }
    END { print value }
  ' "$header_file" 2>/dev/null || true
}

url_host() {
  URL_TO_PARSE="$1" node --input-type=module <<'NODE'
try {
  process.stdout.write(new URL(process.env.URL_TO_PARSE || '').hostname.toLowerCase());
} catch {
  process.exit(1);
}
NODE
}

printf '\n── APP / PM2 ──\n'
if command -v pm2 >/dev/null && pm2 describe "$APP_NAME" >/dev/null 2>&1; then
  if pm2 describe "$APP_NAME" | grep -q 'status.*online'; then ok "PM2 $APP_NAME online"; else bad "PM2 $APP_NAME nu este online"; fi
  pm2_count="$(pm2 jlist 2>/dev/null | APP_NAME_FILTER="$APP_NAME" node -e "let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>{try{const a=JSON.parse(s);console.log(a.filter(p=>p.name===process.env.APP_NAME_FILTER).length)}catch{console.log('0')}})" || true)"
  [ "${pm2_count:-0}" = "1" ] && ok "PM2 rulează o singură instanță $APP_NAME" || bad "PM2 rulează ${pm2_count:-0} instanțe $APP_NAME; LIVE in-memory devine inconsistent"
else
  bad "PM2 app $APP_NAME lipsește"
fi

if command -v ss >/dev/null; then
  listeners="$(ss -H -tln "sport = :${APP_PORT}" 2>/dev/null || true)"
  if [ -z "$listeners" ]; then
    bad "Port $APP_PORT nu ascultă"
  elif printf '%s\n' "$listeners" | awk '{print $4}' | grep -Eq '(^|:)(0\.0\.0\.0|\[::\]|::):?'; then
    bad "Port $APP_PORT ascultă public pe 0.0.0.0/::"
  elif printf '%s\n' "$listeners" | awk '{print $4}' | grep -Eq '127\.0\.0\.1:'; then
    ok "Port $APP_PORT doar pe 127.0.0.1"
  else
    warn "Port $APP_PORT ascultă, dar nu se vede clar 127.0.0.1: $listeners"
  fi
else
  warn "ss lipsește; nu pot verifica bind-ul portului"
fi

printf '\n── NGINX / CLOUDFLARE REAL IP ──\n'
if command -v nginx >/dev/null; then
  nginx_dump="$(as_root nginx -T 2>&1 || true)"
  printf '%s\n' "$nginx_dump" | grep -Eq 'real_ip_header[[:space:]]+CF-Connecting-IP[[:space:]]*;' \
    && ok "Nginx citește IP-ul real din CF-Connecting-IP" \
    || bad "Lipsește real_ip_header CF-Connecting-IP"
  printf '%s\n' "$nginx_dump" | grep -Eq 'real_ip_recursive[[:space:]]+on[[:space:]]*;' \
    && ok "Nginx are real_ip_recursive on" \
    || bad "Lipsește real_ip_recursive on"
  cf_ranges="$(printf '%s\n' "$nginx_dump" | grep -Ec 'set_real_ip_from[[:space:]]+')"
  [ "$cf_ranges" -ge 10 ] && ok "Cloudflare set_real_ip_from prezent ($cf_ranges range-uri)" || bad "Prea puține set_real_ip_from Cloudflare ($cf_ranges)"
  printf '%s\n' "$nginx_dump" | grep -Eq 'limit_req_zone[[:space:]]+\$binary_remote_addr[[:space:]]+zone=app:' \
    && ok "Rate-limit nginx este pe remote_addr rescris la user real" \
    || bad "limit_req_zone nu este configurat corect"
  printf '%s\n' "$nginx_dump" | grep -Eq 'proxy_set_header[[:space:]]+X-Real-IP[[:space:]]+\$remote_addr[[:space:]]*;' \
    && ok "X-Real-IP trimite userul real către app" \
    || bad "X-Real-IP nu este \$remote_addr"
  printf '%s\n' "$nginx_dump" | grep -Eq 'proxy_set_header[[:space:]]+CF-Connecting-IP[[:space:]]+\$remote_addr[[:space:]]*;' \
    && ok "CF-Connecting-IP este suprascris de Nginx, nu spoofabil direct" \
    || bad "CF-Connecting-IP nu este suprascris cu \$remote_addr"
else
  bad "nginx lipsește"
fi

printf '\n── HTTP / SEO / CACHE ──\n'
headers="/tmp/audit-headers.$$"
body="/tmp/audit-body.$$"
status="$(curl -sS -L -D "$headers" -o "$body" -w '%{http_code}' --max-time 20 "$PUBLIC_URL" || true)"
content_type="$(header_value "$headers" content-type)"
cache_control="$(header_value "$headers" cache-control)"
[ "$status" = "200" ] && ok "$PUBLIC_URL returnează 200" || bad "$PUBLIC_URL returnează HTTP $status"
printf '%s\n' "$content_type" | grep -qi 'text/html' && ok "Homepage este HTML" || bad "Homepage nu este HTML ($content_type)"
printf '%s\n' "$cache_control" | grep -qi 'no-store' && ok "HTML are Cache-Control no-store" || bad "HTML lipsește no-store"

hsts="$(header_value "$headers" strict-transport-security)"
csp="$(header_value "$headers" content-security-policy)"
xfo="$(header_value "$headers" x-frame-options)"
perm="$(header_value "$headers" permissions-policy)"
printf '%s\n' "$hsts" | grep -qi 'max-age=' && ok "HSTS prezent" || bad "HSTS lipsește pe răspunsul public"
printf '%s\n' "$csp" | grep -qi "frame-ancestors 'none'" && ok "CSP frame-ancestors blochează framing" || bad "CSP lipsește sau nu blochează framing"
printf '%s\n' "$xfo" | grep -qi 'DENY' && ok "X-Frame-Options DENY prezent" || bad "X-Frame-Options DENY lipsește"
printf '%s\n' "$perm" | grep -qi 'camera=()' && ok "Permissions-Policy prezent" || bad "Permissions-Policy lipsește"

missing="/assets/__missing_audit_${RANDOM}_$(date +%s).js"
status="$(curl -sS -L -D "$headers" -o "$body" -w '%{http_code}' --max-time 15 "${PUBLIC_URL%/}${missing}" || true)"
[ "$status" = "404" ] && ok "Asset lipsă returnează 404 real" || bad "Asset lipsă returnează HTTP $status, nu 404"

status="$(curl -sS -D "$headers" -o /dev/null -w '%{http_code}' --max-time 15 "${PUBLIC_URL%/}/__audit_missing_${RANDOM}" || true)"
[ "$status" = "404" ] && ok "Rută inexistentă returnează 404 real" || bad "Rută inexistentă returnează HTTP $status, nu 404"

host="$(url_host "$PUBLIC_URL" || true)"
if [ -n "$host" ] && ! printf '%s' "$host" | grep -q '^www\.'; then
  www_url="https://www.${host}/"
  status="$(curl -sS -D "$headers" -o /dev/null -w '%{http_code}' --max-time 15 "$www_url" || true)"
  location="$(header_value "$headers" location)"
  if [ "$status" = "301" ] && printf '%s\n' "$location" | grep -qi "^https://${host}/"; then
    ok "www redirectează 301 către apex"
  else
    bad "www nu redirectează corect: HTTP $status Location=$location"
  fi
fi
rm -f "$headers" "$body"

printf '\n── SECURITY BASICS ──\n'
if command -v fail2ban-client >/dev/null; then
  as_root fail2ban-client status sshd >/dev/null 2>&1 && ok "fail2ban sshd activ" || bad "fail2ban sshd nu este activ"
else
  warn "fail2ban-client lipsește"
fi

if [ -f .env ]; then
  mode="$(stat -c '%a' .env 2>/dev/null || true)"
  owner="$(stat -c '%U' .env 2>/dev/null || true)"
  [ "$mode" = "600" ] && ok ".env chmod 600" || bad ".env chmod este $mode, nu 600"
  [ "$owner" = "root" ] && ok ".env owner root" || warn ".env owner este $owner"
else
  warn ".env nu există în folderul curent"
fi

printf '\n── KERNEL ──\n'
running_kernel="$(uname -r)"
newest_kernel="$(ls -1 /boot/vmlinuz-* 2>/dev/null | sed 's#^/boot/vmlinuz-##' | sort -V | tail -1 || true)"
if [ -n "$newest_kernel" ] && [ "$running_kernel" != "$newest_kernel" ]; then
  warn "Kernel vechi: rulează $running_kernel, instalat $newest_kernel → reboot necesar"
else
  ok "Kernel curent: $running_kernel"
fi

printf '\n════════════════════════════════════════\n'
printf 'REZULTAT: %s ✅ / %s ⚠️ / %s ❌\n' "$OK" "$WARN" "$BAD"
printf '════════════════════════════════════════\n'

[ "$BAD" -eq 0 ] || exit 1