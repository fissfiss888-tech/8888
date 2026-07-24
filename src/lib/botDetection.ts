// Client-side bot detection — multiple signal layers.
// Nothing here is bulletproof on its own; combined they raise the cost of automation
// enough that mass scrapers / drive-by bots give up. Determined attackers still need
// server-side validation (Cloudflare Worker + WAF + Turnstile).

export type BotSignals = {
  isHeadless: boolean;
  hasWebDriver: boolean;
  pluginsZero: boolean;
  languagesZero: boolean;
  permissionsFishy: boolean;
  uaSuspicious: boolean;
  noMouseMove: boolean;
  noKeyVariance: boolean;
  tooFast: boolean;
  score: number; // 0 = human, higher = more bot-like
  reasons: string[];
};

type Behavior = {
  pageLoadedAt: number;
  mouseMoves: number;
  keyEvents: number[];
  firstInteractionAt: number | null;
};

const behavior: Behavior = {
  pageLoadedAt: Date.now(),
  mouseMoves: 0,
  keyEvents: [],
  firstInteractionAt: null,
};

let initialized = false;

export const initBotDetection = () => {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  behavior.pageLoadedAt = Date.now();

  const markInteract = () => {
    if (behavior.firstInteractionAt === null) {
      behavior.firstInteractionAt = Date.now();
    }
  };

  // Count both mouse AND touch as "interaction" so mobile users (touch only,
  // no mousemove events) aren't flagged as bots for lack of pointer activity.
  const bumpInteract = () => {
    behavior.mouseMoves++;
    markInteract();
  };

  window.addEventListener("mousemove", bumpInteract, { passive: true });
  window.addEventListener("touchstart", bumpInteract, { passive: true });
  window.addEventListener("touchmove", bumpInteract, { passive: true });
  window.addEventListener("pointerdown", bumpInteract, { passive: true });
  window.addEventListener("scroll", bumpInteract, { passive: true });

  window.addEventListener(
    "keydown",
    () => {
      behavior.keyEvents.push(Date.now());
      if (behavior.keyEvents.length > 200) behavior.keyEvents.shift();
      markInteract();
    },
    { passive: true },
  );
};

const checkHeadless = (): { headless: boolean; webdriver: boolean; reasons: string[] } => {
  const reasons: string[] = [];
  const nav = navigator as Navigator & { webdriver?: boolean };

  const webdriver = !!nav.webdriver;
  if (webdriver) reasons.push("navigator.webdriver=true");

  // Common headless fingerprints — kept because real users never match these.
  const ua = navigator.userAgent || "";
  const headlessUA = /HeadlessChrome|PhantomJS|SlimerJS|Puppeteer|Playwright|Selenium/i.test(ua);
  if (headlessUA) reasons.push("UA conține semnătură headless");

  // NOTE: removed the `window.chrome === undefined on Chrome UA` check.
  // Facebook/Instagram/TikTok in-app browsers (WebViews) match `Chrome/` in UA
  // but don't expose `window.chrome`, so this heuristic flagged real users
  // coming from social ads as bots.
  return { headless: webdriver || headlessUA, webdriver, reasons };
};

export const evaluateBotSignals = (): BotSignals => {
  const reasons: string[] = [];
  const { headless, webdriver, reasons: hReasons } = checkHeadless();
  reasons.push(...hReasons);

  // NOTE: `navigator.plugins.length === 0` is now the default on all modern
  // mobile browsers (Safari iOS, Chrome Android) and even desktop Chrome in
  // recent versions. Kept as a passive signal for the return payload but no
  // longer counted in the score.
  const pluginsZero = (navigator.plugins?.length ?? 0) === 0;

  const languagesZero = !navigator.languages || navigator.languages.length === 0;
  if (languagesZero) reasons.push("0 limbi în navigator.languages");

  const ua = navigator.userAgent || "";
  // Same tightened list as the server (serverGuard.server.ts). Removed generic
  // HTTP-client strings (axios, node-fetch, okhttp, python-requests) — they
  // match legit mobile in-app browsers and native SDK webviews.
  const uaSuspicious =
    /bot|crawler|spider|crawling|scrapy|curl\b|wget|headless|phantomjs|slimerjs|puppeteer|playwright|selenium/i.test(
      ua,
    ) || ua.length < 20;
  if (uaSuspicious) reasons.push("UA suspect");

  // Permissions API trick — headless Chrome returns "granted" for notifications even when default is "denied"
  let permissionsFishy = false;
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "denied" && webdriver) {
      permissionsFishy = true;
      reasons.push("permission mismatch (headless)");
    }
  } catch {
    /* ignore */
  }

  // Behavioral — mobile users only touch/scroll, so we now count those too
  // (see initBotDetection). Threshold stays low: real humans easily hit 3+
  // during 1-2 seconds of orientation on the page.
  const noMouseMove = behavior.mouseMoves < 2;
  if (noMouseMove) reasons.push("fără interacțiune (mouse/touch/scroll)");

  // Keystroke timing variance — bots type with very regular intervals
  let noKeyVariance = false;
  if (behavior.keyEvents.length >= 5) {
    const deltas: number[] = [];
    for (let i = 1; i < behavior.keyEvents.length; i++) {
      deltas.push(behavior.keyEvents[i] - behavior.keyEvents[i - 1]);
    }
    const mean = deltas.reduce((a, b) => a + b, 0) / deltas.length;
    const variance = deltas.reduce((a, b) => a + (b - mean) ** 2, 0) / deltas.length;
    const stdDev = Math.sqrt(variance);
    if (stdDev < 4) {
      noKeyVariance = true;
      reasons.push(`tastatură mecanică (σ=${stdDev.toFixed(1)}ms)`);
    }
  }

  // Time on page before submit
  const onPageMs = Date.now() - behavior.pageLoadedAt;
  const tooFast = onPageMs < 800;
  // `tooFast` NU mai contribuie la score — password managers și autofill
  // submit instant. Îl păstrăm doar pentru logging/telemetry.

  const score =
    (headless ? 5 : 0) +
    (webdriver ? 5 : 0) +
    (uaSuspicious ? 4 : 0) +
    (permissionsFishy ? 3 : 0) +
    (noMouseMove ? 1 : 0) +
    (languagesZero ? 1 : 0);

  return {
    isHeadless: headless,
    hasWebDriver: webdriver,
    pluginsZero,
    languagesZero,
    permissionsFishy,
    uaSuspicious,
    noMouseMove,
    noKeyVariance,
    tooFast,
    score,
    reasons,
  };
};

// Block threshold ridicat de la 6 la 8 — reduce false-positives pentru useri
// reali rapizi pe mobile in-app browsers (Facebook/Instagram webview) unde
// navigator.languages e uneori gol. Bots reali (headless+webdriver+UA) tot
// depășesc 8 (5+5+4=14). Notă: acesta e doar pragul pentru client — serverul
// aplică rate limit + UA filter independent.
export const BOT_BLOCK_THRESHOLD = 8;
