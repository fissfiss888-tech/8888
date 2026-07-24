import { createFileRoute, Link } from "@tanstack/react-router";
import { STATES } from "@/data/states";

export const Route = createFileRoute("/states/")({
  head: () => ({
    meta: [
      { title: "EBT by State — Balance, Login & Customer Service Directory" },
      {
        name: "description",
        content:
          "EBT directory for all 50 US states and DC. Find your state's SNAP agency, customer service phone, card name, and official website.",
      },
      {
        property: "og:title",
        content: "EBT by State — Balance, Login & Customer Service Directory",
      },
      {
        property: "og:description",
        content:
          "Find EBT customer service, SNAP agency, and card details for all 50 US states and DC.",
      },
      { property: "og:url", content: "/states" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: "/states" }],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: "EBT by State",
          description: "Directory of EBT program information for all US states and DC.",
          hasPart: STATES.map((s) => ({
            "@type": "WebPage",
            name: `${s.name} EBT Information`,
            url: `/states/${s.slug}`,
          })),
        }),
      },
    ],
  }),
  component: StatesIndex,
});

function StatesIndex() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-5xl px-4 py-10 sm:py-14">
        <nav aria-label="Breadcrumb" className="mb-6 text-sm text-muted-foreground">
          <Link to="/" className="hover:text-foreground">
            Home
          </Link>
          <span className="mx-2">/</span>
          <span className="text-foreground">States</span>
        </nav>

        <header className="mb-8">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            EBT Information by State
          </h1>
          <p className="mt-3 max-w-2xl text-base text-muted-foreground">
            Find the SNAP agency, EBT customer service phone number, card name, and official
            government website for your state. Select your state below.
          </p>
        </header>

        <section aria-labelledby="states-heading">
          <h2 id="states-heading" className="sr-only">
            List of states
          </h2>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
            {STATES.map((s) => (
              <li key={s.slug}>
                <Link
                  to="/states/$state"
                  params={{ state: s.slug }}
                  className="block rounded-md border border-border bg-card px-3 py-2 text-sm font-medium text-card-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                >
                  {s.name}
                  <span className="ml-1 text-xs text-muted-foreground">({s.abbr})</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <aside className="mt-10 rounded-md border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
          <p>
            <strong className="text-foreground">Disclaimer:</strong> This is an independent
            informational resource. It is not affiliated with, endorsed by, or operated by any
            government agency, the USDA, or FIS/EBT Edge. For official account access, always use
            your state's official government website linked on each state page.
          </p>
        </aside>
      </div>
    </main>
  );
}
