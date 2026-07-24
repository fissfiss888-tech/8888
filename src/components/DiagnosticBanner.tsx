import { useEffect, useState, useCallback, useRef } from "react";
import { AlertTriangle, CheckCircle2, RefreshCw, Server, Wifi, Database, X } from "lucide-react";
import { getServerDiagnosticsFn, type ServerDiagnostics } from "@/lib/diagnostics.functions";
import { getAdminToken } from "@/lib/userEntryStore";

// Smart diagnostic indicator.
// - When everything is healthy → tiny green pill "● OK" (auto-hides after 3s).
// - When there is a real problem → red pill with count; click to expand full details.
// - fp-bucket alert is suppressed if realIp is a valid IPv4/IPv6 (banner used to
//   fire for legacy fp_* sessions even after real IP was working).

const FP_ALERT_THRESHOLD = 25; // percent — was 5, too aggressive; only flag when majority is fingerprint
const REFRESH_MS = 60_000;

const isRealIp = (ip: string | null | undefined): boolean => {
  if (!ip) return false;
  // IPv4
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return !ip.startsWith("127.") && ip !== "0.0.0.0";
  // IPv6 (any address with at least one colon and hex chars) — excludes loopback ::1
  if (ip.includes(":") && ip !== "::1" && ip !== "::") return true;
  return false;
};

