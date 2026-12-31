-- Candidate only; never apply after any successful order or proof issue.
-- Prefer leave additive stage inert if uncertain. No user records touched by this script.
BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.erp_production_creation_requests) OR EXISTS(SELECT 1 FROM public.erp_production_marking_proofs)
 THEN RAISE EXCEPTION 'Новый маршрут уже использован; сохраняем реестры и выполняем отдельный forward fix'; END IF;
END $$;
DROP FUNCTION public.erp_production_creation_status_v2(uuid);
DROP FUNCTION public.erp_create_production_order_v2(uuid,uuid,numeric,text,text,uuid,uuid);
DROP FUNCTION public.erp_production_preview_v2(uuid);
DROP FUNCTION public.erp_production_need_snapshot(uuid,text);
DROP FUNCTION public.erp_production_material_selection(uuid,text);
DROP FUNCTION public.erp_issue_production_marking_proof(jsonb);
DROP TABLE public.erp_production_creation_requests;
DROP TABLE public.erp_production_marking_proofs;
COMMIT;
