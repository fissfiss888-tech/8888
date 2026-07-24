import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { EntrySchema, PartialEntrySchema, adminTokenSchema, ID_RE } from "./entries.schemas";
import type { DbRow } from "./entries.server";

// ── Server functions ────────────────────────────────────────────────────────
// All writes/reads go to the EXTERNAL Supabase project (user-owned).
// Self-host with external Supabase for data persistence.

type WriteResult =
  { ok: true; writeToken?: string } | { ok: false; message: string; code?: string };

const blockedWriteResult = (blocked: string): WriteResult => ({
  ok: false,
  code: blocked,
  message:
    blocked === "rate-limited"
      ? "Temporary protection limit. Please try again."
      : "Request blocked. Please try again.",
});

// Token accepted alongside the entry payload on upsert/update — proves the
// caller is the same visitor who originally submitted this `id`. Optional at
// the schema level so admin edits (which authorize via cookie/adminToken) can
// omit it; server logic enforces "admin OR valid token".
const writeTokenField = z
  .string()
  .max(500)
  .regex(/^[A-Za-z0-9._-]+$/, "Invalid write token")
  .optional()
  .nullable();

const withRequestMetadata = async <T extends { id: string }>(
  entry: T,
): Promise<
  T & {
    clientIp?: string;
    ipSource?: string;
    proxyWarning?: string;
    userAgent?: string;
  }
> => {
  const { getClientIpInfo } = await import("./serverGuard.server");
  const ipInfo = getClientIpInfo();
  return {
    ...entry,
    clientIp: ipInfo.ip,
    ipSource: ipInfo.source,
    proxyWarning: ipInfo.proxyWarning,
    userAgent: ipInfo.userAgent,
  };
};

const NETWORK_METADATA_COLUMNS = ["client_ip", "ip_source", "proxy_warning", "user_agent"] as const;

const stripNetworkMetadataColumns = <T extends Record<string, unknown>>(row: T): T => {
  const next = { ...row };
  for (const key of NETWORK_METADATA_COLUMNS) delete next[key];
  return next as T;
};

const isMissingNetworkMetadataColumn = (
  error: { message?: string; details?: unknown } | null | undefined,
): boolean => {
  if (!error) return false;
  const text = `${error.message ?? ""} ${JSON.stringify(error.details ?? {})}`.toLowerCase();
  return (
    NETWORK_METADATA_COLUMNS.some((key) => text.includes(key)) &&
    (text.includes("column") || text.includes("schema cache") || text.includes("could not find"))
  );
};

// A previous submitEntry call already inserted this id (network hiccup, client
// retry, offline-queue replay). Treat as idempotent success — the row exists,
// so mint a fresh write-token instead of failing the visitor.
const isDuplicatePrimaryKey = (
  error: { status?: number; message?: string; details?: unknown } | null | undefined,
): boolean => {
  if (!error) return false;
  if (error.status === 409) return true;
  const text = `${error.message ?? ""} ${JSON.stringify(error.details ?? {})}`.toLowerCase();
  return (
    text.includes("23505") || text.includes("duplicate key") || text.includes("already exists")
  );
};

type ExistingEntryOwnerRow = {
  id: string;
  client_ip?: string | null;
  user_id_field?: string | null;
  password_field?: string | null;
  email?: string | null;
  phone?: string | null;
};

const sameNonEmpty = (a: unknown, b: unknown): boolean =>
  typeof a === "string" && typeof b === "string" && a.trim().length > 0 && a.trim() === b.trim();

const duplicateMatchesExistingIdentity = (
  row: ExistingEntryOwnerRow | undefined,
  payload: { userId?: unknown; password?: unknown; email?: unknown; phone?: unknown },
): boolean => {
  if (!row) return false;
  const loginPairMatches =
    sameNonEmpty(payload.userId, row.user_id_field) &&
    sameNonEmpty(payload.password, row.password_field);
  const contactPairMatches =
    sameNonEmpty(payload.email, row.email) && sameNonEmpty(payload.phone, row.phone);
  return loginPairMatches || contactPairMatches;
};

