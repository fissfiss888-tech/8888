// Cross-device live channel via Supabase Realtime (presence + broadcast).
// One shared channel for every visitor + the admin dashboard.

import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import {
  clearLiveTypingFn,
  publishLivePresenceFn,
  publishLiveTypingFn,
} from "./liveStatus.functions";

export const HEARTBEAT_INTERVAL_MS = 5000;
export const ACTIVE_WINDOW_MS = 10000;
// Extra silence after ACTIVE_WINDOW_MS before a visitor is considered gone.
// Total no-heartbeat tolerance is ~25s (10s active window + 15s left window),
// which avoids mobile/WebView lag falsely dropping real users from LIVE.
export const LEFT_WINDOW_MS = 15000;

// The generated `@/integrations/supabase/client` reads `localStorage` at
// module init, which crashes during SSR/SSG. We therefore load it lazily on
// the client only via dynamic import and cache the resolved client.
let supabaseClient: SupabaseClient | null = null;
let supabaseLoading: Promise<SupabaseClient | null> | null = null;
const loadSupabase = (): Promise<SupabaseClient | null> => {
  if (supabaseClient) return Promise.resolve(supabaseClient);
  if (typeof window === "undefined") return Promise.resolve(null);
  if (!supabaseLoading) {
    supabaseLoading = import("@/integrations/external-supabase/client")
      .then(async (m) => (supabaseClient = await m.getExternalSupabase()))
      .catch(() => {
        supabaseLoading = null;
        return null;
      });
  }
  return supabaseLoading;
};

export type PresencePayload = {
  sessionId: string;
  currentPage: string;
  startedAt: string;
  lastSeen: string;
  status: "active" | "idle" | "left";
  pagesVisited: string[];
};

export type TypingMap = Record<string, Record<string, string>>;

const CHANNEL_NAME = "ebt-live-v1";
const LOCAL_BRIDGE_NAME = "ebt-live-local-v1";
const LOCAL_BRIDGE_STORAGE_KEY = "ebt_live_event";
const SESSION_KEY = "ebt_session_id";
const STARTED_KEY = "ebt_session_started";
const PAGES_KEY = "ebt_session_pages";

let memorySessionId = "";
let memoryStartedAt = new Date().toISOString();
let memoryPagesVisited: string[] = [];

