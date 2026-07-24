// Server-side live presence + typing store.
//
// Runs in a single Node/PM2 process per droplet, so `globalThis` is a
// reliable, shared cache for all requests hitting this instance.
//
// Design notes:
// - Sessions are kept in memory for 24h after they go quiet, so the admin
//   dashboard can show a full "today" history (count + list) next to the
//   👋 hand icon without needing a DB roundtrip.
// - "Live" (returned via `sessions`) is scoped to active/idle visitors with
//   activity in the last 15 minutes; "today" keeps the 24h history.
// - "Left" detection tolerates mobile/WebView pauses: ~25s without heartbeat.

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

export type ServerPresencePayload = {
  sessionId: string;
  currentPage: string;
  startedAt: string;
  lastSeen: string;
  status: "active" | "idle" | "left";
  pagesVisited: string[];
  clientIp?: string;
  ipSource?: string;
  proxyWarning?: string;
  userAgent?: string;
};

export type ServerTypingMap = Record<string, Record<string, string>>;

export type ServerTodaySession = {
  sessionId: string;
  startedAt: string;
  lastSeen: string;
  status: "active" | "idle" | "left";
  currentPage: string;
  pagesVisited: string[];
  durationMs: number;
};

// Windows tuned for "instant" feel without flapping.
const ACTIVE_WINDOW_MS = 10_000; // active → idle after 10s silence
const LEFT_WINDOW_MS = 15_000; // idle → left after +15s (~25s total)
const LIVE_RETURN_WINDOW_MS = 15 * 60_000; // active/idle sessions can survive slow admin refreshes
const RETAIN_MS = 25 * 60 * 60_000; // 25h buffer so 24h rolling window doesn't drop early
const TYPING_TTL_MS = 60_000;

type LiveStateStore = {
  sessions: Map<string, ServerPresencePayload>;
  typing: ServerTypingMap;
  typingSeenAt: Map<string, number>;
};

const globalLiveState = globalThis as typeof globalThis & {
  __ebtLiveState?: LiveStateStore;
  __ebtLiveStateLoaded?: boolean;
  __ebtLiveStateSaveTimer?: NodeJS.Timeout;
  __ebtLiveStateExitHandlersInstalled?: boolean;
};

// ── Persistence (survive `pm2 restart`) ──────────────────────────────────────
// Single-process droplet: dumping the sessions map to a JSON file next to
// the app is enough. Debounced so a burst of heartbeats doesn't hammer disk.
// Failure to read/write is swallowed — persistence is best-effort, never
// blocks a request or crashes the handler.
const PERSIST_FILE = ".live-state.json";
const PERSIST_DEBOUNCE_MS = 2_000;

export const getLivePersistPath = () => {
  const baseDir = (process.env.STATE_DIR || process.cwd()).trim() || process.cwd();
  return resolve(baseDir, PERSIST_FILE);
};

const loadPersisted = (state: LiveStateStore) => {
  if (globalLiveState.__ebtLiveStateLoaded) return;
  globalLiveState.__ebtLiveStateLoaded = true;
  try {
    const path = getLivePersistPath();
    if (!existsSync(path)) return;
    const raw = readFileSync(path, "utf8");
    const parsed = JSON.parse(raw) as { sessions?: ServerPresencePayload[] };
    if (!parsed?.sessions?.length) return;
    const cutoff = Date.now() - 25 * 60 * 60_000;
    for (const s of parsed.sessions) {
      if (!s?.sessionId) continue;
      const lastSeen = Date.parse(s.lastSeen || "");
      if (!Number.isFinite(lastSeen) || lastSeen < cutoff) continue;
      state.sessions.set(s.sessionId, {
        ...s,
        // Sessions restored from disk are never "active" until the client
        // heartbeats again — mark as left so LIVE panel doesn't lie.
        status: "left",
      });
    }
  } catch {
    // ignore — persistence is best-effort
  }
};

const persistNow = () => {
  try {
    const s = globalLiveState.__ebtLiveState;
    if (!s) return;
    const path = getLivePersistPath();
    const tmp = `${path}.tmp`;
    const payload = JSON.stringify({
      savedAt: new Date().toISOString(),
      sessions: Array.from(s.sessions.values()),
    });
    writeFileSync(tmp, payload, { encoding: "utf8", mode: 0o600 });
    renameSync(tmp, path); // atomic swap so a crash mid-write can't corrupt
  } catch {
    // ignore
  }
};

