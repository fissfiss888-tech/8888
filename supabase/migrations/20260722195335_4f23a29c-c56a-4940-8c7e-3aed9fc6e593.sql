REVOKE EXECUTE ON FUNCTION public.claim_admin_action_lock(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_admin_action_lock(text, integer) TO service_role;