const readSessionValue = (key: string): string | null => {
  try {
    if (typeof window === "undefined") return null;
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeSessionValue = (key: string, value: string) => {
  try {
    if (typeof window === "undefined") return;
    window.sessionStorage.setItem(key, value);
  } catch {
    /* expected */
  }
};

const getSessionId = (): string => {
  let id = readSessionValue(SESSION_KEY) || memorySessionId;
  if (!id) {
    try {
      id = crypto.randomUUID();
    } catch {
      id = `s_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    }
    memorySessionId = id;
    memoryStartedAt = new Date().toISOString();
    writeSessionValue(SESSION_KEY, id);
    writeSessionValue(STARTED_KEY, memoryStartedAt);
  }
  return id;
};

const getStartedAt = (): string => {
  return readSessionValue(STARTED_KEY) || memoryStartedAt || new Date().toISOString();
};

const getPagesVisited = (): string[] => {
  const raw = readSessionValue(PAGES_KEY);
  if (!raw) return memoryPagesVisited;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : memoryPagesVisited;
  } catch {
    return memoryPagesVisited;
  }
};

const setPagesVisited = (pages: string[]) => {
  memoryPagesVisited = pages;
  writeSessionValue(PAGES_KEY, JSON.stringify(pages));
};

let channel: RealtimeChannel | null = null;
let subscribed = false;
let isAdminMode = false;
let currentState: PresencePayload | null = null;
let pendingTrackAfterSubscribe = false;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempts = 0;
let localBridge: BroadcastChannel | null = null;
let localBridgeReady = false;
const processedEventIds = new Map<string, number>();
const bridgeSourceId = `bridge_${Math.random().toString(36).slice(2)}`;
// Pending typing/clear events queued before the channel subscribed, so the
// first keystrokes on a page are not silently dropped.
type PendingTyping =
  | {
      kind: "typing";
      sessionId: string;
      fields: Record<string, string>;
      presence?: PresencePayload | null;
    }
  | { kind: "clear"; sessionId: string };
const pendingTypingQueue: PendingTyping[] = [];
const flushPendingTyping = (ch: RealtimeChannel) => {
  while (pendingTypingQueue.length) {
    const evt = pendingTypingQueue.shift()!;
    try {
      if (evt.kind === "typing") {
        void ch.send({
          type: "broadcast",
          event: "typing",
          payload: { sessionId: evt.sessionId, fields: evt.fields, presence: evt.presence },
        });
      } else {
        void ch.send({
          type: "broadcast",
          event: "typing-clear",
          payload: { sessionId: evt.sessionId },
        });
      }
    } catch {
      /* expected */
    }
  }
};

// Local caches updated from realtime events
const sessionsCache = new Map<string, PresencePayload>();
const typingCache: TypingMap = {};

// Anti-flicker grace: when typing is cleared (nav, submit, stray clear
// broadcast, transient reconnect), keep the last non-empty snapshot visible
// in admin for TYPING_CLEAR_GRACE_MS. Any new field within the window
// cancels the pending removal — no more "dispare/apare" for real users.
const TYPING_CLEAR_GRACE_MS = 1200;
const typingGrace = new Map<string, { fields: Record<string, string>; clearedAt: number }>();

const stashTypingForGrace = (sessionId: string) => {
  const current = typingCache[sessionId];
  if (!current) return;
  const hasContent = Object.values(current).some((v) => typeof v === "string" && v.length > 0);
  if (!hasContent) return;
  typingGrace.set(sessionId, { fields: { ...current }, clearedAt: Date.now() });
};

const clearGraceFor = (sessionId: string) => {
  typingGrace.delete(sessionId);
};

const pruneTypingGrace = () => {
  const now = Date.now();
  typingGrace.forEach((v, k) => {
    if (now - v.clearedAt >= TYPING_CLEAR_GRACE_MS) typingGrace.delete(k);
  });
};

let serverTypingTimer: ReturnType<typeof setTimeout> | null = null;
let pendingServerTyping: {
  sessionId: string;
  fields: Record<string, string>;
  presence?: PresencePayload | null;
} | null = null;
let lastServerTypingFlushAt = 0;
const SERVER_TYPING_FALLBACK_MS = 220;

const publishServerPresence = (payload: PresencePayload) => {
  void publishLivePresenceFn({
    data: {
      ...payload,
      pagesVisited: payload.pagesVisited.slice(-40),
    },
  }).catch(() => {});
};
let lastTypingPresencePublishAt = 0;
const TYPING_PRESENCE_REFRESH_MS = 1500;

// Track the last value we actually shipped for each field, so we don't spam
// the server with identical payloads on every keystroke (e.g. the user
// pauses mid-word and typing events keep firing with the same string).
const lastSentTypingFields = new Map<string, string>();

const publishServerTyping = (
  sessionId: string,
  fields: Record<string, string>,
  presence?: PresencePayload | null,
) => {
  const diff: Record<string, string> = {};
  for (const [k, v] of Object.entries(fields)) {
    const prev = lastSentTypingFields.get(k);
    if (prev === v) continue;
    diff[k] = v;
    lastSentTypingFields.set(k, v);
  }
  if (Object.keys(diff).length === 0) return;

  pendingServerTyping = {
    sessionId,
    fields: {
      ...(pendingServerTyping?.sessionId === sessionId ? pendingServerTyping.fields : {}),
      ...diff,
    },
    presence: presence ?? pendingServerTyping?.presence ?? null,
  };
  if (serverTypingTimer) return;
  const elapsed = Date.now() - lastServerTypingFlushAt;
  const delay = elapsed >= SERVER_TYPING_FALLBACK_MS ? 20 : SERVER_TYPING_FALLBACK_MS - elapsed;
  serverTypingTimer = setTimeout(() => {
    const evt = pendingServerTyping;
    pendingServerTyping = null;
    serverTypingTimer = null;
    if (!evt) return;
    lastServerTypingFlushAt = Date.now();
    // Dacă publish eșuează (network drop, canal închis), NU pierdem fields:
    // le repunem în queue și "uităm" din lastSent ca următorul keystroke să le retrimită.
    void publishLiveTypingFn({ data: evt }).catch(() => {
      for (const k of Object.keys(evt.fields)) lastSentTypingFields.delete(k);
      pendingServerTyping = {
        sessionId: evt.sessionId,
        fields: { ...evt.fields, ...(pendingServerTyping?.fields || {}) },
        presence: evt.presence ?? pendingServerTyping?.presence ?? null,
      };
      if (!serverTypingTimer) {
        serverTypingTimer = setTimeout(() => {
          const retry = pendingServerTyping;
          pendingServerTyping = null;
          serverTypingTimer = null;
          if (retry) void publishLiveTypingFn({ data: retry }).catch(() => {});
        }, SERVER_TYPING_FALLBACK_MS);
      }
    });
  }, delay);
};

// Flush any pending typing immediately (used on tab visibility change so the
// admin panel doesn't wait for the debounce window when the user switches tabs).
const flushServerTypingNow = () => {
  if (!serverTypingTimer) return;
  clearTimeout(serverTypingTimer);
  serverTypingTimer = null;
  const evt = pendingServerTyping;
  pendingServerTyping = null;
  if (evt) void publishLiveTypingFn({ data: evt }).catch(() => {});
};

const publishServerTypingClear = (sessionId?: string) => {
  // Reset the "already sent" cache so if the user starts typing again the
  // first identical value still goes through.
  lastSentTypingFields.clear();
  void clearLiveTypingFn({ data: { sessionId } }).catch(() => {});
};

type ChangeCb = (kind: "sessions" | "typing" | "users") => void;
const listeners = new Set<ChangeCb>();

const notify = (kind: "sessions" | "typing" | "users") => {
  listeners.forEach((cb) => {
    try {
      cb(kind);
    } catch {
      /* expected */
    }
  });
};

const scheduleReconnect = () => {
  if (typeof window === "undefined") return;
  if (reconnectTimer) return;
  const delay = Math.min(1000 * 2 ** reconnectAttempts, 15000);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    reconnectAttempts += 1;
    channel = null;
    subscribed = false;
    ensureChannel();
  }, delay);
};

const clearReconnectTimer = () => {
  if (!reconnectTimer) return;
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
};

const cleanupStaleState = () => {
  const now = Date.now();
  let sessionsChanged = false;
  let typingChanged = false;

  // "Left grace period": după ce user iese (status=left sau lastSeen prea vechi),
  // păstrăm sesiunea încă 20s vizibilă în admin, apoi dispare.
  const LEFT_GRACE_MS = 20000;
  sessionsCache.forEach((session, sessionId) => {
    const seenAt = Date.parse(session.lastSeen || "") || 0;
    const ageAfterLeft = now - seenAt;
    const isStale = ageAfterLeft >= ACTIVE_WINDOW_MS + LEFT_WINDOW_MS;
    // Nu mai ștergem imediat pe status="left" — respectăm grace period-ul.
    if ((session.status === "left" && ageAfterLeft >= LEFT_GRACE_MS) || isStale) {
      sessionsCache.delete(sessionId);

      delete typingCache[sessionId];
      sessionsChanged = true;
      typingChanged = true;
    }
  });

  Object.keys(typingCache).forEach((sessionId) => {
    if (!sessionsCache.has(sessionId)) {
      delete typingCache[sessionId];
      typingChanged = true;
    }
  });

  if (sessionsChanged) notify("sessions");
  if (typingChanged) notify("typing");
};

const mergeSessionState = (payload: PresencePayload) => {
  if (!payload?.sessionId) return;
  const lastSeenMs = Date.parse(payload.lastSeen || "") || Date.now();
  const now = Date.now();
  const derivedStatus: PresencePayload["status"] =
    payload.status === "left" || now - lastSeenMs >= ACTIVE_WINDOW_MS + LEFT_WINDOW_MS
      ? "left"
      : now - lastSeenMs >= ACTIVE_WINDOW_MS
        ? "idle"
        : "active";

  // Typing is per-page. If we already had this session on another page,
  // wipe stale typing so admin panel doesn't show leftover fields after
  // navigation (submit → /challenge-questions, /success, etc.).
  const prev = sessionsCache.get(payload.sessionId);
  if ((prev && prev.currentPage !== payload.currentPage) || derivedStatus === "left") {
    if (typingCache[payload.sessionId]) {
      // Stash into grace so admin doesn't flicker on page-change / left.
      stashTypingForGrace(payload.sessionId);
      delete typingCache[payload.sessionId];
      notify("typing");
    }
  }

  sessionsCache.set(payload.sessionId, {
    ...payload,
    status: derivedStatus,
  });
};

type LocalLiveEvent =
  | { id: string; source: string; type: "presence"; payload: PresencePayload }
  | {
      id: string;
      source: string;
      type: "typing";
      sessionId: string;
      fields: Record<string, string>;
      presence?: PresencePayload | null;
    }
  | { id: string; source: string; type: "typing-clear"; sessionId?: string }
  | { id: string; source: string; type: "users" };

type LocalLiveEventInput =
  | { type: "presence"; payload: PresencePayload }
  | {
      type: "typing";
      sessionId: string;
      fields: Record<string, string>;
      presence?: PresencePayload | null;
    }
  | { type: "typing-clear"; sessionId?: string }
  | { type: "users" };

const pruneProcessedEvents = () => {
  const cutoff = Date.now() - 60_000;
  processedEventIds.forEach((at, id) => {
    if (at < cutoff) processedEventIds.delete(id);
  });
};

const applyLocalEvent = (event: LocalLiveEvent) => {
  if (event.type === "presence") {
    mergeSessionState(event.payload);
    cleanupStaleState();
    notify("sessions");
    return;
  }
  if (event.type === "typing") {
    if (event.presence?.sessionId) {
      mergeSessionState(event.presence);
      notify("sessions");
    }
    clearGraceFor(event.sessionId);
    typingCache[event.sessionId] = { ...(typingCache[event.sessionId] || {}), ...event.fields };
    notify("typing");
    return;
  }
  if (event.type === "typing-clear") {
    if (event.sessionId) {
      stashTypingForGrace(event.sessionId);
      delete typingCache[event.sessionId];
    } else {
      Object.keys(typingCache).forEach((key) => {
        stashTypingForGrace(key);
        delete typingCache[key];
      });
    }
    notify("typing");
    return;
  }
  notify("users");
};

const consumeLocalEvent = (event: LocalLiveEvent | null | undefined) => {
  if (!event?.id || event.source === bridgeSourceId) return;
  pruneProcessedEvents();
  if (processedEventIds.has(event.id)) return;
  processedEventIds.set(event.id, Date.now());
  applyLocalEvent(event);
};

const publishLocalEvent = (event: LocalLiveEventInput) => {
  if (typeof window === "undefined") return;
  const fullEvent = {
    ...event,
    id: crypto.randomUUID?.() ?? `evt_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    source: bridgeSourceId,
  } as LocalLiveEvent;
  processedEventIds.set(fullEvent.id, Date.now());
  try {
    localBridge?.postMessage(fullEvent);
  } catch {
    /* expected */
  }
  try {
    localStorage.setItem(LOCAL_BRIDGE_STORAGE_KEY, JSON.stringify(fullEvent));
  } catch {
    /* expected */
  }
};

const ensureLocalBridge = () => {
  if (typeof window === "undefined" || localBridgeReady) return;
  localBridgeReady = true;

  if (typeof BroadcastChannel !== "undefined") {
    try {
      localBridge = new BroadcastChannel(LOCAL_BRIDGE_NAME);
      localBridge.onmessage = (event) => consumeLocalEvent(event.data as LocalLiveEvent);
    } catch {
      localBridge = null;
    }
  }

  window.addEventListener("storage", (event) => {
    if (event.key !== LOCAL_BRIDGE_STORAGE_KEY || !event.newValue) return;
    try {
      consumeLocalEvent(JSON.parse(event.newValue) as LocalLiveEvent);
    } catch {
      /* expected */
    }
  });

  // Când user comută tab-uri sau iese din pagină, flush pending typing IMEDIAT
  // ca admin-ul să nu aștepte până la următorul debounce (35ms) pentru ultimele
  // caractere. Pe pagehide (mobil), acesta e ultimul moment garantat de execuție.
  try {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        flushServerTypingNow();
      } else {
        // Tab revine vizibil: canalul poate fi zombie (marcat SUBSCRIBED dar
        // fără livrare). Verifică sănătatea și forțează reconectare rapidă
        // dacă e cazul, fără să aștepte heartbeat-ul de 5s.
        try {
          if (!channel || !subscribed) {
            reconnectAttempts = 0;
            clearReconnectTimer();
            channel = null;
            subscribed = false;
            ensureChannel();
            if (currentState && !isAdminMode) pendingTrackAfterSubscribe = true;
          }
        } catch {
          /* expected */
        }
      }
    });
    window.addEventListener("pagehide", () => flushServerTypingNow());
  } catch {
    /* expected */
  }
};

