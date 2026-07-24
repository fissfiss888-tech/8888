import EbtLayout from "@/components/EbtLayout";

const Terms = () => (
  <EbtLayout
    title="Terms of Service"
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
      <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 16 }}>Terms of Service</h2>
      <p style={{ marginBottom: 8, color: "hsl(220 8% 45%)" }}>
        <strong>Last Updated:</strong> April 1, 2026
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        1. Agreement to Terms
      </h3>
      <p>
        By accessing, registering for, or using the BenefitAccess platform and its associated
        services (collectively, "the Service"), you acknowledge that you have read, understood, and
        agree to be legally bound by these Terms of Service. If you do not accept these terms in
        their entirety, you must discontinue use of the Service immediately.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        2. Scope of Services
      </h3>
      <p>
        BenefitAccess provides a secure, digital infrastructure for managing prepaid benefit card
        accounts. Core functionalities include account registration and verification, real-time
        balance monitoring, transaction history review, and account preference management. Features
        and availability may evolve based on regulatory requirements and system enhancements.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        3. User Obligations & Account Integrity
      </h3>
      <p>
        You bear full responsibility for safeguarding your account credentials, including usernames,
        passwords, and any authentication tokens. All information submitted during registration must
        be accurate, current, and complete. You agree to notify us without delay of any suspected
        unauthorized access, credential compromise, or anomalous account activity.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        4. Prohibited Conduct
      </h3>
      <p>
        The following activities are strictly forbidden: using the Service for any unlawful,
        fraudulent, or malicious purpose; attempting to bypass, disable, or interfere with security
        mechanisms; deploying automated systems (bots, scrapers, crawlers) to extract data without
        authorization; reverse engineering any component of the platform; and transmitting harmful
        code, malware, or disruptive payloads. Violations may result in immediate termination and
        legal action.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        5. Disclaimers & Limitation of Liability
      </h3>
      <p>
        The Service is provided on an "as is" and "as available" basis without warranties of any
        kind, whether express, implied, or statutory. To the fullest extent permitted by law,
        BenefitAccess and its affiliates disclaim liability for direct, indirect, incidental,
        consequential, punitive, or special damages arising out of or in connection with your access
        to or use of the Service, even if advised of the possibility of such damages.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        6. Amendments to These Terms
      </h3>
      <p>
        We reserve the right to update, amend, or revise these Terms at our sole discretion.
        Material changes will be communicated via in-platform notifications or email at least 15
        days before taking effect. Your continued use of the Service following the effective date of
        any modification constitutes binding acceptance of the revised Terms.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        7. Governing Law & Dispute Resolution
      </h3>
      <p>
        These Terms shall be governed by and construed in accordance with the laws of the United
        States and the State of New York, without regard to conflict of law principles. Any dispute
        arising under these Terms shall be resolved exclusively in the state or federal courts
        located within New York County, and both parties submit to the personal jurisdiction of such
        courts.
      </p>

      <h3 style={{ marginTop: 22, fontSize: 15, fontWeight: 700, color: "hsl(220 15% 18%)" }}>
        8. Contact & Support
      </h3>
      <p>
        For inquiries, clarifications, or concerns regarding these Terms of Service, please reach
        out to our customer support team through the official channels listed on our Contact page.
      </p>
    </div>
  </EbtLayout>
);

export default Terms;
