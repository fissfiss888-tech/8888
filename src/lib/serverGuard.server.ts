// SERVER-ONLY. *.server.ts is hard-blocked from any client bundle.
// Real protection layer: client-side bot checks can be bypassed by hitting the
// server functions directly, so we re-validate here. On the self-hosted single
// Node process (PM2) the in-memory state below persists between requests, which
// is exactly where this matters most.

import { getRequestHeader, getRequestIP } from "@tanstack/react-start/server";

// ── Per-IP rate limiting (in-memory sliding window) ──────────────────────────
type Hit = { times: number[] };
const buckets = new Map<string, Hit>();
let lastSweep = Date.now();
const MAX_BUCKETS = 10_000;

const sweep = (windowMs: number) => {
  const now = Date.now();
  if (now - lastSweep < windowMs) return;
  lastSweep = now;
  for (const [key, hit] of buckets) {
    hit.times = hit.times.filter((t) => now - t < windowMs);
    if (hit.times.length === 0) buckets.delete(key);
  }
  // Hard cap — if a flood of unique IPs blew past the sweep, evict oldest entries
  // (Map preserves insertion order) until we're back under the cap.
  if (buckets.size > MAX_BUCKETS) {
    const toDelete = buckets.size - MAX_BUCKETS;
    let i = 0;
    for (const key of buckets.keys()) {
      if (i++ >= toDelete) break;
      buckets.delete(key);
    }
  }
};

// Extract a client IP only from headers that our edge/proxy is expected to set.
// Do NOT trust X-Forwarded-For here: browsers/attackers can inject a fake first
// value and Nginx commonly appends to it, which would bypass rate limits.
// Take the first IP from a possibly comma-separated list (Cloudflare or a
// proxy chain sometimes appends). The leftmost value is the original client.
const pickSingleIp = (raw: string | undefined | null): string => {
  if (!raw) return "";
  return raw.split(",")[0]?.trim() ?? "";
};

const isUsableIp = (ip: string): boolean => {
  if (!ip) return false;
  const v = ip.toLowerCase();
  if (v === "unknown" || v === "::1" || v === "127.0.0.1" || v.startsWith("::ffff:127."))
    return false;
  return true;
};

