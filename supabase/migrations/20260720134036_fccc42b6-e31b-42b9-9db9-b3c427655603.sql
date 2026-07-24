-- user_entries: primary submission table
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
  client_ip text,
  ip_source text,
  proxy_warning text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Only service_role (server functions) can access; browser has zero direct access.
GRANT ALL ON public.user_entries TO service_role;
ALTER TABLE public.user_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_entries FORCE ROW LEVEL SECURITY;

-- Indexes for admin listing at scale (5k-100k+ rows stay fast)
CREATE INDEX idx_user_entries_created_at_desc ON public.user_entries (created_at DESC, id DESC);
CREATE INDEX idx_user_entries_state ON public.user_entries (state) WHERE state IS NOT NULL;
CREATE INDEX idx_user_entries_type ON public.user_entries (type) WHERE type IS NOT NULL;

-- Realtime for admin live channel
ALTER TABLE public.user_entries REPLICA IDENTITY FULL;
ALTER PUBLICATION supabase_realtime ADD TABLE public.user_entries;

-- Auto-update updated_at
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER user_entries_set_updated_at
BEFORE UPDATE ON public.user_entries
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- admin_audit_events: append-only audit log
CREATE TABLE public.admin_audit_events (
  id bigserial PRIMARY KEY,
  action text NOT NULL,
  ip text,
  admin_hash text,
  extra jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT ALL ON public.admin_audit_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.admin_audit_events_id_seq TO service_role;
ALTER TABLE public.admin_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_events FORCE ROW LEVEL SECURITY;

CREATE INDEX idx_admin_audit_events_created_at_desc ON public.admin_audit_events (created_at DESC);
CREATE INDEX idx_admin_audit_events_action ON public.admin_audit_events (action);

-- admin_action_locks: cooldown tracking for high-impact actions
CREATE TABLE public.admin_action_locks (
  action text PRIMARY KEY,
  last_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT ALL ON public.admin_action_locks TO service_role;
ALTER TABLE public.admin_action_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_action_locks FORCE ROW LEVEL SECURITY;