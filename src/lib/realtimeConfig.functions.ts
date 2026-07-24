import { createServerFn } from "@tanstack/react-start";

// Public endpoint: returns the external Supabase URL + publishable (anon) key
// so the browser can subscribe to Realtime. The publishable key is safe to
// expose (that's what "anon" means); RLS on the DB protects data.
export const getRealtimeConfigFn = createServerFn({ method: "GET" }).handler(async () => {
  const url = process.env.SUPABASE_URL || process.env.EXTERNAL_SUPABASE_URL || "";
  const key =
    process.env.SUPABASE_PUBLISHABLE_KEY || process.env.EXTERNAL_SUPABASE_PUBLISHABLE_KEY || "";
  const isLegacyAnonJwt = (() => {
    if (key.split(".").length !== 3) return false;
    try {
      const payload = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8")) as {
        role?: unknown;
      };
      return payload.role === "anon";
    } catch {
      return false;
    }
  })();
  const isPublishable = key.startsWith("sb_publishable_") || isLegacyAnonJwt;
  // Never expose sb_secret_* / service-role keys to the browser. If the saved
  // value is not a browser-safe publishable key, live status falls back to the
  // server-side live channel implemented in liveStatus.functions.ts.
  if (!url || !key || !isPublishable) return { ok: false as const, url: "", key: "" };
  return { ok: true as const, url, key };
});
