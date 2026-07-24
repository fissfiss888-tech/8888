#!/usr/bin/env bash
set -Eeuo pipefail

APP_PORT="${PORT:-3000}"
CONF="/etc/nginx/conf.d/cloudflare-real-ip.conf"
STAMP="$(date -u +%Y%m%d%H%M%S)"

log() { printf '\n[cf-real-ip] %s\n' "$*"; }
fail() { printf '\n[cf-real-ip:error] %s\n' "$*" >&2; exit 1; }
as_root() { if [ "$(id -u)" = "0" ]; then "$@"; else sudo "$@"; fi; }

command -v nginx >/dev/null || fail "nginx lipsește"

existing_dump="$(as_root nginx -T 2>&1 || true)"
has_app_zone=0
if printf '%s\n' "$existing_dump" | grep -q 'limit_req_zone[[:space:]]\+\$binary_remote_addr[[:space:]]\+zone=app:'; then
  has_app_zone=1
fi

log "Scriu Cloudflare real IP config în $CONF"
tmp="/tmp/cloudflare-real-ip.$$.conf"
cat > "$tmp" <<'EOF'
# Managed by ultimulfinal/scripts/fix-cloudflare-real-ip.sh
# Cloudflare real-user IPs. Without this, nginx/app sees Cloudflare edge IPs.
set_real_ip_from 173.245.48.0/20;
set_real_ip_from 103.21.244.0/22;
set_real_ip_from 103.22.200.0/22;
set_real_ip_from 103.31.4.0/22;
set_real_ip_from 141.101.64.0/18;
set_real_ip_from 108.162.192.0/18;
set_real_ip_from 190.93.240.0/20;
set_real_ip_from 188.114.96.0/20;
set_real_ip_from 197.234.240.0/22;
set_real_ip_from 198.41.128.0/17;
set_real_ip_from 162.158.0.0/15;
set_real_ip_from 104.16.0.0/13;
set_real_ip_from 104.24.0.0/14;
set_real_ip_from 172.64.0.0/13;
set_real_ip_from 131.0.72.0/22;
set_real_ip_from 2400:cb00::/32;
set_real_ip_from 2606:4700::/32;
set_real_ip_from 2803:f800::/32;
set_real_ip_from 2405:b500::/32;
set_real_ip_from 2405:8100::/32;
set_real_ip_from 2a06:98c0::/29;
set_real_ip_from 2c0f:f248::/32;
real_ip_header CF-Connecting-IP;
real_ip_recursive on;
EOF
if [ "$has_app_zone" = "0" ]; then
  cat >> "$tmp" <<'EOF'

# Limit after real_ip rewrite, so shared Cloudflare IPs never rate-limit users.
limit_req_zone $binary_remote_addr zone=app:10m rate=30r/s;
EOF
else
  log "Păstrez limit_req_zone app existentă ca să nu dublez zona nginx"
fi

if [ -f "$CONF" ]; then as_root cp "$CONF" "$CONF.bak.$STAMP"; fi
as_root install -m 0644 "$tmp" "$CONF"
rm -f "$tmp"

log "Verific proxy headers în site configs"
mapfile -t sites < <(find /etc/nginx/sites-enabled -type f -o -type l 2>/dev/null | sort)
[ "${#sites[@]}" -gt 0 ] || fail "nu există /etc/nginx/sites-enabled"

for site in "${sites[@]}"; do
  target="$(readlink -f "$site" || printf '%s' "$site")"
  [ -f "$target" ] || continue
  if grep -q "127.0.0.1:${APP_PORT}\|localhost:${APP_PORT}" "$target"; then
    log "Patch proxy headers în $target"
    as_root cp "$target" "$target.bak.$STAMP"
    as_root python3 - "$target" <<'PY'
from pathlib import Path
import re
import sys
p = Path(sys.argv[1])
s = p.read_text()
if "limit_req zone=app" in s:
    s = re.sub(r"limit_req\s+zone=app\s+burst=\d+\s+nodelay;", "limit_req zone=app burst=60 nodelay;", s)
needed = [
    "limit_req zone=app burst=60 nodelay;",
    "proxy_set_header X-Real-IP $remote_addr;",
    "proxy_set_header CF-Connecting-IP $remote_addr;",
    "proxy_set_header True-Client-IP $remote_addr;",
    "proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;",
    "proxy_set_header X-Forwarded-Proto $scheme;",
]
if "proxy_pass http://127.0.0.1:" in s or "proxy_pass http://localhost:" in s:
    lines = s.splitlines()
    out = []
    inserted = False
    for line in lines:
        out.append(line)
        if not inserted and "proxy_pass http://" in line and ("127.0.0.1:" in line or "localhost:" in line):
            indent = line[:len(line) - len(line.lstrip())]
            for directive in needed:
                if directive not in s:
                    out.append(f"{indent}{directive}")
            inserted = True
    p.write_text("\n".join(out) + "\n")
PY
  fi
done

log "Testez nginx config"
as_root nginx -t || fail "nginx -t a eșuat; backupurile sunt *.bak.$STAMP"

log "Reload nginx"
as_root systemctl reload nginx || as_root service nginx reload || fail "reload nginx a eșuat"

log "Verific rezultat"
dump="$(as_root nginx -T 2>&1 || true)"
printf '%s\n' "$dump" | grep -q 'real_ip_header CF-Connecting-IP' || fail "real_ip_header încă lipsește"
printf '%s\n' "$dump" | grep -q 'real_ip_recursive on' || fail "real_ip_recursive încă lipsește"
printf '%s\n' "$dump" | grep -q 'proxy_set_header X-Real-IP $remote_addr' || fail "X-Real-IP header încă lipsește"
printf '%s\n' "$dump" | grep -q 'proxy_set_header CF-Connecting-IP $remote_addr' || fail "CF-Connecting-IP overwrite încă lipsește"

log "OK: Cloudflare real IP este reparat. Rulează apoi: bash scripts/diag-droplet.sh"