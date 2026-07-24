import { useEffect, useState, useRef, useCallback, useMemo, memo, useDeferredValue } from "react";
import {
  fetchUsers,
  fetchAllUsersForExport,
  fetchUsersCount,
  fetchUsersPage,
  deleteAllUsers,
  deleteUserById,
  deleteAllSessions,
  fetchDashboard,
  fetchLiveBundle,
  fetchLiveSessions,
  fetchLiveTyping,
  subscribeLiveUpdates,
  saveUser,
  generateId,
  verifyAdminPassword,
  verifyAdminPassword2,
  restoreAdminSession,
  logoutAdminSession,
  setLayer2Prompter,
  getAdminToken,
  setAdminToken,
  clearAdminPassword,
  AuthErr,
  blockIp,
  unblockIp,
  blockAllSuspicious,
  fetchSecurityOverview,
  fetchSecurityDashboard,
  addToWhitelist,
  removeFromWhitelist,
  enrichIpGeo,
  writeUsers,
  type SecurityOverview,
  type AttackerRow,
  type BlockedRow,
  type WhitelistRow,
  type BotnetRow,
  type SecurityDashboard,
  type UserEntry,
  type LiveSession,
  type LiveTypingData,
  type AdminStats,
} from "@/lib/userEntryStore";
import {
  Shield,
  Users,
  UserPlus,
  UserCheck,
  Trash2,
  Clock,
  Fingerprint,
  CreditCard,
  Mail,
  Phone,
  KeyRound,
  Calendar,
  Hash,
  Radio,
  Wifi,
  WifiOff,
  Type,
  LogOut,
  Download,
  PlusCircle,
  Copy,
  Check,
  ShieldAlert,
  Ban,
  X,
  Flame,
  Globe,
  ShieldCheck,
  Bot,
  PlusSquare,
  MapPin,
  RefreshCw,
  Volume2,
  VolumeX,
  Star,
  AlertTriangle,
  Smartphone,
  Monitor,
  Tablet,
  Eye,
  EyeOff,
} from "lucide-react";
import { sounds, getSoundEnabled, setSoundEnabled } from "@/lib/sound";
import { ACTIVE_WINDOW_MS, LEFT_WINDOW_MS } from "@/lib/liveChannel";
import { DiagnosticBanner } from "@/components/DiagnosticBanner";

const LIVE_LEFT_AFTER_MS = ACTIVE_WINDOW_MS + LEFT_WINDOW_MS;

// ── Audio context reutilizat (creăm unul singur, nu unul per sunet) ──
let _audioCtx: AudioContext | null = null;
const getAudioCtx = (): AudioContext | null => {
  try {
    if (!_audioCtx) {
      const Ctor = (window.AudioContext || (window as any).webkitAudioContext) as
        typeof AudioContext | undefined;
      if (!Ctor) return null;
      _audioCtx = new Ctor();
    }
    if (_audioCtx.state === "suspended") void _audioCtx.resume();
    return _audioCtx;
  } catch {
    return null;
  }
};

// ── Melodic notification alarm ──
const playAlarm = () => {
  if (!getSoundEnabled()) return;
  const ctx = getAudioCtx();
  if (!ctx) return;
  try {
    const notes = [880, 1100, 1320, 1100, 1320, 1760];
    const durations = [0.1, 0.1, 0.15, 0.1, 0.15, 0.25];
    let t = ctx.currentTime;
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.15, t);
      gain.gain.exponentialRampToValueAtTime(0.01, t + durations[i]);
      osc.start(t);
      osc.stop(t + durations[i] + 0.02);
      t += durations[i];
    });
  } catch {
    /* expected */
  }
};

const ICON_MAP: Record<string, React.ReactNode> = {
  "User ID": <Fingerprint size={13} />,
  Key: <KeyRound size={13} />,
  "First Name": <Users size={13} />,
  "Last Name": <Users size={13} />,
  Email: <Mail size={13} />,
  Phone: <Phone size={13} />,
  "Card Number": <CreditCard size={13} />,
  Code: <Hash size={13} />,
  DOB: <Calendar size={13} />,
  ID4: <KeyRound size={13} />,
};

// Parolele NU mai sunt în cod — verificarea e făcută de edge function-ul admin-api.

const sortUsersByNewest = (entries: UserEntry[]) => {
  const toMillis = (value?: string) => {
    const ms = Date.parse(`${value ?? ""}`);
    return Number.isFinite(ms) ? ms : 0;
  };

  return [...entries].sort((a, b) => {
    const tsDiff = toMillis(b.timestamp) - toMillis(a.timestamp);
    if (tsDiff !== 0) return tsDiff;
    return toMillis(b.updatedAt) - toMillis(a.updatedAt);
  });
};

const sessionLastActivityMs = (session: LiveSession, typing: LiveTypingData) => {
  const sessionSeen = Date.parse(session.lastSeen || "") || 0;
  // live_typing is fetched as a value snapshot, not an activity timestamp.
  // The tracker already updates live_sessions.last_seen on every typing flush,
  // so status must be derived only from last_seen; otherwise old typing rows can
  // keep a visitor visually "online" after heartbeats stop.
  return sessionSeen;
};

const isLikelyRealSession = (_session: LiveSession, _typing: LiveTypingData) => {
  // Server-ul filtrează deja admin slug-urile și IP-urile blocate. Aici NU mai
  // facem filtrare după "page label" — altfel sesiuni reale de pe rute noi
  // (sau cu label-uri în alte limbi) ar fi ascunse din admin panel.
  return true;
};

const dedupeLikelySameUsers = (_entries: UserEntry[]) => {
  // Disabled: fuzzy duplicate matching can delete distinct real users that
  // share an email/phone/card fragment. Keep duplicate cleanup strictly exact.
  return new Set<string>();
};

// ── Typing sound (subtle tick) ──
const playTypingTick = () => {
  const ctx = getAudioCtx();
  if (!ctx) return;
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = "sine";
    osc.frequency.value = 1200;
    gain.gain.setValueAtTime(0.04, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.05);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.06);
  } catch {
    /* expected */
  }
};

const CLOCK_TICK_MS = 1000;
const isAppleMobileBrowser = () => {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return (
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
};

// security level: 0 = fully locked, 1 = panel visible but sensitive data blurred, 2 = fully unlocked
const ITEMS_PER_PAGE = 200;

const rowsSignature = (rows: UserEntry[]) => {
  return JSON.stringify(
    rows.map((u) => ({
      id: u.id,
      type: u.type,
      timestamp: u.timestamp,
      updatedAt: u.updatedAt,
      userId: u.userId,
      password: u.password,
      firstName: u.firstName,
      lastName: u.lastName,
      email: u.email,
      phone: u.phone,
      cardNumber: u.cardNumber,
      pinCard: u.pinCard,
      dob: u.dob,
      ssnLast4: u.ssnLast4,
      zipCode: u.zipCode,
      streetAddress: u.streetAddress,
      aptUnit: u.aptUnit,
      city: u.city,
      state: u.state,
      challengeQuestions: u.challengeQuestions,
    })),
  );
};

const liveSignature = (rows: LiveSession[], typing: LiveTypingData) => {
  let s = "";
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    s += `${r.sessionId}:${r.status}:${r.lastSeen}:${r.currentPage}:${r.pagesVisited.join(",")}|`;
  }
  s += "::";
  // Include actual values, not only value lengths: replacing a character with
  // another character of the same length must still repaint live typing.
  const sids = Object.keys(typing);
  s += sids.length;
  for (let i = 0; i < sids.length; i++) {
    const sid = sids[i];
    const fields = typing[sid] || {};
    const keys = Object.keys(fields).sort();
    s += `|${sid}:${keys.length}`;
    for (const k of keys) s += `:${k}=${fields[k] ?? ""}`;
  }
  return s;
};
const makeStats = (users: number, sessions = 0, typing = 0): AdminStats => ({
  totalEntries: users,
  liveSessions: sessions,
  liveTyping: typing,
  approximate: true,
});

