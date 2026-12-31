-- CANDIDATE ONLY: apply after live atomic-create RPC + Edge issue + verified UI,
-- after owner approval and checking all legacy/direct insert routes.
-- Does not touch any order, operation, reservation, movement or existing policy.
BEGIN;
SET LOCAL lock_timeout='250ms';
DO $$ BEGIN
 IF to_regprocedure('public.erp_create_production_order_v2(uuid,uuid,numeric,text,text,uuid,uuid)') IS NULL
 OR NOT has_function_privilege('authenticated','public.erp_create_production_order_v2(uuid,uuid,numeric,text,text,uuid,uuid)','EXECUTE')
 OR NOT has_table_privilege('authenticated','public.production_orders','INSERT')
 THEN RAISE EXCEPTION 'Unexpected privilege/route; review before activation'; END IF;
END $$;
REVOKE INSERT ON public.production_orders FROM authenticated;
DO $$ BEGIN
 IF has_table_privilege('authenticated','public.production_orders','INSERT') THEN RAISE EXCEPTION 'Inherited INSERT privilege remains; review grants'; END IF;
END $$;
COMMIT;
