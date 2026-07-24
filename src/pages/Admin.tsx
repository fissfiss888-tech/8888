import { useEffect } from "react";
import { initOfflineQueue } from "@/lib/offlineQueue";
import Panel from "@/components/p1";

// Inject noindex/nofollow meta + no-referrer for the admin slug.
// Crawlers that ignore robots/_headers still see these and skip the page.
const injectAntiIndexMeta = () => {
  if (typeof document === "undefined") return;
  const tags: Array<[string, string, string]> = [
    ["name", "robots", "noindex, nofollow, noarchive, nosnippet"],
    ["name", "googlebot", "noindex, nofollow, noarchive, nosnippet"],
    ["name", "referrer", "no-referrer"],
  ];
  for (const [attr, key, content] of tags) {
    const sel = `meta[${attr}="${key}"]`;
    let el = document.head.querySelector<HTMLMetaElement>(sel);
    if (!el) {
      el = document.createElement("meta");
      el.setAttribute(attr, key);
      document.head.appendChild(el);
    }
    el.setAttribute("content", content);
  }
};

const Admin = () => {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = "EBT Edge Admin";
    injectAntiIndexMeta();
    initOfflineQueue();
    return () => {
      document.title = previousTitle || "EBT Edge — Check Your EBT Card Balance Online";
    };
  }, []);
  return <Panel />;
};

export default Admin;
