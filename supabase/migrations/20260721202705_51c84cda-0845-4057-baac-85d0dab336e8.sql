CREATE OR REPLACE FUNCTION public.claim_admin_action_lock(
  p_action text,
  p_min_gap_ms integer
)
RETURNS TABLE(allowed boolean, next_allowed_at timestamptz, wait_ms integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_gap interval := make_interval(secs => GREATEST(p_min_gap_ms, 0) / 1000.0);
  v_last timestamptz;
BEGIN
  IF p_action IS NULL OR length(trim(p_action)) = 0 THEN
    allowed := false;
    next_allowed_at := v_now;
    wait_ms := 0;
    RETURN NEXT;
    RETURN;
  END IF;

  INSERT INTO public.admin_action_locks(action, last_at, updated_at)
  VALUES (p_action, v_now, v_now)
  ON CONFLICT (action) DO UPDATE
    SET last_at = EXCLUDED.last_at,
        updated_at = EXCLUDED.updated_at
    WHERE public.admin_action_locks.last_at <= (v_now - v_gap)
  RETURNING public.admin_action_locks.last_at INTO v_last;

  IF v_last IS NOT NULL THEN
    allowed := true;
    next_allowed_at := NULL;
    wait_ms := 0;
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT last_at INTO v_last
  FROM public.admin_action_locks
  WHERE action = p_action;

  allowed := false;
  next_allowed_at := COALESCE(v_last, v_now) + v_gap;
  wait_ms := GREATEST(0, FLOOR(EXTRACT(EPOCH FROM ((COALESCE(v_last, v_now) + v_gap) - v_now)) * 1000)::integer);
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_admin_action_lock(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_admin_action_lock(text, integer) TO service_role;