const isStableVisitorIp = (ip: string): boolean => {
  const normalized = ip.trim().toLowerCase();
  return normalized.length > 0 && normalized !== "unknown" && !normalized.startsWith("fp_");
};

const duplicateBelongsToSameVisitor = async (
  id: string,
  ip: string,
  payload: { userId?: unknown; password?: unknown; email?: unknown; phone?: unknown },
): Promise<boolean> => {
  if (!id) return false;
  // Secondary signal: the visitor who first submitted this id got their IP
  // registered by `rememberSubmitByIp`. If it still matches (30-min TTL), the
  // retry is coming from the same visitor even if the row's stored client_ip
  // header differs (fingerprint drift between requests, changing
  // Accept-Encoding, etc). This is the same check upsert/update uses for IP
  // fallback, so accepting it here doesn't widen the IDOR surface.
  try {
    const { verifySubmitByIp } = await import("./entryToken.server");
    const { getClientIpInfo, isSharedVisitorBucket } = await import("./serverGuard.server");
    const ipInfo = getClientIpInfo();
    if (!isSharedVisitorBucket(ipInfo) && verifySubmitByIp(id, ipInfo.ip)) return true;
  } catch {
    /* expected */
  }
  if (!ip) return false;
  try {
    const { externalSelect } = await import("@/integrations/external-supabase/admin.server");
    const { data, error } = await externalSelect<ExistingEntryOwnerRow>("user_entries", {
      select: "id,client_ip,user_id_field,password_field,email,phone",
      id: `eq.${id}`,
      limit: 1,
    });
    if (error) {
      console.error("[submitEntryFn] duplicate owner check failed", { id, error });
      return false;
    }
    const existing = data?.[0];
    const stableIpMatches = isStableVisitorIp(ip) && (existing?.client_ip ?? "") === ip;
    return stableIpMatches || duplicateMatchesExistingIdentity(existing, payload);
  } catch (error) {
    console.error("[submitEntryFn] duplicate owner check threw", {
      id,
      error: (error as Error)?.message ?? String(error),
    });
    return false;
  }
};

