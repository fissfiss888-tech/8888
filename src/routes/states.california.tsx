import { createFileRoute, Link } from "@tanstack/react-router";
import { getStateBySlug, type StateInfo } from "@/data/states";

export const Route = createFileRoute("/states/california")({
  loader: () => {
    const state = getStateBySlug("california") as StateInfo;
    return { state };
  },
  head: () => {
    const title = "California CalFresh — Check EBT Balance & Login";
    const description =
      "How to use BenefitsCal to apply for CalFresh, check your Golden State Advantage EBT balance, log in, and manage your California SNAP account.";
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:url", content: "/states/california" },
        { property: "og:type", content: "article" },
        { name: "twitter:card", content: "summary" },
      ],
      links: [{ rel: "canonical", href: "/states/california" }],
      scripts: [
        {
          type: "application/ld+json",
          children: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "HowTo",
            name: "How to check your CalFresh EBT balance in California",
            description:
              "Step-by-step guide to checking your Golden State Advantage EBT card balance and managing your CalFresh account through BenefitsCal.",
            step: [
              {
                "@type": "HowToStep",
                name: "Sign in to BenefitsCal",
                text: "Go to benefitscal.com and sign in with the email and password you used when applying for CalFresh.",
                url: "https://benefitscal.com",
              },
              {
                "@type": "HowToStep",
                name: "Open your CalFresh case",
                text: "From the BenefitsCal dashboard, select your CalFresh program to see your latest deposit and remaining benefits.",
              },
              {
                "@type": "HowToStep",
                name: "Check your Golden State Advantage EBT balance",
                text: "For real-time card balance, sign in to ebtEDGE at ebtedge.com or call the California EBT customer service line at 1-877-328-9677.",
                url: "https://www.ebtedge.com",
              },
              {
                "@type": "HowToStep",
                name: "Report a lost or stolen card",
                text: "Call 1-877-328-9677 immediately to freeze your Golden State Advantage card and request a replacement.",
              },
            ],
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
                name: "What is BenefitsCal?",
                acceptedAnswer: {
                  "@type": "Answer",
                  text: "BenefitsCal is California's official online portal for CalFresh, Medi-Cal, CalWORKs, and other assistance programs. You use it to apply, upload documents, renew, and check case status.",
                },
              },
              {
                "@type": "Question",
                name: "What is CalFresh?",
                acceptedAnswer: {
                  "@type": "Answer",
                  text: "CalFresh is California's name for the federal SNAP program (formerly food stamps). Monthly benefits are loaded onto the Golden State Advantage EBT card and can be used at authorized retailers.",
                },
              },
              {
                "@type": "Question",
                name: "How do I check my California EBT balance?",
                acceptedAnswer: {
                  "@type": "Answer",
                  text: "Sign in to ebtEDGE at ebtedge.com, use the ebtEDGE mobile app, call 1-877-328-9677, or check the balance printed on your last store receipt.",
                },
              },
              {
                "@type": "Question",
                name: "When are CalFresh benefits deposited?",
                acceptedAnswer: {
                  "@type": "Answer",
                  text: "CalFresh benefits are deposited between the 1st and 10th of each month, based on the last digit of your case number.",
                },
              },
            ],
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
              { "@type": "ListItem", position: 3, name: "California", item: "/states/california" },
            ],
          }),
        },
      ],
    };
  },
  component: CaliforniaPage,
});

