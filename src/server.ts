import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { getAdminPath } from "./lib/adminPath";

type ServerEntry = {
  fetch: (request: Request) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!body.includes('"unhandled":true') || !body.includes('"message":"HTTPError"')) {
    return response;
  }

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

// Common probe paths used by attack scanners. Returning a fast empty 404
// from here (BEFORE the router) avoids spinning up SSR/loaders for junk
// traffic and starves scanners that look for famous misconfig files.
const PROBE_PATHS = [
  /^\/\.env(\.|$)/i,
  /^\/\.git(\/|$)/i,
  /^\/\.aws(\/|$)/i,
  /^\/\.ssh(\/|$)/i,
  /^\/\.svn(\/|$)/i,
  /^\/\.hg(\/|$)/i,
  /^\/\.DS_Store$/i,
  /^\/\.htaccess$/i,
  /^\/\.htpasswd$/i,
  /^\/\.npmrc$/i,
  /^\/\.dockerenv$/i,
  /^\/wp-(login|admin|content|includes|config)/i,
  /^\/wordpress(\/|$)/i,
  /^\/xmlrpc\.php$/i,
  /^\/phpmyadmin/i,
  /^\/pma(\/|$)/i,
  /^\/myadmin(\/|$)/i,
  /^\/adminer(\.php)?$/i,
  /^\/phpinfo\.php$/i,
  /^\/info\.php$/i,
  /^\/config\.(php|json|yml|yaml|xml|ini)$/i,
  /^\/server-status$/i,
  /^\/server-info$/i,
  /^\/actuator(\/|$)/i,
  /^\/manager\/html$/i,
  /^\/jenkins(\/|$)/i,
  /^\/\.well-known\/(?!appspecific|change-password|security\.txt|assetlinks\.json|apple-app-site-association)/i,
  /^\/(vendor|backup|backups|dump|sql|database|db|www|public_html|home)\.(zip|sql|tar|gz|bak|rar|7z|tgz)$/i,
  /^\/(backup|dump|db|database)-?\d{0,8}\.(zip|sql|tar|gz|bak)$/i,
  /^\/cgi-bin\//i,
  /^\/boaform\//i,
  /^\/hudson(\/|$)/i,
  /^\/solr(\/|$)/i,
  /^\/console(\/|$)/i,
  /^\/druid(\/|$)/i,
  /^\/_all_dbs$/i,
  /^\/api\/v\d+\/(swagger|openapi)(\.json|\.yaml)?$/i,
  /\.(bak|old|orig|swp|save|~)$/i,
];

// Known malicious scanners / offensive tools. Never block googlebot, bingbot,
// duckduckbot, applebot, yandex, or generic browser UAs. Match must be strict
// (exact tool tokens) so we don't accidentally break real traffic.
const MALICIOUS_UA_PATTERNS: RegExp[] = [
  /\b(sqlmap|nikto|acunetix|nessus|nmap|masscan|zgrab|zmap)\b/i,
  /\b(wpscan|wpseku|joomscan|droopescan)\b/i,
  /\b(dirbuster|gobuster|ffuf|feroxbuster|dirsearch|wfuzz)\b/i,
  /\b(hydra|medusa|patator|crackmapexec)\b/i,
  /\b(nuclei|netsparker|w3af|arachni|skipfish|whatweb|httpx-toolkit)\b/i,
  /\b(burpcollaborator|burp-collaborator|xrumer|morfeus\s?scanner)\b/i,
  /\b(evil|hack|exploit|payload)\b.{0,20}\b(scanner|bot|tool)\b/i,
];

function isMaliciousUA(ua: string | null): boolean {
  if (!ua) return false;
  if (ua.length > 512) return true; // absurdly long UA => scanner
  for (const re of MALICIOUS_UA_PATTERNS) if (re.test(ua)) return true;
  return false;
}

// Methods we accept. Anything else (TRACE, TRACK, CONNECT, DEBUG, PROPFIND,
// custom verbs) is a probe or method-based bypass attempt — refuse fast.
const ALLOWED_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

const SERVICE_WORKER_PATHS = new Set(["/sw.js", "/service-worker.js"]);

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
};

function isBuildAssetPath(pathname: string): boolean {
  return pathname.startsWith("/assets/");
}

