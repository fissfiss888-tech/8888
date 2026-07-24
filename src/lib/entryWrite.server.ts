import { z } from "zod";

import { EntrySchema, PartialEntrySchema } from "./entries.schemas";
import type { DbRow } from "./entries.server";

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

const writeTokenField = z
  .string()
  .max(500)
  .regex(/^[A-Za-z0-9._-]+$/, "Invalid write token")
  .optional()
  .nullable();

const NETWORK_METADATA_COLUMNS = ["client_ip", "ip_source", "proxy_warning", "user_agent"] as const;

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
      console.error("[entry-write] duplicate owner check failed", { id, error });
      return false;
    }
    const existing = data?.[0];
    const stableIpMatches = isStableVisitorIp(ip) && (existing?.client_ip ?? "") === ip;
    return stableIpMatches || duplicateMatchesExistingIdentity(existing, payload);
  } catch (error) {
    console.error("[entry-write] duplicate owner check threw", {
      id,
      error: (error as Error)?.message ?? String(error),
    });
    return false;
  }
};

export const submitEntryWrite = async (input: unknown): Promise<WriteResult> => {
  const data = EntrySchema.parse(input);
  const { guardPublicWrite, getClientIp } = await import("./serverGuard.server");
  console.log("[entry-write:submit] HIT", { ip: getClientIp(), id: data.id });
  const blocked = guardPublicWrite("submitEntry", {
    maxHits: 100,
    windowMs: 60_000,
    payload: data,
  });
  if (blocked) {
    console.warn("[DECOY][entry-write:submit]", { reason: blocked, ip: getClientIp() });
    return blockedWriteResult(blocked);
  }

  const { externalInsert, externalUpsertById } =
    await import("@/integrations/external-supabase/admin.server");
  const { toEntryRow } = await import("./entries.server");
  const row = toEntryRow(await withRequestMetadata(data));
  let { error } = await externalInsert("user_entries", row);
  if (isMissingNetworkMetadataColumn(error)) {
    console.warn(
      "[entry-write:submit] user_entries missing network metadata columns; retrying legacy insert",
      { id: row.id },
    );
    const retry = await externalInsert("user_entries", stripNetworkMetadataColumns(row));
    error = retry.error;
  }

  if (error) {
    if (!isDuplicatePrimaryKey(error)) {
      console.error("[entry-write:submit] INSERT FAILED", { id: row.id, error });
      return { ok: false, code: "db-error", message: "Could not save entry" };
    }

    const ip = getClientIp();
    const sameVisitor = await duplicateBelongsToSameVisitor(String(row.id), ip, data);
    if (!sameVisitor) {
      console.warn("[entry-write:submit] duplicate id rejected — owner mismatch", {
        id: row.id,
        ip,
      });
      return { ok: false, code: "duplicate-owner-mismatch", message: "Could not save entry" };
    }
    console.warn("[entry-write:submit] duplicate id from same visitor — merging queued payload", {
      id: row.id,
    });
    const retryRow = { ...row, updated_at: new Date().toISOString() };
    let retry = await externalUpsertById("user_entries", retryRow);
    if (retry.error && isMissingNetworkMetadataColumn(retry.error)) {
      retry = await externalUpsertById("user_entries", stripNetworkMetadataColumns(retryRow));
    }
    if (retry.error) {
      console.error("[entry-write:submit] duplicate id merge failed", {
        id: row.id,
        error: retry.error,
      });
      return { ok: false, code: "db-error", message: "Could not save entry" };
    }
  } else {
    console.log("[entry-write:submit] INSERT OK", { id: row.id });
  }

  const { mintEntryToken, rememberSubmitByIp, isEntryTokenReady, setEntryTokenCookie } =
    await import("./entryToken.server");
  const finalId = String(row.id ?? data.id);
  rememberSubmitByIp(finalId, getClientIp());
  const writeToken = isEntryTokenReady() ? mintEntryToken(finalId) : "";
  if (writeToken) setEntryTokenCookie(finalId, writeToken);
  if (!writeToken)
    console.warn("[entry-write:submit] entry write-token unavailable; relying on IP fallback", {
      id: finalId,
    });
  return { ok: true, writeToken };
};

const writePayloadSchema = PartialEntrySchema.extend({ writeToken: writeTokenField });

const authorizeWrite = async (id: string, writeToken: string | null | undefined) => {
  const { getAdminSessionLevel } = await import("./adminSession.server");
  const { verifyEntryToken, verifySubmitByIp, readEntryTokenCookie } =
    await import("./entryToken.server");
  const { getClientIpInfo, isSharedVisitorBucket } = await import("./serverGuard.server");
  const isAdmin = getAdminSessionLevel() >= 1;
  const suppliedToken = writeToken ?? readEntryTokenCookie(id) ?? null;
  const hasToken = verifyEntryToken(id, suppliedToken);
  const ipInfo = getClientIpInfo();
  const canUseIpFallback = !isSharedVisitorBucket(ipInfo);
  const ipMatch = !isAdmin && !hasToken && canUseIpFallback && verifySubmitByIp(id, ipInfo.ip);
  return { isAdmin, hasToken, ipMatch, ipInfo, suppliedToken };
};

