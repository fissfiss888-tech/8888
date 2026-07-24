#!/usr/bin/env bash
set -Eeuo pipefail

APP_NAME="${APP_NAME:-ultimulfinal}"
APP_PORT="${PORT:-3000}"
PUBLIC_URL="${PUBLIC_URL:-}"
BUILD_SWAP_MB="${BUILD_SWAP_MB:-2048}"
BUILD_NODE_HEAP_MB="${BUILD_NODE_HEAP_MB:-1536}"
STOP_APP_DURING_BUILD="${STOP_APP_DURING_BUILD:-0}"
NEXT_OUTPUT_DIR="${NEXT_OUTPUT_DIR:-.output-next}"
BLOCKED_PUBLIC_HOSTS="${BLOCKED_PUBLIC_HOSTS:-ebtedge-at.net www.ebtedge-at.net}"
ASSET_PROBE_PATHS="${ASSET_PROBE_PATHS:-}"

log() { printf '\n[deploy] %s\n' "$*"; }
as_root() {
  if [ "$(id -u)" = "0" ]; then
    "$@"
  else
    sudo "$@"
  fi
}
fail() {
  printf '\n[deploy:error] %s\n' "$*" >&2
  printf '\n[deploy:error] Last PM2 logs:\n' >&2
  pm2 logs "$APP_NAME" --lines 80 --nostream >&2 || true
  printf '\n[deploy:error] Nginx errors:\n' >&2
  sudo tail -n 80 /var/log/nginx/error.log >&2 || true
  exit 1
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
  const url = new URL(process.env.URL_TO_PARSE || "");
  process.stdout.write(url.hostname.toLowerCase());
} catch {
  process.exit(1);
}
NODE
}

normalize_asset_probe_path() {
  ASSET_RAW_PATH="$1" node --input-type=module <<'NODE'
try {
  const raw = (process.env.ASSET_RAW_PATH || "").trim();
  const url = raw.startsWith("http://") || raw.startsWith("https://")
    ? new URL(raw)
    : new URL(raw, "https://probe.invalid");
  if (!url.pathname.startsWith("/assets/")) process.exit(2);
  process.stdout.write(`${url.pathname}${url.search}`);
} catch {
  process.exit(1);
}
NODE
}

body_looks_html() {
  local body_file="$1"
  grep -qi '<!doctype\|<html\|<head\|<body\|<script type="module"' "$body_file" 2>/dev/null
}

assert_no_cloudflare_hit_for_uncacheable() {
  local url="$1"
  local header_file="$2"
  local cf_cache_status
  cf_cache_status="$(header_value "$header_file" "cf-cache-status")"
  if printf '%s\n' "$cf_cache_status" | grep -qi '^HIT$'; then
    fail "Cloudflare is still serving HIT for uncacheable URL: $url"
  fi
}

assert_public_app_shell_not_cached() {
  local base_url="$1"
  local header_file="/tmp/nyc-public-shell-headers.$$"
  local body_file="/tmp/nyc-public-shell-body.$$"
  local status content_type cache_control

  status="$(curl -sS -L -D "$header_file" -o "$body_file" -w '%{http_code}' --max-time 15 "$base_url" || true)"
  content_type="$(header_value "$header_file" "content-type")"
  cache_control="$(header_value "$header_file" "cache-control")"

  if [ "$status" != "200" ]; then
    rm -f "$header_file" "$body_file"
    fail "$base_url returned HTTP $status instead of 200"
  fi

  if ! printf '%s\n' "$content_type" | grep -qi 'text/html'; then
    rm -f "$header_file" "$body_file"
    fail "$base_url did not return the app HTML document"
  fi

  if ! printf '%s\n' "$cache_control" | grep -qi 'no-store'; then
    rm -f "$header_file" "$body_file"
    fail "$base_url HTML is missing Cache-Control: no-store"
  fi

  assert_no_cloudflare_hit_for_uncacheable "$base_url" "$header_file"
  cp "$body_file" /tmp/nyc-public-check.html
  rm -f "$header_file" "$body_file"
}

