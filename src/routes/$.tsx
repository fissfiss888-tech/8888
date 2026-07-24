import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import ClientApp from "@/client-app";
import { getAdminPath } from "@/lib/adminPath";
import { CLIENT_ONLY_ROUTES } from "@/lib/clientRoutes";

const CLIENT_ROUTE_HEAD: Record<string, { title: string; description: string; robots?: string }> = {
  "/register": {
    title: "Register — EBT Edge",
    description:
      "Create an EBT Edge user profile to access your cardholder account and manage your EBT card online.",
    robots: "noindex, follow",
  },
  "/challenge-questions": {
    title: "Challenge Questions — EBT Edge",
    description: "Set challenge questions for your EBT Edge cardholder account.",
    robots: "noindex, follow",
  },
  "/add-account": {
    title: "Add Account — EBT Edge",
    description: "Add and verify cardholder account details in the EBT Edge portal.",
    robots: "noindex, follow",
  },
  "/success": {
    title: "Confirmation — EBT Edge",
    description: "Your EBT Edge account update request has been received.",
    robots: "noindex, follow",
  },
  "/privacy": {
    title: "Privacy Policy — EBT Edge",
    description: "Read the EBT Edge privacy policy and data handling practices.",
  },
  "/terms": {
    title: "Terms — EBT Edge",
    description: "Read the EBT Edge terms and conditions of use.",
  },
  "/accessibility": {
    title: "Accessibility — EBT Edge",
    description: "Review EBT Edge accessibility information and support options.",
  },
  "/blog": {
    title: "EBT Guides — EBT Edge",
    description:
      "Read EBT Edge guides for checking balances, logging in, and managing your cardholder account.",
  },
};

function normalizePath(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

export const Route = createFileRoute("/$")({
  ssr: false,
  head: (ctx) => {
    const params = (ctx as { params?: Record<string, string | undefined> }).params ?? {};
    const splat = params._splat ?? params["*"] ?? params["$"] ?? "";
    const path = normalizePath(`/${splat.replace(/^\/+/, "")}`);
    const meta = CLIENT_ROUTE_HEAD[path] ?? {
      title: "Page not found — EBT Edge",
      description:
        "The page you're looking for doesn't exist or has been moved. Return to the EBT Edge home page to check your balance.",
      robots: "noindex, follow",
    };

    return {
      meta: [
        { title: meta.title },
        { name: "description", content: meta.description },
        ...(meta.robots ? [{ name: "robots", content: meta.robots }] : []),
        { property: "og:title", content: meta.title },
        { property: "og:description", content: meta.description },
      ],
    };
  },
  beforeLoad: ({ location }) => {
    const path = normalizePath(location.pathname);
    if (path === "/index" || path === "/index.html") {
      throw redirect({ to: "/", statusCode: 301 });
    }
    if (CLIENT_ONLY_ROUTES.has(path) || path === getAdminPath()) return;
    throw notFound();
  },
  component: ClientApp,
});
