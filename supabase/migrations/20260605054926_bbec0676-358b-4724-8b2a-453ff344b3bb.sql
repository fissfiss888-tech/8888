-- Drop all permissive policies
DROP POLICY IF EXISTS "Public can insert entries" ON public.user_entries;
DROP POLICY IF EXISTS "Public can update entries" ON public.user_entries;
DROP POLICY IF EXISTS "Authenticated can read entries" ON public.user_entries;
DROP POLICY IF EXISTS "Anyone can insert entries" ON public.user_entries;
DROP POLICY IF EXISTS "Anyone can update entries" ON public.user_entries;
DROP POLICY IF EXISTS "Anyone can read entries" ON public.user_entries;

-- Ensure RLS enabled
ALTER TABLE public.user_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_entries FORCE ROW LEVEL SECURITY;

-- Revoke privileges from anon / authenticated (Data API roles)
REVOKE ALL ON public.user_entries FROM anon;
REVOKE ALL ON public.user_entries FROM authenticated;
REVOKE ALL ON public.user_entries FROM PUBLIC;

-- Service role keeps full access (used by server functions)
GRANT ALL ON public.user_entries TO service_role;

-- No policies for anon/authenticated → all browser traffic is denied.
