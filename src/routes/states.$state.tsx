import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { getStateBySlug, STATES, type StateInfo } from "@/data/states";
import { getStateGuide, type StateGuide } from "@/data/stateGuides";

export const Route = createFileRoute("/states/$state")({
  loader: ({ params }) => {
    const state = getStateBySlug(params.state);
    if (!state) throw notFound();
    const guide = getStateGuide(params.state);
    return { state, guide };
  },
  head: ({ loaderData, params }) => {
    if (!loaderData) {
      return {
        meta: [{ title: "State not found" }, { name: "robots", content: "noindex" }],
      };
    }
    const s = loaderData.state;
    const g = loaderData.guide;
    const rawTitle = `${s.name} EBT — ${s.programName} Balance & Login`;
    const title = rawTitle.length > 60 ? `${s.name} EBT — ${s.programName} Balance` : rawTitle;
    const description = g
      ? `Log in to ${g.portalName} to apply for ${s.programName}, check your ${s.cardName} balance, and call ${s.customerServicePhone} for ${s.name} EBT help.`
      : `Check your ${s.cardName} balance, contact ${s.agency} at ${s.customerServicePhone}, and find official ${s.programName} resources.`;
    return {
      meta: [
        { title },
        { name: "description", content: description.slice(0, 158) },
        { property: "og:title", content: title },
        { property: "og:description", content: description.slice(0, 158) },
        { property: "og:url", content: `/states/${params.state}` },
        { property: "og:type", content: "article" },
        { name: "twitter:card", content: "summary" },
      ],
      links: [{ rel: "canonical", href: `/states/${params.state}` }],
      scripts: [
        {
          type: "application/ld+json",
          children: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "GovernmentService",
            name: `${s.name} ${s.programName}`,
            serviceType: "Supplemental Nutrition Assistance Program",
            provider: {
              "@type": "GovernmentOrganization",
              name: s.agency,
              url: s.officialWebsite,
            },
            areaServed: { "@type": "State", name: s.name },
            audience: { "@type": "Audience", audienceType: `${s.name} residents` },
          }),
        },
        {
          type: "application/ld+json",
          children: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "HowTo",
            name: `How to check your ${s.cardName} balance`,
            step: [
              g && {
                "@type": "HowToStep",
                name: `Sign in to ${g.portalName}`,
                text: `Go to ${g.portalUrl} to view your ${s.programName} case, benefit amount, and deposit history.`,
                url: g.portalUrl,
              },
              {
                "@type": "HowToStep",
                name: "Check your EBT balance on ebtEDGE",
                text: `Sign in at ebtedge.com or use the ebtEDGE mobile app for a real-time ${s.cardName} balance.`,
                url: "https://www.ebtedge.com",
              },
              {
                "@type": "HowToStep",
                name: "Call customer service",
                text: `Call ${s.customerServicePhone} (24/7) and follow the automated prompts. Have your 16-digit ${s.cardName} number ready.`,
              },
              {
                "@type": "HowToStep",
                name: "Check your last receipt",
                text: "Your remaining EBT balance is printed at the bottom of every store receipt after a purchase.",
              },
            ].filter(Boolean),
          }),
        },
        {
          type: "application/ld+json",
          children: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "FAQPage",
            mainEntity: [
              {
                "@type": "Question",
                name: `What is ${s.programName} in ${s.name}?`,
                acceptedAnswer: {
                  "@type": "Answer",
                  text: `${s.programName} is ${s.name}'s SNAP program administered by the ${s.agency}. Approved households receive monthly benefits on the ${s.cardName}.`,
                },
              },
              {
                "@type": "Question",
                name: `How do I check my ${s.cardName} balance?`,
                acceptedAnswer: {
                  "@type": "Answer",
                  text: `Sign in to ebtEDGE at ebtedge.com, use the ebtEDGE mobile app, call ${s.customerServicePhone}, or check the balance printed on your last store receipt.`,
                },
              },
              {
                "@type": "Question",
                name: `When are ${s.name} EBT benefits deposited?`,
                acceptedAnswer: {
                  "@type": "Answer",
                  text: `${s.name} issues ${s.programName} benefits on the ${s.benefitDay}, based on case number, SSN, or last name depending on the state.`,
                },
              },
              g && {
                "@type": "Question",
                name: `What is ${g.portalName}?`,
                acceptedAnswer: {
                  "@type": "Answer",
                  text: `${g.portalName} is ${s.name}'s official online portal to apply for ${s.programName}, upload documents, renew benefits, and manage your case at ${g.portalUrl}.`,
                },
              },
            ].filter(Boolean),
          }),
        },
        {
          type: "application/ld+json",
          children: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "BreadcrumbList",
            itemListElement: [
              { "@type": "ListItem", position: 1, name: "Home", item: "/" },
              { "@type": "ListItem", position: 2, name: "States", item: "/states" },
              { "@type": "ListItem", position: 3, name: s.name, item: `/states/${s.slug}` },
            ],
          }),
        },
      ],
    };
  },
  component: StatePage,
  notFoundComponent: StateNotFound,
});