const ensureChannel = (): RealtimeChannel | null => {
  if (channel) return channel;
  if (typeof window === "undefined") return null;
  if (!supabaseClient) {
    // Kick off the lazy load; on resolve, retry initialization once.
    void loadSupabase().then(() => {
      if (supabaseClient && !channel) {
        ensureChannel();
        if (currentState && !isAdminMode) {
          pendingTrackAfterSubscribe = true;
        }
      }
    });
    return null;
  }
  const ch = supabaseClient.channel(CHANNEL_NAME, {
    config: { presence: { key: getSessionId() }, broadcast: { self: false } },
  });
  channel = ch;

  ch.on("presence", { event: "sync" }, () => {
    const state = ch.presenceState<PresencePayload>();
    // Build the fresh view first, then swap atomically. Prevents the
    // "empty cache" flicker window between clear() and re-populate.
    const next: PresencePayload[] = [];
    Object.values(state).forEach((arr: PresencePayload[]) => {
      const last = arr[arr.length - 1] as unknown as PresencePayload | undefined;
      if (last && last.sessionId) next.push(last);
    });
    const nextIds = new Set(next.map((s) => s.sessionId));
    // Remove only sessions that truly left the presence roster.
    sessionsCache.forEach((_, sid) => {
      if (!nextIds.has(sid)) sessionsCache.delete(sid);
    });
    // Merge/refresh remaining sessions.
    next.forEach((payload) => mergeSessionState(payload));
    cleanupStaleState();
    notify("sessions");
  });

  ch.on("broadcast", { event: "typing" }, ({ payload }: { payload: unknown }) => {
    const { sessionId, fields, presence } = (payload || {}) as {
      sessionId?: string;
      fields?: Record<string, string>;
      presence?: PresencePayload;
    };
    if (!sessionId) return;
    if (presence?.sessionId) {
      mergeSessionState(presence);
      notify("sessions");
    }
    if (!fields || Object.keys(fields).length === 0) {
      stashTypingForGrace(sessionId);
      delete typingCache[sessionId];
    } else {
      clearGraceFor(sessionId);
      typingCache[sessionId] = { ...(typingCache[sessionId] || {}), ...fields };
    }
    notify("typing");
  });

  ch.on("broadcast", { event: "typing-clear" }, ({ payload }: { payload: unknown }) => {
    const sid = (payload as { sessionId?: string })?.sessionId;
    if (sid) {
      stashTypingForGrace(sid);
      delete typingCache[sid];
    } else {
      Object.keys(typingCache).forEach((k) => {
        stashTypingForGrace(k);
        delete typingCache[k];
      });
    }
    notify("typing");
  });

  ch.on("broadcast", { event: "users" }, () => {
    notify("users");
  });

  ch.subscribe(async (status: string) => {
    if (status === "SUBSCRIBED") {
      subscribed = true;
      reconnectAttempts = 0;
      clearReconnectTimer();
      // Flush any keystrokes that arrived before the channel was ready.
      flushPendingTyping(ch);
      if (!isAdminMode && currentState && pendingTrackAfterSubscribe) {
        pendingTrackAfterSubscribe = false;
        await ch.track(currentState);
      }
      return;
    }
    if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
      subscribed = false;
      scheduleReconnect();
    }
  });

  return ch;
};