extract_asset_paths_from_html() {
  local html_file="$1"
  HTML_FILE="$html_file" node --input-type=module <<'NODE'
import { readFileSync } from "node:fs";

const html = readFileSync(process.env.HTML_FILE, "utf8");
const paths = new Set();
const attrRe = /\b(?:src|href)=["']([^"']+)["']/gi;
for (const match of html.matchAll(attrRe)) {
  const raw = match[1];
  try {
    const url = new URL(raw, "https://probe.invalid");
    if (url.pathname.startsWith("/assets/") && /\.(?:js|css)$/i.test(url.pathname)) {
      paths.add(`${url.pathname}${url.search}`);
    }
  } catch {
    // ignore malformed attributes
  }
}
for (const path of paths) console.log(path);
NODE
}

assert_public_asset_response() {
  local base_url="$1"
  local asset_path="$2"
  local header_file="/tmp/nyc-public-asset-headers.$$"
  local body_file="/tmp/nyc-public-asset-body.$$"
  local url status content_type

  url="${base_url}${asset_path}"
  status="$(curl -sS -L -D "$header_file" -o "$body_file" -w '%{http_code}' --max-time 20 "$url" || true)"
  content_type="$(header_value "$header_file" "content-type")"

  if [ "$status" != "200" ]; then
    rm -f "$header_file" "$body_file"
    fail "$url returned HTTP $status instead of a real build asset"
  fi

  if printf '%s\n' "$content_type" | grep -qi 'text/html' || body_looks_html "$body_file"; then
    rm -f "$header_file" "$body_file"
    fail "$url returned HTML instead of a build asset (Cloudflare/browser-breaking cache)"
  fi

  case "$asset_path" in
    *.js|*.js\?*)
      printf '%s\n' "$content_type" | grep -qiE 'javascript|ecmascript' || {
        rm -f "$header_file" "$body_file"
        fail "$url is not served with a JavaScript content-type"
      }
      ;;
    *.css|*.css\?*)
      printf '%s\n' "$content_type" | grep -qi 'text/css' || {
        rm -f "$header_file" "$body_file"
        fail "$url is not served with a CSS content-type"
      }
      ;;
  esac

  rm -f "$header_file" "$body_file"
}

assert_public_linked_assets() {
  local base_url="$1"
  local html_file="$2"
  local count=0
  local asset_path

  while IFS= read -r asset_path; do
    [ -n "$asset_path" ] || continue
    count=$((count + 1))
    assert_public_asset_response "$base_url" "$asset_path"
  done < <(extract_asset_paths_from_html "$html_file")

  if [ "$count" -eq 0 ]; then
    fail "no /assets/*.js or /assets/*.css references were found in the public HTML"
  fi
}

assert_extra_asset_probes() {
  local base_url="$1"
  local raw normalized
  [ -n "$ASSET_PROBE_PATHS" ] || return 0

  while IFS= read -r raw; do
    raw="$(printf '%s' "$raw" | xargs)"
    [ -n "$raw" ] || continue
    normalized="$(normalize_asset_probe_path "$raw")" || fail "invalid ASSET_PROBE_PATHS entry: $raw"
    assert_public_asset_response "$base_url" "$normalized"
  done < <(printf '%s' "$ASSET_PROBE_PATHS" | tr ', ' '\n')
}

assert_missing_asset_not_html_200() {
  local base_url="$1"
  local missing_asset="/assets/__lovable_missing_chunk_${RANDOM}_$(date +%s).js"
  local header_file="/tmp/nyc-missing-asset-headers.$$"
  local body_file="/tmp/nyc-missing-asset-body.$$"
  local status content_type cache_control

  status="$(curl -sS -L -D "$header_file" -o "$body_file" -w '%{http_code}' --max-time 15 "${base_url}${missing_asset}" || true)"
  content_type="$(header_value "$header_file" "content-type")"
  cache_control="$(header_value "$header_file" "cache-control")"

  assert_no_cloudflare_hit_for_uncacheable "${base_url}${missing_asset}" "$header_file"

  if [ "$status" = "200" ]; then
    if printf '%s\n' "$content_type" | grep -qi 'text/html' || body_looks_html "$body_file"; then
      rm -f "$header_file" "$body_file"
      fail "${base_url}${missing_asset} returned cached HTML 200 for a missing JS asset"
    fi
  fi

  if [ "$status" != "404" ]; then
    rm -f "$header_file" "$body_file"
    fail "${base_url}${missing_asset} returned HTTP $status instead of 404"
  fi

  if ! printf '%s\n' "$cache_control" | grep -qi 'no-store'; then
    rm -f "$header_file" "$body_file"
    fail "${base_url}${missing_asset} is missing Cache-Control: no-store"
  fi

  if printf '%s\n' "$content_type" | grep -qi 'text/html' || body_looks_html "$body_file"; then
    rm -f "$header_file" "$body_file"
    fail "${base_url}${missing_asset} returned HTML for a missing JS asset"
  fi

  rm -f "$header_file" "$body_file"
}

