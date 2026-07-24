import { useState, useEffect } from "react";
import { useNavigate } from "@/lib/routerCompat";
import { Cookie } from "lucide-react";

const COOKIE_CONSENT_KEY = "ebt_cookie_consent";

const CookieBanner = () => {
  const [visible, setVisible] = useState(false);
  const [animateIn, setAnimateIn] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    let consent: string | null = null;
    try {
      consent = localStorage.getItem(COOKIE_CONSENT_KEY);
    } catch {
      consent = "blocked";
    }
    if (!consent) {
      setVisible(true);
      setTimeout(() => setAnimateIn(true), 50);
      setTimeout(() => setExpanded(true), 400);
    }
  }, []);

  const close = (value: "accepted" | "declined") => {
    try {
      localStorage.setItem(COOKIE_CONSENT_KEY, value);
    } catch {
      /* expected */
    }
    setAnimateIn(false);
    setTimeout(() => setVisible(false), 300);
  };

  if (!visible) return null;

  const accent = "hsl(200 80% 65%)";

  return (
    <div
      onMouseEnter={() => setExpanded(true)}
      style={{
        position: "fixed",
        bottom: 14,
        left: 14,
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        gap: expanded ? 10 : 6,
        padding: expanded ? "7px 12px 7px 9px" : "7px 11px",
        background:
          "linear-gradient(135deg, hsl(205 33% 26% / 0.55) 0%, hsl(201 83% 22% / 0.55) 100%)",
        border: `1px solid ${accent.replace(")", " / 0.25)")}`,
        borderRadius: 999,
        backdropFilter: "blur(14px)",
        WebkitBackdropFilter: "blur(14px)",
        boxShadow: "0 4px 16px hsla(201 83% 8% / 0.25)",
        fontFamily: "Arial, Helvetica, sans-serif",
        fontSize: 10.5,
        color: "hsl(0 0% 90%)",
        opacity: animateIn ? 1 : 0,
        transform: animateIn ? "translateY(0)" : "translateY(8px)",
        transition: "opacity .3s ease, transform .3s ease, gap .25s ease, padding .25s ease",
        cursor: "default",
        whiteSpace: "nowrap",
      }}
    >
      <Cookie size={14} style={{ color: accent, flexShrink: 0 }} />
      {expanded && (
        <>
          <span style={{ opacity: 0.9 }}>
            Cookies?{" "}
            <span
              onClick={() => navigate("/privacy")}
              style={{ color: accent, textDecoration: "underline", cursor: "pointer" }}
            >
              info
            </span>
          </span>
          <button
            onClick={() => close("declined")}
            style={{
              padding: "2px 8px",
              borderRadius: 999,
              fontSize: 9.5,
              fontWeight: 600,
              background: "transparent",
              color: "hsl(0 0% 78%)",
              border: "1px solid hsl(200 40% 55% / 0.3)",
              cursor: "pointer",
            }}
          >
            No
          </button>
          <button
            onClick={() => close("accepted")}
            style={{
              padding: "2px 10px",
              borderRadius: 999,
              fontSize: 9.5,
              fontWeight: 700,
              background:
                "linear-gradient(135deg, hsl(197 100% 32% / 0.9) 0%, hsl(200 80% 40% / 0.9) 100%)",
              color: "hsl(0 0% 100%)",
              border: "none",
              cursor: "pointer",
            }}
          >
            OK
          </button>
        </>
      )}
    </div>
  );
};

export default CookieBanner;
