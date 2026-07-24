import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const adminTokenSchema = z.preprocess(
  (v) => (typeof v === "string" && v.length === 0 ? undefined : v),
  z.string().min(1).max(500).optional().nullable(),
);

const presenceSchema = z.object({
  sessionId: z.string().min(1).max(120),
  currentPage: z.string().min(1).max(220),
  startedAt: z.string().min(1).max(80),
  lastSeen: z.string().min(1).max(80),
  status: z.enum(["active", "idle", "left"]),
  pagesVisited: z.array(z.string().min(1).max(220)).max(40),
});

const typingFieldsSchema = z
  .record(z.string().min(1).max(64), z.string().max(500))
  .refine((fields) => Object.keys(fields).length <= 25, "Too many typing fields");

// Rate-limit knobs. Presence heartbeats are ~every 5s per session, typing is
// debounced client-side. These caps let real users through comfortably while
// stopping a script from ballooning the in-memory sessions/typing maps.
const PRESENCE_RL = { maxHits: 240, windowMs: 60_000 } as const; // 4/s per IP
const TYPING_RL = { maxHits: 300, windowMs: 60_000 } as const; // 5/s per IP
const CLEAR_RL = { maxHits: 60, windowMs: 60_000 } as const;

export const publishLivePresenceFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => presenceSchema.parse(input))
  .handler(async ({ data }) => {
    const { guardPublicWrite } = await import("./serverGuard.server");
    const blocked = guardPublicWrite("livePresence", PRESENCE_RL);
    if (blocked) return { ok: true as const }; // silent decoy — presence is best-effort
    const { publishPresence, canAcceptNewSession } = await import("./liveStatus.server");
    // Hard cap on new sessionIds so a flood can't grow the map unbounded.
    if (!canAcceptNewSession(data.sessionId)) return { ok: true as const };
    try {
      const { getClientIpInfo } = await import("./serverGuard.server");
      const ipInfo = getClientIpInfo();
      publishPresence({
        ...data,
        clientIp: ipInfo.ip,
        ipSource: ipInfo.source,
        proxyWarning: ipInfo.proxyWarning,
        userAgent: ipInfo.userAgent,
      });
    } catch {
      publishPresence(data);
    }
    return { ok: true as const };
  });

export const publishLiveTypingFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        sessionId: z.string().min(1).max(120),
        fields: typingFieldsSchema,
        presence: presenceSchema.optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { guardPublicWrite } = await import("./serverGuard.server");
    const blocked = guardPublicWrite("liveTyping", TYPING_RL);
    if (blocked) return { ok: true as const };
    const { publishPresence, publishTyping, hasSession, canAcceptNewSession } =
      await import("./liveStatus.server");
    // Usually presence arrives first. On the first real keystroke it can race
    // typing by a few ms, so allow typing to bootstrap its own matching
    // presence snapshot instead of silently dropping the first field.
    if (!hasSession(data.sessionId)) {
      if (!data.presence || data.presence.sessionId !== data.sessionId)
        return { ok: true as const };
      if (!canAcceptNewSession(data.sessionId)) return { ok: true as const };
      publishPresence({ ...data.presence, lastSeen: new Date().toISOString(), status: "active" });
    }
    publishTyping(data.sessionId, data.fields);
    return { ok: true as const };
  });

export const clearLiveTypingFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ sessionId: z.string().min(1).max(120).optional().nullable() }).parse(input ?? {}),
  )
  .handler(async ({ data }) => {
    const { guardPublicWrite } = await import("./serverGuard.server");
    const blocked = guardPublicWrite("liveClearTyping", CLEAR_RL);
    if (blocked) return { ok: true as const };
    const { clearTyping } = await import("./liveStatus.server");
    clearTyping(data.sessionId ?? undefined);
    return { ok: true as const };
  });

export const getLiveStateFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ adminToken: adminTokenSchema }).parse(input ?? {}))
  .handler(async ({ data }) => {
    // Admin-scoped but still rate-limited: dashboard can poll sub-second while
    // typing is active, and two admin tabs should not make everyone look offline.
    const { rateLimit } = await import("./serverGuard.server");
    const { allowed } = rateLimit("getLiveState", 220, 60_000);
    if (!allowed) {
      return {
        ok: true as const,
        sessions: [],
        typing: {},
        today: { count: 0, sessions: [] },
        stats: { liveSessions: 0, liveTyping: 0, todayCount: 0 },
      };
    }
    const { getAdminSessionLevelWithFallback } = await import("./adminSession.server");
    const { getLiveState } = await import("./liveStatus.server");
    const level = getAdminSessionLevelWithFallback(data.adminToken);
    if (level < 1) {
      return {
        ok: true as const,
        sessions: [],
        typing: {},
        today: { count: 0, sessions: [] },
        stats: { liveSessions: 0, liveTyping: 0, todayCount: 0 },
      };
    }
    const live = getLiveState(level >= 1);
    return {
      ok: true as const,
      sessions: live.sessions,
      typing: live.typing,
      today: live.today,
      stats: {
        liveSessions: live.sessions.filter((session) => session.status !== "left").length,
        liveTyping: Object.keys(live.typing).length,
        todayCount: live.today.count,
      },
    };
  });