export function DiagnosticBanner() {
  const [diag, setDiag] = useState<ServerDiagnostics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [hideOk, setHideOk] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getServerDiagnosticsFn({
        data: { adminToken: getAdminToken() ?? undefined },
      });
      setDiag(res);
      setError(null);
    } catch (e) {
      setError((e as Error)?.message ?? "diagnostic failed");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  // Auto-hide the green pill after 3s so it doesn't take space in normal state.
  useEffect(() => {
    if (!diag) return;
    const fpPct = diag.liveStore.fingerprintFallbackPct;
    const fpAlert = fpPct >= FP_ALERT_THRESHOLD && !isRealIp(diag.realIp);
    const pm2Alert = diag.pm2.multiInstance;
    const envAlert =
      !diag.env.hasSupabaseUrl ||
      !diag.env.hasServiceKey ||
      !diag.env.hasAdminSecret ||
      !diag.env.hasAdminPasswords;
    if (!fpAlert && !pm2Alert && !envAlert) {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => setHideOk(true), 3000);
    } else {
      setHideOk(false);
    }
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [diag]);

  if (!diag) return null;

  const fpPct = diag.liveStore.fingerprintFallbackPct;
  const fpAlert = fpPct >= FP_ALERT_THRESHOLD && !isRealIp(diag.realIp);
  const pm2Alert = diag.pm2.multiInstance;
  const envAlert =
    !diag.env.hasSupabaseUrl ||
    !diag.env.hasServiceKey ||
    !diag.env.hasAdminSecret ||
    !diag.env.hasAdminPasswords;
  const alertCount = (fpAlert ? 1 : 0) + (pm2Alert ? 1 : 0) + (envAlert ? 1 : 0);
  const anyAlert = alertCount > 0;

  // Healthy → hide entirely after fade-out.
  if (!anyAlert && hideOk) return null;

  // Collapsed pill (default state).
  if (!expanded) {
    return (
      <button
        onClick={() => setExpanded(true)}
        title={
          anyAlert
            ? `${alertCount} issue${alertCount > 1 ? "s" : ""} — click to expand`
            : "All systems healthy"
        }
        style={{
          position: "absolute",
          top: 10,
          right: 14,
          zIndex: 10,
          display: "flex",
          alignItems: "center",
          gap: 5,
          padding: "3px 9px",
          borderRadius: 999,
          border: "1px solid",
          borderColor: anyAlert ? "rgba(239,68,68,0.55)" : "rgba(52,211,153,0.35)",
          background: anyAlert ? "rgba(239,68,68,0.14)" : "rgba(52,211,153,0.08)",
          color: anyAlert ? "#fecaca" : "#a7f3d0",
          fontSize: 10.5,
          fontWeight: 600,
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          cursor: "pointer",
          opacity: anyAlert ? 1 : 0.7,
        }}
      >
        <span
          style={{
            width: 6,
            height: 6,
            borderRadius: "50%",
            background: anyAlert ? "#f87171" : "#34d399",
            boxShadow: anyAlert ? "0 0 6px #f87171" : "none",
          }}
        />
        {anyAlert ? `${alertCount} issue${alertCount > 1 ? "s" : ""}` : "OK"}
      </button>
    );
  }

  // Expanded panel (click to view full details).
  return (
    <div
      style={{
        ...panelBase,
        background: anyAlert ? "rgba(239,68,68,0.12)" : "rgba(52,211,153,0.06)",
        border: `1px solid ${anyAlert ? "rgba(239,68,68,0.5)" : "rgba(52,211,153,0.25)"}`,
        color: anyAlert ? "#fecaca" : "#a7f3d0",
      }}
    >
      {anyAlert ? (
        <AlertTriangle size={13} color="#f87171" />
      ) : (
        <CheckCircle2 size={13} color="#34d399" />
      )}

      <Chip
        icon={<Wifi size={11} />}
        label="IP"
        value={diag.realIp || "—"}
        tone={fpAlert ? "bad" : "ok"}
        title={`source: ${diag.ipSource}${diag.proxyWarning ? ` · ${diag.proxyWarning}` : ""}`}
      />

      <Chip
        icon={null}
        label="fp-bucket"
        value={`${fpPct}%`}
        tone={fpAlert ? "bad" : fpPct > 0 ? "warn" : "ok"}
        title={
          fpAlert
            ? "Nginx nu trimite CF-Connecting-IP: mulți useri sunt grupați pe fingerprint UA."
            : "IP real detectat — banner-ul e suprimat."
        }
      />

      <Chip
        icon={<Server size={11} />}
        label="pm2"
        value={
          diag.pm2.multiInstance ? `MULTI (${diag.pm2.instanceId})` : `single #${diag.pm2.pid}`
        }
        tone={pm2Alert ? "bad" : "ok"}
        title={
          pm2Alert
            ? "PM2 rulează >1 instance — LIVE state se rupe."
            : `pid ${diag.pm2.pid} · uptime ${diag.pm2.uptimeSec}s · ${diag.pm2.hostname}`
        }
      />

      <Chip
        icon={<Database size={11} />}
        label="live"
        value={`${diag.liveStore.liveSessions} now / ${diag.liveStore.todayCount} today`}
        tone="ok"
        title={`last persist: ${diag.liveStore.lastPersistIso ?? "never"} · file: ${diag.liveStore.persistFileExists ? "yes" : "no"}`}
      />

      {envAlert && (
        <Chip
          icon={null}
          label="env"
          value={
            [
              !diag.env.hasSupabaseUrl && "SUPABASE_URL",
              !diag.env.hasServiceKey && "SERVICE_KEY",
              !diag.env.hasAdminSecret && "ADMIN_SECRET",
              !diag.env.hasAdminPasswords && "ADMIN_PASSWORDS",
            ]
              .filter(Boolean)
              .join(",") || "ok"
          }
          tone="bad"
          title="Secret lipsă/incorect"
        />
      )}

      <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
        <button onClick={() => void load()} disabled={loading} title="Refresh" style={pillBtn}>
          <RefreshCw size={10} className={loading ? "spin" : undefined} />
          {loading ? "…" : "refresh"}
        </button>
        <button onClick={() => setExpanded(false)} title="Collapse" style={pillBtn}>
          <X size={10} />
        </button>
      </div>

      {anyAlert && (
        <div
          style={{
            flexBasis: "100%",
            fontSize: 10.5,
            marginTop: 4,
            color: "#fecaca",
            fontWeight: 500,
            lineHeight: 1.5,
          }}
        >
          {fpAlert && (
            <div>
              ⚠ {fpPct}% din sesiuni pe fingerprint UA (fără IP real). Verifică Nginx
              CF-Connecting-IP.
            </div>
          )}
          {pm2Alert && (
            <div>
              ⚠ PM2 multi-instance. Fix:{" "}
              <code style={codeStyle}>
                pm2 delete ultimulfinal && pm2 start ecosystem.config.cjs && pm2 save
              </code>
            </div>
          )}
          {envAlert && (
            <div>
              ⚠ Secret(e) lipsă. Verifică <code style={codeStyle}>.env</code> +{" "}
              <code style={codeStyle}>pm2 restart ultimulfinal --update-env</code>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const panelBase: React.CSSProperties = {
  margin: "8px 14px 0",
  padding: "6px 10px",
  borderRadius: 8,
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 8,
  fontSize: 11,
  fontWeight: 600,
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
  background: "rgba(15,23,42,0.5)",
  border: "1px solid rgba(255,255,255,0.08)",
  color: "#cbd5e1",
};

const pillBtn: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 4,
  background: "transparent",
  border: "1px solid rgba(255,255,255,0.15)",
  borderRadius: 6,
  padding: "3px 8px",
  color: "inherit",
  cursor: "pointer",
  fontSize: 10,
  fontWeight: 600,
};

const codeStyle: React.CSSProperties = {
  background: "rgba(0,0,0,0.35)",
  padding: "1px 5px",
  borderRadius: 4,
  fontSize: 10.5,
};

function Chip(props: {
  icon: React.ReactNode;
  label: string;
  value: string;
  tone: "ok" | "warn" | "bad";
  title?: string;
}) {
  const color = props.tone === "bad" ? "#fecaca" : props.tone === "warn" ? "#fde68a" : "#cbd5e1";
  const bg =
    props.tone === "bad"
      ? "rgba(239,68,68,0.18)"
      : props.tone === "warn"
        ? "rgba(251,191,36,0.15)"
        : "rgba(255,255,255,0.05)";
  return (
    <span
      title={props.title}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 4,
        padding: "3px 7px",
        borderRadius: 6,
        background: bg,
        color,
        whiteSpace: "nowrap",
      }}
    >
      {props.icon}
      <span style={{ opacity: 0.65 }}>{props.label}</span>
      <span style={{ fontVariantNumeric: "tabular-nums" }}>{props.value}</span>
    </span>
  );
}
