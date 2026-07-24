import { createFileRoute, Link } from "@tanstack/react-router";
import { getStateBySlug, type StateInfo } from "@/data/states";

export const Route = createFileRoute("/states/florida")({
  loader: () => {
    const state = getStateBySlug("florida") as StateInfo;
    return { state };
  },
  head: () => {
    const title = "Florida EBT Login — MyACCESS Balance & Guide";
    const description =
      "Step-by-step Florida EBT login guide: sign in to MyACCESS Florida, check your Florida EBT card balance on ebtEDGE, and manage your SNAP / Food Assistance account.";
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:url", content: "/states/florida" },
        { property: "og:type", content: "article" },
        { name: "twitter:card", content: "summary" },
      ],
      links: [{ rel: "canonical", href: "/states/florida" }],
      scripts: [
        {
          type: "application/ld+json",
          children: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "HowTo",
            name: "How to log in to Florida EBT and check your balance",
            description:
              "Step-by-step guide to the Florida EBT login process on MyACCESS Florida and ebtEDGE, plus how to check your Florida EBT card balance.",
            step: [
              {
                "@type": "HowToStep",
                name: "Open MyACCESS Florida",
                text: "Go to myflfamilies.com/access and click Log In under the MyACCESS Florida section.",
                url: "https://www.myflfamilies.com/services/public-assistance/access-florida-food-medical-assistance-cash",
              },
              {
                "@type": "HowToStep",
                name: "Enter your MyACCESS user ID and password",
                text: "Sign in with the user ID and password you created when applying for SNAP / Food Assistance. Use Forgot User ID or Forgot Password if needed.",
              },
              {
                "@type": "HowToStep",
                name: "Open your Food Assistance case",
                text: "From the MyACCESS dashboard, open your Food Assistance case to see your latest deposit, benefit amount, and case status.",
              },
              {
                "@type": "HowToStep",
                name: "Check your Florida EBT card balance on ebtEDGE",
                text: "For real-time card balance, sign in to ebtEDGE at ebtedge.com with your 16-digit Florida EBT card number, or call 1-888-356-3281.",
                url: "https://www.ebtedge.com",
              },
              {
                "@type": "HowToStep",
                name: "Report a lost or stolen Florida EBT card",
                text: "Call 1-888-356-3281 immediately to freeze your Florida EBT card and request a replacement.",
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
                name: "How do I log in to my Florida EBT account?",
                acceptedAnswer: {
                  "@type": "Answer",
                  text: "For case information (application status, benefit amount, renewal), log in to MyACCESS Florida at myflfamilies.com/access with your user ID and password. For real-time Florida EBT card balance and transactions, log in to ebtEDGE at ebtedge.com with your 16-digit card number.",
                },
              },
              {
                "@type": "Question",
                name: "What is MyACCESS Florida?",
                acceptedAnswer: {
                  "@type": "Answer",
                  text: "MyACCESS Florida is the Florida Department of Children and Families' official online portal for SNAP / Food Assistance, Medicaid, and Temporary Cash Assistance. You use it to apply, upload documents, recertify, and check case status.",
                },
              },
              {
                "@type": "Question",
                name: "How do I check my Florida EBT card balance?",
                acceptedAnswer: {
                  "@type": "Answer",
                  text: "Sign in to ebtEDGE at ebtedge.com, use the ebtEDGE mobile app, call the Florida EBT customer service line at 1-888-356-3281, or check the balance printed at the bottom of your last store receipt.",
                },
              },
              {
                "@type": "Question",
                name: "What if I forgot my MyACCESS Florida user ID or password?",
                acceptedAnswer: {
                  "@type": "Answer",
                  text: "On the MyACCESS Florida login page, click Forgot User ID or Forgot Password and answer your security questions. If you're still locked out, call 1-866-762-2237 to speak with a caseworker.",
                },
              },
              {
                "@type": "Question",
                name: "When are Florida EBT benefits deposited?",
                acceptedAnswer: {
                  "@type": "Answer",
                  text: "Florida issues SNAP / Food Assistance benefits between the 1st and the 28th of each month, staggered by the 9th and 8th digits of your Florida case number.",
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
              { "@type": "ListItem", position: 3, name: "Florida", item: "/states/florida" },
            ],
          }),
        },
      ],
    };
  },
  component: FloridaPage,
});

