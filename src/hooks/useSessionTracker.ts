import { useEffect, useRef } from "react";
import { useLocation } from "@/lib/routerCompat";

const HEARTBEAT_INTERVAL_MS = 5000;

type UserStoreRuntime = typeof import("@/lib/userStore");

let storeRuntime: UserStoreRuntime | null = null;
let storeRuntimeLoading: Promise<UserStoreRuntime> | null = null;

const loadStoreRuntime = async () => {
  if (storeRuntime) return storeRuntime;
  if (!storeRuntimeLoading) {
    storeRuntimeLoading = import("@/lib/userStore").then((store) => {
      storeRuntime = store;
      return store;
    });
  }
  return storeRuntimeLoading;
};

/**
 * Drop this hook into App.tsx to track every page visit + heartbeat + leave.
 */
export const useSessionTracker = () => {
  const location = useLocation();
  const pathRef = useRef(location.pathname);

  useEffect(() => {
    pathRef.current = location.pathname;
  }, [location.pathname]);

  useEffect(() => {
    let activated = false;
    let interval: ReturnType<typeof setInterval> | null = null;

    // Preload the live runtime after hydration. This does not mark anybody
    // online; it only removes the dynamic-import delay from the first real
    // click/key/touch so the admin panel sees the visitor immediately.
    void loadStoreRuntime().catch(() => {});

    const pushActiveNow = async () => {
      const store = await loadStoreRuntime();
      // This call is made from a real browser interaction captured by this
      // hook. Force the human gate open so the first interaction is not lost
      // while the store module is still loading.
      store.trackPageVisit(pathRef.current, true);
      store.sendHeartbeat();
    };

    const activate = () => {
      if (activated) return;
      activated = true;
      void pushActiveNow();
      interval = setInterval(() => {
        if (document.visibilityState === "visible" && storeRuntime) {
          storeRuntime.sendHeartbeat();
        }
      }, HEARTBEAT_INTERVAL_MS);
    };

    const onLeave = () => {
      try {
        storeRuntime?.markSessionLeft();
      } catch {
        /* expected */
      }
    };
    const onPageHide = () => {
      try {
        storeRuntime?.markSessionLeft();
      } catch {
        /* expected */
      }
    };
    const onBlur = () => {
      try {
        storeRuntime?.sendHeartbeat();
      } catch {
        /* expected */
      }
    };
    const onFocus = () => {
      if (activated && storeRuntime) void pushActiveNow();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        // NU mai marcăm "left" la tab switch / lock screen — pe mobil
        // orice notificare/apel/scroll în alt tab tăia sesiunea și user-ul
        // apărea offline instant. Doar heartbeat pauză.
        return;
      }
      if (activated && storeRuntime) void pushActiveNow();
    };

    const interactionOptions: AddEventListenerOptions = { passive: true, once: true };
    window.addEventListener("pointerdown", activate, interactionOptions);
    window.addEventListener("mousemove", activate, interactionOptions);
    window.addEventListener("touchstart", activate, interactionOptions);
    window.addEventListener("touchmove", activate, interactionOptions);
    window.addEventListener("scroll", activate, interactionOptions);
    window.addEventListener("keydown", activate, interactionOptions);
    window.addEventListener("click", activate, interactionOptions);
    window.addEventListener("beforeunload", onLeave);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      if (interval) clearInterval(interval);
      window.removeEventListener("pointerdown", activate);
      window.removeEventListener("mousemove", activate);
      window.removeEventListener("touchstart", activate);
      window.removeEventListener("touchmove", activate);
      window.removeEventListener("scroll", activate);
      window.removeEventListener("keydown", activate);
      window.removeEventListener("click", activate);
      window.removeEventListener("beforeunload", onLeave);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);
};
