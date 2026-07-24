REVOKE ALL ON TABLE public.user_entries FROM anon, authenticated;
REVOKE ALL ON TABLE public.admin_audit_events FROM anon, authenticated;
REVOKE ALL ON TABLE public.admin_action_locks FROM anon, authenticated;

REVOKE ALL ON SEQUENCE public.admin_audit_events_id_seq FROM anon, authenticated;

REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_updated_at() FROM anon;
REVOKE ALL ON FUNCTION public.set_updated_at() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO service_role;

REVOKE ALL ON FUNCTION public.claim_admin_action_lock(text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_admin_action_lock(text, integer) FROM anon;
REVOKE ALL ON FUNCTION public.claim_admin_action_lock(text, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.claim_admin_action_lock(text, integer) TO service_role;

GRANT ALL ON TABLE public.user_entries TO service_role;
GRANT ALL ON TABLE public.admin_audit_events TO service_role;
GRANT ALL ON TABLE public.admin_action_locks TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.admin_audit_events_id_seq TO service_role;