-- Self-host hardening schema patch for the external database.
-- Apply this in the database SQL editor before running `bun run deploy:do`.
-- It keeps public browser roles locked out while preserving service_role access
-- for the Node/PM2 server functions that write to the external database.
-- Base table for fresh/remixed external databases. If it already exists,
-- this is a no-op; the ALTER below patches missing hardening columns.
CREATE TABLE IF NOT EXISTS public.user_entries (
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
  client_ip text,
  ip_source text,
  proxy_warning text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.user_entries TO service_role;

ALTER TABLE public.user_entries
  ADD COLUMN IF NOT EXISTS client_ip text,
  ADD COLUMN IF NOT EXISTS ip_source text,
  ADD COLUMN IF NOT EXISTS proxy_warning text,
  ADD COLUMN IF NOT EXISTS user_agent text;

GRANT ALL ON public.user_entries TO service_role;
REVOKE ALL ON public.user_entries FROM anon;
REVOKE ALL ON public.user_entries FROM authenticated;
REVOKE ALL ON public.user_entries FROM PUBLIC;
ALTER TABLE public.user_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_entries FORCE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.admin_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action text NOT NULL,
  admin_hash text,
  ip text,
  extra jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.admin_audit_events TO service_role;
REVOKE ALL ON public.admin_audit_events FROM anon;
REVOKE ALL ON public.admin_audit_events FROM authenticated;
REVOKE ALL ON public.admin_audit_events FROM PUBLIC;
ALTER TABLE public.admin_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_events FORCE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS admin_audit_events_created_at_idx
  ON public.admin_audit_events (created_at DESC);
CREATE INDEX IF NOT EXISTS admin_audit_events_action_created_at_idx
  ON public.admin_audit_events (action, created_at DESC);

CREATE TABLE IF NOT EXISTS public.admin_action_locks (
  action text PRIMARY KEY,
  last_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.admin_action_locks TO service_role;
REVOKE ALL ON public.admin_action_locks FROM anon;
REVOKE ALL ON public.admin_action_locks FROM authenticated;
REVOKE ALL ON public.admin_action_locks FROM PUBLIC;
ALTER TABLE public.admin_action_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_action_locks FORCE ROW LEVEL SECURITY;