function normalizeNestedBuildAssetRequest(request: Request, pathname: string): Request {
  // Safety net for stale/current chunks that ask for `/assets/assets/<file>`.
  // The real files live under `/assets/<file>`; rewriting avoids a hard 404 and
  // prevents external users from landing on the black error screen mid-flow.
  if (!pathname.startsWith("/assets/assets/")) return request;
  try {
    const url = new URL(request.url);
    url.pathname = `/assets/${pathname.slice("/assets/assets/".length)}`;
    return new Request(url.toString(), request);
  } catch {
    return request;
  }
}

function getForwardedProto(request: Request): string {
  const raw = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return raw || "https";
}

function isHttpsRequest(request: Request): boolean {
  try {
    const proto = getForwardedProto(request).toLowerCase();
    if (proto === "https") return true;
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

function getForwardedHost(request: Request, fallbackHost: string): string {
  return (
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    request.headers.get("host")?.trim() ||
    fallbackHost
  );
}

function canonicalWwwRedirect(request: Request): Response | undefined {
  try {
    const url = new URL(request.url);
    const host = getForwardedHost(request, url.host);
    if (!host.toLowerCase().startsWith("www.")) return undefined;

    const targetHost = host.slice(4);
    const target = `${getForwardedProto(request)}://${targetHost}${url.pathname}${url.search}`;
    return new Response(null, {
      status: request.method === "GET" || request.method === "HEAD" ? 301 : 308,
      headers: {
        Location: target,
        ...NO_STORE_HEADERS,
      },
    });
  } catch {
    return undefined;
  }
}

function isHtmlResponse(response: Response): boolean {
  return (response.headers.get("content-type") || "").toLowerCase().includes("text/html");
}

function buildAssetNotFoundResponse(request: Request): Response {
  const body = request.method === "HEAD" ? null : "Not found";
  return applySecurityHeaders(
    new Response(body, {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Robots-Tag": "noindex, nofollow",
        ...NO_STORE_HEADERS,
      },
    }),
    request,
  );
}

function normalizeBuildAssetResponse(
  pathname: string,
  response: Response,
  request: Request,
): Response | undefined {
  if (!isBuildAssetPath(pathname)) return undefined;

  // Critical for self-host + Cloudflare: a missing hashed chunk must never fall
  // through to the SPA/SSR HTML document with HTTP 200. Browsers then treat HTML
  // as JavaScript and Cloudflare can cache that wrong response as an asset.
  if (response.status === 404 || isHtmlResponse(response)) {
    return buildAssetNotFoundResponse(request);
  }

  return undefined;
}

const SERVICE_WORKER_BODY = `// Kill-switch for old app-shell service workers.
function isAppShellCache(name) {
  return /(^|-)precache-v[0-9]+-|(^|-)runtime-|(^|-)googleAnalytics-/.test(name) &&
    name.endsWith(self.registration.scope);
}

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      try {
        const cacheNames = await caches.keys();
        await Promise.allSettled(cacheNames.filter(isAppShellCache).map((name) => caches.delete(name)));
        await self.clients.claim();
        const clients = await self.clients.matchAll({ type: "window" });
        await Promise.allSettled(clients.map((client) => client.navigate(client.url)));
      } finally {
        await self.registration.unregister();
      }
    })(),
  ),
);
`;

const SERVICE_WORKER_HEADERS = {
  "Content-Type": "text/javascript; charset=utf-8",
  ...NO_STORE_HEADERS,
  "Service-Worker-Allowed": "/",
};

function isProbe(pathname: string): boolean {
  for (const re of PROBE_PATHS) if (re.test(pathname)) return true;
  return false;
}

// Security headers applied to EVERY response. The public/_headers file only
// works on Netlify/Cloudflare Pages — on the self-hosted nginx+PM2+Node setup
// it is ignored, so we set them here where they always take effect.
function applySecurityHeaders(response: Response, request: Request): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  );
  headers.set("X-DNS-Prefetch-Control", "off");
  headers.set("X-Permitted-Cross-Domain-Policies", "none");
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("Cross-Origin-Embedder-Policy", "credentialless");
  // HSTS is applied by the app as well as nginx so self-host deployments do not
  // silently lose it when public/_headers is ignored. Only emit it for HTTPS.
  if (isHttpsRequest(request)) {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
  } else {
    headers.delete("Strict-Transport-Security");
  }
  headers.delete("X-Powered-By");
  headers.delete("Server");

  // Content-Security-Policy — locked to self + Supabase + inline styles
  // (Tailwind / shadcn require inline styles; React hydration requires inline
  // scripts during SSR). Adjust connect-src if you add more upstream APIs.
  headers.set(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data: https://fonts.gstatic.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "style-src-elem 'self' 'unsafe-inline' https://fonts.googleapis.com",
      // Cloudflare Turnstile + Insights scripts + iframe (challenges.cloudflare.com
      // este iframe-ul widgetului Turnstile, nu al paginii noastre — separat de frame-ancestors).
      "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://static.cloudflareinsights.com",
      "script-src-elem 'self' 'unsafe-inline' https://challenges.cloudflare.com https://static.cloudflareinsights.com",
      "frame-src 'self' https://challenges.cloudflare.com",
      "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://cloudflareinsights.com https://*.cloudflareinsights.com https://api.zippopotam.us",
      "worker-src 'self' blob:",
      "manifest-src 'self'",
      "upgrade-insecure-requests",
    ].join("; "),
  );

  // Keep secret/admin & auth areas out of every search index. The real admin
  // lives behind an obfuscated slug; we also cover the common decoy paths.
  let pathname = "/";
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    /* ignore malformed URL */
  }
  // Admin slug is derived from getAdminPath() so a rotation of the encoded
  // slug automatically flows through here — no hardcoded prefix to forget.
  const adminPrefix = getAdminPath();
  const noIndex =
    (adminPrefix.length > 1 && pathname.startsWith(adminPrefix)) ||
    pathname.startsWith("/admin") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/signin");

  const isAppShell =
    request.method === "GET" && (headers.get("content-type") || "").includes("text/html");

  // Critical for self-host + Cloudflare: users must never keep an old SSR
  // document that points at deleted chunk hashes after a deploy. Hashed JS/CSS
  // can stay browser-cached, but HTML must revalidate on every navigation.
  if (isAppShell) {
    for (const [key, value] of Object.entries(NO_STORE_HEADERS)) headers.set(key, value);
  }

  if (SERVICE_WORKER_PATHS.has(pathname)) {
    headers.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    headers.set("Service-Worker-Allowed", "/");
  }

  if (noIndex) {
    headers.set("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet, noimageindex");
    for (const [key, value] of Object.entries(NO_STORE_HEADERS)) headers.set(key, value);
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request) {
    // Probe killer — drop scanner traffic before any routing/SSR work.
    let pathname = "/";
    try {
      pathname = new URL(request.url).pathname;
    } catch {
      /* ignore */
    }

    // Method filter — refuse TRACE/TRACK/CONNECT/DEBUG/PROPFIND/etc. before SSR.
    if (!ALLOWED_METHODS.has(request.method)) {
      return new Response(null, {
        status: 405,
        headers: {
          Allow: "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
          "Cache-Control": "no-store",
          "X-Robots-Tag": "noindex, nofollow",
          Connection: "close",
        },
      });
    }

    // Malicious-UA filter — sqlmap, nikto, masscan, wpscan, nuclei, etc.
    // Real search engines (Googlebot, Bingbot, DuckDuckBot, Applebot) pass through.
    if (isMaliciousUA(request.headers.get("user-agent"))) {
      return new Response(null, {
        status: 403,
        headers: {
          "Cache-Control": "no-store",
          "X-Robots-Tag": "noindex, nofollow",
          Connection: "close",
        },
      });
    }

    const canonicalRedirect = canonicalWwwRedirect(request);
    if (canonicalRedirect) return applySecurityHeaders(canonicalRedirect, request);

    // Hard stop before SSR/router/static fallbacks: these paths must NEVER
    // serve HTML, otherwise browsers keep/reinstall stale app-shell workers.
    if (SERVICE_WORKER_PATHS.has(pathname)) {
      const body = request.method === "HEAD" ? null : SERVICE_WORKER_BODY;
      return applySecurityHeaders(new Response(body, { headers: SERVICE_WORKER_HEADERS }), request);
    }

    if (isProbe(pathname)) {
      return new Response(null, {
        status: 404,
        headers: {
          "Cache-Control": "no-store",
          "X-Robots-Tag": "noindex, nofollow",
          Connection: "close",
        },
      });
    }

    const assetSafeRequest = normalizeNestedBuildAssetRequest(request, pathname);

    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(assetSafeRequest);
      const normalized = await normalizeCatastrophicSsrResponse(response);
      const assetFallback = normalizeBuildAssetResponse(pathname, normalized, request);
      if (assetFallback) return assetFallback;
      return applySecurityHeaders(normalized, request);
    } catch (error) {
      console.error(error);
      if (isBuildAssetPath(pathname)) return buildAssetNotFoundResponse(request);
      return applySecurityHeaders(
        new Response(renderErrorPage(), {
          status: 500,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
        request,
      );
    }
  },
};
