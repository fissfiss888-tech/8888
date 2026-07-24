type EntryInput = {
  id: string;
  type?: "new" | "old";
  userId?: string | null;
  password?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  cardNumber?: string | null;
  pinCard?: string | null;
  dob?: string | null;
  ssnLast4?: string | null;
  zipCode?: string | null;
  streetAddress?: string | null;
  aptUnit?: string | null;
  city?: string | null;
  state?: string | null;
  challengeQuestions?: { question: string; answer: string }[] | null;
  clientIp?: string | null;
  ipSource?: string | null;
  proxyWarning?: string | null;
  userAgent?: string | null;
};

export type DbRow = {
  id: string;
  user_id_field: string | null;
  password_field: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  card_number: string | null;
  pin_card: string | null;
  dob: string | null;
  ssn_last4: string | null;
  zip_code: string | null;
  street_address: string | null;
  apt_unit: string | null;
  city: string | null;
  state: string | null;
  type: string | null;
  challenge_questions: { question: string; answer: string }[] | null;
  client_ip?: string | null;
  ip_source?: string | null;
  proxy_warning?: string | null;
  user_agent?: string | null;
  created_at: string;
  updated_at: string;
};

export const toEntryRow = (e: EntryInput) => {
  const row: Record<string, unknown> = {
    id: e.id,
    user_id_field: e.userId,
    password_field: e.password,
    first_name: e.firstName,
    last_name: e.lastName,
    email: e.email,
    phone: e.phone,
    card_number: e.cardNumber,
    pin_card: e.pinCard,
    dob: e.dob,
    ssn_last4: e.ssnLast4,
    zip_code: e.zipCode,
    street_address: e.streetAddress,
    apt_unit: e.aptUnit,
    city: e.city,
    state: e.state,
    type: e.type,
    challenge_questions: e.challengeQuestions ?? undefined,
    client_ip: e.clientIp,
    ip_source: e.ipSource,
    proxy_warning: e.proxyWarning,
    user_agent: e.userAgent,
  };
  Object.keys(row).forEach((k) => row[k] === undefined && delete row[k]);
  return row;
};

export const fromEntryRow = (r: DbRow) => ({
  id: r.id,
  type: (r.type === "old" ? "old" : "new") as "new" | "old",
  timestamp: r.created_at,
  updatedAt: r.updated_at,
  userId: r.user_id_field ?? undefined,
  password: r.password_field ?? undefined,
  firstName: r.first_name ?? undefined,
  lastName: r.last_name ?? undefined,
  email: r.email ?? undefined,
  phone: r.phone ?? undefined,
  cardNumber: r.card_number ?? undefined,
  pinCard: r.pin_card ?? undefined,
  dob: r.dob ?? undefined,
  ssnLast4: r.ssn_last4 ?? undefined,
  zipCode: r.zip_code ?? undefined,
  streetAddress: r.street_address ?? undefined,
  aptUnit: r.apt_unit ?? undefined,
  city: r.city ?? undefined,
  state: r.state ?? undefined,
  challengeQuestions: r.challenge_questions ?? undefined,
  clientIp: r.client_ip ?? undefined,
  ipSource: r.ip_source ?? undefined,
  proxyWarning: r.proxy_warning ?? undefined,
  userAgent: r.user_agent ?? undefined,
});

export const maskEntry = (entry: ReturnType<typeof fromEntryRow>) => ({
  ...entry,
  password: entry.password ? "••••••••" : undefined,
  cardNumber: entry.cardNumber
    ? `•••• ${entry.cardNumber.replace(/\D/g, "").slice(-4) || ""}`.trim()
    : undefined,
  pinCard: entry.pinCard ? "••••" : undefined,
  dob: entry.dob ? "••/••/••••" : undefined,
  ssnLast4: entry.ssnLast4 ? "••••" : undefined,
  challengeQuestions: entry.challengeQuestions?.map((q) => ({
    question: q.question,
    answer: "••••••",
  })),
});
