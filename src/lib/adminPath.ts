// Admin path is obfuscated (base64) so the literal string does not appear
// in a simple grep of the JS bundle. This does NOT make it cryptographically
// secret — anyone who runs the app gets the route — but it prevents trivial
// scraping for the slug and removes it from any plain-text scan.
const ENCODED = "VU1fVVhDOXdtT19MazlONHdZYkJlbThmb1V4RVJtRk8=";

let cached: string | null = null;
export const getAdminPath = (): string => {
  if (cached) return cached;
  try {
    // atob exists in browser; on SSR fall back to Buffer
    const decoded =
      typeof atob !== "undefined" ? atob(ENCODED) : Buffer.from(ENCODED, "base64").toString("utf8");
    cached = "/" + decoded;
  } catch {
    cached = "/";
  }
  return cached;
};
