import { createFileRoute } from "@tanstack/react-router";
import ClientApp from "@/client-app";
import { getRequestOrigin } from "@/lib/origin.functions";
import { getInitialDeviceFn } from "@/lib/deviceDetect.functions";

export const Route = createFileRoute("/")({
  loader: async () => {
    const [origin, device] = await Promise.all([getRequestOrigin(), getInitialDeviceFn()]);
    return { origin, initialIsPhone: device.isPhone };
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: "EBT Edge — Check Your EBT Card Balance Online" },
      {
        name: "description",
        content:
          "Official EBT Edge portal: quickly check your EBT card balance, view recent transactions, register a new account, and manage your card securely.",
      },
      { property: "og:title", content: "EBT Edge — Check Your EBT Card Balance Online" },
      {
        property: "og:description",
        content:
          "Official EBT Edge portal: quickly check your EBT card balance, view recent transactions, register a new account, and manage your card securely.",
      },
      // Relative URLs — crawlers resolve against the current host, so
      // canonical/og:url self-reference on every droplet (edgeebt.net,
      // conectebt.net, ebtbalance.net, etc.) without hardcoding.
      {
        property: "og:url",
        content: loaderData ? `${loaderData.origin}/` : "https://ebtedge.net/",
      },
      { property: "og:type", content: "website" },
      {
        property: "og:image",
        content: loaderData
          ? `${loaderData.origin}/og-image.jpg`
          : "https://ebtedge.net/og-image.jpg",
      },
      { property: "og:image:width", content: "1216" },
      { property: "og:image:height", content: "640" },
      { property: "og:image:alt", content: "EBT Edge — Check Your EBT Card Balance" },
      { name: "twitter:card", content: "summary_large_image" },
      {
        name: "twitter:image",
        content: loaderData
          ? `${loaderData.origin}/og-image.jpg`
          : "https://ebtedge.net/og-image.jpg",
      },
    ],
    links: [{ rel: "canonical", href: "/" }],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "WebSite",
          name: "EBT Edge",
          url: "/",
          description:
            "Official EBT Edge portal for checking your EBT card balance and managing your account.",
        }),
      },
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "Organization",
          name: "EBT Edge",
          url: "/",
          logo: "/og-image.jpg",
          sameAs: [
            "https://connecticutebt.com",
            "https://connectebtedge.com",
            "https://ebtbalance.net",
            "https://ebtedge.net",
            "https://ebtedgeat.com",
            "https://edgeebt.net",
            "https://pinetreecard.net",
            "https://propelapp.net",
            "https://conectebt.net",
          ],
        }),
      },
    ],
  }),
  component: ClientApp,
});