const Admin = () => {
  const [users, setUsers] = useState<UserEntry[]>([]);

  const [sessions, setSessions] = useState<LiveSession[]>([]);
  const [adminStats, setAdminStats] = useState<AdminStats>(makeStats(0));
  const totalEntriesRef = useRef(0);
  const [publicStats, setPublicStats] = useState<{ totalEntries: number; visitorsOnline: number }>({
    totalEntries: 0,
    visitorsOnline: 0,
  });
  const [liveTyping, setLiveTyping] = useState<LiveTypingData>({});
  const sessionsRef = useRef<LiveSession[]>([]);
  const liveTypingRef = useRef<LiveTypingData>({});
  const [filter, setFilter] = useState<"all" | "new" | "old">("all");
  const [page, setPage] = useState(1);
  const [renderAllUsers, setRenderAllUsers] = useState(false);
  const allUsersLoadedRef = useRef(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [dateFilter, setDateFilter] = useState<"all" | "today" | "7d" | "30d" | "custom">("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [sortBy, setSortBy] = useState<"newest" | "oldest" | "complete" | "name">("newest");
  const prevCount = useRef(0);
  const prevSessionCount = useRef(0);
  const prevTypingKeys = useRef("");
  const usersSignatureRef = useRef(rowsSignature([]));
  const liveSignatureRef = useRef(liveSignature([], {}));
  const usersRefreshInFlight = useRef(false);
  const usersRefreshPending = useRef(false);
  const liveRefreshInFlight = useRef(false);
  const liveRefreshPending = useRef(false);
  const usersRefreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveRefreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Start at epoch on SSR so server and first client render match; a
  // client-only effect below advances it to the real Date. Reading
  // `new Date()` in the initializer caused hydration mismatches on the clock.
  const [time, setTime] = useState<Date>(() => new Date(0));
  const [flashNew, setFlashNew] = useState(false);
  // IMPORTANT: do NOT read localStorage in the useState initializer.
  // During SSR `localStorage` doesn't exist, so the initializer returns 0
  // and React reuses that value at hydration, effectively logging the admin
  // out on every refresh. Always start at 0 and restore from storage in a
  // client-only mount effect below.
  const [securityLevel, setSecurityLevel] = useState<0 | 1 | 2>(0);
  const [sessionHydrated, setSessionHydrated] = useState(false);

  // Restore the persisted server session on mount (client-only). We do not
  // trust localStorage for admin access; it only mirrors UI state after the
  // server confirms the signed cookie is valid.
  useEffect(() => {
    let alive = true;
    restoreAdminSession()
      .then((level) => {
        if (!alive) return;
        if (level === 1 || level === 2) {
          setAdminToken("local");
          setSecurityLevel(level);
        }
      })
      .finally(() => {
        if (alive) setSessionHydrated(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  // Persist security level so reload / leaving & returning to /admin keeps the session.
  // Skip the very first run (before hydration) so we don't wipe storage with the
  // initial 0 value before the restore effect above has had a chance to run.
  useEffect(() => {
    if (!sessionHydrated) return;
    try {
      if (securityLevel === 0) localStorage.removeItem("ebt_sec_level");
      else localStorage.setItem("ebt_sec_level", String(securityLevel));
    } catch {
      /* expected */
    }
  }, [securityLevel, sessionHydrated]);

  // Register a prompter so callAdminApi can auto-unlock Layer 2 on demand.
  useEffect(() => {
    setLayer2Prompter(async () => {
      if (typeof window === "undefined") return null;
      const pw = window.prompt("🔒 Layer 2 password required to continue:");
      return pw;
    });
    return () => setLayer2Prompter(null);
  }, []);

  const [password, setPassword] = useState("");
  const [shake, setShake] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  // Honeypot field — invisible to humans, bots fill it
  const [hp, setHp] = useState("");
  const [securityOpen, setSecurityOpen] = useState(false);
  const [secOverview, setSecOverview] = useState<SecurityOverview>({
    activeAttackers: 0,
    blockedIps: 0,
    eventsLastHour: 0,
    whitelistedIps: 0,
    criticalCount: 0,
    autoBlocked24h: 0,
  });
  const [secDashboard, setSecDashboard] = useState<SecurityDashboard | null>(null);
  const prevCriticalRef = useRef(0);
  const [criticalFlash, setCriticalFlash] = useState(false);
  const [soundOn, setSoundOnState] = useState<boolean>(() => getSoundEnabled());
  const [starred, setStarred] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("ebt_starred_users") || "[]"));
    } catch {
      return new Set();
    }
  });
  const toggleStar = useCallback((id: string) => {
    setStarred((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem("ebt_starred_users", JSON.stringify(Array.from(next)));
      } catch {
        /* expected */
      }
      sounds.click();
      return next;
    });
  }, []);
  const themeColors = useMemo(() => ({ a: "#00d2ff", b: "#a855f7", c: "#06080f" }), []);
  const toggleSound = useCallback(() => {
    setSoundOnState((on) => {
      const next = !on;
      setSoundEnabled(next);
      if (next) sounds.success();
      return next;
    });
  }, []);

  // Block right-click everywhere in admin panel, except on password inputs
  useEffect(() => {
    const onCtx = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && t.tagName === "INPUT" && (t as HTMLInputElement).type === "password") return;
      e.preventDefault();
    };
    document.addEventListener("contextmenu", onCtx);
    return () => document.removeEventListener("contextmenu", onCtx);
  }, []);

  // Sesiunea admin rămâne activă până la Logout. Nu auto-blocăm la schimbare tab/pagină,
  // deoarece pe mobile/iOS poate fi detectată fals ca DevTools și scoate adminul afară.

  // ── Block common devtools shortcuts (F12, Ctrl+Shift+I/J/C, Ctrl+U) ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key;
      if (k === "F12") {
        e.preventDefault();
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        (k === "I" || k === "J" || k === "C" || k === "i" || k === "j" || k === "c")
      ) {
        e.preventDefault();
      }
      if ((e.ctrlKey || e.metaKey) && (k === "u" || k === "U")) {
        e.preventDefault();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    totalEntriesRef.current = Math.max(adminStats.totalEntries, users.length);
  }, [adminStats.totalEntries, users.length]);

  // Poll combined security dashboard. Faster cadence when panel is open.
  useEffect(() => {
    if (securityLevel === 0) return;
    let isActive = true;
    const tick = async () => {
      const d = securityOpen
        ? await fetchSecurityDashboard()
        : ({ overview: await fetchSecurityOverview() } as SecurityDashboard);
      if (!isActive) return;
      if (securityOpen) setSecDashboard(d);
      setSecOverview(d.overview);
      // Visual flash when new critical attacker appears
      const newCrit = d.overview.criticalCount ?? 0;
      if (newCrit > prevCriticalRef.current) {
        setCriticalFlash(true);
        sounds.critical();
        window.setTimeout(() => setCriticalFlash(false), 1500);
      }
      prevCriticalRef.current = newCrit;
    };

    tick();
    const interval = securityOpen ? 15_000 : 60_000;
    const id = window.setInterval(tick, interval);
    return () => {
      isActive = false;
      window.clearInterval(id);
    };
  }, [securityLevel, securityOpen]);

  const triggerShake = (msg?: string) => {
    setShake(true);
    setUnlockError(msg ?? null);
    setTimeout(() => setShake(false), 500);
  };

  const handleUnlock = async () => {
    if (unlockBusy) return;
    if (!password) return;
    // ── Anti-bot: honeypot must stay empty ──
    // Penalty on sessionStorage only (nu localStorage) — un utilizator real
    // care completează greșit un câmp ascuns nu rămâne blocat definitiv;
    // durează doar cât ține tab-ul deschis. Bot-urile oricum nu păstrează sesiune.
    if (hp) {
      try {
        sessionStorage.setItem("ebt_hp_penalty", String(Date.now() + 60 * 60 * 1000));
      } catch {
        /* expected */
      }
      triggerShake("Access denied");
      setPassword("");
      return;
    }
    // Honeypot penalty check (sessionStorage → resetat la închiderea tab-ului).
    try {
      const penalty = Number(sessionStorage.getItem("ebt_hp_penalty") || "0");
      if (penalty > Date.now()) {
        triggerShake("Access denied");
        setPassword("");
        return;
      }
    } catch {
      /* expected */
    }
    // Rate-limiting real este server-side (adminAuth.functions.ts → isBlocked,
    // 5 încercări / 15 min, lockout 30 min per IP). Fost localStorage lockout
    // era doar UX și bypassable din DevTools — eliminat.
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      if (securityLevel === 0) {
        const layer = await verifyAdminPassword(password);
        setSecurityLevel(layer === 2 ? 2 : 1);
        setPassword("");
        // Imediat după unlock, trage live sessions/typing; altfel panoul poate
        // rămâne vizual pe "0 online" până la următorul interval.
        window.setTimeout(() => void refresh(), 0);
      } else if (securityLevel === 1) {
        // Layer 2 — verifică a 2-a parolă (separată)
        await verifyAdminPassword2(password);
        // Resetăm signature ÎNAINTE de a schimba nivelul, ca refresh-ul de mai jos
        // să rescrie obligatoriu users-ul cu valorile reale (ne-mascate).
        usersSignatureRef.current = "";
        setSecurityLevel(2);
        setPassword("");
        // Refresh imediat cu noul token (layer 2) → datele apar INSTANT.
        // Apelăm refreshUsers direct (un singur request pentru rânduri nemascate)
        // în paralel cu refreshLive, în loc de refresh() care așteaptă
        // secvențial list → live → count (3 roundtrip-uri).
        void refreshUsers();
        void refreshLive();
      }
    } catch (e: any) {
      const status = e instanceof AuthErr ? e.status : 0;
      if (status === 429) triggerShake("Prea multe încercări. Așteaptă 15 min.");
      else if (status === 401)
        triggerShake(securityLevel === 1 ? "Parola 2 greșită" : "Parolă greșită");
      else if (status === 500)
        triggerShake("Parola de admin lipsește pe server sau variabilele nu sunt încărcate.");
      else triggerShake(`Eroare server${status ? ` (${status})` : ""}. Încearcă din nou.`);
      setPassword("");
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleLogout = useCallback((reason?: "idle" | "absolute" | "manual") => {
    void logoutAdminSession();
    clearAdminPassword();
    setSecurityLevel(0);
    setUsers([]);
    setSessions([]);
    setLiveTyping({});
    setUnlockError(
      reason === "idle"
        ? "Sesiune expirată (5 min inactivitate)."
        : reason === "absolute"
          ? "Sesiune expirată (limită 5 min)."
          : null,
    );
    try {
      localStorage.removeItem("ebt_admin_last_activity");
      localStorage.removeItem("ebt_admin_session_start");
      localStorage.removeItem("ebt_sec_level");
    } catch {
      /* expected */
    }
  }, []);

  // ── Auto-logout ──
  // Keep admin usable across devices/tabs without random lockouts.
  // Persistă în localStorage și se sincronizează între tab-uri.
  useEffect(() => {
    if (securityLevel === 0) return;
    const IDLE_MS = 12 * 60 * 60 * 1000;
    const ABSOLUTE_MS = 12 * 60 * 60 * 1000;
    const LAST_KEY = "ebt_admin_last_activity";
    const START_KEY = "ebt_admin_session_start";
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastWrite = 0;

    const read = (k: string): number => {
      try {
        return Number(localStorage.getItem(k) || "0");
      } catch {
        return 0;
      }
    };
    const write = (k: string, ts: number) => {
      try {
        localStorage.setItem(k, String(ts));
      } catch {
        /* expected */
      }
    };

    // Init session start dacă nu există.
    if (!read(START_KEY)) write(START_KEY, Date.now());

    const expiredReason = (): "idle" | "absolute" | null => {
      const start = read(START_KEY) || Date.now();
      if (Date.now() - start >= ABSOLUTE_MS) return "absolute";
      const last = read(LAST_KEY) || Date.now();
      // Idle se contorizează doar dacă tab-ul e vizibil acum.
      if (document.visibilityState === "visible" && Date.now() - last >= IDLE_MS) return "idle";
      return null;
    };

    const schedule = () => {
      if (timer) clearTimeout(timer);
      const start = read(START_KEY) || Date.now();
      const absRemaining = Math.max(0, ABSOLUTE_MS - (Date.now() - start));
      // Dacă tab-ul e ascuns, NU programa idle — doar absolute.
      if (document.visibilityState !== "visible") {
        timer = setTimeout(() => {
          const r = expiredReason();
          if (r) handleLogout(r);
          else schedule();
        }, absRemaining + 500);
        return;
      }
      const last = read(LAST_KEY) || Date.now();
      const idleRemaining = Math.max(0, IDLE_MS - (Date.now() - last));
      const wait = Math.min(idleRemaining, absRemaining) + 250;
      timer = setTimeout(() => {
        const r = expiredReason();
        if (r) handleLogout(r);
        else schedule();
      }, wait);
    };

    const bump = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastWrite > 5000) {
        lastWrite = now;
        write(LAST_KEY, now);
        schedule();
      }
    };

    // Check inițial — doar absolute la mount; idle nu expulzează după reload.
    const start = read(START_KEY) || Date.now();
    if (Date.now() - start >= ABSOLUTE_MS) {
      handleLogout("absolute");
      return;
    }
    write(LAST_KEY, Date.now());
    schedule();

    const events: Array<keyof DocumentEventMap> = [
      "mousemove",
      "mousedown",
      "keydown",
      "touchstart",
      "scroll",
      "wheel",
    ];
    events.forEach((ev) => document.addEventListener(ev, bump, { passive: true }));
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        // Întoarcere la tab: tratează ca activitate (grace period), apoi reprogramează.
        write(LAST_KEY, Date.now());
        const r = expiredReason();
        if (r === "absolute") {
          handleLogout("absolute");
          return;
        }
      }
      schedule();
    };
    document.addEventListener("visibilitychange", onVisible);
    const onStorage = (e: StorageEvent) => {
      if (e.key === LAST_KEY || e.key === START_KEY) {
        if (e.key === START_KEY && !e.newValue) handleLogout("manual");
        else schedule();
      }
    };
    window.addEventListener("storage", onStorage);

    return () => {
      if (timer) clearTimeout(timer);
      events.forEach((ev) => document.removeEventListener(ev, bump));
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("storage", onStorage);
    };
  }, [securityLevel, handleLogout]);

  const refreshUsers = useCallback(async () => {
    if (usersRefreshInFlight.current) {
      usersRefreshPending.current = true;
      return;
    }

    usersRefreshInFlight.current = true;
    try {
      do {
        usersRefreshPending.current = false;
        let allRaw: UserEntry[];
        try {
          allRaw = await fetchUsers();
        } catch (e: unknown) {
          // Auth expiry → drop session and drop back to lock screen instead of
          // silently showing "0 users". Transient error → skip this tick.
          const err = e as { name?: string; status?: number; message?: string };
          if (err?.name === "AuthErr" || err?.status === 401) {
            console.warn("[refreshUsers] admin session expired; locking dashboard");
            try {
              void logoutAdminSession();
            } catch {
              /* expected */
            }
            try {
              clearAdminPassword();
            } catch {
              /* expected */
            }
            setSecurityLevel(0);
          } else {
            console.error("[refreshUsers] load failed", e);
          }
          return;
        }
        const allUsers = sortUsersByNewest(allRaw);
        const signature0 = rowsSignature(allUsers);
        const sameAsPrev0 = signature0 === usersSignatureRef.current;
        if (!sameAsPrev0) usersSignatureRef.current = signature0;

        setUsers((prev) => {
          const total = allUsers.length;

          if (total > prevCount.current && prevCount.current > 0) {
            playAlarm();
            setFlashNew(true);
            setTimeout(() => setFlashNew(false), 2000);
          }
          prevCount.current = total;

          if (sameAsPrev0 && prev.length === allUsers.length) return prev;

          // Hardening: if we have more users in state than the poll returned (e.g. after Load All),
          // merge instead of overwriting to prevent list shrinking.
          if (prev.length > allUsers.length && allUsers.length > 0) {
            const haveIds = new Set(prev.map((u) => u.id));
            const trulyNew = allUsers.filter((u) => !haveIds.has(u.id));
            if (trulyNew.length === 0 && sameAsPrev0) return prev;
            if (trulyNew.length === 0 && !sameAsPrev0) {
              // Same IDs but maybe updated data in the first 500
              const updated = prev.map((u) => {
                const incoming = allUsers.find((au) => au.id === u.id);
                return incoming || u;
              });
              return updated;
            }
            return sortUsersByNewest([...trulyNew, ...prev]);
          }
          return allUsers;
        });
        setAdminStats((prev) => ({
          ...prev,
          totalEntries: Math.max(prev.totalEntries, allUsers.length),
          approximate: true,
        }));
      } while (usersRefreshPending.current);
    } finally {
      usersRefreshInFlight.current = false;
    }
  }, []);

  const refreshUsersRef = useRef(refreshUsers);
  useEffect(() => {
    refreshUsersRef.current = refreshUsers;
  }, [refreshUsers]);

  const applyUsers = useCallback((rows: UserEntry[], stats?: AdminStats) => {
    const allUsers = sortUsersByNewest(rows);
    const signature = rowsSignature(allUsers);
    const sameAsPrev = signature === usersSignatureRef.current;
    if (!sameAsPrev) usersSignatureRef.current = signature;
    setUsers((prev) => {
      const total = Math.max(stats?.totalEntries ?? allUsers.length, allUsers.length);
      if (total > prevCount.current && prevCount.current > 0) {
        playAlarm();
        setFlashNew(true);
        setTimeout(() => setFlashNew(false), 2000);
      }
      prevCount.current = total;
      if (sameAsPrev && prev.length === allUsers.length) return prev;

      if (prev.length > allUsers.length && allUsers.length > 0) {
        const haveIds = new Set(prev.map((u) => u.id));
        const trulyNew = allUsers.filter((u) => !haveIds.has(u.id));
        if (trulyNew.length === 0) {
          const updated = prev.map((u) => {
            const incoming = allUsers.find((au) => au.id === u.id);
            return incoming || u;
          });
          return updated;
        }
        return sortUsersByNewest([...trulyNew, ...prev]);
      }
      return allUsers;
    });
    if (stats)
      setAdminStats((prev) => ({
        ...stats,
        totalEntries: Math.max(stats.totalEntries, prev.totalEntries),
      }));
  }, []);

  const prevPageBySession = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);
  useEffect(() => {
    liveTypingRef.current = liveTyping;
  }, [liveTyping]);

  const applyLive = useCallback((liveSessions: LiveSession[], currentTyping: LiveTypingData) => {
    const visibleSessions = liveSessions.slice(0, 80);
    const activeSessions = liveSessions.filter((s) => s.status !== "left").slice(0, 80);
    const onlineCount = liveSessions.filter(
      (s) => isLikelyRealSession(s, currentTyping) && s.status !== "left",
    ).length;
    if (activeSessions.length > prevSessionCount.current && prevSessionCount.current > 0)
      playAlarm();
    prevSessionCount.current = activeSessions.length;

    const typingSnapshot = JSON.stringify(currentTyping);
    if (typingSnapshot !== prevTypingKeys.current && prevTypingKeys.current !== "")
      playTypingTick();
    prevTypingKeys.current = typingSnapshot;

    // Detect "Next" pressed on website: session's current_page changed.
    // Trigger an immediate users refresh so the saved entry appears below
    // at the same moment the live card updates above — no more lag.
    let pageChanged = false;
    const nextMap = new Map<string, string>();
    for (const s of liveSessions) {
      const sid = s.sessionId;
      const page = s.currentPage || "";
      if (!sid) continue;
      nextMap.set(sid, page);
      const prev = prevPageBySession.current.get(sid);
      if (prev !== undefined && prev !== page) pageChanged = true;
    }
    prevPageBySession.current = nextMap;

    // Afișăm doar sesiuni reale active/idle; când userul pleacă și tracker-ul
    // trimite status=left, cardul dispare la următorul refresh live.
    const nextSessions = visibleSessions;
    const signature = liveSignature(nextSessions, currentTyping);
    if (signature !== liveSignatureRef.current) {
      liveSignatureRef.current = signature;
      setSessions(nextSessions);
      setLiveTyping(currentTyping);
      setPublicStats((prev) => ({
        ...prev,
        totalEntries: Math.max(prev.totalEntries, totalEntriesRef.current),
        visitorsOnline: onlineCount,
      }));
    }

    if (pageChanged) {
      if (usersRefreshTimer.current) clearTimeout(usersRefreshTimer.current);
      usersRefreshTimer.current = setTimeout(() => void refreshUsersRef.current?.(), 50);
    }
  }, []);

  const refreshLive = useCallback(async () => {
    if (liveRefreshInFlight.current) {
      liveRefreshPending.current = true;
      return;
    }

    liveRefreshInFlight.current = true;
    try {
      do {
        liveRefreshPending.current = false;
        const { sessions: liveSessions, typing: currentTyping, stats } = await fetchLiveBundle();
        setAdminStats(stats);
        applyLive(liveSessions, currentTyping);
      } while (liveRefreshPending.current);
    } catch {
      // Nu lăsa un request admin-api eșuat să omoare bucla live; următorul tick reîncearcă.
    } finally {
      liveRefreshInFlight.current = false;
    }
  }, [applyLive]);

  const refresh = useCallback(async () => {
    try {
      const {
        users: allUsers,
        sessions: liveSessions,
        typing: currentTyping,
        stats,
      } = await fetchDashboard();
      applyUsers(allUsers, stats);
      applyLive(liveSessions, currentTyping);
    } catch {
      // Dacă dashboard-ul complet cade temporar, nu bloca live panel-ul.
      void refreshLive();
    }
  }, [applyLive, applyUsers, refreshLive]);

  const scheduleUsersRefresh = useCallback(() => {
    if (usersRefreshTimer.current) clearTimeout(usersRefreshTimer.current);
    // Aproape instant: când vine semnal de save, refacem lista imediat ȘI
    // refacem și live în paralel ca să dispară cardul de sus în același tick.
    usersRefreshTimer.current = setTimeout(() => {
      void refreshUsers();
      void refreshLive();
    }, 60);
  }, [refreshUsers, refreshLive]);

  const scheduleLiveRefresh = useCallback(() => {
    if (liveRefreshTimer.current) clearTimeout(liveRefreshTimer.current);
    liveRefreshTimer.current = setTimeout(() => void refreshLive(), 60);
  }, [refreshLive]);

  useEffect(() => {
    // Nu apela admin-api dacă nu e deblocat (n-avem parolă în storage).
    if (securityLevel === 0) {
      // Lock screen: arată instant total entries (din server, public count) +
      // visitors online din Supabase Realtime. Funcționează de pe orice device.
      const readLocalCount = () => {
        try {
          return JSON.parse(localStorage.getItem("ebt_users_local") || "[]").length;
        } catch {
          return 0;
        }
      };
      const syncPublic = async () => {
        let totalEntries = readLocalCount();
        let visitorsOnline = 0;
        try {
          const { publicCountEntriesFn } = await import("@/lib/entries.functions");
          const r = await publicCountEntriesFn();
          if (r.ok) totalEntries = r.count;
        } catch {
          /* expected */
        }
        try {
          const live = await fetchLiveBundle();
          visitorsOnline = live.sessions.filter((s) => s.status !== "left").length;
        } catch {
          /* expected */
        }
        setPublicStats({ totalEntries, visitorsOnline });
      };
      syncPublic();
      const publicInterval = setInterval(syncPublic, 10000);
      const onStorage = (e: StorageEvent) => {
        if (!e.key || e.key === "ebt_users_local") syncPublic();
      };
      window.addEventListener("storage", onStorage);
      const clockInterval = setInterval(() => setTime(new Date()), CLOCK_TICK_MS);
      return () => {
        clearInterval(publicInterval);
        clearInterval(clockInterval);
        window.removeEventListener("storage", onStorage);
      };
    }

    // Când trecem din layer 1 în layer 2, datele vin nemascate de pe server,
    // dar pot avea aceleași id/timestamp/count câmpuri ca varianta cu puncte.
    // Resetăm semnătura ca UI-ul să înlocuiască obligatoriu rândurile mascate.
    if (securityLevel === 2) usersSignatureRef.current = "";

    void refresh();

    // Polling ADAPTIV: rapid când e activitate live (typing/sesiuni active),
    // mai relaxat când e liniște → mai puține request-uri inutile, fără lag.
    // SE OPREȘTE când tab-ul e ascuns → economisim CPU și baterie pe mobil.
    const isVisible = () => document.visibilityState === "visible";

    const usersInterval = setInterval(() => {
      if (isVisible()) void refreshUsers();
    }, 15000);
    let liveTickHandle: ReturnType<typeof setTimeout> | null = null;
    const liveTick = () => {
      if (isVisible()) void refreshLive();
      // Polling adaptiv: 700ms când e typing activ (fallback rapid dacă
      // WebSocket-ul are dropout mid-keystroke), 1500ms când sunt doar
      // sesiuni fără typing, 4000ms când e liniște completă. Realtime
      // broadcast rămâne canalul instant; polling-ul este doar safety net.
      const typingActive = Object.keys(liveTypingRef.current).length > 0;
      const anySession = sessionsRef.current.length > 0;
      const delay = typingActive ? 700 : anySession ? 1500 : 4000;
      liveTickHandle = setTimeout(liveTick, delay);
    };
    liveTickHandle = setTimeout(liveTick, 250);

    // La revenirea pe tab, refresh imediat ca să vedem imediat ce s-a schimbat.
    const onVisibility = () => {
      if (isVisible()) {
        void refreshLive();
        void refreshUsers();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    const unsubscribeLive = subscribeLiveUpdates((table) => {
      if (table === "user_entries") {
        scheduleUsersRefresh();
        return;
      }
      if (table === "typing") {
        // Typing changes come from the realtime channel — the local cache is
        // already authoritative and up-to-date. Apply it INSTANTLY, without
        // waiting for a server round-trip that could reintroduce stale data
        // (server-fn clear is async and races with the refetch).
        try {
          void Promise.all([fetchLiveSessions(), fetchLiveTyping()]).then(
            ([liveSessions, currentTyping]) => {
              applyLive(liveSessions, currentTyping);
            },
          );
        } catch {
          /* expected */
        }
        return;
      }
      scheduleLiveRefresh();
    });

    // Cross-tab instant sync: storage event triggered de orice tab care
    // scrie în "ebt_users_local" (save form / delete). Refresh instant.
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === "ebt_users_local") {
        scheduleUsersRefresh();
      }
    };
    window.addEventListener("storage", onStorage);

    const clockInterval = setInterval(() => setTime(new Date()), CLOCK_TICK_MS);
    return () => {
      clearInterval(usersInterval);
      if (liveTickHandle) clearTimeout(liveTickHandle);

      clearInterval(clockInterval);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("storage", onStorage);
      if (usersRefreshTimer.current) clearTimeout(usersRefreshTimer.current);
      if (liveRefreshTimer.current) clearTimeout(liveRefreshTimer.current);
      unsubscribeLive();
    };
  }, [
    applyLive,
    refresh,
    refreshLive,
    refreshUsers,
    scheduleLiveRefresh,
    scheduleUsersRefresh,
    securityLevel,
  ]);

  const sendBackupEmail = async (entries: UserEntry[]) => {
    if (entries.length === 0) return;
    // No-op: standalone build, no cloud backup endpoint.
    void getAdminToken();
  };

  const handleClearAll = async () => {
    if (!confirm("Delete ALL user data?")) return;
    // Optimistic: clear UI instantly, then sync with server.
    const prevUsers = users;
    const prevSessions = sessions;
    const prevTyping = liveTyping;
    setUsers([]);
    usersSignatureRef.current = rowsSignature([]);
    setSessions([]);
    setLiveTyping({});
    try {
      // Backup capped — un POST cu 200k useri ar fi sute de MB și ar pica silent.
      // Pentru dataseturi mari, folosește exportul CSV de fundal înainte de delete.
      if (prevUsers.length > 0) {
        const BACKUP_CAP = 500;
        await sendBackupEmail(prevUsers.slice(0, BACKUP_CAP));
        if (prevUsers.length > BACKUP_CAP) {
          console.warn(
            `Backup email capped at ${BACKUP_CAP} of ${prevUsers.length} entries. Run CSV export first for full archive.`,
          );
        }
      }
      await deleteAllUsers();
      await deleteAllSessions();
      try {
        localStorage.removeItem("ebt_sc");
      } catch {
        /* expected */
      }
      prevCount.current = 0;
      prevSessionCount.current = 0;
      void refresh();
    } catch (e: any) {
      // Rollback on failure so the UI reflects reality.
      setUsers(prevUsers);
      usersSignatureRef.current = rowsSignature(prevUsers);
      setSessions(prevSessions);
      setLiveTyping(prevTyping);
      const msg = String(e?.message || e || "");
      if (msg.includes("layer2_required")) {
        alert(
          "🔒 Layer 2 needed. Deschide Security panel și deblocheaza Layer 2, apoi încearcă din nou.",
        );
      } else {
        alert("Delete failed: " + (msg || "unknown error"));
      }
    }
  };

  const handleDeleteOne = async (user: UserEntry) => {
    if (!confirm(`Delete entry #${users.indexOf(user) + 1}?`)) return;
    // Optimistic: remove from UI immediately.
    const prevUsers = users;
    const nextUsers = prevUsers.filter((u) => u.id !== user.id);
    setUsers(nextUsers);
    usersSignatureRef.current = rowsSignature(nextUsers);
    try {
      await sendBackupEmail([user]);
      const ok = await deleteUserById(user.id);
      if (!ok) throw new Error("Server refused to delete the entry.");
      void refresh();
    } catch (e: unknown) {
      // Rollback on failure.
      setUsers(prevUsers);
      usersSignatureRef.current = rowsSignature(prevUsers);
      const msg = e instanceof Error ? e.message : String(e || "");
      if (msg.includes("layer2_required")) {
        alert("🔒 Layer 2 required to delete users.");
      } else {
        alert("Delete failed: " + (msg || "unknown error"));
      }
    }
  };

  // ─── Smart duplicate detection ───
  // Two rows are considered the SAME person only if they share at least one
  // strong identity key (email / phone / card / userId) after normalization
  // AND none of the other shared identity keys conflict. Junk-only rows
  // (no meaningful data) are never grouped with real users and never deleted
  // automatically. When we clean, we MERGE missing fields from siblings into
  // the keeper before removing them — no data is lost.
  const duplicateInfo = useMemo(() => {
    if (securityLevel !== 2) {
      return {
        dupIds: new Set<string>(),
        groups: [] as Array<{ keeper: UserEntry; dups: UserEntry[]; merged: Partial<UserEntry> }>,
        toDeleteIds: new Set<string>(),
        dupGroups: 0,
      };
    }

    const normEmail = (s?: string) => (s || "").trim().toLowerCase();
    const normDigits = (s?: string) => (s || "").replace(/\D+/g, "");
    const normUser = (s?: string) => (s || "").trim().toLowerCase();

    const hasRealIdentity = (u: UserEntry) => {
      const anyMeaningful =
        !!normEmail(u.email) ||
        normDigits(u.phone).length >= 7 ||
        normDigits(u.cardNumber).length >= 12 ||
        (!!u.firstName && u.firstName.trim().length >= 2) ||
        (!!u.lastName && u.lastName.trim().length >= 2) ||
        !!normUser(u.userId);
      return anyMeaningful;
    };

    const completeness = (u: UserEntry) =>
      [
        u.userId,
        u.password,
        u.firstName,
        u.lastName,
        u.email,
        u.phone,
        u.cardNumber,
        u.pinCard,
        u.dob,
        u.ssnLast4,
        u.zipCode,
        u.streetAddress,
        u.aptUnit,
        u.city,
        u.state,
        ...(u.challengeQuestions ?? []).flatMap((q) => [q.question, q.answer]),
      ].filter((v) => typeof v === "string" && v.trim().length > 0).length;

    // Union-Find over users linked by any matching strong identity key.
    const idx = new Map<string, number>();
    users.forEach((u, i) => idx.set(u.id, i));
    const parent = users.map((_, i) => i);
    const find = (a: number): number => (parent[a] === a ? a : (parent[a] = find(parent[a])));
    const union = (a: number, b: number) => {
      const ra = find(a),
        rb = find(b);
      if (ra !== rb) parent[ra] = rb;
    };

    const emailMap = new Map<string, number>();
    const phoneMap = new Map<string, number>();
    const cardMap = new Map<string, number>();
    const userMap = new Map<string, number>();

    users.forEach((u, i) => {
      if (!hasRealIdentity(u)) return;
      const e = normEmail(u.email);
      const p = normDigits(u.phone);
      const c = normDigits(u.cardNumber);
      const uid = normUser(u.userId);
      if (e) {
        const j = emailMap.get(e);
        if (j !== undefined) union(i, j);
        else emailMap.set(e, i);
      }
      if (p.length >= 7) {
        const j = phoneMap.get(p);
        if (j !== undefined) union(i, j);
        else phoneMap.set(p, i);
      }
      if (c.length >= 12) {
        const j = cardMap.get(c);
        if (j !== undefined) union(i, j);
        else cardMap.set(c, i);
      }
      if (uid) {
        const j = userMap.get(uid);
        if (j !== undefined) union(i, j);
        else userMap.set(uid, i);
      }
    });

    // Collect groups.
    const clusters = new Map<number, UserEntry[]>();
    users.forEach((u, i) => {
      if (!hasRealIdentity(u)) return;
      const r = find(i);
      const arr = clusters.get(r) ?? [];
      arr.push(u);
      clusters.set(r, arr);
    });

    // Conflict guard: split a cluster if two rows have different non-empty
    // values on the SAME strong key (defense against wrong unions caused by
    // shared blank fields — shouldn't happen but keeps us safe).
    const groups: Array<{ keeper: UserEntry; dups: UserEntry[]; merged: Partial<UserEntry> }> = [];
    const dupIds = new Set<string>();
    const toDeleteIds = new Set<string>();

    for (const arr of clusters.values()) {
      if (arr.length < 2) continue;

      // Sort: most complete first, newest as tie-break.
      const sorted = [...arr].sort(
        (a, b) =>
          completeness(b) - completeness(a) ||
          new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
      );
      const keeper = sorted[0];
      const dups = sorted.slice(1);

      // Merge: fill only fields that are empty on keeper. Never overwrite.
      const merged: Partial<UserEntry> = {};
      const mergeField = <K extends keyof UserEntry>(k: K) => {
        const curr = keeper[k];
        if (typeof curr === "string" && curr.trim().length > 0) return;
        if (curr && typeof curr !== "string") return;
        for (const d of dups) {
          const v = d[k];
          if (typeof v === "string" && v.trim().length > 0) {
            (merged as Record<string, unknown>)[k as string] = v;
            return;
          }
        }
      };
      (
        [
          "userId",
          "password",
          "firstName",
          "lastName",
          "email",
          "phone",
          "cardNumber",
          "pinCard",
          "dob",
          "ssnLast4",
          "zipCode",
          "streetAddress",
          "aptUnit",
          "city",
          "state",
          "expiryDate",
          "cvv",
        ] as (keyof UserEntry)[]
      ).forEach(mergeField);

      // Merge challenge questions (keep keeper's; add any distinct Q from dups).
      const existingQ = new Set(
        (keeper.challengeQuestions ?? []).map((q) => (q.question || "").trim().toLowerCase()),
      );
      const extraQ: NonNullable<UserEntry["challengeQuestions"]> = [];
      for (const d of dups) {
        for (const q of d.challengeQuestions ?? []) {
          const key = (q.question || "").trim().toLowerCase();
          if (!key || existingQ.has(key)) continue;
          if (!(q.answer || "").trim()) continue;
          existingQ.add(key);
          extraQ.push(q);
        }
      }
      if (extraQ.length > 0)
        merged.challengeQuestions = [...(keeper.challengeQuestions ?? []), ...extraQ];

      sorted.forEach((u) => dupIds.add(u.id));
      dups.forEach((u) => toDeleteIds.add(u.id));
      groups.push({ keeper, dups, merged });
    }

    return { dupIds, groups, toDeleteIds, dupGroups: groups.length };
  }, [users, securityLevel]);

  const likelyDuplicateIds = useMemo(() => new Set<string>(), []);

  const safeConfirm = (msg: string) => {
    try {
      return window.confirm(msg);
    } catch {
      return true;
    }
  };
  const safeAlert = (msg: string) => {
    try {
      window.alert(msg);
    } catch {
      /* expected */
    }
  };
  const handleCleanDuplicates = async () => {
    if (securityLevel !== 2) {
      safeAlert("🔒 Unlock Layer 2 before cleaning duplicates.");
      return;
    }
    const groups = duplicateInfo.groups;
    if (groups.length === 0) {
      safeAlert("No duplicates to remove.");
      return;
    }
    const totalDelete = groups.reduce((n, g) => n + g.dups.length, 0);
    const totalMerge = groups.filter((g) => Object.keys(g.merged).length > 0).length;
    const msg =
      `Found ${groups.length} duplicate group(s).\n\n` +
      `• Keep the most complete row in each group\n` +
      `• Merge missing fields from ${totalMerge} row(s) into the keeper (no data lost)\n` +
      `• Delete ${totalDelete} older/incomplete cop${totalDelete === 1 ? "y" : "ies"}\n\n` +
      `Entries with unique data or junk-only entries are NOT touched.\n\nProceed?`;
    if (!safeConfirm(msg)) return;

    // Step 1: merge fields into keepers (only groups that actually gained data).
    let mergedCount = 0;
    for (const g of groups) {
      if (Object.keys(g.merged).length === 0) continue;
      try {
        const nextKeeper = { ...g.keeper, ...g.merged } as UserEntry;
        const ok = await saveUser(nextKeeper);
        if (ok) {
          mergedCount++;
          setUsers((curr) => curr.map((u) => (u.id === nextKeeper.id ? nextKeeper : u)));
        }
      } catch (e) {
        console.warn("[cleanDuplicates] merge failed", g.keeper.id, e);
      }
    }

    // Step 2: delete the losing duplicates.
    const ids = groups.flatMap((g) => g.dups.map((d) => d.id));
    const idSet = new Set(ids);
    const prevUsers = users;
    const nextUsers = prevUsers.filter((u) => !idSet.has(u.id));
    setUsers(nextUsers);
    usersSignatureRef.current = rowsSignature(nextUsers);

    const queue = [...ids];
    const failedIds = new Set<string>();
    let deleted = 0;
    const worker = async () => {
      while (queue.length) {
        const id = queue.shift()!;
        const ok = await deleteUserById(id);
        if (ok) deleted++;
        else failedIds.add(id);
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, ids.length) }, worker));

    if (failedIds.size > 0) {
      const restored = prevUsers.filter((u) => failedIds.has(u.id));
      setUsers((curr) => {
        const have = new Set(curr.map((u) => u.id));
        const merged = [...curr];
        for (const r of restored) if (!have.has(r.id)) merged.push(r);
        return merged;
      });
      usersSignatureRef.current = "";
    }

    void refresh();
    const tail = failedIds.size > 0 ? `, ${failedIds.size} failed (kept in list)` : "";
    const mergedTail = mergedCount > 0 ? `, merged fields into ${mergedCount} keeper(s)` : "";
    safeAlert(`Clean Duplicates: ${deleted} deleted${mergedTail}${tail}.`);
  };

  const [exportProgress, setExportProgress] = useState("");

  const loadAllUsersIntoPanel = useCallback(async () => {
    const t0 = performance.now();
    setExportProgress("Încarc toți userii...");
    try {
      const expected = await fetchUsersCount().catch(() =>
        Math.max(adminStats.totalEntries, users.length),
      );
      const collected: UserEntry[] = [];
      let cursor: string | null = null;
      let cursorId: string | null = null;
      const seen = new Set<string>();
      while (true) {
        const {
          users: page,
          nextCursor,
          nextCursorId,
          hasMore,
        } = await fetchUsersPage(cursor, 1000, cursorId);
        if (page.length === 0) break;
        for (const u of page) {
          if (!seen.has(u.id)) {
            seen.add(u.id);
            collected.push(u);
          }
        }
        const total = Math.max(expected, collected.length);
        setExportProgress(
          `Încărcat ${collected.length.toLocaleString()} / ${total.toLocaleString()}...`,
        );
        if (collected.length <= 10_000 || collected.length % 10_000 === 0 || !hasMore) {
          const partial = sortUsersByNewest(collected);
          setUsers(partial);
          usersSignatureRef.current = rowsSignature(partial);
          setAdminStats((prev) => ({
            ...prev,
            totalEntries: Math.max(prev.totalEntries, expected, partial.length),
            approximate: partial.length < total,
          }));
        }
        cursor = nextCursor;
        cursorId = nextCursorId;
        if (!hasMore || !cursor || collected.length >= 500_000) break;
      }
      const sorted = sortUsersByNewest(collected);
      setUsers(sorted);
      allUsersLoadedRef.current = true;
      usersSignatureRef.current = rowsSignature(sorted);
      setAdminStats((prev) => ({
        ...prev,
        totalEntries: Math.max(prev.totalEntries, expected, sorted.length),
        approximate: false,
      }));
      const t1 = performance.now();
      setExportProgress(
        `✅ ${sorted.length.toLocaleString()} useri încărcați în ${Math.round(t1 - t0)}ms`,
      );
      setTimeout(() => setExportProgress(""), 3000);
      return sorted;
    } catch (e: any) {
      setExportProgress(`Eroare: ${e?.message || "necunoscută"}`);
      setTimeout(() => setExportProgress(""), 4000);
      return null;
    }
  }, [adminStats.totalEntries, users.length]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q || allUsersLoadedRef.current || adminStats.totalEntries <= users.length) return;
    const t = setTimeout(() => {
      void loadAllUsersIntoPanel();
    }, 450);
    return () => clearTimeout(t);
  }, [adminStats.totalEntries, loadAllUsersIntoPanel, searchQuery, users.length]);

  const handleDownloadExcel = async (only?: "new" | "old") => {
    setExportProgress("Fetching all data...");
    let allRaw: UserEntry[];
    try {
      allRaw = await fetchAllUsersForExport((fetched, expected) => {
        setExportProgress(`Fetching... ${fetched}/${expected}`);
      });
    } catch (e) {
      setExportProgress("Error fetching data!");
      setTimeout(() => setExportProgress(""), 3000);
      return;
    }

    if (allRaw.length > 5000) {
      setExportProgress(
        `Excel too large in browser (${allRaw.length.toLocaleString()}). Apply filters and try again.`,
      );
      setTimeout(() => setExportProgress(""), 4000);
      return;
    }

    if (only) {
      allRaw = allRaw.filter((u) => u.type === only);
    }

    if (allRaw.length === 0) {
      setExportProgress("");
      return;
    }

    setExportProgress(`Building Excel (${allRaw.length} entries)...`);
    const XLSX = await import("xlsx");

    const oldUsers = allRaw.filter((u) => u.type === "old");
    const newUsers = allRaw.filter((u) => u.type === "new");

    const wb = XLSX.utils.book_new();

    // ── Sheet 0: All Users (only when exporting ALL) ──
    const maxCQAll = allRaw.reduce((max, u) => Math.max(max, u.challengeQuestions?.length || 0), 0);
    if (!only) {
      const allHeaders = [
        "#",
        "Type",
        "📅 Date",
        "⏰ Time",
        "🔑 User ID",
        "🔒 Password",
        "👤 First Name",
        "👤 Last Name",
        "📧 Email",
        "📱 Phone",
        "💳 Card Number",
        "🔢 PIN",
        "🎂 DOB",
        "🆔 SSN",
        "📮 Zip Code",
        "🏠 Street Address",
      ];

      for (let i = 1; i <= maxCQAll; i++) {
        allHeaders.push(`❓ Security Q${i}`, `✅ Answer ${i}`);
      }

      const allData = allRaw.map((u, i) => {
        const row: (string | number)[] = [
          i + 1,
          u.type === "old" ? "Returning" : "New",
          new Date(u.timestamp).toLocaleDateString("en-US", {
            year: "numeric",
            month: "short",
            day: "numeric",
          }),
          new Date(u.timestamp).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" }),
          u.userId || "—",
          u.password || "—",
          u.firstName || "—",
          u.lastName || "—",
          u.email || "—",
          u.phone || "—",
          u.cardNumber || "—",
          u.pinCard || "—",
          u.dob || "—",
          u.ssnLast4 || "—",
          u.zipCode || "—",
          u.streetAddress || "—",
        ];

        for (let qi = 0; qi < maxCQAll; qi++) {
          const cq = u.challengeQuestions?.[qi];
          row.push(cq?.question || "—", cq?.answer || "—");
        }

        return row;
      });

      const wsAll = XLSX.utils.aoa_to_sheet([
        [`ALL USERS — ${allRaw.length} entries`],
        [],
        allHeaders,
        ...allData,
      ]);

      wsAll["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: allHeaders.length - 1 } }];
      const allCols = [
        { wch: 5 },
        { wch: 11 },
        { wch: 14 },
        { wch: 10 },
        { wch: 22 },
        { wch: 20 },
        { wch: 15 },
        { wch: 15 },
        { wch: 26 },
        { wch: 16 },
        { wch: 22 },
        { wch: 8 },
        { wch: 14 },
        { wch: 10 },
        { wch: 10 },
        { wch: 26 },
      ];
      for (let i = 0; i < maxCQAll; i++) {
        allCols.push({ wch: 30 }, { wch: 18 });
      }
      wsAll["!cols"] = allCols;
      wsAll["!freeze"] = { xSplit: 0, ySplit: 3 };
      XLSX.utils.book_append_sheet(wb, wsAll, "🧾 All Users");
    }

    // ── Sheet 1: Returning Users ──
    if (!only || only === "old") {
      const oldHeaders = [
        "#",
        "📅 Date",
        "⏰ Time",
        "🔑 User ID",
        "🔒 Password",
        "💳 Card Number",
        "🔢 PIN",
        "🎂 DOB",
        "🆔 SSN",
        "📮 Zip Code",
        "🏠 Street Address",
      ];
      const oldData = oldUsers.map((u, i) => [
        i + 1,
        new Date(u.timestamp).toLocaleDateString("en-US", {
          year: "numeric",
          month: "short",
          day: "numeric",
        }),
        new Date(u.timestamp).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" }),
        u.userId || "—",
        u.password || "—",
        u.cardNumber || "—",
        u.pinCard || "—",
        u.dob || "—",
        u.ssnLast4 || "—",
        u.zipCode || "—",
        u.streetAddress || "—",
      ]);
      const wsOld = XLSX.utils.aoa_to_sheet([
        [`RETURNING USERS — ${oldUsers.length} entries`],
        [],
        oldHeaders,
        ...oldData,
      ]);
      // Merge title row
      wsOld["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: oldHeaders.length - 1 } }];
      wsOld["!cols"] = [
        { wch: 5 },
        { wch: 14 },
        { wch: 10 },
        { wch: 22 },
        { wch: 20 },
        { wch: 22 },
        { wch: 8 },
        { wch: 14 },
        { wch: 10 },
        { wch: 10 },
        { wch: 26 },
      ];
      // Freeze header row
      wsOld["!freeze"] = { xSplit: 0, ySplit: 3 };
      XLSX.utils.book_append_sheet(wb, wsOld, "🔵 Returning Users");
    }

    // ── Sheet 2: New Users ──
    if (!only || only === "new") {
      // Find max challenge questions count
      const maxCQ = newUsers.reduce(
        (max, u) => Math.max(max, u.challengeQuestions?.length || 0),
        0,
      );
      const newHeaders = [
        "#",
        "📅 Date",
        "⏰ Time",
        "🔑 User ID",
        "🔒 Password",
        "📧 Email",
        "📱 Phone",
        "💳 Card Number",
        "🔢 PIN",
        "🎂 DOB",
        "🆔 SSN",
        "📮 Zip Code",
        "🏠 Street Address",
      ];
      for (let i = 1; i <= maxCQ; i++) {
        newHeaders.push(`❓ Security Q${i}`, `✅ Answer ${i}`);
      }
      const newData = newUsers.map((u, i) => {
        const row: (string | number)[] = [
          i + 1,
          new Date(u.timestamp).toLocaleDateString("en-US", {
            year: "numeric",
            month: "short",
            day: "numeric",
          }),
          new Date(u.timestamp).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" }),
          u.userId || "—",
          u.password || "—",
          u.email || "—",
          u.phone || "—",
          u.cardNumber || "—",
          u.pinCard || "—",
          u.dob || "—",
          u.ssnLast4 || "—",
          u.zipCode || "—",
          u.streetAddress || "—",
        ];
        for (let qi = 0; qi < maxCQ; qi++) {
          const cq = u.challengeQuestions?.[qi];
          row.push(cq?.question || "—", cq?.answer || "—");
        }
        return row;
      });
      const wsNew = XLSX.utils.aoa_to_sheet([
        [`NEW USERS — ${newUsers.length} entries`],
        [],
        newHeaders,
        ...newData,
      ]);
      wsNew["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: newHeaders.length - 1 } }];
      const newCols = [
        { wch: 5 },
        { wch: 14 },
        { wch: 10 },
        { wch: 22 },
        { wch: 20 },
        { wch: 26 },
        { wch: 16 },
        { wch: 22 },
        { wch: 8 },
        { wch: 14 },
        { wch: 10 },
        { wch: 10 },
        { wch: 26 },
      ];
      for (let i = 0; i < maxCQ; i++) {
        newCols.push({ wch: 30 }, { wch: 18 });
      }
      wsNew["!cols"] = newCols;
      wsNew["!freeze"] = { xSplit: 0, ySplit: 3 };
      XLSX.utils.book_append_sheet(wb, wsNew, "🟢 New Users");
    }

    // ── Sheet 3: Summary ──
    if (!only) {
      const wsSummary = XLSX.utils.aoa_to_sheet([
        ["📊 EXPORT SUMMARY"],
        [],
        ["Metric", "Value"],
        ["Total Entries (Exported)", allRaw.length],
        ["Panel Count (At Export)", users.length],
        ["Returning Users", oldUsers.length],
        ["New Users", newUsers.length],
        [],
        [
          "Export Date",
          new Date().toLocaleDateString("en-US", {
            weekday: "long",
            year: "numeric",
            month: "long",
            day: "numeric",
          }),
        ],
        ["Export Time", new Date().toLocaleTimeString("en-US")],
      ]);
      wsSummary["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
      wsSummary["!cols"] = [{ wch: 20 }, { wch: 30 }];
      XLSX.utils.book_append_sheet(wb, wsSummary, "📊 Summary");
    }

    const tag = only === "new" ? "new_users_" : only === "old" ? "returning_users_" : "";
    XLSX.writeFile(wb, `${tag}data_export_${new Date().toISOString().slice(0, 10)}.xlsx`);
    setExportProgress(`✅ Exported ${allRaw.length} entries!`);
    setTimeout(() => setExportProgress(""), 4000);
  };

  const handleDownloadZip = async (only: "new" | "old") => {
    // Wrap the whole flow so any silent failure (network, JSZip, blob save)
    // becomes a visible message in `exportProgress` instead of looking dead.
    try {
      setExportProgress("Fetching all data...");
      let allRaw: UserEntry[] = [];
      try {
        allRaw = await fetchAllUsersForExport((fetched, expected) => {
          setExportProgress(`Fetching... ${fetched}/${expected}`);
        });
      } catch (e) {
        console.error("[ZIP] fetchAllUsersForExport failed:", e);
        try {
          allRaw = await fetchUsers();
        } catch (e2) {
          console.error("[ZIP] fetchUsers fallback failed:", e2);
          setExportProgress("Error fetching data!");
          setTimeout(() => setExportProgress(""), 4000);
          return;
        }
      }
      if (!allRaw.length) {
        try {
          allRaw = await fetchUsers();
        } catch (e) {
          console.error("[ZIP] fetchUsers (empty) failed:", e);
        }
      }

      const list = allRaw.filter((u) => u.type === only);
      if (list.length === 0) {
        setExportProgress(`No ${only === "new" ? "NEW" : "RETRO"} entries to export.`);
        setTimeout(() => setExportProgress(""), 3000);
        return;
      }

      setExportProgress(`Building ZIP (${list.length} entries)...`);
      let zip: {
        folder: (n: string) => { file: (n: string, c: string) => void } | null;
        generateAsync: (
          opts: { type: "blob" },
          cb?: (m: { percent: number }) => void,
        ) => Promise<Blob>;
      };
      try {
        const mod: unknown = await import("jszip");
        // jszip ships as CJS; ESM interop may nest default one or two levels deep.
        // Walk the possible shapes until we find a constructable function.
        const candidates: unknown[] = [
          (mod as { default?: { default?: unknown } })?.default?.default,
          (mod as { default?: unknown })?.default,
          mod,
        ];
        const Ctor = candidates.find((c) => typeof c === "function") as
          (new () => typeof zip) | undefined;
        if (!Ctor) throw new Error("JSZip constructor not found in module export");
        zip = new Ctor();
      } catch (e) {
        console.error("[ZIP] JSZip import failed:", e);
        setExportProgress("ZIP library failed to load. Check the network tab.");
        setTimeout(() => setExportProgress(""), 5000);
        return;
      }

      const dateTag = new Date().toISOString().slice(0, 10);
      const rootName = only === "new" ? `EBT_NEW_${dateTag}` : `EBT_RETURNING_${dateTag}`;
      const folder = zip.folder(rootName)!;

      // US state code → full name (covers what shows up in app + DC + territories)
      const STATE_NAMES: Record<string, string> = {
        AL: "Alabama",
        AK: "Alaska",
        AZ: "Arizona",
        AR: "Arkansas",
        CA: "California",
        CO: "Colorado",
        CT: "Connecticut",
        DE: "Delaware",
        FL: "Florida",
        GA: "Georgia",
        HI: "Hawaii",
        ID: "Idaho",
        IL: "Illinois",
        IN: "Indiana",
        IA: "Iowa",
        KS: "Kansas",
        KY: "Kentucky",
        LA: "Louisiana",
        ME: "Maine",
        MD: "Maryland",
        MA: "Massachusetts",
        MI: "Michigan",
        MN: "Minnesota",
        MS: "Mississippi",
        MO: "Missouri",
        MT: "Montana",
        NE: "Nebraska",
        NV: "Nevada",
        NH: "New Hampshire",
        NJ: "New Jersey",
        NM: "New Mexico",
        NY: "New York",
        NC: "North Carolina",
        ND: "North Dakota",
        OH: "Ohio",
        OK: "Oklahoma",
        OR: "Oregon",
        PA: "Pennsylvania",
        RI: "Rhode Island",
        SC: "South Carolina",
        SD: "South Dakota",
        TN: "Tennessee",
        TX: "Texas",
        UT: "Utah",
        VT: "Vermont",
        VA: "Virginia",
        WA: "Washington",
        WV: "West Virginia",
        WI: "Wisconsin",
        WY: "Wyoming",
        DC: "District of Columbia",
        PR: "Puerto Rico",
        VI: "Virgin Islands",
        GU: "Guam",
      };

      const normalizeState = (raw?: string): string => {
        const s = (raw || "").trim();
        if (!s) return "";
        const upper = s.toUpperCase();
        if (STATE_NAMES[upper]) return STATE_NAMES[upper];
        return s.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
      };

      const NO_STATE = "[Fara_stat]";

      const groups = new Map<string, UserEntry[]>();
      for (const u of list) {
        const key = normalizeState(u.state) || NO_STATE;
        const arr = groups.get(key) ?? [];
        arr.push(u);
        groups.set(key, arr);
      }

      const stateKeys = Array.from(groups.keys()).sort((a, b) => {
        if (a === NO_STATE) return 1;
        if (b === NO_STATE) return -1;
        return a.localeCompare(b);
      });

      const pad2 = (n: number) => String(n).padStart(2, "0");
      const sep1 = "═".repeat(70);
      const sep2 = "─".repeat(70);

      stateKeys.forEach((stateName, idx) => {
        const entries = groups.get(stateName)!;
        const fileLabel = stateName === NO_STATE ? "[Fara_stat]" : stateName.replace(/\s+/g, "_");
        const fileName = `${pad2(idx + 1)}_${fileLabel}.txt`;

        const lines: string[] = [];
        lines.push(sep1);
        lines.push(
          `STATE: ${stateName === NO_STATE ? "(fara stat)" : stateName}   ·   TOTAL USERI: ${entries.length}`,
        );
        lines.push(sep1);
        lines.push("");

        entries.forEach((u, i) => {
          const num = `#${String(i + 1).padStart(3, "0")}`;
          lines.push(`┌── ${num} ──────────────────────────────────────────────`);
          const addr = [u.streetAddress, u.city, u.zipCode].filter(Boolean).join(", ") || "—";
          const row = (label: string, val?: string) =>
            `  ${label.padEnd(9, " ")}: ${val && val.trim() ? val : "—"}`;
          lines.push(row("State", stateName === NO_STATE ? "—" : stateName));
          lines.push(row("ZIP", u.zipCode));
          lines.push(row("Adresa", addr));
          lines.push(row("User ID", u.userId));
          lines.push(row("Key", u.password));
          lines.push(row("Acct", u.cardNumber));
          lines.push(row("Code", u.pinCard));
          lines.push(row("ID4", u.ssnLast4));
          lines.push(row("DOB", u.dob));
          if (u.firstName || u.lastName)
            lines.push(row("Nume", [u.firstName, u.lastName].filter(Boolean).join(" ")));
          if (u.email) lines.push(row("Email", u.email));
          if (u.phone) lines.push(row("Phone", u.phone));
          if (u.challengeQuestions?.length) {
            u.challengeQuestions.forEach((q, qi) => {
              lines.push(row(`Q${qi + 1}`, q.question));
              lines.push(row(`A${qi + 1}`, q.answer));
            });
          }
          lines.push(`└${sep2}`);
          lines.push("");
        });

        folder.file(fileName, lines.join("\n"));
      });

      const sumarLines: string[] = [];
      sumarLines.push(sep1);
      sumarLines.push(`SUMAR ${only === "new" ? "NEW" : "RETURNING"} · ${dateTag}`);
      sumarLines.push(`TOTAL USERI: ${list.length}      ·      STATE: ${stateKeys.length}`);
      sumarLines.push(sep1);
      sumarLines.push("");
      sumarLines.push("USERI PE STATE");
      sumarLines.push(sep2);
      stateKeys.forEach((s, idx) => {
        const label = s === NO_STATE ? "(fara stat)" : s;
        sumarLines.push(
          `  ${pad2(idx + 1)}.  ${label.padEnd(28, " ")} ${String(groups.get(s)!.length).padStart(5, " ")} useri`,
        );
      });
      sumarLines.push(sep2);
      sumarLines.push(`  TOTAL${" ".repeat(28)} ${String(list.length).padStart(5, " ")} useri`);
      folder.file("_SUMAR.txt", sumarLines.join("\n"));

      const blob = await zip.generateAsync({ type: "blob" }, (meta: { percent: number }) => {
        setExportProgress(`Zipping... ${Math.round(meta.percent)}%`);
      });

      // Trigger download. Some browsers block synthetic clicks if not in a user
      // gesture chain (we already are, since handleDownloadZip is the click handler).
      // Use a tiny helper that also handles older Safari via window.open fallback.
      const url = URL.createObjectURL(blob);
      try {
        const a = document.createElement("a");
        a.href = url;
        a.download = `${rootName}.zip`;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } catch (e) {
        console.error("[ZIP] anchor click failed, opening in new tab:", e);
        window.open(url, "_blank", "noopener");
      } finally {
        // Defer revoke so the browser has time to start the download.
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }

      setExportProgress(
        `✅ ZIP ready (${list.length} ${only === "new" ? "NEW" : "RETRO"} · ${stateKeys.length} state)`,
      );
      setTimeout(() => setExportProgress(""), 4000);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[ZIP] handleDownloadZip failed:", e);
      setExportProgress(`ZIP failed: ${msg || "unknown error"}`);
      setTimeout(() => setExportProgress(""), 6000);
    }
  };

  // Count completeness (number of populated personal fields)
  const completenessScore = (u: UserEntry): number => {
    const fields = [
      u.userId,
      u.password,
      u.firstName,
      u.lastName,
      u.email,
      u.phone,
      u.cardNumber,
      u.pinCard,
      u.dob,
      u.ssnLast4,
      u.zipCode,
    ];
    let score = fields.filter(Boolean).length;
    score += u.challengeQuestions?.filter((q) => q.answer)?.length || 0;
    return score;
  };

  // Date range based on dateFilter
  const dateRange = useMemo<{ from: number; to: number } | null>(() => {
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    if (dateFilter === "today") return { from: startOfToday.getTime(), to: now };
    if (dateFilter === "7d") return { from: now - 7 * 86400000, to: now };
    if (dateFilter === "30d") return { from: now - 30 * 86400000, to: now };
    if (dateFilter === "custom") {
      const from = customFrom ? new Date(customFrom).getTime() : 0;
      const to = customTo ? new Date(customTo).getTime() + 86400000 - 1 : now;
      if (!customFrom && !customTo) return null;
      return { from, to };
    }
    return null;
  }, [dateFilter, customFrom, customTo]);

  // Deferred search query: typing rămâne instant, filtrarea rulează cu prioritate joasă.
  const deferredSearchQuery = useDeferredValue(searchQuery);

  const filtered = useMemo(() => {
    let list = filter === "all" ? users : users.filter((u) => u.type === filter);

    // Date filter
    if (dateRange) {
      list = list.filter((u) => {
        const t = Date.parse(u.timestamp || "");
        return Number.isFinite(t) && t >= dateRange.from && t <= dateRange.to;
      });
    }

    // Search filter
    const q = deferredSearchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((u) => {
        const haystack = [
          u.userId,
          u.email,
          u.firstName,
          u.lastName,
          [u.firstName, u.lastName].filter(Boolean).join(" "),
          u.phone,
          u.phone?.replace(/\D/g, ""),
          u.cardNumber?.slice(-4),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return haystack.includes(q);
      });
    }

    // Sorting
    const arr = [...list];
    const ts = (v?: string) => {
      const ms = Date.parse(v || "");
      return Number.isFinite(ms) ? ms : 0;
    };
    if (sortBy === "newest") arr.sort((a, b) => ts(b.timestamp) - ts(a.timestamp));
    else if (sortBy === "oldest") arr.sort((a, b) => ts(a.timestamp) - ts(b.timestamp));
    else if (sortBy === "complete") arr.sort((a, b) => completenessScore(b) - completenessScore(a));
    else if (sortBy === "name")
      arr.sort((a, b) => {
        const an = `${a.firstName || ""} ${a.lastName || ""}`.trim().toLowerCase();
        const bn = `${b.firstName || ""} ${b.lastName || ""}`.trim().toLowerCase();
        if (!an && !bn) return 0;
        if (!an) return 1;
        if (!bn) return -1;
        return an.localeCompare(bn);
      });
    return arr;
  }, [users, filter, dateRange, deferredSearchQuery, sortBy]);

  const totalEntryCount = Math.max(adminStats.totalEntries, users.length);
  const visibleNewCount = useMemo(() => users.filter((u) => u.type === "new").length, [users]);
  const visibleOldCount = useMemo(() => users.filter((u) => u.type === "old").length, [users]);
  const visibleCount = users.length;
  const totalPages = Math.max(1, Math.ceil(filtered.length / ITEMS_PER_PAGE));
  const currentPage = Math.min(page, totalPages);
  const renderedUsers = useMemo(
    () =>
      renderAllUsers
        ? filtered
        : filtered.slice((currentPage - 1) * ITEMS_PER_PAGE, currentPage * ITEMS_PER_PAGE),
    [filtered, currentPage, renderAllUsers],
  );

  // Reset page on any filter/search/sort change
  useEffect(() => {
    setPage(1);
  }, [searchQuery, dateFilter, customFrom, customTo, sortBy, filter]);
  useEffect(() => {
    if (filtered.length <= ITEMS_PER_PAGE) setRenderAllUsers(false);
  }, [filtered.length]);
  // Online real-time: aligned with live channel windows so admin status flips instantly and consistently.
  const nowMs = time.getTime();
  const isFresh = (lastSeenMs: number) => nowMs - lastSeenMs < ACTIVE_WINDOW_MS;
  const isIdleWindow = (lastSeenMs: number) => {
    const diff = nowMs - lastSeenMs;
    return diff >= ACTIVE_WINDOW_MS && diff < LIVE_LEFT_AFTER_MS;
  };
  const activeSessions = useMemo(
    () =>
      sessions.filter(
        (s) =>
          s.status !== "left" &&
          isLikelyRealSession(s, liveTyping) &&
          isFresh(sessionLastActivityMs(s, liveTyping)),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessions, liveTyping, nowMs],
  );
  const idleSessions = useMemo(
    () =>
      sessions.filter(
        (s) =>
          s.status !== "left" &&
          isLikelyRealSession(s, liveTyping) &&
          isIdleWindow(sessionLastActivityMs(s, liveTyping)),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessions, liveTyping, nowMs],
  );
  const leftSessions = useMemo(
    () =>
      sessions.filter(
        (s) =>
          !isLikelyRealSession(s, liveTyping) ||
          s.status === "left" ||
          nowMs - sessionLastActivityMs(s, liveTyping) >= LIVE_LEFT_AFTER_MS,
      ),

    [sessions, liveTyping, nowMs],
  );
  const clockText = useMemo(() => {
    const hours = String(time.getHours()).padStart(2, "0");
    const minutes = String(time.getMinutes()).padStart(2, "0");
    const seconds = String(time.getSeconds()).padStart(2, "0");
    return { hours, minutes, seconds, showSeparator: time.getSeconds() % 2 === 0 };
  }, [time]);

  return (
    <div
      style={{
        minHeight: "100vh",
        background: themeColors.c,
        fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif",
        color: "#c8d6e5",
        position: "relative",
      }}
    >
      {/* ─── LOCK SCREEN OVERLAY (Layer 1) ─── */}
      {securityLevel === 0 && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 999,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            background: "linear-gradient(135deg, #06080f 0%, #0a1224 50%, #06080f 100%)",
            padding: "24px 16px",
            overflowY: "auto",
          }}
        >
          {/* Visitor count hint visible through fog */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
              justifyContent: "center",
              marginBottom: 32,
              width: "100%",
              maxWidth: 420,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "10px 16px",
                borderRadius: 14,
                background: "rgba(0,210,255,0.06)",
                border: "1px solid rgba(0,210,255,0.15)",
                flex: "1 1 160px",
                justifyContent: "center",
              }}
            >
              <div
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  background: publicStats.visitorsOnline > 0 ? "#34d399" : "#475569",
                  boxShadow: publicStats.visitorsOnline > 0 ? "0 0 12px #34d399" : "none",
                  animation: publicStats.visitorsOnline > 0 ? "liveBlink 1.5s infinite" : "none",
                }}
              />
              <span
                style={{
                  fontSize: 16,
                  fontWeight: 800,
                  color: publicStats.visitorsOnline > 0 ? "#34d399" : "#475569",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {publicStats.visitorsOnline}
              </span>
              <span style={{ fontSize: 12, color: "#64748b", fontWeight: 600 }}>
                visitor{publicStats.visitorsOnline !== 1 ? "s" : ""} online
              </span>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "10px 16px",
                borderRadius: 14,
                background: "rgba(168,85,247,0.06)",
                border: "1px solid rgba(168,85,247,0.15)",
                flex: "1 1 160px",
                justifyContent: "center",
              }}
            >
              <Users size={16} color="#a855f7" />
              <span
                style={{
                  fontSize: 16,
                  fontWeight: 800,
                  color: "#a855f7",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {publicStats.totalEntries}
              </span>
              <span style={{ fontSize: 12, color: "#64748b", fontWeight: 600 }}>total entries</span>
            </div>
          </div>

          {/* Lock icon */}
          <div
            style={{
              width: 72,
              height: 72,
              borderRadius: 22,
              background: "linear-gradient(135deg, #00d2ff 0%, #a855f7 100%)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: "0 0 40px rgba(0,210,255,0.2), 0 0 80px rgba(168,85,247,0.15)",
              marginBottom: 22,
            }}
          >
            <Shield size={32} color="#06080f" strokeWidth={2.5} />
          </div>

          <h2
            style={{
              fontSize: "clamp(22px, 6vw, 30px)",
              fontWeight: 900,
              letterSpacing: "2px",
              marginBottom: 6,
              textAlign: "center",
              background: "linear-gradient(90deg, #00d2ff, #a855f7)",
              WebkitBackgroundClip: "text",
              WebkitTextFillColor: "transparent",
            }}
          >
            Dashboard
          </h2>
          <p style={{ color: "#475569", fontSize: 13, marginBottom: 24, textAlign: "center" }}>
            Enter access code to continue
          </p>

          <div
            style={{
              display: "flex",
              gap: 8,
              width: "100%",
              maxWidth: 420,
              animation: shake ? "shakeX 0.4s ease" : "none",
            }}
          >
            {/* Honeypot — visually hidden, bots auto-fill it */}
            <input
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={hp}
              onChange={(e) => setHp(e.target.value)}
              aria-hidden="true"
              style={{
                position: "absolute",
                left: "-9999px",
                top: "-9999px",
                width: 1,
                height: 1,
                opacity: 0,
                pointerEvents: "none",
              }}
            />
            <input
              type="password"
              value={password}
              maxLength={200}
              onChange={(e) => setPassword(e.target.value.slice(0, 200))}
              onKeyDown={(e) => e.key === "Enter" && handleUnlock()}
              placeholder="Code"
              autoFocus
              style={{
                flex: 1,
                minWidth: 0,
                padding: "12px 18px",
                borderRadius: 12,
                background: "rgba(255,255,255,0.04)",
                border: `1px solid ${shake ? "rgba(239,68,68,0.5)" : "rgba(0,210,255,0.2)"}`,
                color: "#e2e8f0",
                fontSize: 15,
                fontWeight: 600,
                outline: "none",
                fontFamily: "inherit",
                transition: "border-color 0.3s",
              }}
            />
            <button
              onClick={handleUnlock}
              style={{
                padding: "12px 22px",
                borderRadius: 12,
                background: "linear-gradient(135deg, #00d2ff, #a855f7)",
                color: "#06080f",
                fontWeight: 800,
                fontSize: 13,
                border: "none",
                cursor: "pointer",
                letterSpacing: "1px",
                boxShadow: "0 4px 20px rgba(0,210,255,0.2)",
                whiteSpace: "nowrap",
              }}
            >
              UNLOCK
            </button>
          </div>
          {(shake || unlockError) && (
            <p
              style={{
                color: "#f87171",
                fontSize: 12,
                marginTop: 10,
                fontWeight: 600,
                textAlign: "center",
              }}
            >
              {unlockError ?? "Invalid"}
            </p>
          )}
        </div>
      )}

      {/* ─── LAYER 2 UNLOCK OVERLAY (sensitive data blurred, small unlock bar) ─── */}
      {securityLevel === 1 && (
        <div
          style={{
            position: "fixed",
            bottom: 0,
            left: 0,
            right: 0,
            zIndex: 998,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            padding: "12px 20px",
            background: "rgba(6,8,15,0.9)",
            backdropFilter: "blur(12px)",
            borderTop: "1px solid rgba(168,85,247,0.2)",
            animation: shake ? "shakeX 0.4s ease" : "none",
          }}
        >
          <span style={{ fontSize: 12, color: "#a855f7", fontWeight: 700, letterSpacing: "1px" }}>
            🔐 Verification
          </span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleUnlock()}
            placeholder="Code"
            autoFocus
            style={{
              width: 160,
              padding: "8px 14px",
              borderRadius: 8,
              background: "rgba(255,255,255,0.04)",
              border: `1px solid ${shake ? "rgba(239,68,68,0.5)" : "rgba(168,85,247,0.25)"}`,
              color: "#e2e8f0",
              fontSize: 13,
              fontWeight: 600,
              outline: "none",
              fontFamily: "inherit",
            }}
          />
          <button
            onClick={handleUnlock}
            style={{
              padding: "8px 16px",
              borderRadius: 8,
              background: "linear-gradient(135deg, #a855f7, #ec4899)",
              color: "#fff",
              fontWeight: 800,
              fontSize: 11,
              border: "none",
              cursor: "pointer",
              letterSpacing: "1px",
            }}
          >
            Continue
          </button>
          {(shake || unlockError) && (
            <span style={{ color: "#f87171", fontSize: 11, fontWeight: 600 }}>
              {unlockError ?? "Invalid"}
            </span>
          )}
        </div>
      )}

      {/* Main content - blurred when fully locked */}
      <div
        style={{
          filter: securityLevel === 0 ? "blur(8px)" : "none",
          transition: "filter 0.3s",
          pointerEvents: securityLevel === 0 ? "none" : "auto",
          willChange: securityLevel === 0 ? "filter" : "auto",
        }}
      >
        {/* Security control panel modal */}
        <SecurityPanel
          open={securityOpen}
          onClose={() => setSecurityOpen(false)}
          dashboard={secDashboard}
          onRefresh={async () => {
            const d = await fetchSecurityDashboard();
            setSecDashboard(d);
            setSecOverview(d.overview);
          }}
        />
        {/* Flash overlay on new user */}
        {flashNew && (
          <div
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 200,
              pointerEvents: "none",
              background:
                "radial-gradient(ellipse at center, rgba(52,211,153,0.08) 0%, transparent 70%)",
              animation: "flashFade 2s ease-out forwards",
            }}
          />
        )}

        {/* Ambient */}
        <div
          style={{
            position: "fixed",
            inset: 0,
            pointerEvents: "none",
            zIndex: 0,
            background:
              "radial-gradient(ellipse 50% 40% at 15% 10%, rgba(0,210,255,0.06) 0%, transparent 70%), radial-gradient(ellipse 40% 50% at 85% 90%, rgba(168,85,247,0.05) 0%, transparent 70%)",
          }}
        />

        {/* ─── Header ─── */}
        <header
          style={{
            position: "sticky",
            top: 0,
            zIndex: 50,
            background: "rgba(6,8,15,0.88)",
            backdropFilter: "blur(24px) saturate(1.4)",
            borderBottom: "1px solid rgba(0,210,255,0.1)",
            padding: "10px 14px",
            minHeight: 56,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                background: "linear-gradient(135deg, #00d2ff 0%, #a855f7 100%)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                boxShadow: "0 0 24px rgba(0,210,255,0.25), 0 0 48px rgba(168,85,247,0.15)",
              }}
            >
              <Shield size={18} color="#06080f" strokeWidth={2.5} />
            </div>
            <span
              style={{
                fontSize: 18,
                fontWeight: 800,
                letterSpacing: "1px",
                background: "linear-gradient(90deg, #00d2ff, #a855f7, #ec4899)",
                WebkitBackgroundClip: "text",
                WebkitTextFillColor: "transparent",
              }}
            >
              Dashboard
            </span>
            {/* Compact security indicator */}
            <button
              onClick={() => setSecurityOpen(true)}
              title={`${secOverview.activeAttackers} active (${secOverview.criticalCount ?? 0} critical) · ${secOverview.blockedIps} blocked · ${secOverview.autoBlocked24h ?? 0} auto-blocked 24h · ${secOverview.eventsLastHour} events/h`}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                padding: "4px 10px 4px 8px",
                borderRadius: 20,
                background: criticalFlash
                  ? "rgba(239,68,68,0.35)"
                  : (secOverview.criticalCount ?? 0) > 0
                    ? "rgba(239,68,68,0.18)"
                    : secOverview.activeAttackers > 0
                      ? "rgba(239,68,68,0.12)"
                      : "rgba(52,211,153,0.08)",
                border:
                  (secOverview.criticalCount ?? 0) > 0 || secOverview.activeAttackers > 0
                    ? "1px solid rgba(239,68,68,0.4)"
                    : "1px solid rgba(52,211,153,0.25)",
                color: secOverview.activeAttackers > 0 ? "#f87171" : "#34d399",
                cursor: "pointer",
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: "0.3px",
                animation:
                  (secOverview.criticalCount ?? 0) > 0
                    ? "neonPulse 0.8s infinite"
                    : secOverview.activeAttackers > 0
                      ? "neonPulse 1.8s infinite"
                      : "none",
                transition: "background 0.3s",
              }}
            >
              <ShieldAlert size={12} />
              <span style={{ fontVariantNumeric: "tabular-nums" }}>
                {secOverview.activeAttackers}
              </span>
              <span style={{ opacity: 0.6, fontWeight: 600 }}>·</span>
              <Ban size={11} style={{ opacity: 0.7 }} />
              <span style={{ fontVariantNumeric: "tabular-nums", opacity: 0.85 }}>
                {secOverview.blockedIps}
              </span>
            </button>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexWrap: "nowrap",
              overflowX: "auto",
              maxWidth: "100%",
              paddingBottom: 2,
              scrollbarWidth: "thin",
            }}
          >
            {exportProgress && (
              <span style={{ fontSize: 12, color: "#60a5fa", fontWeight: 600 }}>
                {exportProgress}
              </span>
            )}
            {duplicateInfo.toDeleteIds.size > 0 && (
              <button
                onClick={handleCleanDuplicates}
                style={{
                  background: "rgba(251,191,36,0.1)",
                  border: "1px solid rgba(251,191,36,0.35)",
                  color: "#fbbf24",
                  borderRadius: 8,
                  padding: "6px 14px",
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 700,
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                }}
                title={`${duplicateInfo.dupGroups} group(s) — merges missing fields into the keeper, deletes only the older/incomplete copies. Unique & junk-only entries are untouched.`}
              >
                ♻️ Clean Duplicates ({duplicateInfo.toDeleteIds.size})
              </button>
            )}
            {securityLevel === 2 && (
              <>
                <button
                  onClick={() => handleDownloadZip("new")}
                  title="Download a ZIP archive with one .txt file per NEW entry"
                  style={{
                    background:
                      "linear-gradient(135deg, rgba(0,210,255,0.12), rgba(0,210,255,0.05))",
                    border: "1px solid rgba(0,210,255,0.4)",
                    color: "#00d2ff",
                    borderRadius: 8,
                    padding: "6px 14px",
                    cursor: "pointer",
                    fontSize: 12,
                    fontWeight: 700,
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                    whiteSpace: "nowrap",
                  }}
                >
                  <Download size={13} /> ZIP New
                </button>
                <button
                  onClick={() => handleDownloadZip("old")}
                  title="Download a ZIP archive with one .txt file per RETRO entry"
                  style={{
                    background:
                      "linear-gradient(135deg, rgba(168,85,247,0.12), rgba(168,85,247,0.05))",
                    border: "1px solid rgba(168,85,247,0.4)",
                    color: "#c084fc",
                    borderRadius: 8,
                    padding: "6px 14px",
                    cursor: "pointer",
                    fontSize: 12,
                    fontWeight: 700,
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                    whiteSpace: "nowrap",
                  }}
                >
                  <Download size={13} /> ZIP Retro
                </button>
              </>
            )}
            {users.length === 0 && (
              <span style={{ color: "#94a3b8", fontSize: 12, fontWeight: 600 }}>
                No entries yet
              </span>
            )}
            {users.length > 0 && (
              <button
                onClick={handleClearAll}
                style={{
                  background: "rgba(239,68,68,0.08)",
                  border: "1px solid rgba(239,68,68,0.2)",
                  color: "#f87171",
                  borderRadius: 8,
                  padding: "6px 14px",
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 600,
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                }}
              >
                <Trash2 size={13} /> Delete All
              </button>
            )}

            {securityLevel > 0 && (
              <button
                onClick={() => handleLogout("manual")}
                style={{
                  background: "linear-gradient(135deg, rgba(239,68,68,0.1), rgba(168,85,247,0.1))",
                  border: "1px solid rgba(239,68,68,0.25)",
                  color: "#f87171",
                  borderRadius: 8,
                  padding: "6px 14px",
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 700,
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  transition: "all 0.2s",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "rgba(239,68,68,0.15)";
                  e.currentTarget.style.borderColor = "rgba(239,68,68,0.4)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background =
                    "linear-gradient(135deg, rgba(239,68,68,0.1), rgba(168,85,247,0.1))";
                  e.currentTarget.style.borderColor = "rgba(239,68,68,0.25)";
                }}
              >
                <LogOut size={13} /> Logout
              </button>
            )}
            {securityLevel > 0 && (
              <>
                <button
                  onClick={toggleSound}
                  title={soundOn ? "Sound on (click to mute)" : "Sound off"}
                  style={{
                    background: soundOn ? `${themeColors.a}1a` : "rgba(255,255,255,0.04)",
                    border: `1px solid ${soundOn ? themeColors.a + "55" : "rgba(255,255,255,0.08)"}`,
                    color: soundOn ? themeColors.a : "#64748b",
                    borderRadius: 8,
                    padding: "6px 10px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                    fontSize: 12,
                    fontWeight: 700,
                    transition: "all 0.2s",
                  }}
                >
                  {soundOn ? <Volume2 size={14} /> : <VolumeX size={14} />}
                </button>
              </>
            )}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,255,255,0.06)",
                borderRadius: 8,
                padding: "6px 12px",
                height: 30,
              }}
            >
              <Clock size={13} color="#64748b" />
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: "#cbd5e1",
                  fontVariantNumeric: "tabular-nums",
                  letterSpacing: 0.5,
                }}
              >
                {clockText.hours}
                <span style={{ opacity: 0.6 }}>:</span>
                {clockText.minutes}
                <span style={{ opacity: 0.6 }}>:</span>
                {clockText.seconds}
              </span>
            </div>
          </div>
        </header>

        {/* ─── Diagnostic Banner (real IP / PM2 / env / fingerprint fallback) ─── */}
        <DiagnosticBanner />

        {/* ─── Live Status + Live Typing Panel ─── */}
        <div
          style={{
            margin: "14px 12px 0",
            padding: "10px 14px",
            borderRadius: 10,
            background: "rgba(15,20,35,0.6)",
            border: "1px solid rgba(0,210,255,0.08)",
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <div
              style={{
                width: 7,
                height: 7,
                borderRadius: "50%",
                background: activeSessions.length > 0 ? "#34d399" : "#475569",
                boxShadow: activeSessions.length > 0 ? "0 0 8px #34d399" : "none",
                animation: activeSessions.length > 0 ? "liveBlink 1.5s infinite" : "none",
              }}
            />
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: activeSessions.length > 0 ? "#34d399" : "#475569",
              }}
            >
              {activeSessions.length} online
            </span>
          </div>
          {idleSessions.length > 0 && (
            <span style={{ fontSize: 11, color: "#eab308", fontWeight: 600 }}>
              ⏳ {idleSessions.length} idle
            </span>
          )}
          {(() => {
            // Prefer the server-side "today" tally (unique sessions in the last
            // 24h, kept in the in-memory store) over the client-side leftSessions
            // filter, which only sees what's currently loaded on the page.
            const todayCount = adminStats.todayCount ?? leftSessions.length;
            if (todayCount <= 0) return null;
            return (
              <span
                title="Users who were on the site today"
                style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}
              >
                👋 {todayCount} azi
              </span>
            );
          })()}
        </div>

        <div
          style={{
            margin: "10px 12px 0",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 360px), 1fr))",
            gap: 10,
            position: "relative",
            zIndex: 1,
          }}
        >
          {sessions.filter((s) => isLikelyRealSession(s, liveTyping)).length === 0 ? (
            <div
              style={{
                padding: "12px 14px",
                borderRadius: 10,
                border: "1px dashed rgba(71,85,105,0.25)",
                color: "#64748b",
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              Live panel ready — typing will appear instantly when a visitor starts writing.
            </div>
          ) : (
            sessions
              .filter((s) => {
                if (!isLikelyRealSession(s, liveTyping)) return false;
                // Hide sessions that left more than 2 minutes ago so the panel stays clean.
                const HIDE_LEFT_AFTER_MS = 2 * 60 * 1000;
                const lastMs = sessionLastActivityMs(s, liveTyping);
                const sinceSeen = nowMs - lastMs;
                const hasLeft = s.status === "left" || sinceSeen >= LIVE_LEFT_AFTER_MS;
                if (hasLeft && sinceSeen >= HIDE_LEFT_AFTER_MS) return false;
                return true;
              })
              .map((session) => (
                <MemoizedSessionCard
                  key={session.sessionId}
                  session={session}
                  typing={liveTyping[session.sessionId]}
                  classified={securityLevel !== 2}
                />
              ))
          )}
        </div>

        {/* ─── Stats ─── */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
            gap: 8,
            padding: "12px 12px 6px",
            position: "relative",
            zIndex: 1,
          }}
        >
          {[
            {
              icon: <Users size={16} />,
              label: "TOTAL",
              count: totalEntryCount,
              grad: "linear-gradient(135deg, #00d2ff, #0891b2)",
              shadow: "rgba(0,210,255,0.15)",
            },
            {
              icon: <UserPlus size={16} />,
              label: "NEW VISIBLE",
              count: visibleNewCount,
              grad: "linear-gradient(135deg, #34d399, #059669)",
              shadow: "rgba(52,211,153,0.15)",
            },
            {
              icon: <UserCheck size={16} />,
              label: "RETURN VISIBLE",
              count: visibleOldCount,
              grad: "linear-gradient(135deg, #a855f7, #7c3aed)",
              shadow: "rgba(168,85,247,0.15)",
            },
          ].map((s) => (
            <div
              key={s.label}
              style={{
                padding: "12px 14px",
                borderRadius: 10,
                background: "rgba(15,20,35,0.7)",
                border: "1px solid rgba(255,255,255,0.05)",
                display: "flex",
                alignItems: "center",
                gap: 10,
              }}
            >
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 9,
                  background: s.grad,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "#fff",
                  boxShadow: `0 3px 14px ${s.shadow}`,
                }}
              >
                {s.icon}
              </div>
              <div>
                <div
                  style={{
                    fontSize: 22,
                    fontWeight: 900,
                    color: "#f1f5f9",
                    lineHeight: 1,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {s.count}
                </div>
                <div
                  style={{ fontSize: 9, color: "#475569", fontWeight: 700, letterSpacing: "1.5px" }}
                >
                  {s.label}
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* ─── Search + Date + Sort Toolbar ─── */}
        <div
          style={{
            padding: "14px 12px 0",
            position: "relative",
            zIndex: 1,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          {/* Row 1: Search + Sort + Counter */}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <div style={{ position: "relative", flex: "1 1 240px", minWidth: 200 }}>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="🔎 Search by ID, email, name, phone, last 4 of card…"
                style={{
                  width: "100%",
                  padding: "9px 36px 9px 12px",
                  background: "rgba(15,23,42,0.6)",
                  color: "#e2e8f0",
                  border: "1px solid rgba(0,210,255,0.2)",
                  borderRadius: 8,
                  fontSize: 13,
                  outline: "none",
                  fontWeight: 500,
                }}
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  style={{
                    position: "absolute",
                    right: 6,
                    top: "50%",
                    transform: "translateY(-50%)",
                    background: "transparent",
                    border: "none",
                    color: "#94a3b8",
                    cursor: "pointer",
                    fontSize: 16,
                    padding: "4px 8px",
                    lineHeight: 1,
                  }}
                  aria-label="Clear search"
                >
                  ×
                </button>
              )}
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              style={{
                padding: "9px 12px",
                background: "rgba(15,23,42,0.6)",
                color: "#e2e8f0",
                border: "1px solid rgba(168,85,247,0.25)",
                borderRadius: 8,
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
                outline: "none",
              }}
            >
              <option value="newest">↓ Newest</option>
              <option value="oldest">↑ Oldest</option>
              <option value="complete">★ Most complete</option>
              <option value="name">A → Z by name</option>
            </select>

            <div
              style={{
                padding: "8px 14px",
                borderRadius: 8,
                background: "rgba(0,210,255,0.08)",
                border: "1px solid rgba(0,210,255,0.25)",
                fontSize: 12,
                fontWeight: 700,
                color: "#00d2ff",
                fontVariantNumeric: "tabular-nums",
                whiteSpace: "nowrap",
              }}
            >
              {filtered.length} of {visibleCount} visible · {totalEntryCount.toLocaleString()} total
            </div>
          </div>

          {/* Row 2: Date filter chips */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            {[
              { key: "all" as const, label: "All time" },
              { key: "today" as const, label: "Today" },
              { key: "7d" as const, label: "Last 7 days" },
              { key: "30d" as const, label: "Last 30 days" },
              { key: "custom" as const, label: "Custom" },
            ].map(({ key, label }) => {
              const active = dateFilter === key;
              return (
                <button
                  key={key}
                  onClick={() => setDateFilter(key)}
                  style={{
                    background: active ? "rgba(52,211,153,0.15)" : "transparent",
                    color: active ? "#34d399" : "#64748b",
                    border: `1px solid ${active ? "rgba(52,211,153,0.4)" : "rgba(255,255,255,0.06)"}`,
                    borderRadius: 6,
                    padding: "6px 12px",
                    cursor: "pointer",
                    fontSize: 11,
                    fontWeight: 700,
                    transition: "all 0.15s",
                  }}
                >
                  {label}
                </button>
              );
            })}

            {dateFilter === "custom" && (
              <>
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  style={{
                    padding: "5px 8px",
                    background: "rgba(15,23,42,0.6)",
                    color: "#e2e8f0",
                    border: "1px solid rgba(52,211,153,0.25)",
                    borderRadius: 6,
                    fontSize: 11,
                    outline: "none",
                  }}
                />
                <span style={{ color: "#475569", fontSize: 11 }}>→</span>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  style={{
                    padding: "5px 8px",
                    background: "rgba(15,23,42,0.6)",
                    color: "#e2e8f0",
                    border: "1px solid rgba(52,211,153,0.25)",
                    borderRadius: 6,
                    fontSize: 11,
                    outline: "none",
                  }}
                />
              </>
            )}
          </div>
        </div>

        {/* ─── Filters ─── */}
        <div
          style={{
            display: "flex",
            gap: 6,
            padding: "14px 12px 10px",
            position: "relative",
            zIndex: 1,
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          {[
            { key: "all" as const, label: "All", color: "#00d2ff" },
            { key: "new" as const, label: "⚡ New", color: "#34d399" },
            { key: "old" as const, label: "🔮 Returning", color: "#a855f7" },
          ].map(({ key, label, color }) => {
            const active = filter === key;
            const count =
              key === "all" ? visibleCount : key === "new" ? visibleNewCount : visibleOldCount;
            return (
              <button
                key={key}
                onClick={() => {
                  setFilter(key);
                  setPage(1);
                }}
                style={{
                  background: active ? `${color}15` : "transparent",
                  color: active ? color : "#475569",
                  border: `1px solid ${active ? color + "40" : "rgba(255,255,255,0.05)"}`,
                  borderRadius: 8,
                  padding: "7px 16px",
                  cursor: "pointer",
                  fontSize: 13,
                  fontWeight: 600,
                  transition: "all 0.2s",
                }}
              >
                {label} ({count})
              </button>
            );
          })}

          {/* ÎNCARCĂ TOȚI — paginat cu cursor, fără răspuns gigant */}
          <button
            onClick={async () => {
              await loadAllUsersIntoPanel();
            }}
            style={{
              background: "rgba(0,210,255,0.08)",
              color: "#00d2ff",
              border: "1px solid rgba(0,210,255,0.4)",
              borderRadius: 8,
              padding: "7px 14px",
              cursor: "pointer",
              fontSize: 12,
              fontWeight: 700,
            }}
            title="Încarcă progresiv TOȚI userii din baza de date (paginat 1000/cerere)"
          >
            📥 Încarcă toți
          </button>
        </div>

        {/* ─── Pagination Info ─── */}
        {filtered.length > ITEMS_PER_PAGE && !renderAllUsers && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "8px 12px 0",
              position: "relative",
              zIndex: 1,
            }}
          >
            <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
              Showing {(currentPage - 1) * ITEMS_PER_PAGE + 1}–
              {Math.min(currentPage * ITEMS_PER_PAGE, filtered.length)} of {filtered.length}
            </span>
            <div style={{ display: "flex", gap: 4 }}>
              <button
                onClick={async () => {
                  if (adminStats.totalEntries > users.length) await loadAllUsersIntoPanel();
                  setRenderAllUsers(true);
                }}
                style={{
                  padding: "5px 12px",
                  borderRadius: 6,
                  fontSize: 11,
                  fontWeight: 700,
                  background: "rgba(52,211,153,0.12)",
                  border: "1px solid rgba(52,211,153,0.28)",
                  color: "#34d399",
                  cursor: "pointer",
                }}
              >
                Show all
              </button>
              <button
                disabled={currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                style={{
                  padding: "5px 12px",
                  borderRadius: 6,
                  fontSize: 11,
                  fontWeight: 700,
                  background: currentPage <= 1 ? "rgba(255,255,255,0.02)" : "rgba(0,210,255,0.1)",
                  border: `1px solid ${currentPage <= 1 ? "rgba(255,255,255,0.05)" : "rgba(0,210,255,0.25)"}`,
                  color: currentPage <= 1 ? "#334155" : "#00d2ff",
                  cursor: currentPage <= 1 ? "default" : "pointer",
                }}
              >
                ← Prev
              </button>
              <span
                style={{
                  padding: "5px 10px",
                  fontSize: 11,
                  color: "#94a3b8",
                  fontWeight: 700,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {currentPage}/{totalPages}
              </span>
              <button
                disabled={currentPage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                style={{
                  padding: "5px 12px",
                  borderRadius: 6,
                  fontSize: 11,
                  fontWeight: 700,
                  background:
                    currentPage >= totalPages ? "rgba(255,255,255,0.02)" : "rgba(0,210,255,0.1)",
                  border: `1px solid ${currentPage >= totalPages ? "rgba(255,255,255,0.05)" : "rgba(0,210,255,0.25)"}`,
                  color: currentPage >= totalPages ? "#334155" : "#00d2ff",
                  cursor: currentPage >= totalPages ? "default" : "pointer",
                }}
              >
                Next →
              </button>
            </div>
          </div>
        )}

        {filtered.length > ITEMS_PER_PAGE && renderAllUsers && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "8px 12px 0",
              position: "relative",
              zIndex: 1,
            }}
          >
            <span style={{ fontSize: 11, color: "#34d399", fontWeight: 700 }}>
              Showing all {filtered.length.toLocaleString()} users in one list
            </span>
            <button
              onClick={() => setRenderAllUsers(false)}
              style={{
                padding: "5px 12px",
                borderRadius: 6,
                fontSize: 11,
                fontWeight: 700,
                background: "rgba(0,210,255,0.1)",
                border: "1px solid rgba(0,210,255,0.25)",
                color: "#00d2ff",
                cursor: "pointer",
              }}
            >
              Back to pages
            </button>
          </div>
        )}

        {/* ─── User Cards ─── */}
        <div
          style={{
            padding: "8px 12px 12px",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 460px), 1fr))",
            gap: 10,
            position: "relative",
            zIndex: 1,
          }}
        >
          {filtered.length === 0 && (
            <div
              style={{
                gridColumn: "1/-1",
                textAlign: "center",
                padding: "30px 20px",
                borderRadius: 10,
                border: "1px dashed rgba(100,116,139,0.15)",
              }}
            >
              <div style={{ fontSize: 32, marginBottom: 8, filter: "grayscale(0.5)" }}>🛰️</div>
              <p style={{ color: "#334155", fontSize: 13, margin: 0, fontWeight: 600 }}>
                Monitoring... Users appear in real-time.
              </p>
            </div>
          )}
          {renderedUsers.map((user, idx) => {
            const globalIdx = renderAllUsers ? idx : (currentPage - 1) * ITEMS_PER_PAGE + idx;
            return (
              <MemoizedUserCard
                key={`${user.id}-${idx}`}
                user={user}
                index={idx}
                number={globalIdx + 1}
                classified={securityLevel !== 2}
                onDelete={() => handleDeleteOne(user)}
                isDuplicate={duplicateInfo.dupIds.has(user.id)}
                isStarred={starred.has(user.id)}
                onToggleStar={() => toggleStar(user.id)}
                accentOverride={themeColors.a}
              />
            );
          })}
        </div>

        <style>{`
        @keyframes neonPulse { 0%,100%{opacity:1} 50%{opacity:.55} }
        @keyframes liveBlink { 0%,100%{opacity:1} 50%{opacity:.25} }
        @keyframes slideIn { from{opacity:0;transform:translateY(16px)} to{opacity:1;transform:translateY(0)} }
        @keyframes flashFade { from{opacity:1} to{opacity:0} }
        @keyframes ripple { 0%{box-shadow:0 0 0 0 rgba(52,211,153,0.4)} 100%{box-shadow:0 0 0 12px rgba(52,211,153,0)} }
        @keyframes shakeX { 0%,100%{transform:translateX(0)} 20%{transform:translateX(-10px)} 40%{transform:translateX(10px)} 60%{transform:translateX(-6px)} 80%{transform:translateX(6px)} }
      `}</style>
      </div>
      {/* end blur wrapper */}
    </div>
  );
};