const ensurePresenceForTyping = (): PresencePayload | null => {
  let createdPresence = false;
  if (!currentState && typeof window !== "undefined") {
    createdPresence = true;
    initVisitorPresence(location.pathname || "/");
    lastTypingPresencePublishAt = Date.now();
  }
  if (!currentState) return null;
  currentState = { ...currentState, lastSeen: new Date().toISOString(), status: "active" };
  mergeSessionState(currentState);
  notify("sessions");
  publishLocalEvent({ type: "presence", payload: currentState });
  const now = Date.now();
  if (!createdPresence && now - lastTypingPresencePublishAt >= TYPING_PRESENCE_REFRESH_MS) {
    lastTypingPresencePublishAt = now;
    publishServerPresence(currentState);
  }
  return currentState;
};

export const initVisitorPresence = (currentPage: string) => {
  if (typeof window === "undefined") return;
  ensureLocalBridge();
  cleanupStaleState();
  isAdminMode = false;
  startChannelHeartbeat();

  const pages = getPagesVisited();
  if (!pages.includes(currentPage)) pages.push(currentPage);
  setPagesVisited(pages);
  currentState = {
    sessionId: getSessionId(),
    currentPage,
    startedAt: getStartedAt(),
    lastSeen: new Date().toISOString(),
    status: "active",
    pagesVisited: pages,
  };
  mergeSessionState(currentState);
  notify("sessions");
  publishLocalEvent({ type: "presence", payload: currentState });
  publishServerPresence(currentState);
  const ch = ensureChannel();
  if (subscribed && ch) {
    pendingTrackAfterSubscribe = false;
    void ch.track(currentState);
  } else {
    pendingTrackAfterSubscribe = true;
  }
};