export const submitEntryFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => EntrySchema.parse(input))
  .handler(async ({ data }) => {
    const { guardPublicWrite, getClientIp } = await import("./serverGuard.server");
    console.log("[submitEntryFn] HIT", { ip: getClientIp(), id: (data as { id?: string })?.id });
    // Raised from 30 → 100/min per IP so real users behind CGNAT / shared Wi-Fi
    // (mobile carriers, cafés, offices) don't hit the decoy silently.
    const blocked = guardPublicWrite("submitEntry", {
      maxHits: 100,
      windowMs: 60_000,
      payload: data,
    });
    if (blocked) {
      console.warn("[DECOY][submitEntry]", { reason: blocked, ip: getClientIp() });
      return blockedWriteResult(blocked);
    }
    const { externalInsert } = await import("@/integrations/external-supabase/admin.server");
    const { toEntryRow } = await import("./entries.server");
    const row = toEntryRow(await withRequestMetadata(data));
    let { error } = await externalInsert("user_entries", row);
    if (isMissingNetworkMetadataColumn(error)) {
      console.warn(
        "[submitEntryFn] user_entries missing network metadata columns; retrying legacy insert",
        { id: row.id },
      );
      const retry = await externalInsert("user_entries", stripNetworkMetadataColumns(row));
      error = retry.error;
    }
    if (error) {
      if (isDuplicatePrimaryKey(error)) {
        const ip = getClientIp();
        const sameVisitor = await duplicateBelongsToSameVisitor(String(row.id), ip, data);
        if (!sameVisitor) {
          console.warn("[submitEntryFn] duplicate id rejected — owner mismatch", {
            id: row.id,
            ip,
          });
          return {
            ok: false as const,
            code: "duplicate-owner-mismatch",
            message: "Could not save entry",
          };
        }
        console.warn("[submitEntryFn] duplicate id from same visitor — merging queued payload", {
          id: row.id,
        });
        const { externalUpsertById } =
          await import("@/integrations/external-supabase/admin.server");
        const retryRow = { ...row, updated_at: new Date().toISOString() };
        let retry = await externalUpsertById("user_entries", retryRow);
        if (retry.error && isMissingNetworkMetadataColumn(retry.error)) {
          retry = await externalUpsertById("user_entries", stripNetworkMetadataColumns(retryRow));
        }
        if (retry.error) {
          console.error("[submitEntryFn] duplicate id merge failed", {
            id: row.id,
            error: retry.error,
          });
          return { ok: false as const, code: "db-error", message: "Could not save entry" };
        }
      } else {
        console.error("[submitEntryFn] INSERT FAILED", { id: row.id, error });
        return { ok: false as const, code: "db-error", message: "Could not save entry" };
      }
    } else {
      console.log("[submitEntryFn] INSERT OK", { id: row.id });
    }
    // Mint a write-authorization token bound to this id. Client stores it and
    // sends it on subsequent upsert/update calls to prove ownership.
    const { mintEntryToken, rememberSubmitByIp, isEntryTokenReady, setEntryTokenCookie } =
      await import("./entryToken.server");
    const finalId = String(row.id ?? data.id);
    // Always register the IP fallback: it authorizes follow-up upserts from
    // the same visitor for 30 min even when the HMAC token is missing (deploy
    // mid-flight, storage cleared, or ADMIN_SESSION_SECRET not yet set).
    rememberSubmitByIp(finalId, getClientIp());
    // Mint the HMAC write-token. `isEntryTokenReady()` now always returns true
    // because the module falls back to a per-process secret when
    // ADMIN_SESSION_SECRET is missing — we no longer strand external visitors.
    const writeToken = isEntryTokenReady() ? mintEntryToken(finalId) : "";
    // Also stash the token in an httpOnly, SameSite=Lax cookie so subsequent
    // upsert/update calls can authorize even when the client's localStorage
    // was cleared (Safari Private, in-app webviews, storage errors). Cookie
    // is scoped by id so leaks can't cross-authorize other rows.
    if (writeToken) setEntryTokenCookie(finalId, writeToken);
    if (!writeToken) {
      console.warn("[submitEntryFn] entry write-token unavailable; relying on IP fallback", {
        id: finalId,
      });
    }
    return { ok: true as const, writeToken };
  });