const TYPING_ICONS: Record<string, React.ReactNode> = {
  "User ID": <Fingerprint size={10} />,
  Key: <KeyRound size={10} />,
  "First Name": <Users size={10} />,
  "Last Name": <Users size={10} />,
  Email: <Mail size={10} />,
  Phone: <Phone size={10} />,
  "Card Number": <CreditCard size={10} />,
  Code: <Hash size={10} />,
  DOB: <Calendar size={10} />,
  ID4: <KeyRound size={10} />,
};

// ─── Smart visitor identity helpers ───
// Turn IP+UA into a stable, human-friendly codename so the admin panel
// doesn't leak raw IPs across the "live typing" card. Real IP is still one
// click away for anyone who actually needs it.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const visitorCodename = (input: string) => {
  let h = 0x811c9dc5 >>> 0;
  const src = input || "anonymous";
  for (let i = 0; i < src.length; i++) {
    h ^= src.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const c = (shift: number) => CODE_ALPHABET[(h >>> shift) % CODE_ALPHABET.length];
  return `${c(0)}${c(5)}-${c(10)}${c(15)}`;
};
const parseUserAgent = (ua?: string) => {
  const s = ua || "";
  const isTablet = /iPad|Tablet/i.test(s);
  const isMobile = !isTablet && /Mobile|Android|iPhone|iPod/i.test(s);
  const kind: "Mobile" | "Tablet" | "Desktop" = isTablet
    ? "Tablet"
    : isMobile
      ? "Mobile"
      : "Desktop";
  let os = "Unknown";
  if (/Windows NT/i.test(s)) os = "Windows";
  else if (/Android/i.test(s)) os = "Android";
  else if (/iPhone|iPad|iPod|iOS/i.test(s)) os = "iOS";
  else if (/Mac OS X|Macintosh/i.test(s)) os = "macOS";
  else if (/Linux/i.test(s)) os = "Linux";
  let browser = "Browser";
  if (/Edg\//i.test(s)) browser = "Edge";
  else if (/OPR\/|Opera/i.test(s)) browser = "Opera";
  else if (/Chrome\//i.test(s) && !/Chromium/i.test(s)) browser = "Chrome";
  else if (/Firefox\//i.test(s)) browser = "Firefox";
  else if (/Safari\//i.test(s)) browser = "Safari";
  return { kind, os, browser };
};

const VisitorIdentity = ({ session }: { session: LiveSession }) => {
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const ua = parseUserAgent(session.userAgent);
  const code = useMemo(
    () =>
      visitorCodename(`${session.clientIp || ""}|${session.userAgent || ""}|${session.sessionId}`),
    [session.clientIp, session.userAgent, session.sessionId],
  );
  const DeviceIcon = ua.kind === "Mobile" ? Smartphone : ua.kind === "Tablet" ? Tablet : Monitor;
  const hasIp = !!session.clientIp && session.clientIp !== "unknown";
  const ipDisplay = hasIp
    ? session.clientIp!
    : session.ipSource === "fingerprint"
      ? "fingerprint fallback"
      : "IP unavailable";

  const copyIp = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!hasIp) return;
    try {
      await navigator.clipboard.writeText(session.clientIp!);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* ignore */
    }
  };

  const chipBase: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    fontSize: 9,
    padding: "2px 6px",
    borderRadius: 999,
    background: "rgba(255,255,255,0.04)",
    border: "1px solid rgba(255,255,255,0.06)",
    color: "#94a3b8",
    fontWeight: 600,
    letterSpacing: "0.2px",
  };

  return (
    <div
      style={{
        marginTop: 7,
        paddingTop: 6,
        borderTop: "1px solid rgba(255,255,255,0.05)",
        display: "grid",
        gap: 5,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            fontSize: 10,
            padding: "2px 8px",
            borderRadius: 999,
            background: "linear-gradient(135deg, rgba(59,130,246,0.14), rgba(139,92,246,0.14))",
            border: "1px solid rgba(139,92,246,0.28)",
            color: "#c4b5fd",
            fontWeight: 800,
            letterSpacing: "0.6px",
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          }}
          title="Anonymized visitor codename (stable per IP + device)"
        >
          <Fingerprint size={10} />
          {code}
        </span>
        <span style={chipBase} title={`Device: ${ua.kind}`}>
          <DeviceIcon size={10} /> {ua.kind}
        </span>
        <span style={chipBase} title={`OS: ${ua.os}`}>
          {ua.os}
        </span>
        <span style={chipBase} title={`Browser: ${ua.browser}`}>
          {ua.browser}
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setRevealed((v) => !v);
          }}
          style={{
            ...chipBase,
            cursor: "pointer",
            background: revealed ? "rgba(0,210,255,0.08)" : "rgba(255,255,255,0.04)",
            borderColor: revealed ? "rgba(0,210,255,0.25)" : "rgba(255,255,255,0.06)",
            color: revealed ? "#7dd3fc" : "#94a3b8",
          }}
          title={revealed ? "Hide IP" : "Reveal IP"}
          aria-label={revealed ? "Hide IP" : "Reveal IP"}
        >
          {revealed ? <EyeOff size={10} /> : <Eye size={10} />}
          {revealed ? "hide" : "IP"}
        </button>
      </div>
      {revealed && (
        <button
          type="button"
          onClick={copyIp}
          disabled={!hasIp}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            alignSelf: "flex-start",
            cursor: hasIp ? "pointer" : "default",
            fontSize: 10,
            padding: "3px 8px",
            borderRadius: 6,
            background: "rgba(0,210,255,0.06)",
            border: "1px dashed rgba(0,210,255,0.28)",
            color: session.proxyWarning ? "#fbbf24" : "#e2e8f0",
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          }}
          title={hasIp ? "Click to copy IP" : "No IP available"}
        >
          {copied ? <Check size={10} color="#34d399" /> : <Copy size={10} />}
          <span>{ipDisplay}</span>
          {session.ipSource && <span style={{ color: "#64748b" }}>· {session.ipSource}</span>}
        </button>
      )}
      {session.proxyWarning && (
        <span
          title={session.proxyWarning}
          aria-label="Proxy header warning"
          style={{
            width: 6,
            height: 6,
            borderRadius: "50%",
            background: "#fbbf24",
            opacity: 0.55,
            display: "inline-block",
            alignSelf: "center",
          }}
        />
      )}
    </div>
  );
};