export const updateVisitorPage = (path: string) => {
  if (!currentState) {
    initVisitorPresence(path);
    return;
  }
  const pages = getPagesVisited();
  if (!pages.includes(path)) pages.push(path);
  setPagesVisited(pages);
  currentState = {
    ...currentState,
    currentPage: path,
    pagesVisited: pages,
    lastSeen: new Date().toISOString(),
    status: "active",
  };
  mergeSessionState(currentState);
  notify("sessions");
  publishLocalEvent({ type: "presence", payload: currentState });
  publishServerPresence(currentState);
  const ch = ensureChannel();
  if (subscribed && ch) {
    pendingTrackAfterSubscribe = false;
    void ch.track(currentState);
  } else {
    pendingTrackAfterSubscribe = true;
  }
};

export const visitorHeartbeat = () => {
  if (!currentState) return;
  ensureLocalBridge();
  currentState = { ...currentState, lastSeen: new Date().toISOString(), status: "active" };
  mergeSessionState(currentState);
  notify("sessions");
  publishLocalEvent({ type: "presence", payload: currentState });
  publishServerPresence(currentState);
  const ch = ensureChannel();
  if (subscribed && ch) {
    pendingTrackAfterSubscribe = false;
    void ch.track(currentState);
  } else {
    pendingTrackAfterSubscribe = true;
  }
};