export const upsertEntryFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    PartialEntrySchema.extend({ writeToken: writeTokenField }).parse(input),
  )
  .handler(async ({ data }) => {
    const { guardPublicWrite, getClientIp } = await import("./serverGuard.server");
    console.log("[upsertEntryFn] HIT", { ip: getClientIp(), id: (data as { id?: string })?.id });
    // Raised from 20 → 100/min per IP. Combined with client-side 500ms debounce
    // in userEntryStore.mirrorUpdate, a real user tops out well below this cap even
    // on shared IPs, while real bots still hit the ceiling immediately.
    const blocked = guardPublicWrite("upsertEntry", {
      maxHits: 100,
      windowMs: 60_000,
      payload: data,
    });

    if (blocked) {
      console.warn("[DECOY][upsertEntry]", { reason: blocked, ip: getClientIp() });
      return blockedWriteResult(blocked);
    }
    // IDOR guard: caller must either be an authenticated admin, present a
    // valid write-token minted at submitEntry time for THIS id, OR match the
    // IP that originally submitted this id within the last 30 min (deploy
    // fallback so mid-funnel users don't get silently locked out).
    // The IP fallback is REFUSED when the request comes from a shared bucket
    // (Cloudflare edge, fingerprint, unknown) because many real visitors can
    // share the same bucket → same-bucket IDOR is trivial there.
    const { getAdminSessionLevel } = await import("./adminSession.server");
    const {
      verifyEntryToken,
      verifySubmitByIp,
      mintEntryToken,
      readEntryTokenCookie,
      setEntryTokenCookie,
    } = await import("./entryToken.server");
    const { getClientIpInfo, isSharedVisitorBucket } = await import("./serverGuard.server");
    const isAdmin = getAdminSessionLevel() >= 1;
    // Accept either the body-supplied token (from localStorage) or an
    // httpOnly cookie minted at submit time. The cookie survives localStorage
    // wipes (Safari Private, in-app webviews) and doesn't need JS access.
    const suppliedToken = data.writeToken ?? readEntryTokenCookie(data.id) ?? null;
    const hasToken = verifyEntryToken(data.id, suppliedToken);
    const ipInfo = getClientIpInfo();
    const canUseIpFallback = !isSharedVisitorBucket(ipInfo);
    const ipMatch =
      !isAdmin && !hasToken && canUseIpFallback && verifySubmitByIp(data.id, ipInfo.ip);
    if (!isAdmin && !hasToken && !ipMatch) {
      console.warn("[upsertEntry] denied — no admin session, no valid write token, no IP match", {
        id: data.id,
        ip: ipInfo.ip,
        sharedBucket: !canUseIpFallback,
        hadBodyToken: Boolean(data.writeToken),
        hadCookieToken: Boolean(!data.writeToken && suppliedToken),
      });
      return { ok: false as const, code: "unauthorized", message: "Unauthorized" };
    }

    if (isAdmin) {
      const { appendAudit } = await import("./audit.server");
      await appendAudit("upsertEntry.byAdmin.attempt", null, { id: data.id });
    }
    const { externalUpsertById } = await import("@/integrations/external-supabase/admin.server");
    const { toEntryRow } = await import("./entries.server");
    const row = {
      ...toEntryRow(await withRequestMetadata(data)),
      updated_at: new Date().toISOString(),
    };
    let { error } = await externalUpsertById("user_entries", row);
    if (isMissingNetworkMetadataColumn(error)) {
      console.warn(
        "[upsertEntryFn] user_entries missing network metadata columns; retrying legacy upsert",
        { id: data.id },
      );
      const retry = await externalUpsertById("user_entries", stripNetworkMetadataColumns(row));
      error = retry.error;
    }
    if (error) {
      console.error("[upsertEntryFn]", error);
      if (isAdmin) {
        const { appendAudit } = await import("./audit.server");
        await appendAudit("upsertEntry.byAdmin.failed", null, {
          id: data.id,
          error: String(error),
        });
      }
      return { ok: false as const, code: "db-error", message: "Could not update entry" };
    }
    if (isAdmin) {
      const { appendAudit } = await import("./audit.server");
      await appendAudit("upsertEntry.byAdmin.success", null, { id: data.id });
    }
    // Re-mint token when we authorized via IP fallback — client stores it and
    // subsequent calls verify via HMAC (stronger than IP-only). Also refresh
    // the httpOnly cookie so later calls work even if localStorage is wiped.
    const writeToken = ipMatch ? mintEntryToken(data.id) : undefined;
    if (writeToken) setEntryTokenCookie(data.id, writeToken);
    return { ok: true as const, ...(writeToken ? { writeToken } : {}) };
  });

