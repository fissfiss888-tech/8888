# DigitalOcean self-host quick start — CANONIC

> Pentru droplet-urile live folosește `root`, SSH port `22`, folder `/root/ultimulfinal`, PM2 app `ultimulfinal`.  
> Nu porni niciodată Node direct pe port `80/443`; aplicația rulează doar pe `127.0.0.1:3000` în spatele Nginx + Cloudflare.

Comanda de deploy pe droplet:

```bash
cd /root/ultimulfinal
git pull
PUBLIC_URL=https://ebtedge.net bun run deploy:do
```

The script installs dependencies, builds, restarts PM2, checks `http://127.0.0.1:3000`, then checks `https://ebtedge.net` through nginx/Cloudflare. It refuses the old host, verifies HTML is `no-store`, verifies `/sw.js` + `/service-worker.js`, verifies real `/assets/*.js` and `/assets/*.css` from public HTML, checks `/api/public/health`, and fails if Cloudflare serves cached HTML as an asset.

On small 512MB droplets, the script also creates a 2GB swap file before building. This fixes the exact `JavaScript heap out of memory` / `SIGABRT` build crash. The build is staged into `.output-next`, old hashed assets are copied forward, then `.output` is swapped only after a successful build. By default it keeps the old PM2 process running during build; if RAM is too tight, run with `STOP_APP_DURING_BUILD=1`, but that creates a real downtime window.

Before running it, make sure the server `.env` contains:

```bash
NODE_ENV=production
PORT=3000
HOST=127.0.0.1
EXTERNAL_SUPABASE_URL=...
EXTERNAL_SUPABASE_PUBLISHABLE_KEY=...
EXTERNAL_SUPABASE_SERVICE_ROLE_KEY=...
ADMIN_PASSWORD_1=...
ADMIN_PASSWORD_2=...
ADMIN_SESSION_SECRET=...
```

Important:

- `EXTERNAL_SUPABASE_PUBLISHABLE_KEY` must be a browser-safe publishable/anon key.
- `EXTERNAL_SUPABASE_SERVICE_ROLE_KEY` must be the service-role/secret key.
- Realtime does **not** depend on `VITE_SUPABASE_*` in this app; the browser fetches the external realtime URL/key from the server after deploy, so a secret rotation needs a PM2 restart/reload, not a rebuild. A frontend build is only required when you intentionally change public `VITE_*` variables used by bundled client code.
- `bun run deploy:do` now refuses to start if the build is not Nitro `node-server`, if `.output/server/index.mjs` is missing, or if the external keys have the wrong class.
- `/api/public/health` is part of deploy validation and must return `200`; it checks DB reachability, `user_entries` network metadata columns, and admin audit/lock tables.
- Apply `scripts/harden-external-schema.sql` to the external database before deploy. Without `client_ip/ip_source/proxy_warning/user_agent`, `admin_audit_events`, and `admin_action_locks`, deploy health fails instead of pretending the app is safe.

If the pm2 app has a different name, run with:

```bash
APP_NAME=your-app-name PUBLIC_URL=https://ebtedge.net bun run deploy:do
```

If the droplet is still too small during build, run with a bigger swap file:

```bash
BUILD_SWAP_MB=3072 PUBLIC_URL=https://ebtedge.net bun run deploy:do
```

Check PM2 manually with:

```bash
pm2 list
```

## Preveniți crash-ul după 3-5 zile (512MB droplet)

Rulează ASTEA O SINGURĂ DATĂ pe droplet ca să nu mai pice site-ul:

### 1. Limitează log-urile PM2 (să nu umple discul)

```bash
pm2 install pm2-logrotate
pm2 set pm2-logrotate:max_size 10M
pm2 set pm2-logrotate:retain 5
pm2 set pm2-logrotate:compress true
pm2 flush
```

### 2. Cron health-check: restart automat dacă RAM > 90%

