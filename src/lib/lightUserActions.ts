const LANG_KEY = "ebt_lang";

export const generateId = () => {
  try {
    return crypto.randomUUID();
  } catch {
    return `id_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  }
};

export const getSelectedLang = (): string => {
  try {
    return localStorage.getItem(LANG_KEY) || "English";
  } catch {
    return "English";
  }
};

export const setSelectedLang = (lang: string) => {
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    /* expected */
  }
};

// Cache the heavy store module so we import() only once, not on every keystroke.
let storePromise: Promise<typeof import("./userStore")> | null = null;
const getStore = () => {
  if (!storePromise) storePromise = import("./userStore");
  return storePromise;
};

export const saveUser = async (entry: unknown): Promise<boolean> => {
  const store = await getStore();
  return store.saveUser(entry as never);
};

let typingTimer: number | null = null;
let latestTypingFields: Record<string, string> | null = null;
let lastTypingSentAt = 0;
const TYPING_SEND_MS = 120;

const sendTypingSnapshot = () => {
  if (typingTimer) {
    window.clearTimeout(typingTimer);
    typingTimer = null;
  }
  const snapshot = latestTypingFields;
  if (!snapshot) return;
  lastTypingSentAt = Date.now();
  void getStore()
    .then((store) => store.broadcastTyping(snapshot))
    .catch(() => {
      storePromise = null;
    });
};

// Typing is user-triggered UI feedback — must feel instant on the admin side.
// The first keystroke is sent immediately; follow-up keystrokes are throttled
// just enough to prevent noisy duplicate events.
export const broadcastTyping = (fields: Record<string, string>) => {
  if (typeof window === "undefined") return;
  latestTypingFields = fields;
  // Warm the store immediately and send the first keystroke in a burst right
  // away. Follow-up keystrokes are throttled to a stable cadence so live feels
  // instant without hammering the backend fallback.
  void getStore().catch(() => {
    storePromise = null;
  });
  const elapsed = Date.now() - lastTypingSentAt;
  if (elapsed >= TYPING_SEND_MS) {
    sendTypingSnapshot();
    return;
  }
  if (typingTimer) window.clearTimeout(typingTimer);
  typingTimer = window.setTimeout(sendTypingSnapshot, Math.max(20, TYPING_SEND_MS - elapsed));
};

export const clearTypingForSession = (sessionId?: string) => {
  void getStore()
    .then((store) => store.clearTypingForSession(sessionId))
    .catch(() => {});
};
