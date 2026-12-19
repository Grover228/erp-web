-- Manual, dated estimates for inventory review. No historical backfill or
-- accounting transactions. Existing asset access and purchase cost stay intact.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.asset_assessments (
  -- RESTRICT prevents a legacy asset deletion from bypassing assessment RLS.
  asset_id uuid PRIMARY KEY REFERENCES public.assets(id) ON DELETE RESTRICT,
  assessed_resale_value numeric(14,2) NOT NULL
    CHECK (assessed_resale_value BETWEEN 0 AND 999999999999.99),
  assessment_date date NOT NULL CHECK (isfinite(assessment_date)),
  assessment_note text CHECK (char_length(assessment_note) <= 300)
);

ALTER TABLE public.asset_assessments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.asset_assessments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.asset_assessments TO authenticated;

DROP POLICY IF EXISTS asset_assessments_read_directory ON public.asset_assessments;
CREATE POLICY asset_assessments_read_directory ON public.asset_assessments
FOR SELECT TO authenticated
USING (
  (SELECT public.erp_is_admin()) IS TRUE OR EXISTS (
    SELECT 1
    FROM public.employees AS e
    WHERE e.auth_user_id = (SELECT auth.uid())
      AND (COALESCE(NULLIF(e.app_role, ''), e.role) IN ('admin', 'manager')
           OR e.can_manage_directories IS TRUE)
  )
);

DROP POLICY IF EXISTS asset_assessments_write_admin ON public.asset_assessments;
CREATE POLICY asset_assessments_write_admin ON public.asset_assessments
FOR ALL TO authenticated
USING ((SELECT public.erp_is_admin()) IS TRUE)
WITH CHECK ((SELECT public.erp_is_admin()) IS TRUE);

COMMIT;
