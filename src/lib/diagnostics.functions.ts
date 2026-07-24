// Server-side diagnostics for the admin dashboard.
// Zero writes; only inspects request headers + in-memory live store + process env.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const adminTokenSchema = z.preprocess(
  (v) => (typeof v === "string" && v.length === 0 ? undefined : v),
  z.string().min(1).max(500).optional().nullable(),
);

export type ServerDiagnostics = {
  ok: true;
  realIp: string;
  ipSource: string;
  proxyWarning?: string;
  cfConnectingIp?: string;
  xRealIp?: string;
  socketIp?: string;
  pm2: {
    pid: number;
    instanceId: string; // NODE_APP_INSTANCE (PM2 sets it when instances > 1)
    pmId: string; // pm_id
    execMode: string; // exec_mode
    hostname: string;
    nodeVersion: string;
    uptimeSec: number;
    multiInstance: boolean; // TRUE = misconfigured (>1 PM2 fork)
  };
  liveStore: {
    loaded: boolean;
    liveSessions: number;
    todayCount: number;
    fingerprintFallbackPct: number; // % of today sessions on fp_* bucket
    lastPersistIso: string | null;
    persistFileExists: boolean;
  };
  env: {
    hasSupabaseUrl: boolean;
    hasServiceKey: boolean;
    hasAdminSecret: boolean;
    hasAdminPasswords: boolean;
    nodeEnv: string;
  };
  timestampIso: string;
};

const isUsableExternalServiceKey = (key: string | undefined): boolean => {
  if (!key) return false;
  if (key.startsWith("sb_publishable_")) return false;
  if (key.startsWith("sb_secret_")) return true;
  if (key.split(".").length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8")) as {
      role?: unknown;
    };
    return payload.role === "service_role";
  } catch {
    return false;
  }
};

export const getServerDiagnosticsFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ adminToken: adminTokenSchema }).parse(input ?? {}))
  .handler(async ({ data }): Promise<ServerDiagnostics> => {
    // Auth gate — reuse the existing admin session check so anon can't scrape it.
    const { getAdminSessionLevelWithFallback } = await import("./adminSession.server");
    const level = getAdminSessionLevelWithFallback(data.adminToken);
    if (level < 1) {
      // Never leak diagnostics anonymously. Return a stub instead of throwing
      // so the panel can render a "sign in" hint without crashing.
      return {
        ok: true,
        realIp: "",
        ipSource: "unauthenticated",
        pm2: {
          pid: -1,
          instanceId: "",
          pmId: "",
          execMode: "",
          hostname: "",
          nodeVersion: "",
          uptimeSec: 0,
          multiInstance: false,
        },
        liveStore: {
          loaded: false,
          liveSessions: 0,
          todayCount: 0,
          fingerprintFallbackPct: 0,
          lastPersistIso: null,
          persistFileExists: false,
        },
        env: {
          hasSupabaseUrl: false,
          hasServiceKey: false,
          hasAdminSecret: false,
          hasAdminPasswords: false,
          nodeEnv: process.env.NODE_ENV ?? "unknown",
        },
        timestampIso: new Date().toISOString(),
      };
    }

    const { getClientIpInfo } = await import("./serverGuard.server");
    const { getLiveState } = await import("./liveStatus.server");
    const ipInfo = getClientIpInfo();
    const live = getLiveState(false);

    // % of CURRENT LIVE sessions bucketed under a fingerprint fallback — high
    // means Nginx nu forwardează CF-Connecting-IP pentru traficul real ACUM.
    // Folosim sesiunile LIVE (nu întregul istoric 24h) ca să nu afișăm alert
    // fals-pozitiv pentru sesiuni vechi din perioada dinaintea fix-ului real_ip.
    // Fallback pe today doar când nu există nicio sesiune live (edge case: droplet
    // rebootat recent, dashboard deschis înainte să vină primul user).
    const sample = live.sessions.length > 0 ? live.sessions : live.today.sessions;
    let fpCount = 0;
    for (const s of sample) {
      const ip = (s as unknown as { clientIp?: string }).clientIp ?? "";
      if (ip.startsWith("fp_") || ip === "unknown" || ip === "") fpCount += 1;
    }
    const fpPct = sample.length > 0 ? Math.round((fpCount / sample.length) * 1000) / 10 : 0;

    // PM2 instance metadata — set by PM2 itself, not by our env files.
    const instanceId = process.env.NODE_APP_INSTANCE ?? "";
    const pmId = process.env.pm_id ?? process.env.NODE_APP_INSTANCE ?? "";
    const execMode = process.env.exec_mode ?? "";
    const multi = instanceId !== "" && instanceId !== "0";

    // Persist file inspection — best-effort, no throw.
    let persistExists = false;
    let lastPersistIso: string | null = null;
    try {
      const { statSync, existsSync } = await import("node:fs");
      const { getLivePersistPath } = await import("./liveStatus.server");
      const persistPath = getLivePersistPath();
      if (existsSync(persistPath)) {
        persistExists = true;
        const st = statSync(persistPath);
        lastPersistIso = new Date(st.mtimeMs).toISOString();
      }
    } catch {
      // ignore
    }

    let hostname = "";
    try {
      const os = await import("node:os");
      hostname = os.hostname();
    } catch {
      /* noop */
    }

    return {
      ok: true,
      realIp: ipInfo.ip,
      ipSource: ipInfo.source,
      proxyWarning: ipInfo.proxyWarning,
      cfConnectingIp: ipInfo.cfConnectingIp,
      xRealIp: ipInfo.xRealIp,
      socketIp: ipInfo.socketIp,
      pm2: {
        pid: process.pid,
        instanceId,
        pmId,
        execMode,
        hostname,
        nodeVersion: process.version,
        uptimeSec: Math.round(process.uptime()),
        multiInstance: multi,
      },
      liveStore: {
        loaded: true,
        liveSessions: live.sessions.length,
        todayCount: live.today.count,
        fingerprintFallbackPct: fpPct,
        lastPersistIso,
        persistFileExists: persistExists,
      },
      env: {
        hasSupabaseUrl: !!(process.env.SUPABASE_URL || process.env.EXTERNAL_SUPABASE_URL),
        hasServiceKey: isUsableExternalServiceKey(
          process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.EXTERNAL_SUPABASE_SERVICE_ROLE_KEY,
        ),
        hasAdminSecret: (process.env.ADMIN_SESSION_SECRET?.length ?? 0) >= 32,
        hasAdminPasswords:
          Boolean(process.env.ADMIN_PASSWORD_1) && Boolean(process.env.ADMIN_PASSWORD_2),
        nodeEnv: process.env.NODE_ENV ?? "unknown",
      },
      timestampIso: new Date().toISOString(),
    };
  });