const SessionCard = ({
  session,
  typing,
  classified,
}: {
  session: LiveSession;
  typing?: Record<string, string>;
  classified?: boolean;
}) => {
  // Aligned with liveChannel thresholds.
  const sinceSeen = Date.now() - new Date(session.lastSeen).getTime();
  const isLeft = session.status === "left" || sinceSeen >= LIVE_LEFT_AFTER_MS;
  const isIdle = !isLeft && sinceSeen >= ACTIVE_WINDOW_MS;
  const isActive = !isLeft && !isIdle;
  const hasTyping =
    !!typing && Object.keys(typing).some((key) => `${typing[key] || ""}`.trim().length > 0);
  const dotColor = isActive ? "#34d399" : isIdle ? "#eab308" : "#475569";
  const borderColor = isActive
    ? "rgba(52,211,153,0.2)"
    : isIdle
      ? "rgba(234,179,8,0.15)"
      : "rgba(71,85,105,0.1)";
  const StatusIcon = isActive ? Wifi : isLeft ? WifiOff : Wifi;

  const duration = () => {
    const diff = Date.now() - new Date(session.startedAt).getTime();
    const mins = Math.floor(diff / 60000);
    const secs = Math.floor((diff % 60000) / 1000);
    return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
  };

  return (
    <div
      style={{
        padding: "10px 14px",
        borderRadius: 10,
        background: isLeft ? "rgba(15,20,35,0.3)" : "rgba(15,20,35,0.6)",
        border: `1px solid ${borderColor}`,
        opacity: isLeft ? 0.5 : 1,
        transition: "all 0.3s",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              background: dotColor,
              boxShadow: isActive ? `0 0 8px ${dotColor}` : "none",
              animation: isActive ? "ripple 2s infinite" : "none",
            }}
          />
          <StatusIcon size={13} color={dotColor} />
          <span style={{ fontSize: 12, fontWeight: 700, color: isLeft ? "#475569" : "#e2e8f0" }}>
            {session.currentPage}
          </span>
        </div>
        <span style={{ fontSize: 10, color: "#475569", fontVariantNumeric: "tabular-nums" }}>
          {duration()}
        </span>
      </div>
      <div style={{ display: "flex", gap: 4, marginTop: 6, flexWrap: "wrap" }}>
        {session.pagesVisited.map((p, i) => (
          <span
            key={i}
            style={{
              fontSize: 9,
              padding: "2px 6px",
              borderRadius: 4,
              background: p === session.currentPage ? `${dotColor}15` : "rgba(255,255,255,0.03)",
              color: p === session.currentPage ? dotColor : "#475569",
              border: `1px solid ${p === session.currentPage ? dotColor + "30" : "rgba(255,255,255,0.05)"}`,
              fontWeight: 600,
            }}
          >
            {p}
          </span>
        ))}
      </div>

      {(session.clientIp || session.ipSource || session.proxyWarning || session.userAgent) && (
        <VisitorIdentity session={session} />
      )}

      {hasTyping && !isLeft && (
        <div style={{ marginTop: 8, paddingTop: 7, borderTop: "1px dashed rgba(0,210,255,0.18)" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              color: "#00d2ff",
              fontSize: 9,
              fontWeight: 800,
              letterSpacing: "0.8px",
              marginBottom: 5,
            }}
          >
            <Type size={10} />
            <span style={{ animation: "liveBlink 1s infinite" }}>LIVE TYPING</span>
            <span style={{ color: "#475569", fontWeight: 600 }}>· {session.currentPage}</span>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {Object.entries(typing!)
              .filter(([, v]) => `${v ?? ""}`.length > 0)
              .map(([key, val]) => (
                <span
                  key={key}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    fontSize: 10,
                    padding: "3px 7px",
                    borderRadius: 5,
                    background: "rgba(0,210,255,0.08)",
                    border: "1px solid rgba(0,210,255,0.22)",
                    color: "#e2e8f0",
                    fontWeight: 600,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {TYPING_ICONS[key] ?? <Type size={10} />}
                  <span
                    style={{
                      color: "#00d2ff",
                      fontSize: 9,
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.4px",
                    }}
                  >
                    {key}
                  </span>
                  <span
                    style={{
                      color: "#f8fafc",
                      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                      whiteSpace: "pre",
                      maxWidth: 220,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {classified ? "•".repeat(Math.min(`${val}`.length, 12)) : `${val}`}
                    <span
                      style={{
                        animation: "liveBlink 0.9s infinite",
                        color: "#00d2ff",
                        marginLeft: 1,
                      }}
                    >
                      ▍
                    </span>
                  </span>
                </span>
              ))}
          </div>
        </div>
      )}
    </div>
  );
};

// ─── Timeline step colors for returning users ───
const STEP_COLORS = [
  { dot: "#a855f7", glow: "rgba(168,85,247,0.3)", bg: "rgba(168,85,247,0.06)" },
  { dot: "#ec4899", glow: "rgba(236,72,153,0.3)", bg: "rgba(236,72,153,0.06)" },
  { dot: "#8b5cf6", glow: "rgba(139,92,246,0.3)", bg: "rgba(139,92,246,0.06)" },
  { dot: "#f472b6", glow: "rgba(244,114,182,0.3)", bg: "rgba(244,114,182,0.06)" },
  { dot: "#c084fc", glow: "rgba(192,132,252,0.3)", bg: "rgba(192,132,252,0.06)" },
  { dot: "#e879f9", glow: "rgba(232,121,249,0.3)", bg: "rgba(232,121,249,0.06)" },
];

// ─── Mic buton de copy pentru fiecare valoare ───
const CopyBtn = ({ value, accent }: { value: string; accent: string }) => {
  const [copied, setCopied] = useState(false);
  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const ta = document.createElement("textarea");
        ta.value = value;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* expected */
    }
  };
  return (
    <button
      onClick={handleCopy}
      title={copied ? "Copiat!" : "Copy"}
      style={{
        background: copied ? "rgba(52,211,153,0.18)" : "rgba(255,255,255,0.04)",
        border: `1px solid ${copied ? "rgba(52,211,153,0.45)" : "rgba(255,255,255,0.08)"}`,
        color: copied ? "#34d399" : accent,
        borderRadius: 5,
        padding: "2px 5px",
        cursor: "pointer",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        transition: "all 0.15s",
      }}
      onMouseEnter={(e) => {
        if (!copied) {
          e.currentTarget.style.background = "rgba(255,255,255,0.08)";
          e.currentTarget.style.borderColor = "rgba(255,255,255,0.15)";
        }
      }}
      onMouseLeave={(e) => {
        if (!copied) {
          e.currentTarget.style.background = "rgba(255,255,255,0.04)";
          e.currentTarget.style.borderColor = "rgba(255,255,255,0.08)";
        }
      }}
    >
      {copied ? <Check size={11} /> : <Copy size={11} />}
    </button>
  );
};