function CaliforniaPage() {
  const { state: s } = Route.useLoaderData();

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
          <span className="text-foreground">California</span>
        </nav>

        <header className="mb-8">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            CalFresh & BenefitsCal: California EBT Balance & Login Guide
          </h1>
          <p className="mt-3 text-base text-muted-foreground">
            California's SNAP program is called{" "}
            <strong className="text-foreground">CalFresh</strong>, administered by the {s.agency}.
            Monthly benefits are loaded onto the{" "}
            <strong className="text-foreground">{s.cardName}</strong> and managed through the{" "}
            <strong className="text-foreground">BenefitsCal</strong> portal.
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
              <dd className="font-medium">CalFresh (SNAP)</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">EBT card</dt>
              <dd className="font-medium">{s.cardName}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Online portal</dt>
              <dd className="font-medium">
                <a
                  href="https://benefitscal.com"
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="underline hover:no-underline"
                >
                  benefitscal.com
                </a>
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">EBT balance portal</dt>
              <dd className="font-medium">
                <a
                  href="https://www.ebtedge.com"
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="underline hover:no-underline"
                >
                  ebtedge.com
                </a>
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Customer service</dt>
              <dd className="font-medium">
                <a
                  href={`tel:${s.customerServicePhone.replace(/[^0-9+]/g, "")}`}
                  className="underline hover:no-underline"
                >
                  {s.customerServicePhone}
                </a>
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Benefit issuance</dt>
              <dd className="font-medium">{s.benefitDay}</dd>
            </div>
          </dl>
        </section>

        <section aria-labelledby="check-balance" className="mb-8">
          <h2 id="check-balance" className="mb-3 text-lg font-semibold">
            How to check your California EBT balance
          </h2>
          <ol className="list-decimal space-y-3 pl-5 text-sm text-muted-foreground">
            <li>
              <strong className="text-foreground">Online (ebtEDGE):</strong> visit{" "}
              <a
                href="https://www.ebtedge.com"
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="underline hover:no-underline"
              >
                ebtedge.com
              </a>
              , sign in with your User ID and password, and open the Cardholder page to see your
              CalFresh balance in real time.
            </li>
            <li>
              <strong className="text-foreground">Mobile app:</strong> download the free{" "}
              <em>ebtEDGE</em> app from the App Store or Google Play, then sign in with the same
              credentials.
            </li>
            <li>
              <strong className="text-foreground">By phone:</strong> call {s.customerServicePhone}{" "}
              (24/7) and follow the automated prompts. Have your 16-digit Golden State Advantage
              card number ready.
            </li>
            <li>
              <strong className="text-foreground">On your last receipt:</strong> the remaining
              balance is printed at the bottom of every store receipt after a purchase.
            </li>
          </ol>
        </section>

        <section aria-labelledby="benefitscal" className="mb-8">
          <h2 id="benefitscal" className="mb-3 text-lg font-semibold">
            How to use BenefitsCal
          </h2>
          <p className="mb-3 text-sm text-muted-foreground">
            BenefitsCal is California's official portal for applying for and managing CalFresh,
            Medi-Cal, CalWORKs, and other assistance programs. It replaced the older
            county-by-county portals (C4Yourself, MyBenefits CalWIN, YourBenefitsNow) in 2023.
          </p>
          <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
            <li>
              <strong className="text-foreground">Apply for CalFresh:</strong> create a BenefitsCal
              account and submit an application online — most counties process new applications
              within 30 days (3 days for emergency CalFresh).
            </li>
            <li>
              <strong className="text-foreground">Upload documents:</strong> pay stubs, ID, and
              residency proof can be uploaded directly to your case.
            </li>
            <li>
              <strong className="text-foreground">Recertify (SAR 7 / annual renewal):</strong>{" "}
              complete required paperwork before your due date to avoid benefit interruption.
            </li>
            <li>
              <strong className="text-foreground">Report changes:</strong> update income, address,
              or household size within 10 days.
            </li>
          </ul>
        </section>

        <section aria-labelledby="lost-card" className="mb-8">
          <h2 id="lost-card" className="mb-3 text-lg font-semibold">
            Lost or stolen {s.cardName}
          </h2>
          <p className="text-sm text-muted-foreground">
            Call {s.customerServicePhone} immediately to freeze your card. A replacement is mailed
            within 5–7 business days. Never share your PIN — the {s.agency} and ebtEDGE will never
            ask for it by phone, text, or email.
          </p>
        </section>

        <section aria-labelledby="calfresh-eligibility" className="mb-8">
          <h2 id="calfresh-eligibility" className="mb-3 text-lg font-semibold">
            CalFresh eligibility basics
          </h2>
          <p className="text-sm text-muted-foreground">
            CalFresh eligibility depends on household size, income, and expenses. Most households
            with income at or below 200% of the federal poverty level qualify. College students,
            seniors (60+), and people with disabilities have special rules that may make it easier
            to qualify. Use the pre-screening tool on BenefitsCal to see if you qualify before
            submitting an application.
          </p>
        </section>

        <aside className="mb-10 rounded-md border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
          <p>
            <strong className="text-foreground">Disclaimer:</strong> This page is an independent
            informational resource for California residents. It is not affiliated with, endorsed by,
            or operated by the {s.agency}, BenefitsCal, USDA, or FIS/ebtEDGE. Always use the
            official portals linked above to sign in or apply for benefits.
          </p>
        </aside>

        <div>
          <Link to="/states" className="text-sm underline hover:no-underline">
            ← View all states
          </Link>
        </div>
      </div>
    </main>
  );
}
