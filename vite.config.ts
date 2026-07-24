// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, nitro (build-only using cloudflare as a default target),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

const outputDir = process.env.NITRO_OUTPUT_DIR || ".output";

export default defineConfig({
  vite: {
    // Keep all built asset URLs absolute. Without this, Vite preload deps can be
    // emitted as `assets/*.js`; when resolved from `/assets/<chunk>.js` some
    // browsers/CDNs request `/assets/assets/*.js`, causing chunk-load failures.
    base: "/",
    build: {
      rollupOptions: {
        output: {
          // Anonymize chunk file names so sensitive component names (Admin,
          // Register, ChallengeQuestions) don't appear in public asset URLs.
          // Bots/scanners that enumerate /assets/*.js won't learn anything
          // about the app's internal structure from file names alone.
          chunkFileNames: "assets/c-[hash].js",
          entryFileNames: "assets/e-[hash].js",
          assetFileNames: "assets/a-[hash][extname]",
        },
      },
    },
  },
  nitro: {
    preset: "node-server",
    output: {
      dir: outputDir,
      publicDir: `${outputDir}/public`,
      serverDir: `${outputDir}/server`,
    },
  },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});
