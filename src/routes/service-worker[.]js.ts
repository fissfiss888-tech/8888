import { createFileRoute } from "@tanstack/react-router";

const workerBody = `// Kill-switch for old app-shell service workers.
function isAppShellCache(name) {
  return /(^|-)precache-v\\d+-|(^|-)runtime-|(^|-)googleAnalytics-/.test(name) &&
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

const headers = {
  "Content-Type": "text/javascript; charset=utf-8",
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
  "Service-Worker-Allowed": "/",
};

export const Route = createFileRoute("/service-worker.js")({
  server: {
    handlers: {
      GET: async () => new Response(workerBody, { headers }),
      HEAD: async () => new Response(null, { headers }),
    },
  },
});