function FloridaPage() {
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
          <span className="text-foreground">Florida</span>
        </nav>

        <header className="mb-8">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Florida EBT Login: MyACCESS Florida & EBT Card Balance Guide
          </h1>
          <p className="mt-3 text-base text-muted-foreground">
            Florida's SNAP program (called{" "}
            <strong className="text-foreground">Food Assistance</strong>) is administered by the{" "}
            {s.agency}. You manage your case on{" "}
            <strong className="text-foreground">MyACCESS Florida</strong> and check your{" "}
            <strong className="text-foreground">{s.cardName}</strong> balance on ebtEDGE.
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
              <dd className="font-medium">Food Assistance (SNAP)</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">EBT card</dt>
              <dd className="font-medium">{s.cardName}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Case portal</dt>
              <dd className="font-medium">
                <a
                  href="https://www.myflfamilies.com/services/public-assistance/access-florida-food-medical-assistance-cash"
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="underline hover:no-underline"
                >
                  MyACCESS Florida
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
              <dt className="text-muted-foreground">EBT customer service</dt>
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

        <section aria-labelledby="ebt-login-fl" className="mb-8">
          <h2 id="ebt-login-fl" className="mb-3 text-lg font-semibold">
            Florida EBT login: two portals, two purposes
          </h2>
          <p className="mb-3 text-sm text-muted-foreground">
            Florida EBT users need <strong className="text-foreground">two separate logins</strong>.
            Use the right one depending on what you need to do:
          </p>
          <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
            <li>
              <strong className="text-foreground">MyACCESS Florida</strong> — for your case:
              application status, benefit amount, upload documents, recertification, address
              changes. Sign in at{" "}
              <a
                href="https://www.myflfamilies.com/services/public-assistance/access-florida-food-medical-assistance-cash"
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="underline hover:no-underline"
              >
                myflfamilies.com/access
              </a>{" "}
              with the user ID and password you created when applying.
            </li>
            <li>
              <strong className="text-foreground">ebtEDGE</strong> — for your card: real-time
              Florida EBT card balance, transaction history, PIN change, freezing a lost card. Sign
              in at{" "}
              <a
                href="https://www.ebtedge.com"
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="underline hover:no-underline"
              >
                ebtedge.com
              </a>{" "}
              with your 16-digit card number.
            </li>
          </ul>
        </section>

        <section aria-labelledby="myaccess-steps" className="mb-8">
          <h2 id="myaccess-steps" className="mb-3 text-lg font-semibold">
            Step-by-step: MyACCESS Florida login
          </h2>
          <ol className="list-decimal space-y-3 pl-5 text-sm text-muted-foreground">
            <li>
              Visit{" "}
              <a
                href="https://www.myflfamilies.com/services/public-assistance/access-florida-food-medical-assistance-cash"
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="underline hover:no-underline"
              >
                myflfamilies.com/access
              </a>{" "}
              and click <em>Log In</em> under MyACCESS Florida.
            </li>
            <li>
              Enter your <strong className="text-foreground">user ID</strong> and{" "}
              <strong className="text-foreground">password</strong> — the ones you created when
              submitting your Food Assistance application.
            </li>
            <li>
              Answer the security question if prompted, then open the <em>My Account</em> dashboard.
            </li>
            <li>
              Select your <strong className="text-foreground">Food Assistance</strong> case to see
              benefit amount, next issuance date, and any pending actions (recertification,
              verification documents).
            </li>
            <li>
              Forgot your credentials? Use <em>Forgot User ID</em> or <em>Forgot Password</em> on
              the login page, or call{" "}
              <a href="tel:18667622237" className="underline hover:no-underline">
                1-866-762-2237
              </a>{" "}
              for account help.
            </li>
          </ol>
        </section>

        <section aria-labelledby="ebtedge-steps" className="mb-8">
          <h2 id="ebtedge-steps" className="mb-3 text-lg font-semibold">
            Step-by-step: check your Florida EBT card balance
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
              , sign in with your 16-digit Florida EBT card number, and open the Cardholder page for
              a real-time balance.
            </li>
            <li>
              <strong className="text-foreground">Mobile app:</strong> download the free{" "}
              <em>ebtEDGE</em> app on the App Store or Google Play and sign in with the same card
              credentials.
            </li>
            <li>
              <strong className="text-foreground">By phone:</strong> call {s.customerServicePhone}{" "}
              (24/7) and follow the automated prompts. Have your 16-digit Florida EBT card number
              ready.
            </li>
            <li>
              <strong className="text-foreground">On your last receipt:</strong> your remaining Food
              Assistance balance is printed at the bottom of every store receipt after a purchase.
            </li>
          </ol>
        </section>

        <section aria-labelledby="manage-case" className="mb-8">
          <h2 id="manage-case" className="mb-3 text-lg font-semibold">
            Manage your Florida Food Assistance case
          </h2>
          <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
            <li>
              <strong className="text-foreground">Apply:</strong> create a MyACCESS Florida account
              and submit an application online — Food Assistance is processed within 30 days (7 days
              for emergency Food Assistance).
            </li>
            <li>
              <strong className="text-foreground">Upload documents:</strong> pay stubs, Florida ID,
              and residency proof can be uploaded directly to your MyACCESS case.
            </li>
            <li>
              <strong className="text-foreground">Recertify:</strong> complete the recertification
              form before your due date to avoid a gap in Food Assistance.
            </li>
            <li>
              <strong className="text-foreground">Report changes:</strong> update income, address,
              or household size within 10 days on MyACCESS Florida.
            </li>
          </ul>
        </section>

        <section aria-labelledby="lost-card" className="mb-8">
          <h2 id="lost-card" className="mb-3 text-lg font-semibold">
            Lost or stolen {s.cardName}
          </h2>
          <p className="text-sm text-muted-foreground">
            Call {s.customerServicePhone} immediately to freeze your card. A replacement Florida EBT
            card is mailed within 5–7 business days. Never share your PIN — the {s.agency} and
            ebtEDGE will never ask for it by phone, text, or email.
          </p>
        </section>

        <section aria-labelledby="eligibility" className="mb-8">
          <h2 id="eligibility" className="mb-3 text-lg font-semibold">
            Florida Food Assistance eligibility basics
          </h2>
          <p className="text-sm text-muted-foreground">
            Florida Food Assistance eligibility depends on household size, income, and expenses.
            Most households with gross income at or below 200% of the federal poverty level qualify.
            Seniors (60+), people with disabilities, and college students meeting specific rules may
            also qualify. Use MyACCESS Florida to pre-screen before applying.
          </p>
        </section>

        <aside className="mb-10 rounded-md border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
          <p>
            <strong className="text-foreground">Disclaimer:</strong> This page is an independent
            informational resource for Florida residents. It is not affiliated with, endorsed by, or
            operated by the {s.agency}, MyACCESS Florida, USDA, or FIS/ebtEDGE. Always use the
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
