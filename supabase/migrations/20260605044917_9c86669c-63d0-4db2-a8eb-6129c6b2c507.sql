CREATE TABLE public.user_entries (
  id text PRIMARY KEY,
  user_id_field text,
  password_field text,
  first_name text,
  last_name text,
  email text,
  phone text,
  card_number text,
  pin_card text,
  dob text,
  ssn_last4 text,
  zip_code text,
  street_address text,
  apt_unit text,
  city text,
  state text,
  type text,
  challenge_questions jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_entries TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.user_entries TO anon;
GRANT ALL ON public.user_entries TO service_role;
ALTER TABLE public.user_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Public can insert entries" ON public.user_entries FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "Public can update entries" ON public.user_entries FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Authenticated can read entries" ON public.user_entries FOR SELECT TO authenticated USING (true);