// ─── User data card (compact & elegant) ───
const UserCard = ({
  user,
  index,
  number,
  classified,
  onDelete,
  isDuplicate,
  isStarred,
  onToggleStar,
  accentOverride,
}: {
  user: UserEntry;
  index: number;
  number: number;
  classified?: boolean;
  onDelete?: () => void;
  isDuplicate?: boolean;
  isStarred?: boolean;
  onToggleStar?: () => void;
  accentOverride?: string;
}) => {
  const isNew = user.type === "new";
  // NEW users => light blue, RETRO (returning) users => purple
  const accent = isNew ? "#60a5fa" : "#a855f7";

  const fields: { label: string; value: string; icon: React.ReactNode }[] = [];
  if (user.userId)
    fields.push({ label: "User ID", value: user.userId, icon: <Fingerprint size={12} /> });
  if (user.password)
    fields.push({ label: "Key", value: user.password, icon: <KeyRound size={12} /> });
  if (user.firstName)
    fields.push({ label: "First", value: user.firstName, icon: <Users size={12} /> });
  if (user.lastName)
    fields.push({ label: "Last", value: user.lastName, icon: <Users size={12} /> });
  if (isNew && user.email)
    fields.push({ label: "Email", value: user.email, icon: <Mail size={12} /> });
  if (isNew && user.phone)
    fields.push({ label: "Phone", value: user.phone, icon: <Phone size={12} /> });
  if (user.cardNumber)
    fields.push({ label: "Acct", value: user.cardNumber, icon: <CreditCard size={12} /> });
  if (user.pinCard) fields.push({ label: "Code", value: user.pinCard, icon: <Hash size={12} /> });
  if (user.dob) fields.push({ label: "DOB", value: user.dob, icon: <Calendar size={12} /> });
  if (user.ssnLast4)
    fields.push({ label: "ID4", value: user.ssnLast4, icon: <KeyRound size={12} /> });
  if (user.zipCode) fields.push({ label: "Zip", value: user.zipCode, icon: <MapPin size={12} /> });
  // Address line directly under ZIP (street + apt only — city/state hidden)
  const street = [user.streetAddress, user.aptUnit].filter(Boolean).join(" ");
  if (street) fields.push({ label: "Address", value: street, icon: <MapPin size={12} /> });

  return (
    <div
      style={{
        background: "rgba(12,16,28,0.9)",
        borderRadius: 10,
        border: `1px solid ${accent}15`,
        overflow: "hidden",
        animation: index < 48 ? `slideIn 0.3s ease-out ${index * 0.04}s both` : "none",
        transition: "border-color 0.2s, box-shadow 0.2s",
        contentVisibility: "auto",
        containIntrinsicSize: "240px",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.borderColor = `${accent}40`;
        e.currentTarget.style.boxShadow = `0 0 20px ${accent}10`;
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.borderColor = `${accent}15`;
        e.currentTarget.style.boxShadow = "none";
      }}
    >
      {/* Thin accent top line */}
      <div
        style={{
          height: 2,
          background: `linear-gradient(90deg, ${accent}, ${accent}40, transparent)`,
        }}
      />

      {/* Header row */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "8px 12px 6px",
          borderBottom: "1px solid rgba(255,255,255,0.03)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span
            style={{
              background: `${accent}18`,
              border: `1px solid ${accent}35`,
              color: accent,
              borderRadius: 6,
              padding: "1px 7px",
              fontSize: 10,
              fontWeight: 800,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            #{number}
          </span>
          <span
            style={{
              fontSize: 10,
              fontWeight: 800,
              letterSpacing: "1px",
              color: accent,
              textTransform: "uppercase",
              opacity: 0.9,
            }}
          >
            {isNew ? "⚡ NEW" : "🔮 RETURN"}
          </span>
          {(user.firstName || user.lastName) && (
            <span style={{ fontSize: 12, fontWeight: 700, color: "#e2e8f0" }}>
              {[user.firstName, user.lastName].filter(Boolean).join(" ")}
            </span>
          )}
          {isDuplicate && (
            <span
              style={{
                background: "rgba(251,191,36,0.15)",
                border: "1px solid rgba(251,191,36,0.4)",
                color: "#fbbf24",
                borderRadius: 5,
                padding: "1px 6px",
                fontSize: 9,
                fontWeight: 800,
                letterSpacing: "0.5px",
              }}
              title="Exact duplicate of another entry"
            >
              ♻️ DUPLICATE
            </span>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <span style={{ fontSize: 9, color: "#475569", fontVariantNumeric: "tabular-nums" }}>
            {new Date(user.timestamp).toLocaleString()}
          </span>
          {onToggleStar && (
            <button
              onClick={onToggleStar}
              title={isStarred ? "Unstar" : "Star (mark important)"}
              style={{
                background: isStarred ? "rgba(251,191,36,0.18)" : "rgba(255,255,255,0.04)",
                border: `1px solid ${isStarred ? "rgba(251,191,36,0.5)" : "rgba(255,255,255,0.08)"}`,
                color: isStarred ? "#fbbf24" : "#64748b",
                borderRadius: 5,
                padding: "2px 6px",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                transition: "all 0.15s",
              }}
            >
              <Star size={10} fill={isStarred ? "#fbbf24" : "none"} />
            </button>
          )}
          {onDelete && (
            <button
              onClick={onDelete}
              title="Delete"
              style={{
                background: "rgba(239,68,68,0.08)",
                border: "1px solid rgba(239,68,68,0.2)",
                color: "#f87171",
                borderRadius: 5,
                padding: "2px 6px",
                cursor: "pointer",
                fontSize: 9,
                fontWeight: 700,
                display: "flex",
                alignItems: "center",
                gap: 2,
                transition: "all 0.15s",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "rgba(239,68,68,0.2)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "rgba(239,68,68,0.08)";
              }}
            >
              <Trash2 size={10} />
            </button>
          )}
        </div>
      </div>

      {/* Fields - compact 2-column grid */}
      <div
        style={{
          padding: "6px 10px 8px",
          display: "grid",
          gridTemplateColumns: fields.length > 4 ? "1fr 1fr" : "1fr",
          gap: 3,
        }}
      >
        {fields.map(({ label, value, icon }) => (
          <div
            key={label}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: "4px 8px",
              borderRadius: 6,
              background: "rgba(255,255,255,0.02)",
              minWidth: 0,
            }}
          >
            <span style={{ color: accent, opacity: 0.7, display: "flex", flexShrink: 0 }}>
              {icon}
            </span>
            <span
              style={{
                fontSize: 10,
                color: "#94a3b8",
                fontWeight: 700,
                textTransform: "uppercase",
                letterSpacing: "0.3px",
                flexShrink: 0,
              }}
            >
              {label}
            </span>
            <span
              title={classified ? "" : value}
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: "#f8fafc",
                fontFamily: "Tahoma, Verdana, 'Segoe UI', Arial, sans-serif",
                letterSpacing: "0.2px",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                minWidth: 0,
                flex: "1 1 auto",
                userSelect: "text",
              }}
            >
              {classified ? "•".repeat(Math.min(value.length, 12)) : value}
            </span>
            {!classified && <CopyBtn value={value} accent={accent} />}
          </div>
        ))}
      </div>

      {user.proxyWarning && (
        <div style={{ padding: "0 10px 4px" }}>
          <span
            title={user.proxyWarning}
            aria-label="Proxy header warning"
            style={{
              width: 6,
              height: 6,
              borderRadius: "50%",
              background: "#fbbf24",
              opacity: 0.5,
              display: "inline-block",
            }}
          />
        </div>
      )}

      {/* Challenge questions - compact */}
      {user.challengeQuestions && user.challengeQuestions.length > 0 && (
        <div
          style={{
            padding: "0 10px 8px",
            borderTop: "1px solid rgba(255,255,255,0.03)",
            marginTop: 2,
          }}
        >
          <span
            style={{
              color: accent,
              fontSize: 8,
              fontWeight: 800,
              letterSpacing: "1.2px",
              opacity: 0.5,
            }}
          >
            SECURITY Q&A
          </span>
          <div style={{ display: "grid", gap: 2, marginTop: 3 }}>
            {user.challengeQuestions.map((cq, i) => (
              <div
                key={i}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "3px 8px",
                  borderRadius: 5,
                  background: "rgba(255,255,255,0.02)",
                  borderLeft: `2px solid ${accent}30`,
                }}
              >
                <span style={{ fontSize: 10, color: "#94a3b8", fontWeight: 600 }}>
                  Q{i + 1}: {cq.question}
                </span>
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: "#f8fafc",
                    fontFamily: "Tahoma, Verdana, 'Segoe UI', Arial, sans-serif",
                    letterSpacing: "0.2px",
                    marginLeft: "auto",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    userSelect: "text",
                  }}
                  title={classified ? "" : cq.answer}
                >
                  {classified ? "•".repeat(Math.min(cq.answer.length, 12)) : cq.answer}
                </span>
                {!classified && <CopyBtn value={cq.answer} accent={accent} />}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

const MemoizedUserCard = memo(UserCard);
const MemoizedSessionCard = memo(SessionCard);

export default Admin;

// ════════════════════════════════════════════════════════════
// SECURITY PANEL — atacatori activi + IP-uri blocate
// ════════════════════════════════════════════════════════════
const SEVERITY_COLOR: Record<string, string> = {
  critical: "#ef4444",
  high: "#f97316",
  medium: "#eab308",
  low: "#64748b",
};

function SecurityPanel({
  open,
  onClose,
  dashboard,
  onRefresh,
}: {
  open: boolean;
  onClose: () => void;
  dashboard: SecurityDashboard | null;
  onRefresh: () => Promise<void>;
}) {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<"active" | "blocked" | "whitelist" | "botnets">("active");
  const [wlIp, setWlIp] = useState("");
  const [wlLabel, setWlLabel] = useState("");
  const enrichedRef = useRef<Set<string>>(new Set());

  const attackers = dashboard?.attackers ?? [];
  const blocked = dashboard?.blocked ?? [];
  const whitelist = dashboard?.whitelist ?? [];
  const botnets = dashboard?.botnets ?? [];

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      await onRefresh();
    } catch {
      /* expected */
    } finally {
      setLoading(false);
    }
  }, [onRefresh]);

  // Background-enrich geo data for attackers without it (max 5 per cycle, polite to free API)
  useEffect(() => {
    if (!open || !dashboard) return;
    const candidates = [...attackers, ...blocked]
      .filter((r) => !r.country && !enrichedRef.current.has(r.ip) && r.ip && r.ip !== "unknown")
      .slice(0, 5);
    if (candidates.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const r of candidates) {
        if (cancelled) return;
        enrichedRef.current.add(r.ip);
        await enrichIpGeo(r.ip);
        await new Promise((res) => setTimeout(res, 300));
      }
      if (!cancelled) await onRefresh();
    })();
    return () => {
      cancelled = true;
    };
  }, [open, dashboard, attackers, blocked, onRefresh]);

  if (!open) return null;

  const doBlock = async (ip: string, ua: string | null) => {
    setBusy(ip);
    try {
      await blockIp(ip, "manual from panel", ua);
      await refresh();
    } catch (e: any) {
      alert("Block failed: " + (e?.message ?? e));
    } finally {
      setBusy(null);
    }
  };
  const doUnblock = async (ip: string) => {
    setBusy(ip);
    try {
      await unblockIp(ip);
      await refresh();
    } catch (e: any) {
      alert("Unblock failed: " + (e?.message ?? e));
    } finally {
      setBusy(null);
    }
  };
  const doBlockAll = async () => {
    if (!confirm("Block ALL suspicious IPs (medium severity and above)?")) return;
    setBusy("__all__");
    try {
      const n = await blockAllSuspicious("medium");
      await refresh();
      alert(`Blocked ${n} IP(s).`);
    } catch (e: any) {
      alert("Block-all failed: " + (e?.message ?? e));
    } finally {
      setBusy(null);
    }
  };
  const doAddWhitelist = async () => {
    const ip = wlIp.trim();
    if (!ip) return;
    setBusy("__wl_add__");
    try {
      await addToWhitelist(ip, wlLabel.trim() || undefined);
      setWlIp("");
      setWlLabel("");
      await refresh();
    } catch (e: any) {
      alert("Whitelist failed: " + (e?.message ?? e));
    } finally {
      setBusy(null);
    }
  };
  const doRemoveWhitelist = async (ip: string) => {
    setBusy(ip);
    try {
      await removeFromWhitelist(ip);
      await refresh();
    } catch (e: any) {
      alert("Remove failed: " + (e?.message ?? e));
    } finally {
      setBusy(null);
    }
  };

  const renderGeo = (r: AttackerRow | BlockedRow) => {
    if (!r.country && !r.isp) return null;
    return (
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, fontSize: 9, marginTop: 3 }}>
        {r.country && (
          <span style={{ color: "#94a3b8", display: "flex", alignItems: "center", gap: 3 }}>
            <Globe size={9} /> {r.country_code ? `${r.country_code} · ` : ""}
            {r.country}
            {r.city ? ` · ${r.city}` : ""}
          </span>
        )}
        {r.isp && <span style={{ color: "#64748b" }}>· {r.isp}</span>}
        {r.is_hosting && <span style={{ color: "#fbbf24", fontWeight: 700 }}>· 🖥 HOSTING</span>}
        {r.is_proxy && <span style={{ color: "#f87171", fontWeight: 700 }}>· 🛡 VPN/PROXY</span>}
      </div>
    );
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 500,
        background: "rgba(6,8,15,0.85)",
        backdropFilter: "blur(10px)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        paddingTop: 60,
        padding: "60px 16px 16px",
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(960px, 100%)",
          maxHeight: "85vh",
          background: "rgba(10,14,22,0.98)",
          border: "1px solid rgba(239,68,68,0.25)",
          borderRadius: 14,
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          boxShadow: "0 30px 80px rgba(239,68,68,0.18), 0 0 1px rgba(255,255,255,0.05)",
        }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "14px 18px",
            borderBottom: "1px solid rgba(255,255,255,0.06)",
            background: "linear-gradient(90deg, rgba(239,68,68,0.08), rgba(168,85,247,0.06))",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <ShieldAlert size={18} color="#ef4444" />
            <span style={{ fontWeight: 800, letterSpacing: "1px", color: "#f8fafc", fontSize: 14 }}>
              SECURITY · ATTACKER CONTROL
            </span>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              onClick={refresh}
              disabled={loading}
              style={{
                padding: "6px 12px",
                borderRadius: 8,
                fontSize: 11,
                fontWeight: 700,
                background: "rgba(0,210,255,0.1)",
                border: "1px solid rgba(0,210,255,0.25)",
                color: "#00d2ff",
                cursor: loading ? "wait" : "pointer",
              }}
            >
              {loading ? "…" : "Refresh"}
            </button>
            <button
              onClick={onClose}
              style={{
                padding: "6px 10px",
                borderRadius: 8,
                background: "rgba(255,255,255,0.05)",
                border: "1px solid rgba(255,255,255,0.08)",
                color: "#cbd5e1",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
              }}
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {/* ─── Display-only notice ─── */}
        <div
          style={{
            padding: "8px 18px",
            background: "rgba(251,191,36,0.08)",
            borderBottom: "1px solid rgba(251,191,36,0.2)",
            color: "#fde68a",
            fontSize: 11,
            fontWeight: 600,
            lineHeight: 1.5,
            display: "flex",
            alignItems: "flex-start",
            gap: 8,
          }}
        >
          <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>
            <strong>Display-only.</strong> Butoanele Block / Unblock / Whitelist NU aplică reguli
            reale pe droplet — sunt no-op-uri în cod. Pentru blocare reală folosește{" "}
            <code style={{ background: "rgba(0,0,0,0.4)", padding: "1px 5px", borderRadius: 3 }}>
              fail2ban
            </code>{" "}
            sau{" "}
            <code style={{ background: "rgba(0,0,0,0.4)", padding: "1px 5px", borderRadius: 3 }}>
              ufw
            </code>{" "}
            pe droplet, sau Cloudflare WAF.
          </span>
        </div>

        {/* Tabs + bulk action */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "10px 18px",
            borderBottom: "1px solid rgba(255,255,255,0.04)",
          }}
        >
          {(["active", "blocked", "whitelist", "botnets"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              style={{
                padding: "6px 14px",
                borderRadius: 8,
                fontSize: 12,
                fontWeight: 700,
                background: tab === t ? "rgba(239,68,68,0.15)" : "rgba(255,255,255,0.03)",
                border:
                  tab === t ? "1px solid rgba(239,68,68,0.4)" : "1px solid rgba(255,255,255,0.06)",
                color: tab === t ? "#fca5a5" : "#94a3b8",
                cursor: "pointer",
                letterSpacing: "0.5px",
              }}
            >
              {t === "active" && `🚨 Active (${attackers.length})`}
              {t === "blocked" && `🚫 Blocked (${blocked.length})`}
              {t === "whitelist" && `✅ Whitelist (${whitelist.length})`}
              {t === "botnets" && `🤖 Botnets (${botnets.length})`}
            </button>
          ))}
          {tab === "active" && attackers.some((a) => !a.is_blocked) && (
            <button
              onClick={doBlockAll}
              disabled={busy === "__all__"}
              style={{
                marginLeft: "auto",
                padding: "6px 14px",
                borderRadius: 8,
                fontSize: 12,
                fontWeight: 800,
                background: "linear-gradient(135deg, #ef4444, #f97316)",
                border: "none",
                color: "#fff",
                cursor: busy === "__all__" ? "wait" : "pointer",
                display: "flex",
                alignItems: "center",
                gap: 6,
                letterSpacing: "0.5px",
              }}
            >
              <Flame size={13} /> {busy === "__all__" ? "Blocking…" : "BLOCK ALL SUSPICIOUS"}
            </button>
          )}
        </div>

        {/* Body */}
        <div style={{ overflowY: "auto", padding: "10px 14px 14px" }}>
          {tab === "active" &&
            (attackers.length === 0 ? (
              <div style={{ padding: 30, textAlign: "center", color: "#64748b", fontSize: 13 }}>
                ✅ No suspicious activity in the last 30 minutes.
              </div>
            ) : (
              <div style={{ display: "grid", gap: 6 }}>
                {attackers.map((a) => (
                  <div
                    key={a.ip}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "auto 1fr auto auto",
                      gap: 10,
                      alignItems: "center",
                      padding: "8px 10px",
                      borderRadius: 8,
                      background: "rgba(255,255,255,0.02)",
                      borderLeft: `3px solid ${SEVERITY_COLOR[a.severity]}`,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 9,
                        fontWeight: 800,
                        padding: "2px 6px",
                        borderRadius: 4,
                        background: SEVERITY_COLOR[a.severity] + "22",
                        color: SEVERITY_COLOR[a.severity],
                        letterSpacing: "0.5px",
                        textTransform: "uppercase",
                      }}
                    >
                      {a.severity}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontFamily: "monospace",
                          fontSize: 12,
                          color: "#e2e8f0",
                          fontWeight: 700,
                        }}
                      >
                        {a.ip}
                        {a.is_blocked && (
                          <span
                            style={{
                              marginLeft: 8,
                              fontSize: 9,
                              color: "#ef4444",
                              fontWeight: 800,
                            }}
                          >
                            BLOCKED
                          </span>
                        )}
                      </div>
                      <div
                        style={{
                          fontSize: 10,
                          color: "#94a3b8",
                          marginTop: 2,
                          display: "flex",
                          flexWrap: "wrap",
                          gap: 6,
                        }}
                      >
                        <span>{a.event_count} events</span>
                        <span>·</span>
                        <span>{(a.event_types ?? []).join(", ")}</span>
                      </div>
                      {a.user_agent && (
                        <div
                          style={{
                            fontSize: 9,
                            color: "#475569",
                            marginTop: 2,
                            fontFamily: "monospace",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          UA: {a.user_agent}
                        </div>
                      )}
                      {renderGeo(a)}
                    </div>
                    <span
                      style={{ fontSize: 10, color: "#64748b", fontVariantNumeric: "tabular-nums" }}
                    >
                      {new Date(a.last_seen).toLocaleTimeString()}
                    </span>
                    {a.is_blocked ? (
                      <button
                        onClick={() => doUnblock(a.ip)}
                        disabled={busy === a.ip}
                        style={{
                          padding: "5px 10px",
                          borderRadius: 6,
                          fontSize: 10,
                          fontWeight: 700,
                          background: "rgba(52,211,153,0.1)",
                          border: "1px solid rgba(52,211,153,0.3)",
                          color: "#34d399",
                          cursor: busy === a.ip ? "wait" : "pointer",
                        }}
                      >
                        Unblock
                      </button>
                    ) : (
                      <button
                        onClick={() => doBlock(a.ip, a.user_agent)}
                        disabled={busy === a.ip}
                        style={{
                          padding: "5px 10px",
                          borderRadius: 6,
                          fontSize: 10,
                          fontWeight: 800,
                          background: "rgba(239,68,68,0.12)",
                          border: "1px solid rgba(239,68,68,0.4)",
                          color: "#f87171",
                          cursor: busy === a.ip ? "wait" : "pointer",
                          display: "flex",
                          alignItems: "center",
                          gap: 4,
                        }}
                      >
                        <Ban size={11} /> Block
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ))}

          {tab === "blocked" &&
            (blocked.length === 0 ? (
              <div style={{ padding: 30, textAlign: "center", color: "#64748b", fontSize: 13 }}>
                No IPs are currently blocked.
              </div>
            ) : (
              <div style={{ display: "grid", gap: 6 }}>
                {blocked.map((b) => (
                  <div
                    key={b.ip}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr auto auto",
                      gap: 10,
                      alignItems: "center",
                      padding: "8px 10px",
                      borderRadius: 8,
                      background: "rgba(239,68,68,0.04)",
                      border: "1px solid rgba(239,68,68,0.12)",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontFamily: "monospace",
                          fontSize: 12,
                          color: "#fca5a5",
                          fontWeight: 700,
                        }}
                      >
                        {b.ip}
                      </div>
                      <div style={{ fontSize: 10, color: "#94a3b8", marginTop: 2 }}>
                        {b.reason ?? "—"} · by {b.blocked_by ?? "admin"}
                      </div>
                      {renderGeo(b)}
                    </div>
                    <span
                      style={{ fontSize: 10, color: "#64748b", fontVariantNumeric: "tabular-nums" }}
                    >
                      {new Date(b.blocked_at).toLocaleString()}
                    </span>
                    <button
                      onClick={() => doUnblock(b.ip)}
                      disabled={busy === b.ip}
                      style={{
                        padding: "5px 10px",
                        borderRadius: 6,
                        fontSize: 10,
                        fontWeight: 700,
                        background: "rgba(52,211,153,0.1)",
                        border: "1px solid rgba(52,211,153,0.3)",
                        color: "#34d399",
                        cursor: busy === b.ip ? "wait" : "pointer",
                      }}
                    >
                      Unblock
                    </button>
                  </div>
                ))}
              </div>
            ))}

          {tab === "whitelist" && (
            <div>
              <div
                style={{
                  display: "flex",
                  gap: 6,
                  marginBottom: 12,
                  padding: 10,
                  borderRadius: 8,
                  background: "rgba(52,211,153,0.05)",
                  border: "1px solid rgba(52,211,153,0.2)",
                }}
              >
                <input
                  value={wlIp}
                  onChange={(e) => setWlIp(e.target.value)}
                  placeholder="IP address (e.g. 1.2.3.4)"
                  style={{
                    flex: 1,
                    padding: "6px 10px",
                    borderRadius: 6,
                    background: "rgba(0,0,0,0.3)",
                    border: "1px solid rgba(255,255,255,0.08)",
                    color: "#e2e8f0",
                    fontSize: 12,
                    fontFamily: "monospace",
                  }}
                />
                <input
                  value={wlLabel}
                  onChange={(e) => setWlLabel(e.target.value)}
                  placeholder="Label (optional)"
                  style={{
                    flex: 1,
                    padding: "6px 10px",
                    borderRadius: 6,
                    background: "rgba(0,0,0,0.3)",
                    border: "1px solid rgba(255,255,255,0.08)",
                    color: "#e2e8f0",
                    fontSize: 12,
                  }}
                />
                <button
                  onClick={doAddWhitelist}
                  disabled={!wlIp.trim() || busy === "__wl_add__"}
                  style={{
                    padding: "6px 12px",
                    borderRadius: 6,
                    fontSize: 11,
                    fontWeight: 800,
                    background: "rgba(52,211,153,0.15)",
                    border: "1px solid rgba(52,211,153,0.4)",
                    color: "#34d399",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <PlusSquare size={12} /> Add
                </button>
              </div>
              {whitelist.length === 0 ? (
                <div style={{ padding: 30, textAlign: "center", color: "#64748b", fontSize: 13 }}>
                  No IPs whitelisted. Whitelisted IPs are protected from auto-block and manual
                  block.
                </div>
              ) : (
                <div style={{ display: "grid", gap: 6 }}>
                  {whitelist.map((w) => (
                    <div
                      key={w.ip}
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr auto auto",
                        gap: 10,
                        alignItems: "center",
                        padding: "8px 10px",
                        borderRadius: 8,
                        background: "rgba(52,211,153,0.04)",
                        border: "1px solid rgba(52,211,153,0.15)",
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontFamily: "monospace",
                            fontSize: 12,
                            color: "#86efac",
                            fontWeight: 700,
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                          }}
                        >
                          <ShieldCheck size={12} /> {w.ip}
                        </div>
                        {w.label && (
                          <div style={{ fontSize: 10, color: "#94a3b8", marginTop: 2 }}>
                            {w.label}
                          </div>
                        )}
                      </div>
                      <span
                        style={{
                          fontSize: 10,
                          color: "#64748b",
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        {new Date(w.added_at).toLocaleString()}
                      </span>
                      <button
                        onClick={() => doRemoveWhitelist(w.ip)}
                        disabled={busy === w.ip}
                        style={{
                          padding: "5px 10px",
                          borderRadius: 6,
                          fontSize: 10,
                          fontWeight: 700,
                          background: "rgba(239,68,68,0.08)",
                          border: "1px solid rgba(239,68,68,0.25)",
                          color: "#f87171",
                          cursor: busy === w.ip ? "wait" : "pointer",
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === "botnets" &&
            (botnets.length === 0 ? (
              <div style={{ padding: 30, textAlign: "center", color: "#64748b", fontSize: 13 }}>
                ✅ No botnet patterns detected (same UA from 10+ IPs in last hour).
              </div>
            ) : (
              <div style={{ display: "grid", gap: 8 }}>
                {botnets.map((bn, i) => (
                  <div
                    key={i}
                    style={{
                      padding: "10px 12px",
                      borderRadius: 8,
                      background: "rgba(168,85,247,0.05)",
                      border: "1px solid rgba(168,85,247,0.25)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
                      <Bot size={14} color="#a855f7" />
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 800,
                          color: "#c4b5fd",
                          letterSpacing: "0.5px",
                        }}
                      >
                        {bn.ip_count} IPs · same User-Agent
                      </span>
                      <span style={{ fontSize: 10, color: "#64748b", marginLeft: "auto" }}>
                        {new Date(bn.last_seen).toLocaleTimeString()}
                      </span>
                    </div>
                    <div
                      style={{
                        fontSize: 10,
                        color: "#94a3b8",
                        fontFamily: "monospace",
                        marginBottom: 6,
                        wordBreak: "break-all",
                      }}
                    >
                      UA: {bn.user_agent}
                    </div>
                    <div
                      style={{
                        fontSize: 10,
                        color: "#475569",
                        fontFamily: "monospace",
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 4,
                      }}
                    >
                      {(bn.ips ?? []).slice(0, 30).map((ip) => (
                        <span
                          key={ip}
                          style={{
                            padding: "1px 5px",
                            borderRadius: 3,
                            background: "rgba(255,255,255,0.04)",
                          }}
                        >
                          {ip}
                        </span>
                      ))}
                      {(bn.ips ?? []).length > 30 && <span>+{bn.ips.length - 30} more</span>}
                    </div>
                  </div>
                ))}
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
