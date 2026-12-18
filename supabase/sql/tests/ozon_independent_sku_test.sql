-- Run after ozon_independent_accrual_fixture.sql and the SKU report migration.
BEGIN;
CREATE TABLE public.ozon_sku_mappings(sku text PRIMARY KEY,article text);
CREATE TABLE public.items(id integer,item_type text,article text,name text,is_active boolean);
CREATE TABLE public.products(id integer,article text,name text,is_active boolean);
INSERT INTO public.ozon_sku_mappings VALUES ('100','a'),('200','b');
INSERT INTO public.items VALUES(1,'resale_product','a','Hat',true),(2,'material','a','Fabric',true);
INSERT INTO public.products VALUES(1,'b','Shorts',true);
INSERT INTO public.ozon_finance_control_days VALUES (
'seller','2026-08-02','2026-08-03 00:00+00','{"count":5,"net":14700}',
'[
{"accrual_id":1,"date":"2026-08-02","accrued_category":"POSTING","total_amount":{"currency":"RUB","amount":"169"},"posting":{"products":[
 {"sku":100,"commission":{"sale_amount":{"currency":"RUB","amount":"120"},"sale_commission":{"currency":"RUB","amount":"-20"},"commission":{"currency":"RUB","amount":"-20"},"bonus":{"currency":"RUB","amount":"15"}},"delivery":{"services":[{"accrued":{"currency":"RUB","amount":"-10"}}],"total_accrued":{"currency":"RUB","amount":"-10"}}},
 {"sku":200,"commission":{"seller_price":{"currency":"RUB","amount":"90"},"commission":{"currency":"RUB","amount":"-20"},"bonus":{"currency":"RUB","amount":"8"}}}
]}},
{"accrual_id":2,"date":"2026-08-02","accrued_category":"ITEM","total_amount":{"currency":"RUB","amount":"-7"},"item_fees":{"fees":[
 {"sku":100,"fees":[{"accrued":{"currency":"RUB","amount":"-5"}}]},
 {"sku":999,"fees":[{"accrued":{"currency":"RUB","amount":"-2"}}]}
]}},
{"accrual_id":3,"date":"2026-08-02","accrued_category":"NON_ITEM","total_amount":{"currency":"RUB","amount":"-4"},"non_item_fee":{"accrued":{"currency":"RUB","amount":"-4"}}},
{"accrual_id":4,"date":"2026-08-02","accrued_category":"POSTING","total_amount":{"currency":"RUB","amount":"-14.5"},"posting":{"products":[
 {"sku":100,"commission":{"seller_price":{"currency":"RUB","amount":"-20"},"sale_commission":{"currency":"RUB","amount":"5"}}}
]}},
{"accrual_id":5,"date":"2026-08-02","accrued_category":"CONTAINER","total_amount":{"currency":"RUB","amount":"3.5"}}
]');
SET ROLE authenticated;
DO $$
BEGIN
  PERFORM public.ozon_independent_accrual_by_sku('2026-08-02','2026-08-02');
  RAISE EXCEPTION 'non-admin access';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SET test.is_admin='yes';
DO $$
DECLARE x jsonb:=public.ozon_independent_accrual_by_sku('2026-08-02','2026-08-03'); a jsonb; b jsonb;
BEGIN
  SELECT r INTO a FROM jsonb_array_elements(x->'rows') r WHERE r->>'sku'='100';
  SELECT r INTO b FROM jsonb_array_elements(x->'rows') r WHERE r->>'sku'='200';
  ASSERT x @> '{"status":"ok","net_cents":14700,"assigned_cents":14600,"unassigned_cents":100,"without_sku_cents":-400,"unexplained_cents":500,"unexplained_count":3,"loaded_days":1,"expected_days":2}';
  ASSERT a @> '{"name":"Hat","net_cents":7000,"sales_cents":12000,"returns_cents":-2000,"commission_cents":-1500,"service_cents":-1500,"bonus_cents":0}';
  ASSERT b @> '{"name":"Shorts","net_cents":7800,"bonus_cents":800}';
  ASSERT EXISTS(SELECT 1 FROM jsonb_array_elements(x->'rows') r WHERE r @> '{"sku":"999","article":null,"net_cents":-200}');
  ASSERT NOT has_function_privilege('anon','public.ozon_independent_accrual_by_sku(date,date)','EXECUTE');
  ASSERT NOT has_table_privilege('authenticated','public.ozon_finance_control_days','SELECT');
END $$;
RESET ROLE;
UPDATE public.ozon_finance_control_days SET summary='{"count":5,"net":14699}' WHERE day='2026-08-02';
DO $$
BEGIN
  ASSERT (public.ozon_independent_accrual_by_sku('2026-08-02','2026-08-02')->>'status')='needs_reconciliation';
END $$;
ROLLBACK;
