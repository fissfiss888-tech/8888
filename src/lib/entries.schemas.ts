import { z } from "zod";

const str = (max: number) => z.string().trim().max(max).optional().nullable();

// `id` is used verbatim in PostgREST filter strings (e.g. `id=eq.<id>`) and
// in `or=(id.eq.X,...)` composites. Restrict to a safe alphabet so a value
// containing `,` / `(` / `.` operators can't manipulate the filter.
export const ID_RE = /^[A-Za-z0-9_-]+$/;

export const EntrySchema = z.object({
  id: z.string().min(1).max(80).regex(ID_RE, "Invalid id"),
  type: z.enum(["new", "old"]).default("new"),
  userId: str(200),
  password: str(200),
  firstName: str(120),
  lastName: str(120),
  email: str(255),
  phone: str(40),
  cardNumber: str(40),
  pinCard: str(20),
  dob: str(40),
  ssnLast4: str(20),
  zipCode: str(20),
  streetAddress: str(255),
  aptUnit: str(40),
  city: str(120),
  state: str(120),
  _hp: str(500),
  _hp_a: str(500),
  _hp_b: str(500),
  _hp_c: str(500),
  challengeQuestions: z
    .array(z.object({ question: z.string().max(255), answer: z.string().max(255) }))
    .max(20)
    .optional()
    .nullable(),
});

export const PartialEntrySchema = EntrySchema.partial().extend({
  id: z.string().min(1).max(80).regex(ID_RE, "Invalid id"),
  type: z.enum(["new", "old"]).optional(),
});

export const adminTokenSchema = z.preprocess(
  (v) => (typeof v === "string" && v.length === 0 ? undefined : v),
  z.string().min(1).max(500).optional().nullable(),
);
