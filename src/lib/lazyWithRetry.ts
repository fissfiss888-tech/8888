// Wrap React.lazy with automatic retry and a hard-reload fallback for the
// classic "ChunkLoadError" / "Failed to fetch dynamically imported module"
// that happens when:
//   1) The user has a transient network blip, OR
//   2) We just shipped a new build and the cached HTML references chunk
//      hashes that no longer exist on the CDN.
//
// Without this, the failure bubbles up to the root errorComponent and the
// user sees "This page didn't load".

import { lazy, type ComponentType } from "react";

const RELOAD_FLAG_KEY = "ebt_chunk_reload_at";

const isChunkLoadError = (err: unknown): boolean => {
  if (!err) return false;
  const name = (err as { name?: string }).name ?? "";
  const msg = (err as { message?: string }).message ?? String(err);
  return (
    name === "ChunkLoadError" ||
    /Loading chunk [\d]+ failed/i.test(msg) ||
    /Failed to fetch dynamically imported module/i.test(msg) ||
    /Importing a module script failed/i.test(msg) ||
    /error loading dynamically imported module/i.test(msg)
  );
};

export function lazyWithRetry<T extends ComponentType<unknown>>(
  factory: () => Promise<{ default: T }>,
  retries = 2,
  delayMs = 400,
) {
  return lazy(async () => {
    let lastErr: unknown;
    for (let i = 0; i <= retries; i++) {
      try {
        return await factory();
      } catch (err) {
        lastErr = err;
        if (!isChunkLoadError(err)) throw err;
        if (i < retries) await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
      }
    }
    // Chunk is truly gone (likely stale build). Hard-reload once to fetch the
    // current index.html + new chunk hashes. Guard against reload loops.
    try {
      const last = Number(sessionStorage.getItem(RELOAD_FLAG_KEY) || "0");
      if (Date.now() - last > 10_000) {
        sessionStorage.setItem(RELOAD_FLAG_KEY, String(Date.now()));
        location.reload();
        // Return a never-resolving promise so React keeps the Suspense
        // fallback up until the reload happens.
        return await new Promise<{ default: T }>(() => {});
      }
    } catch {
      /* ignore storage failures */
    }
    throw lastErr;
  });
}