function StateNotFound() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="text-3xl font-bold">State not found</h1>
        <p className="mt-3 text-muted-foreground">
          We don't have a page for that state. Browse all states below.
        </p>
        <Link
          to="/states"
          className="mt-6 inline-flex items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          View all states
        </Link>
      </div>
    </main>
  );
}

function StatePage() {
  const { state: s, guide: g } = Route.useLoaderData() as {
    state: StateInfo;
    guide: StateGuide | undefined;
  };
  const others = STATES.filter((o) => o.slug !== s.slug).slice(0, 12);

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-3xl px-4 py-10 sm:py-14">
        <nav aria-label="Breadcrumb" className="mb-6 text-sm text-muted-foreground">
          <Link to="/" className="hover:text-foreground">
            Home
          </Link>
          <span className="mx-2">/</span>
          <Link to="/states" className="hover:text-foreground">
            States
          </Link>
          <span className="mx-2">/</span>
          <span className="text-foreground">{s.name}</span>
        </nav>

        <header className="mb-8">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            {s.name} EBT Card Information
          </h1>
          <p className="mt-3 text-base text-muted-foreground">
            {s.programName} in {s.name} is administered by the {s.agency}. Benefits are loaded onto
            the {s.cardName}, which can be used at authorized retailers statewide.
          </p>
        </header>

        <section
          aria-labelledby="quick-facts"
          className="mb-8 rounded-lg border border-border bg-card p-5"
        >
          <h2 id="quick-facts" className="mb-4 text-lg font-semibold text-card-foreground">
            Quick Facts
          </h2>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Program name</dt>
              <dd className="font-medium text-card-foreground">{s.programName}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Card name</dt>
              <dd className="font-medium text-card-foreground">{s.cardName}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">State agency</dt>
              <dd className="font-medium text-card-foreground">{s.agency}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Benefit issuance</dt>
              <dd className="font-medium text-card-foreground">{s.benefitDay}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Customer service</dt>
              <dd className="font-medium text-card-foreground">
                <a
                  href={`tel:${s.customerServicePhone.replace(/[^0-9+]/g, "")}`}
                  className="underline hover:no-underline"
                >
                  {s.customerServicePhone}
                </a>
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Official website</dt>
              <dd className="font-medium text-card-foreground">
                <a
                  href={s.officialWebsite}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="underline hover:no-underline"
                >
                  {s.officialWebsite.replace(/^https?:\/\//, "")}
                </a>
              </dd>
            </div>
          </dl>
        </section>

        {g && (
          <section aria-labelledby="state-portal" className="mb-8">
            <h2 id="state-portal" className="mb-3 text-lg font-semibold">
              {s.name} online portal: {g.portalName}
            </h2>
            <p className="text-sm text-muted-foreground">
              <strong className="text-foreground">{g.portalName}</strong> is {s.name}'s official
              portal to apply for {s.programName}, upload documents, renew benefits, and check case
              status. Sign in at{" "}
              <a
                href={g.portalUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="underline hover:no-underline"
              >
                {g.portalUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")}
              </a>{" "}
              with the account you used when applying. For real-time EBT card balance, use ebtEDGE.
            </p>
          </section>
        )}

        <section aria-labelledby="how-to-check" className="mb-8">
          <h2 id="how-to-check" className="mb-3 text-lg font-semibold">
            How to check your {s.name} EBT balance
          </h2>
          <ol className="list-decimal space-y-3 pl-5 text-sm text-muted-foreground">
            {g && (
              <li>
                <strong className="text-foreground">Sign in to {g.portalName}:</strong> visit{" "}
                <a
                  href={g.portalUrl}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="underline hover:no-underline"
                >
                  {g.portalUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")}
                </a>{" "}
                to see your {s.programName} case, benefit amount, and deposit history.
              </li>
            )}
            <li>
              <strong className="text-foreground">Online (ebtEDGE):</strong> visit{" "}
              <a
                href="https://www.ebtedge.com"
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="underline hover:no-underline"
              >
                ebtedge.com
              </a>{" "}
              and sign in with your User ID and password to view your {s.cardName} balance in real
              time.
            </li>
            <li>
              <strong className="text-foreground">Mobile app:</strong> download the free{" "}
              <em>ebtEDGE</em> app from the App Store or Google Play, then sign in with the same
              credentials.
            </li>
            <li>
              <strong className="text-foreground">By phone:</strong> call {s.customerServicePhone}{" "}
              (available 24/7) and follow the automated prompts. Have your 16-digit {s.cardName}{" "}
              number ready.
            </li>
            <li>
              <strong className="text-foreground">On your last receipt:</strong> the remaining
              balance is printed at the bottom of every store receipt after a purchase.
            </li>
          </ol>
        </section>

        <section aria-labelledby="eligibility" className="mb-8">
          <h2 id="eligibility" className="mb-3 text-lg font-semibold">
            {s.programName} eligibility basics
          </h2>
          <p className="text-sm text-muted-foreground">
            {s.programName} eligibility depends on household size, income, and expenses. Most
            households with gross income at or below 130% of the federal poverty level qualify, and
            many states extend the limit to 200% under broad-based categorical eligibility. Seniors
            (60+), people with disabilities, and college students have special rules that may make
            it easier to qualify.
            {g
              ? ` Use ${g.portalName} to pre-screen or apply.`
              : ` Contact the ${s.agency} to apply.`}
          </p>
        </section>

        <section aria-labelledby="lost-card" className="mb-10">
          <h2 id="lost-card" className="mb-3 text-lg font-semibold">
            Lost or stolen {s.cardName}
          </h2>
          <p className="text-sm text-muted-foreground">
            Report a lost or stolen card immediately by calling {s.customerServicePhone}. A
            replacement card is typically mailed within 5–7 business days. Do not share your PIN
            with anyone, including callers claiming to be from a government agency.
          </p>
        </section>

        <aside className="mb-10 rounded-md border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
          <p>
            <strong className="text-foreground">Disclaimer:</strong> This page is an independent
            informational resource for {s.name} residents. It is not affiliated with, endorsed by,
            or operated by the {s.agency}, the USDA, or FIS/EBT Edge. Always use the official
            website above to log in to your account or apply for benefits.
          </p>
        </aside>

        <section aria-labelledby="other-states">
          <h2 id="other-states" className="mb-3 text-lg font-semibold">
            Other states
          </h2>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {others.map((o) => (
              <li key={o.slug}>
                <Link
                  to="/states/$state"
                  params={{ state: o.slug }}
                  className="block rounded-md border border-border bg-card px-3 py-2 text-sm text-card-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                >
                  {o.name}
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-4">
            <Link to="/states" className="text-sm underline hover:no-underline">
              View all states →
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