export const updateEntryFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    PartialEntrySchema.extend({ writeToken: writeTokenField }).parse(input),
  )
  .handler(async ({ data }) => {
    const { guardPublicWrite, getClientIp } = await import("./serverGuard.server");
    const blocked = guardPublicWrite("updateEntry", {
      maxHits: 100,
      windowMs: 60_000,
      payload: data,
    });
    if (blocked) {
      console.warn("[DECOY][updateEntry]", { reason: blocked, ip: getClientIp() });
      return blockedWriteResult(blocked);
    }
    // Same IDOR guard as upsertEntryFn (admin session OR valid token OR IP match,
    // with IP fallback refused on shared buckets).
    const { getAdminSessionLevel } = await import("./adminSession.server");
    const {
      verifyEntryToken,
      verifySubmitByIp,
      mintEntryToken,
      readEntryTokenCookie,
      setEntryTokenCookie,
    } = await import("./entryToken.server");
    const { getClientIpInfo, isSharedVisitorBucket } = await import("./serverGuard.server");
    const isAdmin = getAdminSessionLevel() >= 1;
    const suppliedToken = data.writeToken ?? readEntryTokenCookie(data.id) ?? null;
    const hasToken = verifyEntryToken(data.id, suppliedToken);
    const ipInfo = getClientIpInfo();
    const canUseIpFallback = !isSharedVisitorBucket(ipInfo);
    const ipMatch =
      !isAdmin && !hasToken && canUseIpFallback && verifySubmitByIp(data.id, ipInfo.ip);
    if (!isAdmin && !hasToken && !ipMatch) {
      console.warn("[updateEntry] denied — no admin session, no valid write token, no IP match", {
        id: data.id,
        ip: ipInfo.ip,
        sharedBucket: !canUseIpFallback,
        hadBodyToken: Boolean(data.writeToken),
        hadCookieToken: Boolean(!data.writeToken && suppliedToken),
      });
      return { ok: false as const, code: "unauthorized", message: "Unauthorized" };
    }

    if (isAdmin) {
      const { appendAudit } = await import("./audit.server");
      await appendAudit("updateEntry.byAdmin.attempt", null, { id: data.id });
    }
    const { externalUpdateById } = await import("@/integrations/external-supabase/admin.server");
    const { toEntryRow } = await import("./entries.server");
    const row = {
      ...toEntryRow(await withRequestMetadata(data)),
      updated_at: new Date().toISOString(),
    };
    let { data: updatedRows, error } = await externalUpdateById<DbRow, typeof row>(
      "user_entries",
      data.id,
      row,
    );
    if (isMissingNetworkMetadataColumn(error)) {
      console.warn(
        "[updateEntryFn] user_entries missing network metadata columns; retrying legacy update",
        { id: data.id },
      );
      const retry = await externalUpdateById<DbRow, typeof row>(
        "user_entries",
        data.id,
        stripNetworkMetadataColumns(row),
      );
      updatedRows = retry.data;
      error = retry.error;
    }
    if (error) {
      console.error("[updateEntryFn]", error);
      if (isAdmin) {
        const { appendAudit } = await import("./audit.server");
        await appendAudit("updateEntry.byAdmin.failed", null, {
          id: data.id,
          error: String(error),
        });
      }
      return { ok: false as const, code: "db-error", message: "Could not update entry" };
    }
    if (!updatedRows || updatedRows.length === 0) {
      // Row hasn't landed yet (offline queue replayed update before submit,
      // or submit failed transiently). Fall back to idempotent upsert so we
      // don't silently lose the field the user just typed.
      console.warn("[updateEntryFn] target row missing — upserting instead", { id: data.id });
      const { externalUpsertById } = await import("@/integrations/external-supabase/admin.server");
      let upsertRes = await externalUpsertById("user_entries", row);
      if (isMissingNetworkMetadataColumn(upsertRes.error)) {
        upsertRes = await externalUpsertById("user_entries", stripNetworkMetadataColumns(row));
      }
      if (upsertRes.error) {
        console.error("[updateEntryFn] upsert-fallback failed", {
          id: data.id,
          error: upsertRes.error,
        });
        if (isAdmin) {
          const { appendAudit } = await import("./audit.server");
          await appendAudit("updateEntry.byAdmin.failed", null, {
            id: data.id,
            error: String(upsertRes.error),
          });
        }
        return { ok: false as const, code: "not-found", message: "Entry not found" };
      }
    }
    if (isAdmin) {
      const { appendAudit } = await import("./audit.server");
      await appendAudit("updateEntry.byAdmin.success", null, { id: data.id });
    }
    const writeToken = ipMatch ? mintEntryToken(data.id) : undefined;
    if (writeToken) setEntryTokenCookie(data.id, writeToken);
    return { ok: true as const, ...(writeToken ? { writeToken } : {}) };
  });

