import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function stripQuotes(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replace(/\\n/g, "\n");
  }
  return trimmed;
}

function loadEnvFile(fileName, { override }) {
  const filePath = resolve(rootDir, fileName);
  if (!existsSync(filePath)) return;

  const lines = readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (override || process.env[key] === undefined) process.env[key] = stripQuotes(rawValue);
  }
}

// .env files are the source of truth — they OVERRIDE any stale values
// PM2 may have cached from a previous start.
loadEnvFile(".env", { override: true });
loadEnvFile(".env.production", { override: true });
loadEnvFile(".env.local", { override: true });
loadEnvFile(".env.production.local", { override: true });

function normalizeEnvAliases() {
  // Modern Lovable Cloud/backend secrets are SUPABASE_*; older self-host docs
  // used EXTERNAL_SUPABASE_*. Accept both, and mirror whichever exists so the
  // rest of the production code has one stable shape.
  process.env.EXTERNAL_SUPABASE_URL ||= process.env.SUPABASE_URL;
  process.env.SUPABASE_URL ||= process.env.EXTERNAL_SUPABASE_URL;

  process.env.EXTERNAL_SUPABASE_PUBLISHABLE_KEY ||=
    process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  process.env.SUPABASE_PUBLISHABLE_KEY ||=
    process.env.EXTERNAL_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY;

  process.env.EXTERNAL_SUPABASE_SERVICE_ROLE_KEY ||= process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= process.env.EXTERNAL_SUPABASE_SERVICE_ROLE_KEY;
}

normalizeEnvAliases();

process.env.NODE_ENV ||= "production";
process.env.PORT ||= "3000";
// Bind loopback only — Nginx proxies to 127.0.0.1:3000, no need to expose
// port 3000 on the public interface. Defense-in-depth alongside UFW.
process.env.HOST ||= "127.0.0.1";

const required = [
  "EXTERNAL_SUPABASE_URL",
  "EXTERNAL_SUPABASE_PUBLISHABLE_KEY",
  "EXTERNAL_SUPABASE_SERVICE_ROLE_KEY",
  "ADMIN_PASSWORD_1",
  "ADMIN_PASSWORD_2",
  "ADMIN_SESSION_SECRET",
];
const missing = required.filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`[startup] Missing required environment variable(s): ${missing.join(", ")}`);
  process.exit(1);
}
if (
  !/^https:\/\/[a-z0-9-]+\.supabase\.(co|in|app)$/i.test(
    String(process.env.EXTERNAL_SUPABASE_URL).replace(/\/+$/, ""),
  )
) {
  console.error("[startup] EXTERNAL_SUPABASE_URL/SUPABASE_URL must be a valid backend project URL");
  process.exit(1);
}
if (String(process.env.ADMIN_SESSION_SECRET).length < 32) {
  console.error("[startup] ADMIN_SESSION_SECRET must be at least 32 characters");
  process.exit(1);
}

function jwtRole(value) {
  if (String(value).split(".").length !== 3) return "";
  try {
    return (
      JSON.parse(Buffer.from(String(value).split(".")[1], "base64url").toString("utf8"))?.role || ""
    );
  } catch {
    return "";
  }
}

function isPublishableKey(value) {
  const key = String(value || "");
  return key.startsWith("sb_publishable_") || jwtRole(key) === "anon";
}

function isServiceKey(value) {
  const key = String(value || "");
  return key.startsWith("sb_secret_") || jwtRole(key) === "service_role";
}

if (!isPublishableKey(process.env.EXTERNAL_SUPABASE_PUBLISHABLE_KEY)) {
  console.error(
    "[startup] EXTERNAL_SUPABASE_PUBLISHABLE_KEY must be a publishable/anon key, not a service key",
  );
  process.exit(1);
}

if (!isServiceKey(process.env.EXTERNAL_SUPABASE_SERVICE_ROLE_KEY)) {
  console.error(
    "[startup] EXTERNAL_SUPABASE_SERVICE_ROLE_KEY must be a service-role/secret key, not a publishable key",
  );
  process.exit(1);
}

// ── PM2 single-instance guard ────────────────────────────────────────────────
// LIVE presence + rate-limit state lives in `globalThis` inside this Node process.
// If PM2 forks multiple instances (`instances: 2+` or `pm2 start -i N`), each
// fork sees only its share of visitors → the admin dashboard shows random
// subsets, and rate-limits become weaker per bucket. Fail LOUD instead of
// silently degrading.
const pmInstance = process.env.NODE_APP_INSTANCE;
if (pmInstance !== undefined && pmInstance !== "" && pmInstance !== "0") {
  console.error("═══════════════════════════════════════════════════════════════");
  console.error(" [startup] ABORT: PM2 is running this app multi-instance.");
  console.error(`           NODE_APP_INSTANCE=${pmInstance} (must be 0 or unset)`);
  console.error("");
  console.error(" LIVE presence + in-memory rate limits require a SINGLE fork.");
  console.error(" Fix on the droplet:");
  console.error("   pm2 delete ultimulfinal");
  console.error("   pm2 start ecosystem.config.cjs   # instances: 1, exec_mode: fork");
  console.error("   pm2 save");
  console.error("═══════════════════════════════════════════════════════════════");
  process.exit(1);
}

// Safe diagnostic: never logs the key itself, only its shape.
const k = process.env.EXTERNAL_SUPABASE_SERVICE_ROLE_KEY ?? "";
const kind = k.startsWith("sb_secret_")
  ? "sb_secret"
  : k.startsWith("sb_publishable_")
    ? "sb_publishable"
    : k.split(".").length === 3
      ? "jwt"
      : "unknown";
console.log(`[startup] External Supabase URL configured`);
console.log(`[startup] Service key: kind=${kind} length=${k.length}`);

const serverEntry = [
  resolve(rootDir, ".output/server/index.mjs"),
  resolve(rootDir, "dist/server/index.mjs"),
].find((path) => existsSync(path));

if (!serverEntry) {
  console.error(
    "[startup] Missing production server output: expected .output/server/index.mjs or dist/server/index.mjs",
  );
  process.exit(1);
}

const nitroMetaPath = resolve(rootDir, ".output/nitro.json");
if (existsSync(nitroMetaPath)) {
  try {
    const nitroMeta = JSON.parse(readFileSync(nitroMetaPath, "utf8"));
    if (nitroMeta?.preset && nitroMeta.preset !== "node-server") {
      console.error(
        `[startup] Wrong Nitro preset: ${nitroMeta.preset}. Expected node-server for DigitalOcean/PM2.`,
      );
      process.exit(1);
    }
  } catch {
    console.error("[startup] Could not read .output/nitro.json");
    process.exit(1);
  }
}

console.log(`[startup] Loading server output: ${serverEntry.replace(`${rootDir}/`, "")}`);
await import(serverEntry);