assert_pm2_loopback_binding() {
  command -v ss >/dev/null || return 0
  local listeners
  listeners="$(ss -H -tln "sport = :${APP_PORT}" 2>/dev/null || true)"
  if [ -z "$listeners" ]; then
    fail "no TCP listener found on port $APP_PORT after PM2 restart"
  fi
  if printf '%s\n' "$listeners" | awk '{print $4}' | grep -Eq '(^|:)(0\.0\.0\.0|\[::\]|::):?'; then
    fail "port $APP_PORT is bound publicly; it must listen only on 127.0.0.1 behind nginx"
  fi
  if ! printf '%s\n' "$listeners" | awk '{print $4}' | grep -Eq '127\.0\.0\.1:'; then
    fail "port $APP_PORT is not visibly bound to 127.0.0.1"
  fi
}

assert_pm2_single_instance() {
  command -v pm2 >/dev/null || return 0
  local count
  count="$(pm2 jlist 2>/dev/null | APP_NAME_FILTER="$APP_NAME" node -e "let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>{try{const a=JSON.parse(s);console.log(a.filter(p=>p.name===process.env.APP_NAME_FILTER).length)}catch{console.log('0')}})" || true)"
  if [ "${count:-0}" != "1" ]; then
    fail "PM2 must run exactly one $APP_NAME instance; found ${count:-0}. LIVE state is single-process and becomes inconsistent with cluster/multiple instances"
  fi
}

assert_nginx_cloudflare_real_ip_config() {
  command -v nginx >/dev/null || return 0
  local nginx_dump
  nginx_dump="$(as_root nginx -T 2>&1 || true)"
  if ! printf '%s\n' "$nginx_dump" | grep -Eq 'real_ip_header[[:space:]]+CF-Connecting-IP[[:space:]]*;'; then
    fail "nginx is missing: real_ip_header CF-Connecting-IP; rate limits would bucket Cloudflare IPs instead of real users"
  fi
  if ! printf '%s\n' "$nginx_dump" | grep -Eq 'real_ip_recursive[[:space:]]+on[[:space:]]*;'; then
    fail "nginx is missing: real_ip_recursive on; Cloudflare real-user IP handling is incomplete"
  fi
  if [ "$(printf '%s\n' "$nginx_dump" | grep -Ec 'set_real_ip_from[[:space:]]+')" -lt 10 ]; then
    fail "nginx has too few set_real_ip_from Cloudflare ranges; real-user IP detection is not safely configured"
  fi
  if ! printf '%s\n' "$nginx_dump" | grep -Eq 'limit_req_zone[[:space:]]+\$binary_remote_addr[[:space:]]+zone=app:'; then
    fail "nginx is missing limit_req_zone keyed by real remote_addr"
  fi
  if ! printf '%s\n' "$nginx_dump" | grep -Eq 'proxy_set_header[[:space:]]+X-Real-IP[[:space:]]+\$remote_addr[[:space:]]*;'; then
    fail "nginx must forward X-Real-IP as the rewritten real user IP"
  fi
  if ! printf '%s\n' "$nginx_dump" | grep -Eq 'proxy_set_header[[:space:]]+CF-Connecting-IP[[:space:]]+\$remote_addr[[:space:]]*;'; then
    fail "nginx must overwrite CF-Connecting-IP with \$remote_addr before proxying, so direct spoofed headers cannot bypass app rate limits"
  fi
}