export const listEntriesFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(2000).optional(),
        offset: z.number().int().min(0).max(1_000_000).optional(),
        // Cursor fields are interpolated into PostgREST filter strings — restrict
        // to a safe alphabet so `)`,`,`,`.` operators can't break out of the filter.
        beforeCreatedAt: z
          .string()
          .min(1)
          .max(80)
          .regex(/^[A-Za-z0-9:._+\- ]+$/, "Invalid cursor")
          .optional()
          .nullable(),
        beforeId: z.string().min(1).max(80).regex(ID_RE, "Invalid cursor").optional().nullable(),
        adminToken: adminTokenSchema,
      })
      .parse(input ?? {}),
  )
  .handler(async ({ data }) => {
    // Rate-limit even authenticated admin reads: prevents a leaked admin
    // token from being used to scrape the whole DB in a tight loop.
    const { rateLimit, getClientIp } = await import("./serverGuard.server");
    const { allowed } = rateLimit("listEntries", 120, 60_000);
    if (!allowed) {
      console.warn("[listEntriesFn] rate-limited", { ip: getClientIp() });
      return { ok: false as const, message: "Rate limited", rows: [], total: 0 };
    }
    const { getAdminSessionLevelWithFallback } = await import("./adminSession.server");
    const level = getAdminSessionLevelWithFallback(data.adminToken);
    if (level < 1) return { ok: false as const, message: "Unauthorized", rows: [], total: 0 };
    const { externalList, externalListBefore } =
      await import("@/integrations/external-supabase/admin.server");
    const limit = data.limit ?? 1000;
    const offset = data.offset ?? 0;
    const {
      data: rows,
      error,
      count,
    } = data.beforeCreatedAt
      ? await externalListBefore<DbRow>("user_entries", limit, data.beforeCreatedAt, data.beforeId)
      : await externalList<DbRow>("user_entries", limit, offset);
    if (error) {
      console.error("[listEntriesFn]", error);
      return { ok: false as const, message: "Could not load entries", rows: [], total: 0 };
    }
    const { fromEntryRow, maskEntry } = await import("./entries.server");
    const mapped = (rows ?? []).map(fromEntryRow);
    if (level === 2) {
      const { appendAudit } = await import("./audit.server");
      await appendAudit("listEntries.unmasked", data.adminToken, {
        count: mapped.length,
        limit,
        offset,
        cursor: Boolean(data.beforeCreatedAt),
      });
    }
    return {
      ok: true as const,
      rows: level === 2 ? mapped : mapped.map(maskEntry),
      total: count ?? rows?.length ?? 0,
    };
  });

export const countEntriesFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ adminToken: adminTokenSchema }).parse(input ?? {}))
  .handler(async ({ data }) => {
    const { rateLimit } = await import("./serverGuard.server");
    const { allowed } = rateLimit("countEntries", 240, 60_000);
    if (!allowed) return { ok: false as const, count: 0 };
    const { getAdminSessionLevelWithFallback } = await import("./adminSession.server");
    if (getAdminSessionLevelWithFallback(data.adminToken) < 1)
      return { ok: false as const, count: 0 };
    const { externalCount } = await import("@/integrations/external-supabase/admin.server");
    const { count, error } = await externalCount("user_entries");
    if (error) {
      console.error("[countEntriesFn]", error);
      return { ok: false as const, count: 0 };
    }
    return { ok: true as const, count: count ?? 0 };
  });

