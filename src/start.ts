import { createStart, createMiddleware, createCsrfMiddleware } from "@tanstack/react-start";

import { renderErrorPage } from "./lib/error-page";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";

const errorMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

// CSRF protection for server-fn RPC endpoints.
//
// Important bug fix: request middleware does NOT reliably receive
// `serverFnMeta`, so filtering by `ctx.serverFnMeta?.name` can fail open/closed
// depending on build/runtime. Production logs showed public submit calls were
// still rejected with 403 before hitting `submitEntryFn`.
//
// Apply CSRF only to admin/session server functions. Public funnel functions do
// not rely on cookies; they are protected by writeToken HMAC, rate limits,
// honeypot and UA screening, so CSRF adds only false-positive risk for real
// mobile/in-app browsers.
const ADMIN_SERVER_FN_NAMES = new Set([
  "verifyAdminPasswordFn",
  "verifyAdminPassword2Fn",
  "getAdminSessionFn",
  "validateAdminSessionTokenFn",
  "logoutAdminSessionFn",
  "listEntriesFn",
  "countEntriesFn",
  "deleteEntryFn",
  "deleteAllEntriesFn",
  "getServerDiagnosticsFn",
]);

const getServerFnNameFromPath = (pathname: string): string => {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] !== "_serverFn" || !parts[1]) return "";
  let id = parts[1];
  try {
    id = decodeURIComponent(id);
  } catch {
    /* ignore malformed URI */
  }
  try {
    const normalized = id.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const json = JSON.parse(atob(padded)) as { export?: unknown };
    const exportName = typeof json.export === "string" ? json.export : "";
    return exportName.replace(/_createServerFn_handler$/, "");
  } catch {
    return id;
  }
};

const getTrustedOrigins = (request: Request): Set<string> => {
  const origins = new Set<string>();
  try {
    origins.add(new URL(request.url).origin);
  } catch {
    /* ignore malformed URL */
  }

  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
  const hosts = [request.headers.get("x-forwarded-host"), request.headers.get("host")];

  for (const raw of hosts) {
    const host = raw?.split(",")[0]?.trim();
    if (host) origins.add(`${proto}://${host}`);
  }
  return origins;
};

const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => {
    if (ctx.handlerType !== "serverFn") return false;
    const metaName = ctx.serverFnMeta?.name ?? "";
    const pathName = getServerFnNameFromPath(new URL(ctx.request.url).pathname);
    return ADMIN_SERVER_FN_NAMES.has(metaName) || ADMIN_SERVER_FN_NAMES.has(pathName);
  },
  origin: (origin, ctx) => getTrustedOrigins(ctx.request).has(origin),
  // Permite fallback pe Referer când Sec-Fetch-Site lipsește (unele webview-uri).
  referer: true,
  allowRequestsWithoutOriginCheck: false,
  failureResponse: (ctx) => {
    console.warn("[csrf] blocked admin server function", {
      path: new URL(ctx.request.url).pathname,
      hasOrigin: ctx.request.headers.has("origin"),
      hasReferer: ctx.request.headers.has("referer"),
      secFetchSite: ctx.request.headers.get("sec-fetch-site") ?? "",
    });
    return new Response("Forbidden", { status: 403 });
  },
});

export const startInstance = createStart(() => ({
  functionMiddleware: [attachSupabaseAuth],
  requestMiddleware: [errorMiddleware, csrfMiddleware],
}));
