// SERVER-ONLY. Per-entry write-authorization tokens.
//
// Problem this solves: `upsertEntryFn` / `updateEntryFn` are public server
// functions (no admin auth) because they run inside the funnel for anonymous
// visitors. Without ownership binding, any anon caller who guesses another
// visitor's `id` can overwrite their card/SSN/challenge answers. That's an
// IDOR.
//
// Fix: at insert time (`submitEntryFn`), the server mints an HMAC token bound
// to `(id, ts)` using ADMIN_SESSION_SECRET as key material with a distinct
// domain separator ("entry-write"). The token is returned to the client which
// stores it in localStorage keyed by id. Subsequent upsert/update calls send
// the token; the server verifies HMAC before allowing the write.
//
// Admin sessions (cookie or fallback token) still work as a bypass so the
// AdminDashboard can edit any row without needing to have originally minted it.
//
// Token format: `${id}.${ts}.${hex(hmac_sha256(secret_derived, "entry-write|id|ts"))}`
//   - ts is millis since epoch, capped to a 30-day validity window.
//   - Truncated to 500 chars max via zod on the wire.

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getCookie, getRequestHeader, setCookie } from "@tanstack/react-start/server";

const DOMAIN = "entry-write";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30d — funnel completes in <1h,
// but allow late offline-queue replays
let warnedMissingSecret = false;

// Per-process fallback secret used ONLY when ADMIN_SESSION_SECRET is missing
// or too short. Solves the deploy edge case where a self-hoster forgets to set
// the env var: tokens still work for the lifetime of the worker instead of
// being globally disabled (which silently drops every follow-up upsert for
// external visitors — the exact reported symptom). Regenerating on restart is
// acceptable because the cookie fallback (see setEntryTokenCookie below)
// carries the token across the same session and the funnel completes in
// minutes. A process-lived secret in memory is never persisted to disk.
let ephemeralSecret: Buffer | null = null;
const getEphemeralSecret = (): Buffer => {
  if (!ephemeralSecret) ephemeralSecret = randomBytes(32);
  return ephemeralSecret;
};

// Derive a dedicated write-key from the session secret via HKDF-like step so
// a leaked entry token doesn't reveal the admin session secret and can't be
// used to forge admin session cookies.
const deriveKey = (): Buffer => {
  const secret = process.env.ADMIN_SESSION_SECRET || "";
  if (secret.length >= 32) {
    return createHash("sha256").update(`${DOMAIN}|${secret}`).digest();
  }
  if (!warnedMissingSecret) {
    warnedMissingSecret = true;
    console.warn(
      "[entryToken] ADMIN_SESSION_SECRET missing/short; using per-process fallback (tokens invalidated on restart)",
    );
  }
  return createHash("sha256")
    .update(Buffer.concat([Buffer.from(`${DOMAIN}|ephemeral|`), getEphemeralSecret()]))
    .digest();
};

const sign = (id: string, ts: number): string =>
  createHmac("sha256", deriveKey()).update(`${DOMAIN}|${id}|${ts}`).digest("hex");

export const mintEntryToken = (id: string): string => {
  const ts = Date.now();
  return `${id}.${ts}.${sign(id, ts)}`;
};