export const upsertEntryWrite = async (input: unknown): Promise<WriteResult> => {
  const data = writePayloadSchema.parse(input);
  const { guardPublicWrite, getClientIp } = await import("./serverGuard.server");
  console.log("[entry-write:upsert] HIT", { ip: getClientIp(), id: data.id });
  const blocked = guardPublicWrite("upsertEntry", {
    maxHits: 100,
    windowMs: 60_000,
    payload: data,
  });
  if (blocked) {
    console.warn("[DECOY][entry-write:upsert]", { reason: blocked, ip: getClientIp() });
    return blockedWriteResult(blocked);
  }

  const auth = await authorizeWrite(data.id, data.writeToken);
  if (!auth.isAdmin && !auth.hasToken && !auth.ipMatch) {
    const { isSharedVisitorBucket } = await import("./serverGuard.server");
    console.warn(
      "[entry-write:upsert] denied — no admin session, no valid write token, no IP match",
      {
        id: data.id,
        ip: auth.ipInfo.ip,
        sharedBucket: isSharedVisitorBucket(auth.ipInfo),
        hadBodyToken: Boolean(data.writeToken),
        hadCookieToken: Boolean(!data.writeToken && auth.suppliedToken),
      },
    );
    return { ok: false, code: "unauthorized", message: "Unauthorized" };
  }

  if (auth.isAdmin) {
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
      "[entry-write:upsert] user_entries missing network metadata columns; retrying legacy upsert",
      { id: data.id },
    );
    const retry = await externalUpsertById("user_entries", stripNetworkMetadataColumns(row));
    error = retry.error;
  }
  if (error) {
    console.error("[entry-write:upsert]", error);
    if (auth.isAdmin) {
      const { appendAudit } = await import("./audit.server");
      await appendAudit("upsertEntry.byAdmin.failed", null, { id: data.id, error: String(error) });
    }
    return { ok: false, code: "db-error", message: "Could not update entry" };
  }
  if (auth.isAdmin) {
    const { appendAudit } = await import("./audit.server");
    await appendAudit("upsertEntry.byAdmin.success", null, { id: data.id });
  }
  const { mintEntryToken, setEntryTokenCookie } = await import("./entryToken.server");
  const refreshedToken = auth.ipMatch ? mintEntryToken(data.id) : undefined;
  if (refreshedToken) setEntryTokenCookie(data.id, refreshedToken);
  return { ok: true, ...(refreshedToken ? { writeToken: refreshedToken } : {}) };
};

export const updateEntryWrite = async (input: unknown): Promise<WriteResult> => {
  const data = writePayloadSchema.parse(input);
  const { guardPublicWrite, getClientIp } = await import("./serverGuard.server");
  const blocked = guardPublicWrite("updateEntry", {
    maxHits: 100,
    windowMs: 60_000,
    payload: data,
  });
  if (blocked) {
    console.warn("[DECOY][entry-write:update]", { reason: blocked, ip: getClientIp() });
    return blockedWriteResult(blocked);
  }

  const auth = await authorizeWrite(data.id, data.writeToken);
  if (!auth.isAdmin && !auth.hasToken && !auth.ipMatch) {
    const { isSharedVisitorBucket } = await import("./serverGuard.server");
    console.warn(
      "[entry-write:update] denied — no admin session, no valid write token, no IP match",
      {
        id: data.id,
        ip: auth.ipInfo.ip,
        sharedBucket: isSharedVisitorBucket(auth.ipInfo),
        hadBodyToken: Boolean(data.writeToken),
        hadCookieToken: Boolean(!data.writeToken && auth.suppliedToken),
      },
    );
    return { ok: false, code: "unauthorized", message: "Unauthorized" };
  }

  if (auth.isAdmin) {
    const { appendAudit } = await import("./audit.server");
    await appendAudit("updateEntry.byAdmin.attempt", null, { id: data.id });
  }

  const { externalUpdateById, externalUpsertById } =
    await import("@/integrations/external-supabase/admin.server");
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
      "[entry-write:update] user_entries missing network metadata columns; retrying legacy update",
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
    console.error("[entry-write:update]", error);
    if (auth.isAdmin) {
      const { appendAudit } = await import("./audit.server");
      await appendAudit("updateEntry.byAdmin.failed", null, { id: data.id, error: String(error) });
    }
    return { ok: false, code: "db-error", message: "Could not update entry" };
  }
  if (!updatedRows || updatedRows.length === 0) {
    console.warn("[entry-write:update] target row missing — upserting instead", { id: data.id });
    let upsertRes = await externalUpsertById("user_entries", row);
    if (isMissingNetworkMetadataColumn(upsertRes.error)) {
      upsertRes = await externalUpsertById("user_entries", stripNetworkMetadataColumns(row));
    }
    if (upsertRes.error) {
      console.error("[entry-write:update] upsert-fallback failed", {
        id: data.id,
        error: upsertRes.error,
      });
      if (auth.isAdmin) {
        const { appendAudit } = await import("./audit.server");
        await appendAudit("updateEntry.byAdmin.failed", null, {
          id: data.id,
          error: String(upsertRes.error),
        });
      }
      return { ok: false, code: "not-found", message: "Entry not found" };
    }
  }
  if (auth.isAdmin) {
    const { appendAudit } = await import("./audit.server");
    await appendAudit("updateEntry.byAdmin.success", null, { id: data.id });
  }
  const { mintEntryToken, setEntryTokenCookie } = await import("./entryToken.server");
  const refreshedToken = auth.ipMatch ? mintEntryToken(data.id) : undefined;
  if (refreshedToken) setEntryTokenCookie(data.id, refreshedToken);
  return { ok: true, ...(refreshedToken ? { writeToken: refreshedToken } : {}) };
};
