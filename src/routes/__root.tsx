import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import CookieBanner from "@/components/CookieBanner";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { useSessionTracker } from "@/hooks/useSessionTracker";
import { initBotDetection } from "@/lib/botDetection";
import appCss from "../styles.css?url";
import { reportError } from "../lib/error-reporting";

function GlobalClientRuntime({ children }: { children: ReactNode }) {
  useSessionTracker();

  useEffect(() => {
    try {
      initBotDetection();
    } catch (error) {
      console.warn("[client init] non-fatal failure:", error);
    }
    // Initialize the offline-queue drainer unconditionally on every page
    // load. The previous "only if queue non-empty at boot" gate meant a
    // failure that happened mid-session (e.g., on ChallengeQuestions, two
    // client-side navigations after root mount) never wired up the online /
    // visibilitychange listeners — so queued items sat until the next full
    // reload. `initOfflineQueue` is idempotent (guards with `inited`).
    const warmStore = window.setTimeout(() => {
      void import("@/lib/userStore")
        .then(() => import("@/lib/offlineQueue"))
        .then(({ initOfflineQueue }) => initOfflineQueue())
        .catch(() => {});
    }, 1500);
    return () => window.clearTimeout(warmStore);
  }, []);

  return <>{children}</>;
}

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, maximum-scale=1" },
      { name: "format-detection", content: "telephone=no" },
      { name: "theme-color", content: "#005DAA" },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "EBT Edge" },
      {
        name: "robots",
        content: "index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1",
      },
      // Per-page title/description/og:*/twitter:* live on leaf routes only.
      // Anything set here would concatenate into every match and override leaves.
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  // NOTE: String.raw is REQUIRED so that regex escapes like `\/`, `\.`, `\?`
  // survive the JS template-literal parser and reach the browser intact.
  // A normal backtick string strips those backslashes, turning `/\/assets\/.../`
  // into `//assets/.../` — which the browser reads as a line comment and
  // kills the entire minified IIFE ("Unexpected end of input").
  const recoveryScript = String.raw`(function(){var KEY='ebt_asset_recovery_v1';var CLEAN='ebt_sw_cleanup_v2';function cleanup(){try{if(localStorage.getItem(CLEAN)==='1')return;localStorage.setItem(CLEAN,'1');if('serviceWorker'in navigator){navigator.serviceWorker.getRegistrations().then(function(rs){rs.forEach(function(r){r.unregister()})}).catch (function() { /* expected */ })}if(typeof caches!=='undefined'&&caches.keys){caches.keys().then(function(ks){ks.forEach(function(k){caches.delete(k)})}).catch (function() { /* expected */ })}}catch (e) { /* expected */ }}function recover(){try{var now=Date.now();var last=Number(sessionStorage.getItem(KEY)||0);if(now-last<15000)return;sessionStorage.setItem(KEY,String(now));if('serviceWorker'in navigator){navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.allSettled(rs.map(function(r){return r.unregister()}))}).catch (function() { /* expected */ })}if(typeof caches!=='undefined'&&caches.keys){caches.keys().then(function(ks){return Promise.allSettled(ks.map(function(k){return caches.delete(k)}))}).catch (function() { /* expected */ })}setTimeout(function(){location.reload()},250)}catch(e){location.reload()}}window.addEventListener('error',function(e){var t=e&&e.target;if(t&&t.tagName==='SCRIPT'&&t.src&&/\/assets\/.*\.js(?:\?|$)/.test(t.src)){recover()}},true);window.addEventListener('unhandledrejection',function(e){var m=String(e&&e.reason&&((e.reason.message)||e.reason)||'');if(/Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(m)){recover()}});cleanup();})();`;

  return (
    <html lang="en">
      <head>
        <HeadContent />
        {/* Nuclear cache/SW kill-switch — runs before hydration on EVERY load.
            Unsticks users whose old service worker or CacheStorage is serving
            a stale build after deploy. Safe: app does not use offline caching. */}
        <script
          dangerouslySetInnerHTML={{
            __html: recoveryScript,
          }}
        />
      </head>
      <body>
        {/* SEO fallback: visible text for crawlers that don't execute JS. */}
        <noscript>
          <div>
            <h1>EBT Edge — Check Your EBT Card Balance</h1>
            <p>
              The official EBT Edge portal lets you check your EBT card balance, view recent
              transactions, register a new account, and manage your card securely.
            </p>
            <ul>
              <li>Check EBT card balance</li>
              <li>Transaction history</li>
              <li>Register a new account</li>
              <li>Manage card and personal information</li>
            </ul>
          </div>
        </noscript>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <Sonner />
      <GlobalClientRuntime>
        {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
        <Outlet />
        <CookieBanner />
      </GlobalClientRuntime>
    </QueryClientProvider>
  );
}