ensure_swap() {
  local current_swap_mb
  current_swap_mb="$(free -m | awk '/^Swap:/ {print $2}')"
  if [ "${current_swap_mb:-0}" -ge "$BUILD_SWAP_MB" ]; then
    log "Swap is already available (${current_swap_mb}MB)"
    return
  fi

  log "Adding ${BUILD_SWAP_MB}MB swap so the production build cannot run out of memory"
  as_root swapoff /swapfile-lovable-build >/dev/null 2>&1 || true
  as_root rm -f /swapfile-lovable-build
  as_root fallocate -l "${BUILD_SWAP_MB}M" /swapfile-lovable-build || as_root dd if=/dev/zero of=/swapfile-lovable-build bs=1M count="$BUILD_SWAP_MB" status=progress
  as_root chmod 600 /swapfile-lovable-build
  as_root mkswap /swapfile-lovable-build >/dev/null
  as_root swapon /swapfile-lovable-build

  if ! grep -q '^/swapfile-lovable-build ' /etc/fstab 2>/dev/null; then
    printf '/swapfile-lovable-build none swap sw 0 0\n' | as_root tee -a /etc/fstab >/dev/null
  fi
}

log "Checking required tools"
command -v node >/dev/null || fail "node is not installed"
command -v pm2 >/dev/null || fail "pm2 is not installed"
if command -v bun >/dev/null; then
  PM="bun"
else
  command -v npm >/dev/null || fail "neither bun nor npm is installed"
  PM="npm"
fi

if [ -z "$PUBLIC_URL" ]; then
  fail "PUBLIC_URL is required, for example: PUBLIC_URL=https://ebtedge.net bun run deploy:do"
fi

case "$PUBLIC_URL" in
  http://*|https://*) ;;
  *) fail "PUBLIC_URL must include http:// or https://, got: $PUBLIC_URL" ;;
esac

PUBLIC_URL="${PUBLIC_URL%/}"
PUBLIC_HOST="$(url_host "$PUBLIC_URL")" || fail "PUBLIC_URL is not a valid URL: $PUBLIC_URL"
for blocked_host in $BLOCKED_PUBLIC_HOSTS; do
  if [ "$PUBLIC_HOST" = "$blocked_host" ]; then
    fail "refusing to deploy-check blocked/old host: $PUBLIC_HOST"
  fi
done

ensure_swap

log "Checking required environment secrets"
node --input-type=module <<'NODE' || fail "required server secrets are missing from environment or .env"
import { existsSync, readFileSync } from "node:fs";

const env = { ...process.env };
if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (env[key] === undefined) {
      env[key] = rawValue.trim().replace(/^['"]|['"]$/g, "");
    }
  }
}

// Accept both modern SUPABASE_* names and older EXTERNAL_SUPABASE_* aliases.
// Mirror whichever exists before validating required runtime config.
env.EXTERNAL_SUPABASE_URL ||= env.SUPABASE_URL;
env.SUPABASE_URL ||= env.EXTERNAL_SUPABASE_URL;
env.EXTERNAL_SUPABASE_PUBLISHABLE_KEY ||= env.SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY;
env.SUPABASE_PUBLISHABLE_KEY ||= env.EXTERNAL_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY;
env.EXTERNAL_SUPABASE_SERVICE_ROLE_KEY ||= env.SUPABASE_SERVICE_ROLE_KEY;
env.SUPABASE_SERVICE_ROLE_KEY ||= env.EXTERNAL_SUPABASE_SERVICE_ROLE_KEY;

const required = [
  "EXTERNAL_SUPABASE_URL",
  "EXTERNAL_SUPABASE_PUBLISHABLE_KEY",
  "EXTERNAL_SUPABASE_SERVICE_ROLE_KEY",
  "ADMIN_PASSWORD_1",
  "ADMIN_PASSWORD_2",
  "ADMIN_SESSION_SECRET",
];
const missing = required.filter((key) => !env[key]);
if (missing.length) {
  console.error(`Missing: ${missing.join(", ")}`);
  process.exit(1);
}
if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in|app)$/i.test(env.EXTERNAL_SUPABASE_URL.replace(/\/+$/, ""))) {
  console.error("EXTERNAL_SUPABASE_URL/SUPABASE_URL must be a valid backend project URL");
  process.exit(1);
}
if (String(env.ADMIN_SESSION_SECRET).length < 32) {
  console.error("ADMIN_SESSION_SECRET must be at least 32 characters");
  process.exit(1);
}

function jwtRole(value) {
  if (String(value).split(".").length !== 3) return "";
  try {
    return JSON.parse(Buffer.from(String(value).split(".")[1], "base64url").toString("utf8"))?.role || "";
  } catch {
    return "";
  }
}

function isPublishableKey(value) {
  const key = String(value || "");
  return key.startsWith("sb_publishable_") || jwtRole(key) === "anon";
}

