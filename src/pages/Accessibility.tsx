import EbtLayout from "@/components/EbtLayout";

const Accessibility = () => (
  <EbtLayout
    title="Accessibility"
    mainStyle={{ display: "flex", justifyContent: "center", padding: "28px 10px 130px" }}
  >
    <div
      style={{
        width: "100%",
        maxWidth: 750,
        background: "hsl(0 0% 100%)",
        padding: "32px clamp(16px, 4vw, 44px)",
        boxShadow: "0 2px 8px hsla(0 0% 0% / 0.15)",
        fontFamily: "Arial, Helvetica, sans-serif",
        color: "hsl(220 10% 28%)",
        lineHeight: 1.7,
        fontSize: 14,
      }}
    >
      <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 16 }}>Accessibility Statement</h2>
      <p style={{ marginBottom: 8, color: "hsl(220 8% 45%)" }}>
        <strong>Last Updated:</strong> July 13, 2026
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        1. Our Commitment
      </h3>
      <p>
        EBT Edge is committed to ensuring digital accessibility for people with disabilities. We are
        continually improving the user experience for everyone and applying the relevant
        accessibility standards to make our portal usable by the widest possible audience,
        regardless of ability or technology.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        2. Standards & Guidelines
      </h3>
      <p>
        We strive to conform to the Web Content Accessibility Guidelines (WCAG) 2.1 Level AA,
        published by the World Wide Web Consortium (W3C). These guidelines explain how to make web
        content more accessible for people with a wide range of disabilities, including visual,
        auditory, physical, speech, cognitive, language, learning, and neurological disabilities.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        3. Accessibility Features
      </h3>
      <p>
        Our portal includes keyboard-navigable menus, visible focus indicators, semantic headings,
        alt text on informative images, and responsive layouts that adapt to screen sizes and zoom
        levels. We also use color combinations that meet minimum contrast ratios for text
        readability.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        4. Assistive Technologies
      </h3>
      <p>
        EBT Edge is designed to be compatible with modern screen readers and other assistive
        technologies. We test core user flows with keyboard-only navigation and screen-reader
        software to verify that account management, balance checks, and registration steps are
        accessible.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        5. Feedback & Assistance
      </h3>
      <p>
        If you experience any difficulty accessing content or using a feature on our site, please
        contact our support team through the official channels listed on our Contact page. We will
        make reasonable efforts to provide the information or service you need in an accessible
        format.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        6. Continuous Improvement
      </h3>
      <p>
        Accessibility is an ongoing effort. We regularly review our portal, incorporate feedback
        from users and audits, and update our code and design practices to improve accessibility
        over time.
      </p>
    </div>
  </EbtLayout>
);

export default Accessibility;
