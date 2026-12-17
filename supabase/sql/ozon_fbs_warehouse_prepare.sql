-- ERP 131. Apply only after approval and verification of the cutover plan.
-- No stock movements, no inventory or financial changes. The FBS warehouse is empty.
BEGIN;
ALTER TABLE public.warehouses DROP CONSTRAINT warehouses_type_check;
ALTER TABLE public.warehouses ADD CONSTRAINT warehouses_type_check CHECK (warehouse_type IN ('own','ozon_fbo','other','ozon_fbs'));
INSERT INTO public.warehouses (code,name,warehouse_type,is_active)
VALUES ('OZON_FBS','Ozon FBS','ozon_fbs',true)
ON CONFLICT (code) DO NOTHING;
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.warehouses WHERE code='OZON_FBS' AND warehouse_type='ozon_fbs' AND is_active) THEN
   RAISE EXCEPTION 'OZON_FBS exists with unexpected attributes';
 END IF;
END $$;
COMMIT;
-- Verify separately: SELECT code,name,warehouse_type,is_active FROM public.warehouses ORDER BY code;
-- Rollback: only after confirming zero movements/references; prefer deactivating the warehouse
-- and retaining the expanded check. Never delete historical warehouse movements.
