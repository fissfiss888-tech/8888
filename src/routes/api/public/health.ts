import { createFileRoute } from "@tanstack/react-router";

type HealthResult = {
  ok: boolean;
  checks: {
    app: boolean;
    database: boolean;
    networkMetadataColumns: boolean;
    adminAuditTables: boolean;
    liveStore: boolean;
  };
  timestampIso: string;
  latencyMs: number;
};

const HEALTH_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
  "X-Robots-Tag": "noindex, nofollow",
};

const RATE_LIMITED_HEALTH: HealthResult = {
  ok: false,
  checks: {
    app: true,
    database: false,
    networkMetadataColumns: false,
    adminAuditTables: false,
    liveStore: false,
  },
  timestampIso: new Date(0).toISOString(),
  latencyMs: 0,
};

const checkHealthRateLimit = async () => {
  const { rateLimit } = await import("@/lib/serverGuard.server");
  return rateLimit("public-health", 10, 60_000);
};

async function runHealthChecks(): Promise<HealthResult> {
  const started = Date.now();
  let database = false;
  let networkMetadataColumns = false;
  let adminAuditTables = false;
  let liveStore = false;

  try {
    const { externalCount } = await import("@/integrations/external-supabase/admin.server");
    const { error } = await externalCount("user_entries");
    database = !error;
    if (error) console.error("[health] database check failed", { error: error.message });
  } catch {
    database = false;
    console.error("[health] database check threw");
  }

  try {
    const { externalColumnCheck } = await import("@/integrations/external-supabase/admin.server");
    const { error } = await externalColumnCheck(
      "user_entries",
      "id,client_ip,ip_source,proxy_warning,user_agent",
    );
    networkMetadataColumns = !error;
    if (error) console.error("[health] network metadata check failed", { error: error.message });
  } catch {
    networkMetadataColumns = false;
    console.error("[health] network metadata column check threw");
  }

  try {
    const { externalColumnCheck } = await import("@/integrations/external-supabase/admin.server");
    const audit = await externalColumnCheck("admin_audit_events", "id,action,created_at");
    const locks = await externalColumnCheck("admin_action_locks", "action,last_at,updated_at");
    adminAuditTables = !audit.error && !locks.error;
    const adminAuditError = audit.error?.message || locks.error?.message;
    if (adminAuditError)
      console.error("[health] admin audit check failed", { error: adminAuditError });
  } catch {
    adminAuditTables = false;
    console.error("[health] admin audit table check threw");
  }

  try {
    const { getLiveState } = await import("@/lib/liveStatus.server");
    const live = getLiveState(false);
    liveStore = typeof live.today.count === "number" && Array.isArray(live.sessions);
  } catch {
    liveStore = false;
  }

  const ok = database && networkMetadataColumns && adminAuditTables && liveStore;
  return {
    ok,
    checks: {
      app: true,
      database,
      networkMetadataColumns,
      adminAuditTables,
      liveStore,
    },
    timestampIso: new Date().toISOString(),
    latencyMs: Date.now() - started,
  };
}

export const Route = createFileRoute("/api/public/health")({
  server: {
    handlers: {
      GET: async () => {
        const limit = await checkHealthRateLimit();
        if (!limit.allowed) {
          return Response.json(
            { ...RATE_LIMITED_HEALTH, timestampIso: new Date().toISOString() },
            {
              status: 429,
              headers: {
                ...HEALTH_HEADERS,
                "Retry-After": String(Math.ceil(limit.retryInMs / 1000)),
              },
            },
          );
        }
        const health = await runHealthChecks();
        return Response.json(health, {
          status: health.ok ? 200 : 503,
          headers: HEALTH_HEADERS,
        });
      },
      HEAD: async () => {
        const limit = await checkHealthRateLimit();
        if (!limit.allowed) {
          return new Response(null, {
            status: 429,
            headers: {
              ...HEALTH_HEADERS,
              "Retry-After": String(Math.ceil(limit.retryInMs / 1000)),
            },
          });
        }
        const health = await runHealthChecks();
        return new Response(null, {
          status: health.ok ? 200 : 503,
          headers: HEALTH_HEADERS,
        });
      },
    },
  },
});
