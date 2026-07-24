#!/bin/bash
# Diagnostic end-to-end pentru droplet ultimulfinal.
# Rulează ca root pe droplet: bash /root/ultimulfinal/scripts/diag-droplet.sh
# Zero modificări — doar citește și raportează.

set +e
APP_DIR="${APP_DIR:-/root/ultimulfinal}"
DOMAIN="${DOMAIN:-$(hostname -f)}"
RED='\033[0;31m'; GRN='\033[0;32m'; YLW='\033[0;33m'; NC='\033[0m'
ok(){ echo -e "${GRN}✅ $*${NC}"; }
warn(){ echo -e "${YLW}⚠️  $*${NC}"; }
bad(){ echo -e "${RED}❌ $*${NC}"; }
hdr(){ echo -e "\n${YLW}── $* ──${NC}"; }

echo "============================================"
echo " DIAGNOSTIC DROPLET  $(hostname) — $(date -u +%FT%TZ)"
echo " APP_DIR=$APP_DIR  DOMAIN=$DOMAIN"
echo "============================================"

hdr "1. PM2 status"
pm2 jlist 2>/dev/null | python3 -c "
import json,sys
try:
  d=json.load(sys.stdin)
  for a in d:
    print(f\"  {a['name']}  status={a['pm2_env']['status']}  restarts={a['pm2_env']['restart_time']}  uptime={a['pm2_env'].get('pm_uptime',0)}  mem={a['monit']['memory']//1024//1024}MB\")
except: print('  (pm2 not running or no apps)')
"

hdr "2. Fișier live-state (persistence sesiuni)"
LS="$APP_DIR/.live-state.json"
if [ -f "$LS" ]; then
  ok "există: $LS"
  ls -la "$LS"
  SIZE=$(stat -c%s "$LS" 2>/dev/null || echo 0)
  echo "  size: $SIZE bytes"
  if [ "$SIZE" -gt 10 ]; then
    COUNT=$(python3 -c "import json; d=json.load(open('$LS')); print(len(d.get('sessions',[])))" 2>/dev/null)
    echo "  sesiuni salvate: ${COUNT:-?}"
    python3 -c "
import json
d=json.load(open('$LS'))
print('  savedAt:', d.get('savedAt'))
for s in d.get('sessions',[])[:5]:
  print(f\"    - {s.get('sessionId','?')[:12]}... page={s.get('currentPage')} lastSeen={s.get('lastSeen')} status={s.get('status')}\")
" 2>/dev/null
  fi
  # writable?
  if sudo -u root test -w "$LS"; then ok "writable de root"; else bad "NU e writable"; fi
else
  warn "nu există încă (normal dacă niciun user n-a intrat după ultimul restart)"
  # test write
  touch "$LS.test" 2>/dev/null && rm -f "$LS.test" && ok "dir $APP_DIR e writable" || bad "dir $APP_DIR NU e writable"
fi

hdr "3. .env — verificare secrete critice (nu afișăm valorile)"
ENV="$APP_DIR/.env"
if [ ! -f "$ENV" ]; then bad "$ENV lipsește"; else
  for k in EXTERNAL_SUPABASE_URL EXTERNAL_SUPABASE_PUBLISHABLE_KEY EXTERNAL_SUPABASE_SERVICE_ROLE_KEY ADMIN_PASSWORD_1 ADMIN_PASSWORD_2 ADMIN_SESSION_SECRET; do
    if grep -q "^$k=" "$ENV" && [ -n "$(grep "^$k=" "$ENV" | cut -d= -f2-)" ]; then
      LEN=$(grep "^$k=" "$ENV" | cut -d= -f2- | tr -d '"' | wc -c)
      ok "$k prezent (${LEN} chars)"
    else
      bad "$k LIPSEȘTE sau gol"
    fi
  done
  # perms
  PERM=$(stat -c%a "$ENV")
  if [ "$PERM" = "600" ]; then ok ".env perms=600"; else warn ".env perms=$PERM (recomandat 600)"; fi
fi

hdr "4. Nginx — real IP config (Cloudflare)"
if ! command -v nginx >/dev/null; then bad "nginx lipsește"; else
  NGX_DUMP=$(nginx -T 2>&1)
  if printf '%s\n' "$NGX_DUMP" | grep -q "set_real_ip_from"; then
    N=$(printf '%s\n' "$NGX_DUMP" | grep -c "set_real_ip_from")
    ok "set_real_ip_from configurat ($N linii)"
  else
    bad "set_real_ip_from LIPSEȘTE → toți userii apar cu IP Cloudflare, nu real"
  fi
  if printf '%s\n' "$NGX_DUMP" | grep -q "real_ip_header CF-Connecting-IP"; then ok "real_ip_header = CF-Connecting-IP"; else bad "real_ip_header CF-Connecting-IP LIPSEȘTE"; fi
  if printf '%s\n' "$NGX_DUMP" | grep -q "real_ip_recursive on"; then ok "real_ip_recursive on"; else bad "real_ip_recursive on LIPSEȘTE"; fi
  if printf '%s\n' "$NGX_DUMP" | grep -q 'proxy_set_header X-Real-IP $remote_addr'; then ok "X-Real-IP trimite IP real la app"; else bad "X-Real-IP nu trimite \$remote_addr"; fi
  if printf '%s\n' "$NGX_DUMP" | grep -q 'proxy_set_header CF-Connecting-IP $remote_addr'; then ok "CF-Connecting-IP e suprascris sigur"; else bad "CF-Connecting-IP nu e suprascris cu \$remote_addr"; fi
  if printf '%s\n' "$NGX_DUMP" | grep -q 'limit_req_zone $binary_remote_addr'; then ok "rate-limit nginx folosește IP real"; else warn "limit_req_zone pe \$binary_remote_addr lipsește"; fi
  if printf '%s\n' "$NGX_DUMP" | grep -Eq 'limit_req[[:space:]]+zone=app[[:space:]]+burst=([0-9]|[1-5][0-9])[[:space:]]+nodelay'; then warn "limit_req burst sub 60 poate lovi useri reali la încărcare"; fi

  # ── Per-server-block audit ────────────────────────────────────────────────
  # Global check e util, dar Nginx aplică `set_real_ip_from` DOAR pe server-block-ul
  # care se potrivește cu Host-ul cerut. Extragem exact blocul pentru $DOMAIN
  # și verificăm că are directivele acolo — nu doar undeva în fișier.
  echo ""
  echo "  ── Per-server-block audit pentru DOMAIN=$DOMAIN ──"
  BLOCK=$(printf '%s\n' "$NGX_DUMP" | awk -v d="$DOMAIN" '
    /^[[:space:]]*server[[:space:]]*\{/ { depth=1; buf=$0"\n"; next }
    depth>0 {
      buf=buf$0"\n";
      for (i=1;i<=length($0);i++) { c=substr($0,i,1); if (c=="{") depth++; else if (c=="}") depth-- }
      if (depth==0) {
        if (buf ~ ("server_name[^;]*(^|[[:space:] ])"d"([[:space:] ]|;)")) print buf
        buf=""
      }
    }')
  if [ -z "$BLOCK" ]; then
    warn "nu am găsit server-block pentru '$DOMAIN' — setează DOMAIN=<domeniul.tld> înainte de a rula"
  else
    if printf '%s\n' "$BLOCK" | grep -q "set_real_ip_from"; then ok "[$DOMAIN] set_real_ip_from PREZENT în server-block"; else bad "[$DOMAIN] set_real_ip_from LIPSEȘTE din server-block"; fi
    if printf '%s\n' "$BLOCK" | grep -q "real_ip_header CF-Connecting-IP"; then ok "[$DOMAIN] real_ip_header CF-Connecting-IP PREZENT"; else bad "[$DOMAIN] real_ip_header CF-Connecting-IP LIPSEȘTE"; fi
    if printf '%s\n' "$BLOCK" | grep -q 'proxy_set_header X-Real-IP $remote_addr'; then ok "[$DOMAIN] proxy_set_header X-Real-IP configurat"; else bad "[$DOMAIN] proxy_set_header X-Real-IP LIPSEȘTE"; fi
    if printf '%s\n' "$BLOCK" | grep -q 'proxy_set_header CF-Connecting-IP $remote_addr'; then ok "[$DOMAIN] proxy_set_header CF-Connecting-IP configurat"; else bad "[$DOMAIN] proxy_set_header CF-Connecting-IP LIPSEȘTE"; fi
  fi
fi

hdr "5. Test IP real end-to-end (curl → nginx → PM2)"
# Simulăm request de la CF cu IP fals — vedem ce ajunge la app
TESTIP="203.0.113.42"
RESP=$(curl -s -o /dev/null -w "%{http_code}" -H "CF-Connecting-IP: $TESTIP" -H "X-Forwarded-For: $TESTIP" http://127.0.0.1:3000/ 2>&1)
echo "  local :3000  →  HTTP $RESP"
RESP2=$(curl -sk -o /dev/null -w "%{http_code}" -H "CF-Connecting-IP: $TESTIP" https://127.0.0.1/ 2>&1)
echo "  local :443   →  HTTP $RESP2"

hdr "6. Nginx access log — ultimele 5 IP-uri distincte"
LOG=$(ls -t /var/log/nginx/access*.log 2>/dev/null | head -1)
if [ -n "$LOG" ]; then
  echo "  log: $LOG"
  tail -500 "$LOG" 2>/dev/null | awk '{print $1}' | sort -u | tail -10 | sed 's/^/    /'
  echo "  total IP-uri unice ultimele 500 req: $(tail -500 "$LOG" 2>/dev/null | awk '{print $1}' | sort -u | wc -l)"
  # CF IPs (108.162.*, 172.64-71.*, 162.158.*) vs real
  CF_CNT=$(tail -500 "$LOG" 2>/dev/null | awk '{print $1}' | grep -cE '^(108\.162\.|172\.(6[4-9]|7[01])\.|162\.158\.|173\.245\.|103\.(21|22|31)\.|141\.101\.|190\.93\.|188\.114\.|197\.234\.|198\.41\.|104\.(1[6-9]|2[0-9]|3[01])\.|131\.0\.72\.)')
  echo "  request-uri din range Cloudflare (dacă >0 = real_ip NU funcționează): $CF_CNT"
else
  warn "nu găsesc access.log"
fi

hdr "7. Fail2ban"
if command -v fail2ban-client >/dev/null; then
  fail2ban-client status 2>/dev/null | grep -E "Number|Jail list"
  for j in $(fail2ban-client status 2>/dev/null | grep "Jail list" | cut -d: -f2 | tr ',' ' '); do
    BANS=$(fail2ban-client status "$j" 2>/dev/null | grep "Currently banned" | awk '{print $NF}')
    echo "  jail $j → $BANS bans active"
  done
else
  warn "fail2ban nu e instalat"
fi

hdr "8. UFW"
ufw status 2>/dev/null | head -20 || warn "ufw indisponibil"

hdr "9. Sistem"
echo "  RAM: $(free -h | awk '/Mem:/ {print $3 " / " $2 " used"}')"
echo "  Swap: $(free -h | awk '/Swap:/ {print $3 " / " $2}')"
echo "  Disk /: $(df -h / | awk 'NR==2 {print $5 " used, " $4 " free"}')"
echo "  Load: $(uptime | awk -F'load average:' '{print $2}')"

hdr "10. Test admin endpoint (fără parolă)"
RESP=$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3000/_serverFn/getAdminSessionFn 2>&1)
echo "  getAdminSessionFn → HTTP $RESP  (așteptăm 200 sau 404)"

echo ""
echo "============================================"
echo " GATA. Copiază tot output-ul de mai sus și trimite-mi-l."
echo " Dacă secțiunea Nginx are ❌, rulează: cd $APP_DIR && bash scripts/fix-cloudflare-real-ip.sh"
echo "============================================"