import { checkHoneypot } from "@/components/Honeypot";
import { evaluateBotSignals, BOT_BLOCK_THRESHOLD } from "@/lib/botDetection";

export type HoneypotPayload = { _hp_a: string; _hp_b: string; _hp_c: string };

type FormSafetyOk = { ok: true; honeypot: HoneypotPayload };
type FormSafetyBlocked = { ok: false; message: string; retryInMs: number };

export type FormSafetyResult = FormSafetyOk | FormSafetyBlocked;

const emptyHoneypotPayload = (): HoneypotPayload => ({ _hp_a: "", _hp_b: "", _hp_c: "" });

export const runFormSafetyChecks = (
  form: HTMLFormElement,
  _scope?: string,
  _maxAttempts?: number,
  _windowMs?: number,
): FormSafetyResult => {
  // Rate-limit local per-browser eliminat intenționat: bloca useri reali care
  // reveneau pe același dispozitiv. Rate-limit real este pe server
  // (serverGuard.server.ts) unde nu poate fi bypass-uit.

  const hp = checkHoneypot(form);
  if (!hp.ok) {
    // NU mai blocăm client-side: unele extensii de autofill (Bitwarden,
    // LastPass, DuckDuckGo, tastaturi Android 3rd-party, unele tooluri de
    // accessibility) completează orice <input>, inclusiv cele ascunse
    // off-screen. Serverul re-verifică honeypot-ul în `serverGuard.server.ts`
    // (`isHoneypotTripped`) și respinge boții reali acolo. Aici doar logăm,
    // ca să nu penalizăm oameni pentru comportamentul unei extensii.
    console.warn("[anti-bot] honeypot trip (allowed, server verifies):", hp.reason);
  }

  const signals = evaluateBotSignals();
  if (signals.score >= BOT_BLOCK_THRESHOLD) {
    // Bot score rămâne warn-only — heuristicile pot da fals pozitiv pe
    // in-app browsers (Facebook/Instagram WebView). Server-side rate-limit
    // + UA filter (serverGuard.server.ts) fac blocarea reală.
    console.warn(
      "[anti-bot] high score (allowed, server verifies):",
      signals.score,
      signals.reasons,
    );
  }

  // Important: because this client check is fail-open for real users, never
  // forward autofilled honeypot values to the server. Direct/API bots that send
  // non-empty `_hp_*` are still rejected server-side, but a human using an
  // over-aggressive autofill/accessibility extension is not silently blocked.
  return { ok: true, honeypot: emptyHoneypotPayload() };
};
