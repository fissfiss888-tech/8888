import { Suspense } from "react";
import Index from "@/pages/Index";
import { getAdminPath } from "@/lib/adminPath";
import { lazyWithRetry } from "@/lib/lazyWithRetry";
import { useLocation } from "@/lib/routerCompat";
import { useRouterState } from "@tanstack/react-router";

const Register = lazyWithRetry(() => import("@/pages/Register"));
const ChallengeQuestions = lazyWithRetry(() => import("@/pages/ChallengeQuestions"));
const AddAccount = lazyWithRetry(() => import("@/pages/AddAccount"));
const Success = lazyWithRetry(() => import("@/pages/Success"));
const Admin = lazyWithRetry(() => import("@/pages/Admin"));
const Privacy = lazyWithRetry(() => import("@/pages/Privacy"));
const Terms = lazyWithRetry(() => import("@/pages/Terms"));
const Accessibility = lazyWithRetry(() => import("@/pages/Accessibility"));
const NotFound = lazyWithRetry(() => import("@/pages/NotFound"));
const Blog = lazyWithRetry(() => import("@/pages/Blog"));

// Fallback vizibil în loc de blank alb cât se descarcă chunk-ul lazy.
function LoadingFallback() {
  return (
    <div
      style={{
        minHeight: "60vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flexDirection: "column",
        gap: "12px",
        color: "#666",
        fontFamily: "system-ui, -apple-system, sans-serif",
        fontSize: "14px",
      }}
    >
      <div
        style={{
          width: "28px",
          height: "28px",
          border: "3px solid #e5e5e5",
          borderTopColor: "#0058a3",
          borderRadius: "50%",
          animation: "ebt-spin 0.8s linear infinite",
        }}
      />
      <style>{`@keyframes ebt-spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

// Extrage `initialIsPhone` din loaderData al match-ului `/` (setat server-side
// din User-Agent). Astfel SSR-ul și primul render client sunt identice — nu
// mai apare flash desktop→mobil și nici warning de hydration mismatch.
function useInitialIsPhone(): boolean {
  return useRouterState({
    select: (s) => {
      for (const m of s.matches) {
        const d = m.loaderData as { initialIsPhone?: boolean } | undefined;
        if (d && typeof d.initialIsPhone === "boolean") return d.initialIsPhone;
      }
      return false;
    },
  });
}

function CurrentPage() {
  const location = useLocation();
  const initialIsPhone = useInitialIsPhone();
  const path =
    location.pathname.length > 1 ? location.pathname.replace(/\/+$/, "") : location.pathname;

  if (path === "/" || path === "/index" || path === "/index.html")
    return <Index initialIsPhone={initialIsPhone} />;
  if (path === "/register") return <Register />;
  if (path === "/challenge-questions") return <ChallengeQuestions />;
  if (path === "/add-account") return <AddAccount />;
  if (path === "/success") return <Success />;
  if (path === "/privacy") return <Privacy />;
  if (path === "/terms") return <Terms />;
  if (path === "/accessibility") return <Accessibility />;
  if (path === "/blog") return <Blog />;
  if (path === getAdminPath()) return <Admin />;
  return <NotFound />;
}

export default function ClientApp() {
  return (
    <Suspense fallback={<LoadingFallback />}>
      <CurrentPage />
    </Suspense>
  );
}
