-- Supplement isolated baseline fixture with columns needed by publication.
ALTER TABLE public.ozon_opening_stock_snapshots ADD COLUMN warehouse_id text;
ALTER TABLE public.stock_movements ADD COLUMN created_at timestamptz DEFAULT now();
UPDATE public.ozon_opening_stock_snapshots SET warehouse_id='123',remote_snapshot='{"complete":true,"fbs":[{"article":"a","sku":"1","free":6,"reserved":0,"present":6}]}';
-- Historic test postings use article a, set them terminal so transfer-specific candidate can be tested.
UPDATE public.ozon_order_mirror SET status='delivered' WHERE order_at<now()-interval '30 minutes';
SET ROLE service_role;
SELECT public.ozon_register_opening_baseline('00000000-0000-0000-0000-000000000100');
RESET ROLE;