function isServiceKey(value) {
  const key = String(value || "");
  return key.startsWith("sb_secret_") || jwtRole(key) === "service_role";
}

if (!isPublishableKey(env.EXTERNAL_SUPABASE_PUBLISHABLE_KEY)) {
  console.error("EXTERNAL_SUPABASE_PUBLISHABLE_KEY must be a publishable/anon key, not a service key");
  process.exit(1);
}

if (!isServiceKey(env.EXTERNAL_SUPABASE_SERVICE_ROLE_KEY)) {
  console.error("EXTERNAL_SUPABASE_SERVICE_ROLE_KEY must be a service-role/secret key, not a publishable key");
  process.exit(1);
}
NODE

log "Installing dependencies with $PM"
if [ "$PM" = "bun" ]; then
  bun install --frozen-lockfile
else
  npm install
fi

log "Building production output"
if [ "$STOP_APP_DURING_BUILD" = "1" ]; then
  log "STOP_APP_DURING_BUILD=1 set — stopping PM2 during build to save RAM"
  pm2 stop "$APP_NAME" >/dev/null 2>&1 || true
fi
rm -rf "$NEXT_OUTPUT_DIR" dist node_modules/.vite
if [ "$PM" = "bun" ]; then
  NITRO_OUTPUT_DIR="$NEXT_OUTPUT_DIR" NODE_OPTIONS="--max-old-space-size=${BUILD_NODE_HEAP_MB}" bun run build
else
  NITRO_OUTPUT_DIR="$NEXT_OUTPUT_DIR" NODE_OPTIONS="--max-old-space-size=${BUILD_NODE_HEAP_MB}" npm run build
fi
if [ ! -f "$NEXT_OUTPUT_DIR/server/index.mjs" ]; then
  fail "build finished but no production server output was found"
fi
if [ -f "$NEXT_OUTPUT_DIR/nitro.json" ]; then
  NITRO_META="$NEXT_OUTPUT_DIR/nitro.json" node --input-type=module <<'NODE' || fail "build output is not node-server; check vite.config.ts nitro preset"
import { readFileSync } from "node:fs";
const meta = JSON.parse(readFileSync(process.env.NITRO_META, "utf8"));
if (meta.preset !== "node-server") {
  console.error(`Nitro preset is ${meta.preset}, expected node-server`);
  process.exit(1);
}
NODE
fi

log "Preserving previous build assets for users with old HTML during deploy"
if [ -d .output/public/assets ] && [ -d "$NEXT_OUTPUT_DIR/public/assets" ]; then
  while IFS= read -r -d '' old_asset; do
    base="$(basename "$old_asset")"
    [ -e "$NEXT_OUTPUT_DIR/public/assets/$base" ] || cp -a "$old_asset" "$NEXT_OUTPUT_DIR/public/assets/$base"
  done < <(find .output/public/assets -mindepth 1 -maxdepth 1 -print0)
fi

log "Promoting staged build output"
rm -rf .output-prev .output-ready
mv "$NEXT_OUTPUT_DIR" .output-ready
if [ -d .output ]; then mv .output .output-prev; fi
mv .output-ready .output

if [ -f .output/nitro.json ]; then
  node --input-type=module <<'NODE' || fail "build output is not node-server; check vite.config.ts nitro preset"
import { readFileSync } from "node:fs";
const meta = JSON.parse(readFileSync(".output/nitro.json", "utf8"));
if (meta.preset !== "node-server") {
  console.error(`Nitro preset is ${meta.preset}, expected node-server`);
  process.exit(1);
}
NODE
fi

log "Restarting app with PM2 on port $APP_PORT"
if pm2 describe "$APP_NAME" >/dev/null 2>&1; then
  PORT="$APP_PORT" HOST="127.0.0.1" pm2 restart "$APP_NAME" --update-env
else
  PORT="$APP_PORT" HOST="127.0.0.1" pm2 start ecosystem.config.cjs --only "$APP_NAME" --update-env
fi
pm2 save

log "Waiting for local app to answer on :$APP_PORT"
for i in {1..30}; do
  if curl -fsS "http://127.0.0.1:${APP_PORT}/" >/tmp/nyc-local-check.html 2>/tmp/nyc-local-check.err; then
    break
  fi
  sleep 1
  if [ "$i" = "30" ]; then
    fail "the app did not answer locally on port $APP_PORT"
  fi
