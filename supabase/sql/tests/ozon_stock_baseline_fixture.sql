-- Extend the isolated 139/144 fixture.
ALTER TABLE public.ozon_erp_reports ADD COLUMN id uuid DEFAULT gen_random_uuid() PRIMARY KEY,ADD COLUMN date_from date,ADD COLUMN total_quantity numeric,ADD COLUMN total_amount numeric;
UPDATE public.ozon_erp_reports SET date_from=date_to-1,total_quantity=1,total_amount=10;
CREATE TABLE public.ozon_stock_opening_dummy(id uuid);
CREATE TABLE public.ozon_opening_stock_snapshots(id uuid PRIMARY KEY,seller_client_id text,issues jsonb,remote_snapshot jsonb,source_fetched_at timestamptz,legacy_end date,report_to date,summary jsonb,cutover_snapshot jsonb);
CREATE TABLE public.stock_transfers(status text,comment text);
INSERT INTO public.ozon_opening_stock_snapshots VALUES('00000000-0000-0000-0000-000000000100','seller','[]','{"complete":true}',now()-interval '30 minutes',current_date-4,current_date-2,'{"fbsPresent":6,"fboPresent":0}','{"quantity":1,"legacyRoundedRevenue":10,"openOrders":3}');
INSERT INTO public.stock_movements(movement_type,source_document_type,source_document_id,item_type,product_id,warehouse_id,quantity) VALUES('manual_correction','ozon_opening_stock_snapshot','00000000-0000-0000-0000-000000000100','product','00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000002',1);
INSERT INTO public.stock_transfers VALUES ('posted','Начальные остатки Ozon FBS по снимку 00000000-0000-0000-0000-000000000100'),('posted','Начальные остатки Ozon FBO по снимку 00000000-0000-0000-0000-000000000100');
CREATE FUNCTION public.ozon_legacy_report_interlock() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN NEW;END$$;
CREATE TRIGGER ozon_legacy_report_interlock BEFORE INSERT OR UPDATE ON public.ozon_erp_reports FOR EACH ROW EXECUTE FUNCTION public.ozon_legacy_report_interlock();
INSERT INTO public.ozon_order_mirror SELECT 'seller','FBS','new-after','awaiting_packaging',now()-interval '10 minutes',now()-interval '10 minutes','[{"sku":"1","offer_id":"a","quantity":1}]';
GRANT SELECT ON public.ozon_opening_stock_snapshots,public.stock_transfers TO service_role;
GRANT INSERT,UPDATE ON public.ozon_erp_reports TO service_role;