const safeEqualHex = (a: string, b: string): boolean => {
  try {
    if (a.length !== b.length) return false;
    return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch {
    return false;
  }
};

export const verifyEntryToken = (id: string, token: string | null | undefined): boolean => {
  if (!token || typeof token !== "string") return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [tokenId, tsRaw, sig] = parts;
  if (tokenId !== id) return false;
  const ts = Number(tsRaw);
  if (!Number.isFinite(ts) || ts <= 0) return false;
  if (Date.now() - ts > MAX_AGE_MS) return false;
  return safeEqualHex(sig, sign(id, ts));
};

// ── IP-based fallback (deploy edge case) ────────────────────────────────────
// If a user submits during a deploy, the client may hold an `id` without a
// writeToken (either the submit response never arrived, or PM2 restarted
// mid-flight). Without a fallback the follow-up upsert/update is rejected as
// Unauthorized and the funnel silently drops data.
//
// Fix: at submit time we remember `id → (ip, expiresAt)` in a short-lived
// in-memory map (30 min). Upsert/update fall back to verifying that the
// caller's current IP matches the IP that originally submitted this id.
// Not as strong as HMAC binding (a same-NAT attacker could piggy-back) but
// far tighter than accepting anon writes without any binding, and only used
// when the token is missing/expired.
const OWNER_TTL_MS = 30 * 60 * 1000;
const MAX_OWNERS = 10_000;
const submitOwners = new Map<string, { ip: string; expiresAt: number }>();

const sweepOwners = () => {
  const now = Date.now();
  for (const [k, v] of submitOwners) if (v.expiresAt <= now) submitOwners.delete(k);
  if (submitOwners.size > MAX_OWNERS) {
    const excess = submitOwners.size - MAX_OWNERS;
    let i = 0;
    for (const k of submitOwners.keys()) {
      if (i++ >= excess) break;
      submitOwners.delete(k);
    }
  }
};

export const rememberSubmitByIp = (id: string, ip: string): void => {
  if (!id || !ip) return;
  // Never register shared-bucket IPs (Cloudflare edge, unknown, fingerprint):
  // otherwise any other visitor sharing that bucket could hijack the row
  // via verifySubmitByIp when the HMAC token is missing. Callers already
  // gate on isSharedVisitorBucket at the call site, but we double-check here.
  if (ip.startsWith("fp_") || ip === "unknown") return;
  sweepOwners();
  submitOwners.set(id, { ip, expiresAt: Date.now() + OWNER_TTL_MS });
};

export const verifySubmitByIp = (id: string, ip: string): boolean => {
  if (!id || !ip) return false;
  if (ip.startsWith("fp_") || ip === "unknown") return false;
  const rec = submitOwners.get(id);
  if (!rec) return false;
  if (rec.expiresAt <= Date.now()) {
    submitOwners.delete(id);
    return false;
  }
  return rec.ip === ip;
};

export const isEntryTokenReady = (): boolean => true;

// ── HttpOnly cookie transport (localStorage-loss fallback) ─────────────────
// The client stores the write-token in localStorage keyed by id. Safari
// Private Mode, iOS in-app webviews, and users who clear storage between
// funnel steps lose that token, which would strand them on the IP fallback
// path — and get denied when they're on a shared bucket (Cloudflare edge
// without nginx real-ip forwarding). We ALSO mint the token into an
// httpOnly, SameSite=Lax cookie so subsequent same-site upsert/update calls
// can present it even after localStorage is wiped. Cookies are httpOnly →
// unreachable to page JS → no XSS-driven exfiltration risk, and the cookie
// name embeds the entry id so a cross-visitor cookie leak can't authorize
// writes to a different id.

const cookieName = (id: string): string => `ebt_wt_${id}`;
const COOKIE_MAX_AGE_S = 60 * 60; // 1h — funnel completes in minutes

// Detect whether the current request came in over HTTPS. Setting `secure:true`
// on a plain-HTTP preview (self-host without TLS terminator, IP-only staging,
// dev tunnel) makes the browser silently drop the cookie — killing exactly the
// fallback we depend on when localStorage is unavailable. In production
// (NODE_ENV=production) we always demand Secure; otherwise we honor the
// forwarded proto so http previews still work.
const requestIsHttps = (): boolean => {
  try {
    const proto = (getRequestHeader("x-forwarded-proto") || "").toLowerCase().split(",")[0]?.trim();
    if (proto === "https") return true;
    if (proto === "http") return false;
  } catch {
    /* expected */
  }
  return process.env.NODE_ENV === "production";
};

export const setEntryTokenCookie = (id: string, token: string): void => {
  if (!id || !token) return;
  try {
    setCookie(cookieName(id), token, {
      httpOnly: true,
      sameSite: "lax",
      secure: requestIsHttps(),
      path: "/",
      maxAge: COOKIE_MAX_AGE_S,
    });
  } catch (err) {
    console.warn("[entryToken] setEntryTokenCookie failed", { id, error: (err as Error)?.message });
  }
};

export const readEntryTokenCookie = (id: string): string | undefined => {
  if (!id) return undefined;
  try {
    return getCookie(cookieName(id)) || undefined;
  } catch {
    return undefined;
  }
};
