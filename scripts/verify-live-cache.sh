#!/usr/bin/env bash
set -Eeuo pipefail

LIVE_URLS="${LIVE_URLS:-https://ebtedge.net https://conectebt.net https://ebtconnect.us https://edgeebt.net}"
ASSET_PROBE_PATHS="${ASSET_PROBE_PATHS:-}"

ok() { printf '[ok] %s\n' "$*"; }
bad() { printf '[fail] %s\n' "$*" >&2; FAILED=1; }

FAILED=0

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

body_looks_html() {
  local body_file="$1"
  grep -qi '<!doctype\|<html\|<head\|<body\|<script type="module"' "$body_file" 2>/dev/null
}

extract_asset_paths_from_html() {
  local html_file="$1"
  HTML_FILE="$html_file" node --input-type=module <<'NODE'
import { readFileSync } from "node:fs";

const html = readFileSync(process.env.HTML_FILE, "utf8");
const paths = new Set();
const attrRe = /\b(?:src|href)=["']([^"']+)["']/gi;
for (const match of html.matchAll(attrRe)) {
  try {
    const url = new URL(match[1], "https://probe.invalid");
    if (url.pathname.startsWith("/assets/") && /\.(?:js|css)$/i.test(url.pathname)) {
      paths.add(`${url.pathname}${url.search}`);
    }
  } catch {}
}
for (const path of paths) console.log(path);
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

check_uncacheable_not_hit() {
  local url="$1"
  local header_file="$2"
  local cf_cache_status
  cf_cache_status="$(header_value "$header_file" "cf-cache-status")"
  if printf '%s\n' "$cf_cache_status" | grep -qi '^HIT$'; then
    bad "$url has Cloudflare HIT but must be uncacheable"
    return 1
  fi
}

check_asset() {
  local base_url="$1"
  local asset_path="$2"
  local url="${base_url}${asset_path}"
  local header_file="/tmp/live-cache-asset-headers.$$"
  local body_file="/tmp/live-cache-asset-body.$$"
  local status content_type

  status="$(curl -sS -L -D "$header_file" -o "$body_file" -w '%{http_code}' --max-time 20 "$url" || true)"
  content_type="$(header_value "$header_file" "content-type")"
  if [ "$status" != "200" ]; then
    bad "$url returned HTTP $status"
  elif printf '%s\n' "$content_type" | grep -qi 'text/html' || body_looks_html "$body_file"; then
    bad "$url returned HTML instead of an asset"
  elif [[ "$asset_path" == *.js || "$asset_path" == *.js\?* ]] && ! printf '%s\n' "$content_type" | grep -qiE 'javascript|ecmascript'; then
    bad "$url is not JavaScript content-type ($content_type)"
  elif [[ "$asset_path" == *.css || "$asset_path" == *.css\?* ]] && ! printf '%s\n' "$content_type" | grep -qi 'text/css'; then
    bad "$url is not CSS content-type ($content_type)"
  else
    ok "$url asset OK"
  fi
  rm -f "$header_file" "$body_file"
}

check_url() {
  local base_url="${1%/}"
  local header_file="/tmp/live-cache-shell-headers.$$"
  local body_file="/tmp/live-cache-shell-body.$$"
  local status content_type cache_control sw path count raw normalized

  printf '\n== %s ==\n' "$base_url"
  status="$(curl -sS -L -D "$header_file" -o "$body_file" -w '%{http_code}' --max-time 20 "$base_url" || true)"
  content_type="$(header_value "$header_file" "content-type")"
  cache_control="$(header_value "$header_file" "cache-control")"
  if [ "$status" != "200" ]; then
    bad "$base_url returned HTTP $status"
    rm -f "$header_file" "$body_file"
    return
  fi
  if ! printf '%s\n' "$content_type" | grep -qi 'text/html'; then
    bad "$base_url did not return HTML ($content_type)"
  fi
  if ! printf '%s\n' "$cache_control" | grep -qi 'no-store'; then
    bad "$base_url HTML missing no-store"
  fi
  check_uncacheable_not_hit "$base_url" "$header_file" || true

  count=0
  while IFS= read -r path; do
    [ -n "$path" ] || continue
    count=$((count + 1))
    check_asset "$base_url" "$path"
  done < <(extract_asset_paths_from_html "$body_file")
  [ "$count" -gt 0 ] || bad "$base_url HTML has no /assets/*.js or /assets/*.css references"

  if [ -n "$ASSET_PROBE_PATHS" ]; then
    while IFS= read -r raw; do
      raw="$(printf '%s' "$raw" | xargs)"
      [ -n "$raw" ] || continue
      normalized="$(normalize_asset_probe_path "$raw")" || { bad "invalid ASSET_PROBE_PATHS entry: $raw"; continue; }
      check_asset "$base_url" "$normalized"
    done < <(printf '%s' "$ASSET_PROBE_PATHS" | tr ', ' '\n')
  fi

  for sw in /sw.js /service-worker.js; do
    : > "$header_file"
    status="$(curl -sS -L -D "$header_file" -o "$body_file" -w '%{http_code}' --max-time 15 "${base_url}${sw}" || true)"
    content_type="$(header_value "$header_file" "content-type")"
    cache_control="$(header_value "$header_file" "cache-control")"
    if [ "$status" != "200" ]; then
      bad "${base_url}${sw} returned HTTP $status"
    elif ! printf '%s\n' "$content_type" | grep -qiE 'javascript|ecmascript'; then
      bad "${base_url}${sw} is not JavaScript ($content_type)"
    elif ! printf '%s\n' "$cache_control" | grep -qi 'no-store'; then
      bad "${base_url}${sw} missing no-store"
    else
      check_uncacheable_not_hit "${base_url}${sw}" "$header_file" || true
      ok "${base_url}${sw} kill-switch OK"
    fi
  done

  path="/assets/__lovable_missing_chunk_${RANDOM}_$(date +%s).js"
  : > "$header_file"
  status="$(curl -sS -L -D "$header_file" -o "$body_file" -w '%{http_code}' --max-time 15 "${base_url}${path}" || true)"
  cache_control="$(header_value "$header_file" "cache-control")"
  content_type="$(header_value "$header_file" "content-type")"
  if [ "$status" != "404" ]; then
    bad "${base_url}${path} returned HTTP $status instead of 404"
  elif printf '%s\n' "$content_type" | grep -qi 'text/html' || body_looks_html "$body_file"; then
    bad "${base_url}${path} returned HTML for a missing asset"
  elif ! printf '%s\n' "$cache_control" | grep -qi 'no-store'; then
    bad "${base_url}${path} missing no-store"
  else
    check_uncacheable_not_hit "${base_url}${path}" "$header_file" || true
    ok "${base_url}${path} missing asset guard OK"
  fi

  rm -f "$header_file" "$body_file"
}

for url in $LIVE_URLS; do
  check_url "$url"
done

if [ "$FAILED" -ne 0 ]; then
  printf '\nLive cache verification FAILED. Purge Cloudflare cache and remove Cache Everything/Edge TTL rules for HTML, /sw.js, /service-worker.js, and bad /assets/* entries.\n' >&2
  exit 1
fi

printf '\nLive cache verification OK.\n'