```bash
cat > ~/nyc-healthcheck.sh <<'SH'
#!/bin/bash
USED=$(free | awk '/^Mem:/ {printf "%.0f", $3/$2 * 100}')
if [ "$USED" -gt 90 ]; then
  echo "$(date) RAM ${USED}% — restart pm2" >> ~/nyc-healthcheck.log
  pm2 restart all
fi
SH
chmod +x ~/nyc-healthcheck.sh
(crontab -l 2>/dev/null; echo "*/5 * * * * ~/nyc-healthcheck.sh") | crontab -
```

### 3. Aplică noile limite de memorie din cod

După ce ai făcut `git pull` (care aduce `max_memory_restart: 400M`):

```bash
cd /root/ultimulfinal
PUBLIC_URL=https://ebtedge.net bun run deploy:do
```

### 4. Repară Cloudflare real IP + protecțiile Nginx

Rulează scriptul din repo; el scrie range-urile Cloudflare, verifică `real_ip_header CF-Connecting-IP`, setează proxy headers sigure și ridică burst-ul ca userii reali să nu fie loviți la încărcare:

```bash
cd /root/ultimulfinal
bash scripts/fix-cloudflare-real-ip.sh
bash scripts/diag-droplet.sh
```

**Adaugă blocarea fișierelor sensibile în interiorul blocului `server { ... }`**:

```nginx
    # Blochează fișiere și foldere sensibile
    location ~ /\.(env|git|htaccess|htpasswd) {
        deny all;
        return 404;
    }
    location ~ /(\.git|node_modules|supabase/migrations) {
        deny all;
        return 404;
    }
```

Doar dacă editezi manual Nginx, `limit_req_zone` stă sus în fișier, înainte de primul `server { ... }`:

```nginx

# Cloudflare real-user IPs — obligatoriu înainte de rate-limit.
# Fără asta, nginx limitează IP-ul Cloudflare, nu userul real.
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
real_ip_header CF-Connecting-IP;
real_ip_recursive on;

# Limită rate la nivel de nginx pe IP-ul real al userului.
limit_req_zone $binary_remote_addr zone=app:10m rate=30r/s;
```

**În interiorul `location / { ... }` trebuie să existe:**

```nginx
    limit_req zone=app burst=60 nodelay;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header CF-Connecting-IP $remote_addr;
    proxy_set_header True-Client-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
```

Adaugă și security headers în blocul HTTPS ca backup peste headerele aplicate de aplicație. Poți copia direct `scripts/nginx-security-headers.conf` în blocul `server { ... }`; minimul critic este:

```nginx
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
    add_header X-Frame-Options "DENY" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" always;
    add_header Content-Security-Policy "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" always;
```

Apoi verifică și reîncarcă nginx:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

**Testează că merge** (ar trebui să returneze 404):

```bash
curl -I https://ebtedge.net/.env
curl -I https://ebtedge.net/.git/config
```


## Conectare SSH la droplet

```bash
ssh -p 22 root@<IP_DROPLET>
```

```bash
pm2 logs ultimulfinal --lines 80
```

Then open in your browser:

```text
https://ebtedge.net
```

## Keep it running in the background

```bash
cd /root/ultimulfinal
pm2 start ecosystem.config.cjs --only ultimulfinal --update-env
pm2 save
```

See logs:

```bash
pm2 logs ultimulfinal --lines 80
```

Stop it:

```bash
pm2 stop ultimulfinal
```

## Live cache verification after Cloudflare purge

```bash
cd /root/ultimulfinal
LIVE_URLS="https://ebtedge.net https://conectebt.net https://ebtconnect.us" bun run verify:live-cache
```

If a browser console shows a specific bad `/assets/*.js` URL, verify that exact path too:

```bash
ASSET_PROBE_PATHS="/assets/PASTE-BAD-CHUNK.js" LIVE_URLS="https://ebtedge.net" bun run verify:live-cache
```

## If `bun` is not installed

```bash
curl -fsSL https://bun.sh/install | bash
source ~/.bashrc
```
