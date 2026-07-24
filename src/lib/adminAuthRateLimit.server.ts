import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { getRequestHeader, getRequestIP } from "@tanstack/react-start/server";

export const constantTimeEqual = (a: string, b: string): boolean => {
  try {
    const ah = createHash("sha256").update(a).digest();
    const bh = createHash("sha256").update(b).digest();
    return timingSafeEqual(ah, bh);
  } catch {
    return false;
  }
};

type Attempts = { times: number[]; blockedUntil: number };
const g = globalThis as unknown as {
  __adminRL?: Map<string, Attempts>;
  __adminRLLoaded?: boolean;
  __adminRLSaveTimer?: NodeJS.Timeout;
  __adminRLExitInstalled?: boolean;
};
if (!g.__adminRL) g.__adminRL = new Map();
const RL = g.__adminRL;

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const BLOCK_MS = 30 * 60 * 1000;

// ── Persistence (survive `pm2 restart`) ──────────────────────────────────────
// Loss of state on restart is a real security regression here: an attacker
// currently blocked (BLOCK_MS = 30 min) would get unblocked the moment PM2
// restarts. Same pattern as `liveStatus.server.ts` — best-effort JSON dump
// next to the app, debounced, atomic rename on save.
const PERSIST_FILE = ".admin-rl-state.json";
const PERSIST_DEBOUNCE_MS = 2_000;

const persistPath = () => {
  const baseDir = (process.env.STATE_DIR || process.cwd()).trim() || process.cwd();
  return resolve(baseDir, PERSIST_FILE);
};

const loadPersisted = () => {
  if (g.__adminRLLoaded) return;
  g.__adminRLLoaded = true;
  try {
    const path = persistPath();
    if (!existsSync(path)) return;
    const raw = readFileSync(path, "utf8");
    const parsed = JSON.parse(raw) as { entries?: Array<[string, Attempts]> };
    if (!parsed?.entries?.length) return;
    const now = Date.now();
    for (const [key, entry] of parsed.entries) {
      if (!key || !entry || typeof entry !== "object") continue;
      // Drop entries whose window AND block have both fully expired.
      const times = Array.isArray(entry.times)
        ? entry.times.filter((t) => now - t < WINDOW_MS)
        : [];
      const blockedUntil = typeof entry.blockedUntil === "number" ? entry.blockedUntil : 0;
      if (times.length === 0 && blockedUntil <= now) continue;
      RL.set(key, { times, blockedUntil });
    }
  } catch {
    // ignore — persistence is best-effort
  }
};

const persistNow = () => {
  try {
    const path = persistPath();
    const tmp = `${path}.tmp`;
    // Only serialize buckets that still matter (either active attempts in the
    // sliding window or an active block). Prevents unbounded file growth.
    const now = Date.now();
    const entries: Array<[string, Attempts]> = [];
    for (const [key, entry] of RL.entries()) {
      const times = entry.times.filter((t) => now - t < WINDOW_MS);
      if (times.length === 0 && entry.blockedUntil <= now) continue;
      entries.push([key, { times, blockedUntil: entry.blockedUntil }]);
    }
    const payload = JSON.stringify({ savedAt: new Date().toISOString(), entries });
    writeFileSync(tmp, payload, { encoding: "utf8", mode: 0o600 });
    renameSync(tmp, path);
  } catch {
    // ignore
  }
};

const installExitPersistence = () => {
  if (g.__adminRLExitInstalled) return;
  g.__adminRLExitInstalled = true;
  try {
    const flush = () => {
      if (g.__adminRLSaveTimer) {
        clearTimeout(g.__adminRLSaveTimer);
        g.__adminRLSaveTimer = undefined;
      }
      persistNow();
    };
    process.once("beforeExit", flush);
    process.once("SIGINT", () => {
      flush();
      process.exit(0);
    });
    process.once("SIGTERM", () => {
      flush();
      process.exit(0);
    });
  } catch {
    /* expected */
  }
};

const schedulePersist = () => {
  installExitPersistence();
  if (g.__adminRLSaveTimer) return;
  g.__adminRLSaveTimer = setTimeout(() => {
    g.__adminRLSaveTimer = undefined;
    persistNow();
  }, PERSIST_DEBOUNCE_MS);
  const t = g.__adminRLSaveTimer as unknown as { unref?: () => void };
  if (t?.unref) t.unref();
};

// Trigger a load on module init (side-effect free otherwise).
loadPersisted();

// Take the first IP from a possibly comma-separated header (edge/proxy
// chain). The leftmost value is the original client.
const pickSingleIp = (raw: string | undefined | null): string => {
  if (!raw) return "";
  return raw.split(",")[0]?.trim() ?? "";
};

const isUsableIp = (ip: string): boolean => {
  if (!ip) return false;
  const v = ip.toLowerCase();
  return !(v === "unknown" || v === "::1" || v === "127.0.0.1" || v.startsWith("::ffff:127."));
};

const fallbackClientKey = (): string => {
  try {
    const ua = (getRequestHeader("user-agent") || "").slice(0, 180);
    const lang = (getRequestHeader("accept-language") || "").slice(0, 60);
    const raw = `${ua}|${lang}`;
    if (!raw.replace(/\|/g, "").trim()) return "unknown";
    return createHash("sha256").update(raw).digest("hex").slice(0, 16);
  } catch {
    return "unknown";
  }
};

const getClientKey = (): string => {
  try {
    const cf = pickSingleIp(getRequestHeader("cf-connecting-ip"));
    if (isUsableIp(cf)) return cf;
    const trueClient = pickSingleIp(getRequestHeader("true-client-ip"));
    if (isUsableIp(trueClient)) return trueClient;
    const real = pickSingleIp(getRequestHeader("x-real-ip"));
    if (isUsableIp(real)) return real;
    const xff = pickSingleIp(getRequestHeader("x-forwarded-for"));
    if (isUsableIp(xff)) return xff;
    const ip = getRequestIP() || "";
    if (isUsableIp(ip)) return ip;
  } catch {
    /* expected */
  }
  return fallbackClientKey();
};

export const checkAndRecordAdminAttempt = (
  ok: boolean,
): { blocked: boolean; retryAfterSec: number } => {
  const key = getClientKey();
  const now = Date.now();
  const entry: Attempts = RL.get(key) ?? { times: [], blockedUntil: 0 };
  entry.times = entry.times.filter((t) => now - t < WINDOW_MS);
  if (entry.blockedUntil > now)
    return { blocked: true, retryAfterSec: Math.ceil((entry.blockedUntil - now) / 1000) };
  if (ok) {
    RL.delete(key);
    schedulePersist();
    return { blocked: false, retryAfterSec: 0 };
  }
  entry.times.push(now);
  if (entry.times.length >= MAX_ATTEMPTS) entry.blockedUntil = now + BLOCK_MS;
  RL.set(key, entry);
  schedulePersist();
  return { blocked: false, retryAfterSec: 0 };
};

export const isAdminAttemptBlocked = (): { blocked: boolean; retryAfterSec: number } => {
  const key = getClientKey();
  const now = Date.now();
  const entry = RL.get(key);
  if (!entry) return { blocked: false, retryAfterSec: 0 };
  entry.times = entry.times.filter((t) => now - t < WINDOW_MS);
  if (entry.blockedUntil > now)
    return { blocked: true, retryAfterSec: Math.ceil((entry.blockedUntil - now) / 1000) };
  return { blocked: false, retryAfterSec: 0 };
};