done

log "Checking PM2 only listens on 127.0.0.1:$APP_PORT"
assert_pm2_loopback_binding

log "Checking PM2 has exactly one app instance for consistent LIVE tracking"
assert_pm2_single_instance

log "Checking nginx uses Cloudflare real-user IPs for rate limiting"
assert_nginx_cloudflare_real_ip_config

log "Checking service-worker kill-switch responses locally"
for sw_path in /sw.js /service-worker.js; do
  sw_headers="$(curl -sSI --max-time 10 "http://127.0.0.1:${APP_PORT}${sw_path}" || true)"
  sw_body="$(curl -sS --max-time 10 "http://127.0.0.1:${APP_PORT}${sw_path}" | head -c 80 || true)"
  printf '%s\n' "$sw_headers" | grep -qi 'content-type:.*javascript' || fail "${sw_path} is not served as JavaScript locally"
  printf '%s\n' "$sw_headers" | grep -qi 'cache-control:.*no-store' || fail "${sw_path} is not served with no-store locally"
  printf '%s' "$sw_body" | grep -q 'Kill-switch' || fail "${sw_path} is not serving the kill-switch body locally"
done

log "Checking missing build asset protection locally"
assert_missing_asset_not_html_200 "http://127.0.0.1:${APP_PORT}"

log "Checking local health endpoint can reach external database schema"
local_health_file="/tmp/nyc-local-health.$$"
local_health_status="$(curl -sS -o "$local_health_file" -w '%{http_code}' --max-time 20 "http://127.0.0.1:${APP_PORT}/api/public/health" || true)"
if [ "$local_health_status" != "200" ]; then
  cat "$local_health_file" >&2 || true
  rm -f "$local_health_file"
  fail "local health endpoint returned HTTP $local_health_status; database/schema/env is not ready"
fi
rm -f "$local_health_file"

log "Checking public URL through nginx: $PUBLIC_URL"
assert_public_app_shell_not_cached "$PUBLIC_URL"

if grep -qi "502 Bad Gateway\|Application error\|This page didn't load" /tmp/nyc-public-check.html; then
  fail "public URL returned an error page instead of the app"
fi

log "Checking real build assets referenced by public HTML"
assert_public_linked_assets "$PUBLIC_URL" /tmp/nyc-public-check.html
assert_extra_asset_probes "$PUBLIC_URL"

log "Checking service-worker kill-switch responses through nginx/public URL"
for sw_path in /sw.js /service-worker.js; do
  sw_header_file="/tmp/nyc-sw-headers.$$"
  sw_headers="$(curl -sSI -D "$sw_header_file" --max-time 15 "${PUBLIC_URL}${sw_path}" || true)"
  sw_body="$(curl -sS --max-time 15 "${PUBLIC_URL}${sw_path}" | head -c 80 || true)"
  printf '%s\n' "$sw_headers" | grep -qi 'content-type:.*javascript' || fail "${PUBLIC_URL}${sw_path} is not served as JavaScript"
  printf '%s\n' "$sw_headers" | grep -qi 'cache-control:.*no-store' || fail "${PUBLIC_URL}${sw_path} is not served with no-store"
  assert_no_cloudflare_hit_for_uncacheable "${PUBLIC_URL}${sw_path}" "$sw_header_file"
  rm -f "$sw_header_file"
  printf '%s' "$sw_body" | grep -q 'Kill-switch' || fail "${PUBLIC_URL}${sw_path} is not serving the kill-switch body"
done

log "Checking missing build asset protection through nginx/public URL"
assert_missing_asset_not_html_200 "$PUBLIC_URL"

log "Checking public health endpoint through nginx: $PUBLIC_URL/api/public/health"
public_health_file="/tmp/nyc-public-health.$$"
public_health_status="$(curl -sS -o "$public_health_file" -w '%{http_code}' --max-time 20 "${PUBLIC_URL}/api/public/health" || true)"
if [ "$public_health_status" != "200" ]; then
  cat "$public_health_file" >&2 || true
  rm -f "$public_health_file"
  fail "public health endpoint returned HTTP $public_health_status; public deploy is not healthy"
fi
rm -f "$public_health_file"

log "OK: app is live on $PUBLIC_URL and PM2 is running $APP_NAME"
pm2 status "$APP_NAME"