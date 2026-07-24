REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_updated_at() FROM anon;
REVOKE ALL ON FUNCTION public.set_updated_at() FROM authenticated;

REVOKE ALL ON FUNCTION public.claim_admin_action_lock(text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_admin_action_lock(text, integer) FROM anon;
REVOKE ALL ON FUNCTION public.claim_admin_action_lock(text, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.claim_admin_action_lock(text, integer) TO service_role;