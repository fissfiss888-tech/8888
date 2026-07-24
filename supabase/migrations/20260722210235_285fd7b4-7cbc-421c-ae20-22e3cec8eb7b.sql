CREATE POLICY "No browser direct access to user entries"
ON public.user_entries
FOR ALL
TO anon, authenticated
USING (false)
WITH CHECK (false);

CREATE POLICY "No browser direct access to admin audit events"
ON public.admin_audit_events
FOR ALL
TO anon, authenticated
USING (false)
WITH CHECK (false);

CREATE POLICY "No browser direct access to admin action locks"
ON public.admin_action_locks
FOR ALL
TO anon, authenticated
USING (false)
WITH CHECK (false);