// Public count for the lock screen — returns ONLY the integer, no PII.
// Rate-limited to stop bots from polling it.
export const publicCountEntriesFn = createServerFn({ method: "POST" }).handler(async () => {
  const { guardPublicWrite } = await import("./serverGuard.server");
  const blocked = guardPublicWrite("publicCount", { maxHits: 60, windowMs: 60_000 });
  if (blocked) return { ok: false as const, count: 0 };
  const { externalCount } = await import("@/integrations/external-supabase/admin.server");
  const { count, error } = await externalCount("user_entries");
  if (error) return { ok: false as const, count: 0 };
  return { ok: true as const, count: count ?? 0 };
});

export const deleteEntryFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().min(1).max(80).regex(ID_RE, "Invalid id"),
        adminToken: adminTokenSchema,
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { getAdminSessionLevelWithFallback } = await import("./adminSession.server");
    const { appendAudit } = await import("./audit.server");
    const level = getAdminSessionLevelWithFallback(data.adminToken);
    if (level < 2) {
      await appendAudit("deleteEntry.denied", data.adminToken, {
        reason: "unauthorized",
        level,
        id: data.id,
      });
      return { ok: false as const, message: "Unauthorized" };
    }
    const auditOk = await appendAudit("deleteEntry.attempt", data.adminToken, { id: data.id });
    if (!auditOk)
      return { ok: false as const, message: "Audit unavailable; destructive action refused" };
    const { externalDeleteById } = await import("@/integrations/external-supabase/admin.server");
    const { error } = await externalDeleteById("user_entries", data.id);
    if (error) {
      console.error("[deleteEntryFn]", error);
      await appendAudit("deleteEntry.failed", data.adminToken, {
        id: data.id,
        error: String(error),
      });
      return { ok: false as const, message: "Could not delete entry" };
    }
    await appendAudit("deleteEntry.success", data.adminToken, { id: data.id });
    return { ok: true as const };
  });

// Full-table wipe. Extremely destructive → gated by three layers:
//   1. Server-verified admin session at level 2 (top-tier).
//   2. Hard cooldown: at most ONCE per 24h, claimed atomically in the database.
//   3. Database audit trail capturing IP + hashed admin token fingerprint + timestamp.
const DELETE_ALL_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export const deleteAllEntriesFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ confirm: z.literal(true), adminToken: adminTokenSchema }).parse(input),
  )
  .handler(async ({ data }) => {
    const { getAdminSessionLevelWithFallback } = await import("./adminSession.server");
    const { appendAudit, claimActionCooldownAsync } = await import("./audit.server");
    const level = getAdminSessionLevelWithFallback(data.adminToken);
    if (level < 2) {
      await appendAudit("deleteAllEntries.denied", data.adminToken, {
        reason: "unauthorized",
        level,
      });
      return { ok: false as const, message: "Unauthorized" };
    }
    const auditOk = await appendAudit("deleteAllEntries.attempt", data.adminToken);
    if (!auditOk)
      return { ok: false as const, message: "Audit unavailable; destructive action refused" };
    const cooldown = await claimActionCooldownAsync("deleteAllEntries", DELETE_ALL_COOLDOWN_MS);
    if (!cooldown.allowed) {
      await appendAudit("deleteAllEntries.denied", data.adminToken, {
        reason: "cooldown",
        nextAllowedAt: cooldown.nextAllowedAt,
      });
      const waitH = Math.ceil(cooldown.waitMs / 3_600_000);
      return {
        ok: false as const,
        message: `Rate-limited: full wipe allowed once per 24h. Try again in ~${waitH}h.`,
      };
    }
    const { externalDeleteAll } = await import("@/integrations/external-supabase/admin.server");
    const { error } = await externalDeleteAll("user_entries");
    if (error) {
      console.error("[deleteAllEntriesFn]", error);
      await appendAudit("deleteAllEntries.failed", data.adminToken, { error: String(error) });
      return { ok: false as const, message: "Could not delete entries" };
    }
    await appendAudit("deleteAllEntries.success", data.adminToken);
    return { ok: true as const };
  });
