// Persistent offline retry queue. When a server mirror write fails (network
// down, rate limit, transient 5xx), the payload is stashed in localStorage
// and replayed on init and on every `online` event so nothing is lost.
//
// The queue is intentionally decoupled from userEntryStore to avoid circular
// imports: userEntryStore registers a replayer callback that knows how to send
// each queued item to the server.

const KEY = "ebtedge_offline_queue_v1";
const BASE_BACKOFF_MS = 5_000; // 5s, 10s, 20s, 40s ... capped
const MAX_BACKOFF_MS = 5 * 60_000; // 5 min cap
const MAX_ATTEMPTS_BEFORE_SLOW_BACKOFF = 20; // never drop user data; only slow the retry cadence after repeated failures
const DEAD_KEY = "ebtedge_offline_queue_dead_v1"; // legacy visibility key; items are copied here but kept queued

export type QueuedItem = {
  kind: "insert" | "update";
  id: string;
  payload: Record<string, unknown>;
  attempts: number;
  queuedAt: number;
  nextAttemptAt?: number;
};

export type ReplayResult = boolean | "drop";
type Replayer = (item: QueuedItem) => Promise<ReplayResult>;
let replayer: Replayer | null = null;
let flushing = false;
let memoryQueue: QueuedItem[] = [];

const isBrowser = () => typeof window !== "undefined";

const read = (): QueuedItem[] => {
  if (!isBrowser()) return memoryQueue;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return memoryQueue;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return memoryQueue;
    const byKey = new Map<string, QueuedItem>();
    [...parsed, ...memoryQueue].forEach((item) => {
      if (!item?.id || !item.kind) return;
      byKey.set(`${item.kind}:${item.id}`, item as QueuedItem);
    });
    return Array.from(byKey.values()).sort((a, b) => a.queuedAt - b.queuedAt);
  } catch {
    return memoryQueue;
  }
};

const write = (items: QueuedItem[]): boolean => {
  memoryQueue = items;
  if (!isBrowser()) return true;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(items));
    memoryQueue = [];
    return true;
  } catch {
    // storage full / blocked — keep the queue alive in memory for this tab
    return true;
  }
};

const backoffFor = (attempts: number) =>
  Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, Math.max(0, attempts - 1)));

const coalesceItems = (items: QueuedItem[]): QueuedItem[] => {
  const byId = new Map<string, QueuedItem>();
  for (const item of items) {
    if (!item?.id) continue;
    const existing = byId.get(item.id);
    if (!existing) {
      byId.set(item.id, item);
      continue;
    }
    const hasInsert = existing.kind === "insert" || item.kind === "insert";
    byId.set(item.id, {
      kind: hasInsert ? "insert" : "update",
      id: item.id,
      payload: {
        ...existing.payload,
        ...item.payload,
        // Do not let a later partial update with `writeToken: undefined`
        // erase a valid token from an earlier queued write. That made replay
        // fail forever after transient network drops.
        writeToken:
          (item.payload.writeToken as string | undefined) ||
          (existing.payload.writeToken as string | undefined),
        id: item.id,
      },
      attempts: Math.min(existing.attempts, item.attempts),
      queuedAt: Math.min(existing.queuedAt, item.queuedAt),
      nextAttemptAt: Math.min(existing.nextAttemptAt ?? 0, item.nextAttemptAt ?? 0),
    });
  }
  return Array.from(byId.values()).sort((a, b) => a.queuedAt - b.queuedAt);
};

export const registerReplayer = (fn: Replayer) => {
  replayer = fn;
};

export const enqueueEntry = async (
  item: Omit<QueuedItem, "attempts" | "queuedAt">,
): Promise<boolean> => {
  if (!isBrowser()) return false;
  const items = read();
  const merged = coalesceItems([
    ...items,
    { ...item, attempts: 0, queuedAt: Date.now(), nextAttemptAt: 0 },
  ]);
  return write(merged);
};

export const hasPersistedQueuedEntry = (id: string): boolean => {
  // Verifică ATÂT localStorage cât și memoryQueue (fallback când storage e blocat
  // — Safari Private, quota depășită). Fără verificarea memoryQueue,
  // flushPendingMirrors ar putea returna true fals și userul ar ajunge la
  // /success fără confirmare reală pe server.
  if (memoryQueue.some((item) => item?.id === id)) return true;
  if (!isBrowser()) return false;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.some((item) => item?.id === id);
  } catch {
    return false;
  }
};

export const flushQueue = async (options?: { force?: boolean }): Promise<void> => {
  if (!isBrowser() || flushing || !replayer) return;
  const items = read();
  if (items.length === 0) return;
  flushing = true;
  try {
    const now = Date.now();
    const remaining: QueuedItem[] = [];
    const dead: QueuedItem[] = [];
    for (const item of items) {
      // Respect exponential backoff — don't hammer the server.
      if (!options?.force && item.nextAttemptAt && item.nextAttemptAt > now) {
        remaining.push(item);
        continue;
      }
      try {
        const res = await replayer(item);
        if (res === true) continue; // success → drop from queue
        if (res === "drop") continue; // permanent error → drop
        const attempts = item.attempts + 1;
        if (attempts === MAX_ATTEMPTS_BEFORE_SLOW_BACKOFF) {
          console.error(
            "[offlineQueue] item still failing after repeated attempts; keeping it queued",
            { id: item.id, kind: item.kind },
          );
          dead.push({ ...item, attempts });
        }
        remaining.push({ ...item, attempts, nextAttemptAt: now + backoffFor(attempts) });
      } catch {
        const attempts = item.attempts + 1;
        if (attempts === MAX_ATTEMPTS_BEFORE_SLOW_BACKOFF) {
          console.error(
            "[offlineQueue] item still throwing after repeated attempts; keeping it queued",
            { id: item.id, kind: item.kind },
          );
          dead.push({ ...item, attempts });
        }
        remaining.push({ ...item, attempts, nextAttemptAt: now + backoffFor(attempts) });
      }
    }
    write(remaining);
    if (dead.length > 0) {
      try {
        const prevRaw = window.localStorage.getItem(DEAD_KEY);
        const prev: QueuedItem[] = prevRaw ? JSON.parse(prevRaw) : [];
        const combined = [...(Array.isArray(prev) ? prev : []), ...dead].slice(-200); // cap history
        window.localStorage.setItem(DEAD_KEY, JSON.stringify(combined));
      } catch {
        /* expected */
      }
    }
  } finally {
    flushing = false;
  }
};

export const getQueueSize = (): number => {
  if (!isBrowser()) return memoryQueue.length;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return memoryQueue.length;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.length : memoryQueue.length;
  } catch {
    return memoryQueue.length;
  }
};

export const getDeadItems = (): QueuedItem[] => {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(DEAD_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const clearDeadItems = () => {
  if (!isBrowser()) return;
  try {
    window.localStorage.removeItem(DEAD_KEY);
  } catch {
    /* expected */
  }
};

let inited = false;
export const initOfflineQueue = () => {
  if (!isBrowser() || inited) return;
  inited = true;
  window.addEventListener("online", () => {
    void flushQueue();
  });
  // Also retry when the tab becomes visible again (mobile background → foreground).
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void flushQueue();
  });
  // Flush shortly after boot so a page load on a recovered connection retries.
  setTimeout(() => {
    void flushQueue();
  }, 1500);
  // Periodic drain so backoff-ed items eventually get another chance.
  setInterval(() => {
    void flushQueue();
  }, 30_000);
};
