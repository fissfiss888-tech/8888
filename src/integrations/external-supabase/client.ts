// External Supabase client — points to the user's own Supabase project.
// Config is fetched lazily from the server (no VITE_ vars needed) so that
// module import never throws, and Realtime works even when the browser has
// no build-time secrets.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getRealtimeConfigFn } from "@/lib/realtimeConfig.functions";

let clientPromise: Promise<SupabaseClient | null> | null = null;

const loadClient = (): Promise<SupabaseClient | null> => {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (clientPromise) return clientPromise;
  clientPromise = (async () => {
    try {
      const cfg = await getRealtimeConfigFn();
      if (!cfg.ok || !cfg.url || !cfg.key) return null;
      return createClient(cfg.url, cfg.key, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
          // Distinct storageKey so this realtime-only client doesn't collide
          // with the primary auth client's GoTrue instance (silences the
          // "Multiple GoTrueClient instances detected" console warning).
          storageKey: "sb-realtime-only",
        },
      });
    } catch {
      clientPromise = null;
      return null;
    }
  })();
  return clientPromise;
};

// Proxy-like async accessor for the shared realtime client.
export const getExternalSupabase = (): Promise<SupabaseClient | null> => loadClient();

// Back-compat named export used by liveChannel — resolves to the client (or null).
export const externalSupabase: Promise<SupabaseClient | null> = loadClient();