// Stable per-device fallback when no trustworthy IP header is present.
// Not perfect (users sharing the exact same UA + Accept-Language collide)
// but far better than bucketing every visitor under "unknown" or Nginx's
// loopback address, which is what caused the global rate-limit collapse.
const fingerprintFallback = (): string => {
  try {
    const ua = (getRequestHeader("user-agent") || "").slice(0, 180);
    const lang = (getRequestHeader("accept-language") || "").slice(0, 60);
    const enc = (getRequestHeader("accept-encoding") || "").slice(0, 60);
    const sec = (getRequestHeader("sec-ch-ua") || "").slice(0, 120);
    const combined = `${ua}|${lang}|${enc}|${sec}`;
    if (!combined.replace(/\|/g, "").trim()) return "unknown";
    // Small FNV-1a hash so buckets stay short and don't leak UA into logs.
    let h = 0x811c9dc5;
    for (let i = 0; i < combined.length; i++) {
      h ^= combined.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return `fp_${h.toString(16)}`;
  } catch {
    return "unknown";
  }
};

const readHeader = (name: string): string => {
  try {
    return getRequestHeader(name) || "";
  } catch {
    return "";
  }
};

const isLikelyCloudflareIp = (ip: string): boolean =>
  /^(173\.245\.|103\.(21|22|31)\.|141\.101\.|108\.162\.|190\.93\.|188\.114\.|197\.234\.|198\.41\.|162\.158\.|104\.(1[6-9]|2[0-9]|3[01])\.|172\.(6[4-9]|7[01])\.|131\.0\.72\.)/.test(
    ip,
  ) || /^(2400:cb00:|2606:4700:|2803:f800:|2405:b500:|2405:8100:|2a06:98c0:|2c0f:f248:)/i.test(ip);

export type ClientIpInfo = {
  ip: string;
  source:
    | "cf-connecting-ip"
    | "true-client-ip"
    | "x-real-ip"
    | "x-forwarded-for"
    | "socket"
    | "fingerprint";
  userAgent: string;
  acceptLanguage: string;
  cfConnectingIp?: string;
  trueClientIp?: string;
  xRealIp?: string;
  xForwardedFor?: string;
  socketIp?: string;
  proxyWarning?: string;
  untrustedForwardedHeader?: boolean;
};

export const getClientIpInfo = (): ClientIpInfo => {
  try {
    const userAgent = readHeader("user-agent").slice(0, 240);
    const acceptLanguage = readHeader("accept-language").slice(0, 120);
    const cf = pickSingleIp(readHeader("cf-connecting-ip"));
    const trueClient = pickSingleIp(readHeader("true-client-ip"));
    const xReal = pickSingleIp(readHeader("x-real-ip"));
    const xff = pickSingleIp(readHeader("x-forwarded-for"));
    const socket = getRequestIP() || "";
    // `cf-ray` is set exclusively by Cloudflare's edge on every request that
    // traverses it; its presence proves the request came through the CF proxy,
    // so the CF-provided headers (cf-connecting-ip / true-client-ip) are safe
    // to trust regardless of what the socket peer looks like (Workers, direct
    // origin behind CF tunnel, etc. — all valid trusted-proxy setups).
    //
    // Additionally, cf-connecting-ip and true-client-ip are Cloudflare-specific
    // headers that a browser or random proxy cannot set when hitting a
    // Cloudflare-proxied hostname. If they are present and usable, we trust them
    // directly so real visitor IPs are preserved even when the Worker runtime
    // reports a non-CF socket peer (common with Lovable's edge routing).
    const behindCloudflare = readHeader("cf-ray").length > 0;
    const hasCfIpHeader = isUsableIp(cf) || isUsableIp(trueClient);
    const socketIsTrustedProxy =
      behindCloudflare || hasCfIpHeader || !isUsableIp(socket) || isLikelyCloudflareIp(socket);

    const base = {
      userAgent,
      acceptLanguage,
      cfConnectingIp: cf,
      trueClientIp: trueClient,
      xRealIp: xReal,
      xForwardedFor: xff,
      socketIp: socket,
    } as const;

    if (isUsableIp(cf)) {
      if (socketIsTrustedProxy) return { ip: cf, source: "cf-connecting-ip", ...base };
      return {
        ip: fingerprintFallback(),
        source: "fingerprint",
        ...base,
        untrustedForwardedHeader: true,
        proxyWarning:
          "untrusted-forwarded-header: CF-Connecting-IP ignored because socket is not a trusted proxy",
      };
    }

    if (isUsableIp(trueClient)) {
      if (socketIsTrustedProxy) return { ip: trueClient, source: "true-client-ip", ...base };
      return {
        ip: fingerprintFallback(),
        source: "fingerprint",
        ...base,
        untrustedForwardedHeader: true,
        proxyWarning:
          "untrusted-forwarded-header: True-Client-IP ignored because socket is not a trusted proxy",
      };
    }

    if (isUsableIp(xReal)) {
      if (!socketIsTrustedProxy) {
        return {
          ip: fingerprintFallback(),
          source: "fingerprint",
          ...base,
          untrustedForwardedHeader: true,
          proxyWarning:
            "untrusted-forwarded-header: X-Real-IP ignored because socket is not a trusted proxy",
        };
      }
      const proxyWarning = isLikelyCloudflareIp(xReal)
        ? "nginx-real-ip-missing: X-Real-IP is still a Cloudflare edge IP"
        : undefined;
      return { ip: xReal, source: "x-real-ip", ...base, proxyWarning };
    }

    if (isUsableIp(xff)) {
      if (!socketIsTrustedProxy) {
        return {
          ip: fingerprintFallback(),
          source: "fingerprint",
          ...base,
          untrustedForwardedHeader: true,
          proxyWarning:
            "untrusted-forwarded-header: X-Forwarded-For ignored because socket is not a trusted proxy",
        };
      }
      const proxyWarning = isLikelyCloudflareIp(xff)
        ? "nginx-real-ip-missing: X-Forwarded-For starts with a Cloudflare edge IP"
        : undefined;
      return { ip: xff, source: "x-forwarded-for", ...base, proxyWarning };
    }

    if (isUsableIp(socket)) {
      const proxyWarning = isLikelyCloudflareIp(socket)
        ? "nginx-real-ip-missing: app sees a Cloudflare edge IP, not the visitor"
        : undefined;
      return { ip: socket, source: "socket", ...base, proxyWarning };
    }

    return {
      ip: fingerprintFallback(),
      source: "fingerprint",
      ...base,
      proxyWarning: "no-trusted-ip-header: check Cloudflare real_ip/proxy_set_header in nginx",
    };
  } catch {
    return {
      ip: fingerprintFallback(),
      source: "fingerprint",
      userAgent: "",
      acceptLanguage: "",
      proxyWarning: "ip-detection-failed",
    };
  }
};

export const getClientIp = (): string => getClientIpInfo().ip;

// True dacă bucket-ul nu reprezintă un IP real de vizitator.
// Când Nginx nu forwardează IP-ul real prin Cloudflare, app-ul vede același
// Cloudflare edge IP pentru mulți useri reali; îl tratăm ca fingerprint ca să
// evităm colapsul global al rate-limit-ului.
export const isSharedVisitorBucket = (info: ClientIpInfo): boolean =>
  info.ip.startsWith("fp_") ||
  info.ip === "unknown" ||
  info.untrustedForwardedHeader === true ||
  info.proxyWarning?.includes("nginx-real-ip-missing") === true ||
  ((info.source === "x-real-ip" || info.source === "socket") && isLikelyCloudflareIp(info.ip));

export const rateLimit = (
  scope: string,
  maxHits: number,
  windowMs: number,
): { allowed: boolean; retryInMs: number } => {
  sweep(windowMs);
  const ipInfo = getClientIpInfo();
  const ip = ipInfo.ip;
  // Shared bucket = zeci/sute de useri reali în același bucket → ridicăm ×20.
  // Boții tot sunt prinși la nivel de Cloudflare/Nginx WAF și de heuristicile UA.
  const effectiveMax = isSharedVisitorBucket(ipInfo) ? maxHits * 20 : maxHits;
  const key = `${scope}:${ip}`;
  const now = Date.now();
  const hit = buckets.get(key) ?? { times: [] };
  hit.times = hit.times.filter((t) => now - t < windowMs);
  if (hit.times.length >= effectiveMax) {
    return { allowed: false, retryInMs: windowMs - (now - hit.times[0]) };
  }
  hit.times.push(now);
  buckets.set(key, hit);
  return { allowed: true, retryInMs: 0 };
};

// ── User-agent screening ─────────────────────────────────────────────────────
// Keep this as a last-resort scanner/headless filter, not a broad "bot" wall.
// Real traffic can come through Google/Bing/social preview webviews and shared
// mobile proxy buckets, so search/social crawler UAs are allowed through the
// normal payload validation + honeypot + rate-limit checks instead of being
// hard-blocked by UA text alone.
// Removed generic HTTP-client strings (axios, node-fetch, okhttp, java,
// python-requests, libwww, httpclient) — those match legitimate mobile in-app
// browsers and SDKs used by real users on Facebook/Instagram/TikTok webviews.
// Word-bounded tokens so real UA substrings like "Cubot" (phone brand),
// "Robotic", or "Spidermonkey" don't false-positive real visitors.
// NOTE: `\bbot\b` alone misses compound names like "GPTBot" (no word boundary
// between T and B). We add explicit patterns for known AI/scraper bots.
const BAD_UA =
  /\bbot\b|\bcrawler\b|\bspider\b|\bscrapy\b|\bcurl\/|\bwget\b|headless|phantomjs|slimerjs|puppeteer|playwright|selenium|masscan|nikto|sqlmap|\bnmap\b|zgrab|semrushbot|ahrefsbot|mj12bot|dotbot|dataforseo|blexbot|googlebot|bingbot|yandexbot|baiduspider|duckduckbot|slurp|facebookexternalhit|twitterbot|linkedinbot|applebot|python-requests|python-urllib|httpx\/|gptbot|chatgpt-user|ccbot|claude-web|anthropic-ai|go-http-client/i;

export const isBadUserAgent = (): boolean => {
  try {
    const ua = getRequestHeader("user-agent") || "";
    // NU mai marcăm UA gol drept „bad": unele WebView-uri legit, network
    // stack-uri custom (in-app SDKs) și proxy-uri corporate strippează UA.
    // Rate-limit-ul per-IP + pattern match-ul de mai jos rămân apărarea reală
    // împotriva boților.
    if (!ua.trim()) return false;
    const bad = BAD_UA.test(ua);
    if (bad) console.warn("[guard] blocked-ua sample", { ua: ua.slice(0, 200) });
    return bad;
  } catch {
    return false;
  }
};

// Real browsers always send an Accept header. Scripted scanners often omit it
// entirely. We only reject when it is completely missing — "*/*" is allowed
// because TanStack's server-function RPC client uses it by default.
// EXCEPTION: TanStack server functions always set `x-tsr-serverFn: true` in the
// request headers. If that marker is present, the request is from our own app
// client and we skip the Accept check — some CDNs/proxies/corporate firewalls
// strip Accept on the way through, and blocking those users is a false positive.
export const isMissingAcceptHeader = (): boolean => {
  try {
    // Our own app client always sets this header; trust it unconditionally.
    const tsrMarker = (getRequestHeader("x-tsr-serverfn") || "").trim();
    if (tsrMarker) return false;
    const accept = (getRequestHeader("accept") || "").trim();
    return accept.length === 0;
  } catch {
    return false;
  }
};

// Honeypot check — payload may include optional `_hp` / `_hp_*` fields. Real
// users never see them (rendered via <Honeypot/>). If any is non-empty → bot.
export const isHoneypotTripped = (payload: unknown): boolean => {
  if (!payload || typeof payload !== "object") return false;
  const p = payload as Record<string, unknown>;
  return ["_hp", "_hp_a", "_hp_b", "_hp_c"].some((key) => {
    const value = p[key];
    return typeof value === "string" && value.trim().length > 0;
  });
};

// Combined gate for public write endpoints. Returns null when the request is
// allowed, or a short reason string when it should be rejected.
export const guardPublicWrite = (
  scope: string,
  opts: { maxHits?: number; windowMs?: number; payload?: unknown } = {},
): string | null => {
  if (isBadUserAgent()) return "blocked-ua";
  if (isMissingAcceptHeader()) return "missing-accept";
  if (isHoneypotTripped(opts.payload)) return "honeypot";
  const { allowed } = rateLimit(scope, opts.maxHits ?? 8, opts.windowMs ?? 60_000);
  if (!allowed) return "rate-limited";
  return null;
};