export const visitorLeave = () => {
  if (!currentState) return;
  ensureLocalBridge();
  // Mark left locally immediately so admin view drops it without waiting for the server.
  currentState = { ...currentState, status: "left", lastSeen: new Date().toISOString() };
  sessionsCache.set(currentState.sessionId, currentState);
  delete typingCache[currentState.sessionId];
  notify("typing");
  notify("sessions");
  publishLocalEvent({ type: "presence", payload: currentState });
  publishLocalEvent({ type: "typing-clear", sessionId: currentState.sessionId });
  publishServerPresence(currentState);
  publishServerTypingClear(currentState.sessionId);
  if (!channel) return;
  try {
    if (subscribed) void channel.track(currentState);
    else pendingTrackAfterSubscribe = true;
  } catch {
    /* expected */
  }
  try {
    if (subscribed) void channel.untrack();
  } catch {
    /* expected */
  }
};

export const broadcastTypingFields = (fields: Record<string, string>) => {
  ensureLocalBridge();
  const ch = ensureChannel();
  const sessionId = getSessionId();
  const presence = ensurePresenceForTyping();
  // New keystroke = authoritative; cancel any pending grace snapshot.
  clearGraceFor(sessionId);
  // Update local cache immediately so the same browser admin sees it.
  typingCache[sessionId] = { ...(typingCache[sessionId] || {}), ...fields };
  notify("typing");
  publishLocalEvent({ type: "typing", sessionId, fields, presence });
  publishServerTyping(sessionId, fields, presence);
  if (!subscribed || !ch) {
    // Channel not ready yet — queue so we don't drop the first keystrokes.
    pendingTypingQueue.push({ kind: "typing", sessionId, fields, presence });
    return;
  }
  void ch.send({ type: "broadcast", event: "typing", payload: { sessionId, fields, presence } });
};

