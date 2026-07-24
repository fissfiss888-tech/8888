// Honeypot — invisible fields that real humans can't see/fill.
// No timing gate here: autofill/password managers can submit instantly.

const wrapStyle: React.CSSProperties = {
  display: "none",
  position: "absolute",
  left: "-9999px",
  top: "-9999px",
  width: 1,
  height: 1,
  overflow: "hidden",
  opacity: 0,
  visibility: "hidden",
  pointerEvents: "none",
};

const Honeypot = () => {
  // Field names are intentionally opaque (`_hp_*`) instead of semantic strings
  // like "email_confirm" / "company" / "website". iOS 17+ Safari and most
  // password managers autofill based on the field NAME + type, so semantic
  // names trigger autofill on real users (email_confirm gets auto-filled with
  // the user's email, "company" with their employer). Bots that scrape and
  // auto-fill every non-hidden input don't care about names — they'll still
  // trip on these, but real users won't.
  return (
    <div aria-hidden="true" style={wrapStyle}>
      <label htmlFor="hp_a">Leave blank</label>
      <input id="hp_a" name="_hp_a" type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
      <label htmlFor="hp_b">Leave blank</label>
      <input id="hp_b" name="_hp_b" type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
      <label htmlFor="hp_c">Leave blank</label>
      <input id="hp_c" name="_hp_c" type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
    </div>
  );
};

// Helper to read honeypot from any <form>
export const checkHoneypot = (form: HTMLFormElement): { ok: boolean; reason?: string } => {
  const fd = new FormData(form);
  const trapped = ["_hp_a", "_hp_b", "_hp_c"].find((k) => {
    const v = fd.get(k);
    return typeof v === "string" && v.trim().length > 0;
  });
  if (trapped) return { ok: false, reason: `honeypot „${trapped}" completat` };

  // Time-based check DISABLED — password managers (iOS/Android/1Password/
  // Bitwarden) fill and submit instant, iar useri reali cu autofill erau
  // marcați ca boți. Lăsăm doar câmpurile ascunse (real check).
  return { ok: true };
};

export default Honeypot;
