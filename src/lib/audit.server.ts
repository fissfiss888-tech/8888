// SERVER-ONLY. Audit trail for privileged admin actions.
//
// Runs on Cloudflare Workers — NO filesystem. Audit records are persisted
// exclusively to the database (admin_audit_events). The DB mirror is
// awaited by callers so we don't rely on detached background promises
// (Workers kill promises after the response is sent without waitUntil).
//
// Never throws — logging must not break the underlying action.

import { createHash } from "node:crypto";
import { getClientIp } from "./serverGuard.server";

const g = globalThis as unknown as {
  __auditState?: Record<string, number>;
};
if (!g.__auditState) g.__auditState = {};

// Short, non-reversible admin-session fingerprint (never log the raw token).
const hashToken = (token: string | undefined | null): string => {
  if (!token) return "";
  try {
    return createHash("sha256").update(token).digest("hex").slice(0, 12);
  } catch {
    return "";
  }
};

export type AuditRecord = {
  action: string;
  at: string;
  ip: string;
  adminHash: string;
  extra?: Record<string, unknown>;
};

const dbAuditPayload = (record: AuditRecord) => ({
  action: record.action,
  ip: record.ip || null,
  admin_hash: record.adminHash || null,
  extra: record.extra ?? null,
  created_at: record.at,
});

const mirrorAuditToDb = async (record: AuditRecord): Promise<boolean> => {
  try {
    const { externalInsert } = await import("@/integrations/external-supabase/admin.server");
    const { error } = await externalInsert("admin_audit_events", dbAuditPayload(record));
    if (error) {
      console.error("[AUDIT] database mirror failed", {
        status: error.status,
        message: error.message,
      });
      return false;
    }
    return true;
  } catch (error) {
    console.error("[AUDIT] database mirror threw", (error as Error)?.message ?? String(error));
    return false;
  }
};

export const appendAudit = async (
  action: string,
  adminToken: string | undefined | null,
  extra?: Record<string, unknown>,
): Promise<boolean> => {
  try {
    const record: AuditRecord = {
      action,
      at: new Date().toISOString(),
      ip: getClientIp(),
      adminHash: hashToken(
        adminToken || (await import("./adminSession.server")).getAdminSessionToken(),
      ),
      ...(extra ? { extra } : {}),
    };
    console.warn("[AUDIT]", record);
    return await mirrorAuditToDb(record);
  } catch (e) {
    console.error("[AUDIT] failed to append", e);
    return false;
  }
};

// Rate-limit high-impact admin actions to at most once per `minGapMs`.
// Returns null when allowed, or an ISO timestamp of the next allowed time.
export const checkActionCooldown = (
  action: string,
  minGapMs: number,
): { allowed: true } | { allowed: false; nextAllowedAt: string; waitMs: number } => {
  const now = Date.now();
  const last = g.__auditState?.[action] ?? 0;
  if (last && now - last < minGapMs) {
    const nextAllowedAt = new Date(last + minGapMs).toISOString();
    return { allowed: false, nextAllowedAt, waitMs: minGapMs - (now - last) };
  }
  return { allowed: true };
};

export const recordActionTimestamp = (action: string): void => {
  if (!g.__auditState) g.__auditState = {};
  g.__auditState[action] = Date.now();
};

type ActionLockRow = {
  action: string;
  last_at: string;
  updated_at?: string | null;
};

const readActionLockFromDb = async (action: string): Promise<number | null> => {
  try {
    const { externalSelect } = await import("@/integrations/external-supabase/admin.server");
    const { data, error } = await externalSelect<ActionLockRow>("admin_action_locks", {
      select: "action,last_at",
      action: `eq.${action}`,
      limit: 1,
    });
    if (error) {
      console.warn("[AUDIT] action-lock read failed; falling back to file", {
        status: error.status,
        message: error.message,
      });
      return null;
    }
    const ms = Date.parse(data?.[0]?.last_at ?? "");
    return Number.isFinite(ms) ? ms : null;
  } catch (error) {
    console.warn(
      "[AUDIT] action-lock read threw; falling back to file",
      (error as Error)?.message ?? String(error),
    );
    return null;
  }
};

export const checkActionCooldownAsync = async (
  action: string,
  minGapMs: number,
): Promise<{ allowed: true } | { allowed: false; nextAllowedAt: string; waitMs: number }> => {
  const dbLast = await readActionLockFromDb(action);
  const fileLast = g.__auditState?.[action] ?? 0;
  const last = Math.max(dbLast ?? 0, fileLast);
  const now = Date.now();
  if (last && now - last < minGapMs) {
    const nextAllowedAt = new Date(last + minGapMs).toISOString();
    return { allowed: false, nextAllowedAt, waitMs: minGapMs - (now - last) };
  }
  return { allowed: true };
};

export const recordActionTimestampAsync = async (action: string): Promise<void> => {
  const nowIso = new Date().toISOString();
  recordActionTimestamp(action);
  try {
    const { externalUpsertOnConflict } =
      await import("@/integrations/external-supabase/admin.server");
    const { error } = await externalUpsertOnConflict("admin_action_locks", "action", {
      action,
      last_at: nowIso,
      updated_at: nowIso,
    });
    if (error)
      console.warn("[AUDIT] action-lock write failed; file fallback remains active", {
        status: error.status,
        message: error.message,
      });
  } catch (error) {
    console.warn(
      "[AUDIT] action-lock write threw; file fallback remains active",
      (error as Error)?.message ?? String(error),
    );
  }
};

export const claimActionCooldownAsync = async (
  action: string,
  minGapMs: number,
): Promise<{ allowed: true } | { allowed: false; nextAllowedAt: string; waitMs: number }> => {
  try {
    const { externalClaimAdminActionLock } =
      await import("@/integrations/external-supabase/admin.server");
    const { data, error } = await externalClaimAdminActionLock(action, minGapMs);
    if (!error && data?.[0]?.allowed) {
      recordActionTimestamp(action);
      return { allowed: true };
    }
    if (!error && data?.[0]) {
      return {
        allowed: false,
        nextAllowedAt: data[0].next_allowed_at ?? new Date(Date.now() + minGapMs).toISOString(),
        waitMs: Math.max(0, Number(data[0].wait_ms ?? minGapMs)),
      };
    }
    console.error("[AUDIT] action-lock claim failed; denying destructive action", {
      action,
      status: error?.status,
      message: error?.message,
    });
  } catch (error) {
    console.error(
      "[AUDIT] action-lock claim threw; denying destructive action",
      (error as Error)?.message ?? String(error),
    );
  }
  return {
    allowed: false,
    nextAllowedAt: new Date(Date.now() + minGapMs).toISOString(),
    waitMs: minGapMs,
  };
};