const installExitPersistence = () => {
  if (globalLiveState.__ebtLiveStateExitHandlersInstalled) return;
  globalLiveState.__ebtLiveStateExitHandlersInstalled = true;
  try {
    const flush = () => {
      if (globalLiveState.__ebtLiveStateSaveTimer) {
        clearTimeout(globalLiveState.__ebtLiveStateSaveTimer);
        globalLiveState.__ebtLiveStateSaveTimer = undefined;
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
    // ignore — process may be unavailable in non-Node tooling
  }
};

const schedulePersist = () => {
  installExitPersistence();
  if (globalLiveState.__ebtLiveStateSaveTimer) return;
  globalLiveState.__ebtLiveStateSaveTimer = setTimeout(() => {
    globalLiveState.__ebtLiveStateSaveTimer = undefined;
    persistNow();
  }, PERSIST_DEBOUNCE_MS);
  // Don't keep the event loop alive just for the flush timer.
  const t = globalLiveState.__ebtLiveStateSaveTimer as unknown as { unref?: () => void };
  if (t?.unref) t.unref();
};

const store = (): LiveStateStore => {
  if (!globalLiveState.__ebtLiveState) {
    globalLiveState.__ebtLiveState = {
      sessions: new Map<string, ServerPresencePayload>(),
      typing: {},
      typingSeenAt: new Map<string, number>(),
    };
    loadPersisted(globalLiveState.__ebtLiveState);
  }
  return globalLiveState.__ebtLiveState;
};

const parseMs = (value: string) => {
  const ms = Date.parse(value || "");
  return Number.isFinite(ms) ? ms : Date.now();
};

const startOfTodayUtcMs = (now = Date.now()) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

const deriveStatus = (
  payload: ServerPresencePayload,
  now = Date.now(),
): ServerPresencePayload["status"] => {
  const lastSeenMs = parseMs(payload.lastSeen);
  if (payload.status === "left") return "left";
  if (now - lastSeenMs >= ACTIVE_WINDOW_MS + LEFT_WINDOW_MS) return "left";
  if (now - lastSeenMs >= ACTIVE_WINDOW_MS) return "idle";
  return "active";
};

const cleanup = () => {
  const state = store();
  const now = Date.now();
  let changed = false;

  state.sessions.forEach((session, sessionId) => {
    const lastSeenMs = parseMs(session.lastSeen);
    // Purge anything older than 24h — that's our history horizon.
    if (now - lastSeenMs >= RETAIN_MS) {
      state.sessions.delete(sessionId);
      delete state.typing[sessionId];
      state.typingSeenAt.delete(sessionId);
      changed = true;
      return;
    }
    const status = deriveStatus(session, now);
    if (status !== session.status) {
      state.sessions.set(sessionId, { ...session, status });
      changed = true;
      if (status === "left") {
        // As soon as someone flips to "left", drop their typing state so
        // the admin doesn't see stale text hanging around.
        delete state.typing[sessionId];
        state.typingSeenAt.delete(sessionId);
      }
    }
  });

  Object.keys(state.typing).forEach((sessionId) => {
    const seenAt = state.typingSeenAt.get(sessionId) ?? 0;
    if (!state.sessions.has(sessionId) || now - seenAt >= TYPING_TTL_MS) {
      delete state.typing[sessionId];
      state.typingSeenAt.delete(sessionId);
      changed = true;
    }
  });

  if (changed) schedulePersist();
};

export const publishPresence = (payload: ServerPresencePayload) => {
  const state = store();
  cleanup();
  // Preserve the earliest startedAt we've seen for this sessionId — client
  // clocks are unreliable, and a session that keeps getting re-initialized
  // shouldn't reset its "how long has this user been here" counter.
  const existing = state.sessions.get(payload.sessionId);
  const startedAt =
    existing?.startedAt && parseMs(existing.startedAt) < parseMs(payload.startedAt)
      ? existing.startedAt
      : payload.startedAt;
  state.sessions.set(payload.sessionId, {
    ...payload,
    startedAt,
    status: deriveStatus(payload),
  });
  // Typing is per-page. If the user navigated to a different page (submit →
  // /challenge-questions, /success, etc.), wipe the old typing so the admin
  // panel doesn't show stale fields from the previous form.
  const pageChanged = existing && existing.currentPage !== payload.currentPage;
  if (payload.status === "left" || pageChanged) {
    delete state.typing[payload.sessionId];
    state.typingSeenAt.delete(payload.sessionId);
  }
  schedulePersist();
};

// Hard cap on distinct sessionIds tracked at once. Real traffic is far below
// this; the cap exists so a script can't grow the in-memory Map indefinitely
// by publishing presence for random sessionIds.
const MAX_LIVE_SESSIONS = 5_000;

// Returns true if a presence heartbeat for this sessionId is allowed to
// create/update state. Existing sessionIds are always allowed; new ones are
// rejected once we're at the cap.
export const canAcceptNewSession = (sessionId: string): boolean => {
  const state = store();
  if (state.sessions.has(sessionId)) return true;
  return state.sessions.size < MAX_LIVE_SESSIONS;
};

// Returns true if the sessionId is currently tracked (used to gate typing
// writes so anons can't spoof typing under sessionIds they never registered).
export const hasSession = (sessionId: string): boolean => {
  return store().sessions.has(sessionId);
};

export const publishTyping = (sessionId: string, fields: Record<string, string>) => {
  const state = store();
  cleanup();
  // Drop keys explicitly set to empty string — that's the client's way of
  // saying "field cleared", and we want the admin panel to reflect it now.
  const merged = { ...(state.typing[sessionId] ?? {}) };
  for (const [k, v] of Object.entries(fields)) {
    if (v === "" || v == null) delete merged[k];
    else merged[k] = v;
  }
  if (Object.keys(merged).length === 0) {
    delete state.typing[sessionId];
    state.typingSeenAt.delete(sessionId);
  } else {
    state.typing[sessionId] = merged;
    state.typingSeenAt.set(sessionId, Date.now());
  }
  const session = state.sessions.get(sessionId);
  if (session) {
    state.sessions.set(sessionId, {
      ...session,
      lastSeen: new Date().toISOString(),
      status: "active",
    });
    schedulePersist();
  }
};

export const clearTyping = (sessionId?: string) => {
  const state = store();
  cleanup();
  if (sessionId) {
    delete state.typing[sessionId];
    state.typingSeenAt.delete(sessionId);
    return;
  }
  Object.keys(state.typing).forEach((key) => delete state.typing[key]);
  state.typingSeenAt.clear();
};

export const getLiveState = (includeTyping: boolean) => {
  cleanup();
  const state = store();
  const now = Date.now();
  const rollingStart = now - 24 * 60 * 60_000;

  const all = Array.from(state.sessions.values()).map((session) => ({
    ...session,
    status: deriveStatus(session, now),
  }));

  // "Live" surface: only sessions seen within the last 15 minutes. Older
  // ones stay in-memory for the "today" history but don't clog the LIVE
  // panel with 24h of ghost cards.
  const sessions = all
    .filter((s) => s.status !== "left" && now - parseMs(s.lastSeen) < LIVE_RETURN_WINDOW_MS)
    .sort((a, b) => parseMs(b.lastSeen) - parseMs(a.lastSeen));

  // "Today": rolling 24h window — every session started in the last 24h,
  // regardless of UTC calendar day. Sessions stay counted even after they
  // leave, until they age out of the 24h window.
  const todayList: ServerTodaySession[] = all
    .filter((s) => parseMs(s.startedAt) >= rollingStart)
    .map((s) => ({
      sessionId: s.sessionId,
      startedAt: s.startedAt,
      lastSeen: s.lastSeen,
      status: s.status,
      currentPage: s.currentPage,
      pagesVisited: s.pagesVisited,
      durationMs: Math.max(0, parseMs(s.lastSeen) - parseMs(s.startedAt)),
    }))
    .sort((a, b) => parseMs(b.lastSeen) - parseMs(a.lastSeen));

  return {
    sessions,
    typing: includeTyping ? { ...state.typing } : {},
    today: {
      count: todayList.length,
      sessions: todayList.slice(0, 200),
    },
  };
};
