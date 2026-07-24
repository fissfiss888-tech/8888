import EbtLayout from "@/components/EbtLayout";

const Privacy = () => (
  <EbtLayout
    title="Privacy Policy"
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
      <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 16 }}>Privacy Policy</h2>
      <p style={{ marginBottom: 8, color: "hsl(220 8% 45%)" }}>
        <strong>Last Updated:</strong> April 1, 2026
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        1. Purpose &amp; Lawful Basis for Data Processing
      </h3>
      <p>
        We collect and process your personal information solely for the purposes of identity
        verification, benefit card account administration, fraud prevention, and the continuous
        delivery of our services. Our legal basis for processing includes contractual necessity,
        compliance with legal obligations, and, where applicable, your explicit consent. Under no
        circumstances do we sell, monetize, or commercially exploit your personal data. Disclosure
        to third parties is limited to statutory mandates, regulatory compliance, or the protection
        of our legitimate rights.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        2. Cookies &amp; Tracking Technologies
      </h3>
      <p>
        We deploy strictly necessary cookies to preserve your authenticated session, enforce
        security tokens, and remember interface preferences. These are functionally essential and do
        not track you across websites. We do not deploy behavioral advertising pixels, retargeting
        scripts, or third-party analytics trackers without your prior, affirmative consent. You
        retain the right to review and modify your cookie preferences at any time through your
        account settings or browser controls.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        3. Security Architecture &amp; Safeguards
      </h3>
      <p>
        All data in transit is protected via Transport Layer Security (TLS 1.2 or higher) with
        robust cipher suites. At rest, your information is encrypted using AES-256 standards and
        stored within hardened infrastructure protected by multi-layer access controls, intrusion
        detection systems, and continuous vulnerability monitoring. We adhere to industry-recognized
        security frameworks and conduct periodic audits to validate our controls.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        4. Data Retention &amp; Deletion
      </h3>
      <p>
        We retain personal data only for the duration necessary to fulfill the purposes outlined in
        this policy, resolve disputes, enforce agreements, and satisfy applicable legal, regulatory,
        and tax obligations. Upon expiration of the retention period, or upon your valid deletion
        request, data is securely purged or irreversibly anonymized in accordance with our data
        destruction protocols.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        5. Your Privacy Rights
      </h3>
      <p>
        Subject to applicable law, you possess the right to: (a) access the personal data we hold
        about you; (b) request correction of inaccurate or incomplete information; (c) request
        deletion or erasure of your data; (d) object to or restrict certain processing activities;
        and (e) receive a portable copy of your data in a structured, machine-readable format. To
        exercise any of these rights, please contact us through the official support channels
        provided below. We will respond within the timeframe mandated by law.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        6. Contact &amp; Data Protection Inquiries
      </h3>
      <p>
        For questions, concerns, or requests pertaining to this Privacy Policy and our data handling
        practices, please reach out to our Privacy &amp; Compliance team through the official
        support channels listed on our Contact page.
      </p>
    </div>
  </EbtLayout>
);

export default Privacy;