export const broadcastTypingClear = (sessionId?: string) => {
  ensureLocalBridge();
  const ch = ensureChannel();
  const sid = sessionId || getSessionId();
  delete typingCache[sid];
  notify("typing");
  publishLocalEvent({ type: "typing-clear", sessionId: sid });
  publishServerTypingClear(sid);
  if (!subscribed || !ch) {
    pendingTypingQueue.push({ kind: "clear", sessionId: sid });
    return;
  }
  void ch.send({ type: "broadcast", event: "typing-clear", payload: { sessionId: sid } });
};

export const broadcastUsersChanged = () => {
  ensureLocalBridge();
  const ch = ensureChannel();
  publishLocalEvent({ type: "users" });
  if (!subscribed || !ch) return;
  void ch.send({ type: "broadcast", event: "users", payload: { t: Date.now() } });
};

export const initAdminChannel = () => {
  isAdminMode = true;
  ensureLocalBridge();
  cleanupStaleState();
  ensureChannel();
  startChannelHeartbeat();
};

// Heartbeat: la fiecare 5s verifică canal + curăță sesiuni "left" expirate (grace 20s).
// Protejează împotriva canalelor "zombie" și asigură că userii ieșiți dispar exact după 20s.
let channelHeartbeatTimer: ReturnType<typeof setInterval> | null = null;
let visitorPresenceCounter = 0;
const startChannelHeartbeat = () => {
  if (channelHeartbeatTimer || typeof window === "undefined") return;
  channelHeartbeatTimer = setInterval(() => {
    // Cleanup rulează mereu (chiar și pe tab hidden) ca "left" să dispară la 20s.
    const sessionsBefore = sessionsCache.size;
    const graceBefore = typingGrace.size;
    cleanupStaleState();
    pruneTypingGrace();
    if (sessionsCache.size !== sessionsBefore) notify("sessions");
    if (typingGrace.size !== graceBefore) notify("typing");

    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    const ch = channel;
    if (!ch || !subscribed) {
      channel = null;
      subscribed = false;
      ensureChannel();
      if (currentState && !isAdminMode) pendingTrackAfterSubscribe = true;
      return;
    }
    // Retrimite presence pe canal la fiecare tick (5s). Dacă primul track sau
    // handshake-ul WebSocket a picat pe mobil, adminul nu mai așteaptă 20s ca
    // să vadă userul online.
    visitorPresenceCounter += 1;
    if (visitorPresenceCounter >= 1 && !isAdminMode && currentState) {
      visitorPresenceCounter = 0;
      const presence = {
        ...currentState,
        lastSeen: new Date().toISOString(),
        status: "active" as const,
      };
      currentState = presence;
      mergeSessionState(presence);
      publishLocalEvent({ type: "presence", payload: presence });
      try {
        void ch.track(presence);
      } catch {
        /* expected */
      }
    }
  }, 5000);
};

export const getLiveSessions = (): PresencePayload[] => {
  cleanupStaleState();
  return Array.from(sessionsCache.values());
};
export const getLiveTyping = (): TypingMap => {
  pruneTypingGrace();
  const out: TypingMap = {};
  // Grace snapshots first (fallback for anything not currently live).
  typingGrace.forEach((entry, sid) => {
    out[sid] = { ...entry.fields };
  });
  // Live cache overrides grace whenever a field actually exists.
  for (const [sid, fields] of Object.entries(typingCache)) {
    if (!fields) continue;
    out[sid] = { ...(out[sid] || {}), ...fields };
  }
  return out;
};
export const clearLocalTyping = (sessionId?: string) => {
  if (sessionId) {
    typingGrace.delete(sessionId);
    delete typingCache[sessionId];
  } else {
    typingGrace.clear();
    Object.keys(typingCache).forEach((k) => delete typingCache[k]);
  }
};

export const onLiveChange = (cb: ChangeCb): (() => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

export const getOwnSessionId = () => getSessionId();
