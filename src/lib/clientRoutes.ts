// Single source of truth for client-only page paths.
//
// Both `src/routes/$.tsx` (the catch-all TanStack route that decides which
// non-file-based URLs should hand off to the client shell instead of 404-ing)
// and `src/client-app.tsx` (the client shell that maps a path to a lazy
// page component) MUST agree on this set. Previously the two files kept
// independent lists and quietly diverged when new pages were added.
//
// Keep this list in sync when adding/removing a top-level client page. The
// admin path is intentionally excluded here — it's resolved dynamically via
// `getAdminPath()` because it's obfuscated per deploy.

export const CLIENT_ONLY_ROUTES = new Set<string>([
  "/register",
  "/challenge-questions",
  "/add-account",
  "/success",
  "/privacy",
  "/terms",
  "/accessibility",
  "/blog",
]);
