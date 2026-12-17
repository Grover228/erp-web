CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE TABLE public.ozon_stock_posting_control(enabled boolean);
CREATE TABLE public.ozon_erp_reports(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),date_from date,date_to date,shipment_id uuid);
CREATE TABLE public.ozon_sync_runs(status text,date_from date,date_to date);
CREATE TABLE public.ozon_finance_control_days(seller_client_id text,day date,raw_accruals jsonb);
CREATE TABLE public.ozon_operations(operation_id text,operation_date timestamptz,posting_number text,raw_data jsonb);
CREATE TABLE public.ozon_sku_mappings(sku text,article text);
CREATE TABLE public.products(id uuid,article text,is_active boolean);
CREATE TABLE public.items(id uuid,article text,is_active boolean,item_type text);
CREATE TABLE public.warehouses(id uuid,code text);
CREATE TABLE public.stock_available_by_warehouse(warehouse_id uuid,item_type text,product_id uuid,item_id uuid,quantity_available numeric);
CREATE TABLE public.customer_shipment_items(customer_shipment_id uuid,item_type text,product_id uuid,item_id uuid,quantity numeric);
CREATE TABLE public.ozon_order_mirror(seller_client_id text,scheme text,posting_number text,status text,order_at timestamptz,products jsonb);
INSERT INTO public.ozon_erp_reports(date_from,date_to,shipment_id) VALUES((now() AT TIME ZONE 'UTC')::date-4,(now() AT TIME ZONE 'UTC')::date-3,'00000000-0000-0000-0000-000000000010');
INSERT INTO public.ozon_sync_runs VALUES('completed',(now() AT TIME ZONE 'UTC')::date-4,(now() AT TIME ZONE 'UTC')::date-2);
INSERT INTO public.products VALUES('00000000-0000-0000-0000-000000000001','a',true);
INSERT INTO public.ozon_sku_mappings VALUES('1','a');
INSERT INTO public.customer_shipment_items VALUES('00000000-0000-0000-0000-000000000010','product','00000000-0000-0000-0000-000000000001',null,1);
INSERT INTO public.warehouses VALUES('00000000-0000-0000-0000-000000000020','PRIMARY');
INSERT INTO public.stock_available_by_warehouse VALUES('00000000-0000-0000-0000-000000000020','product','00000000-0000-0000-0000-000000000001',null,2);
INSERT INTO public.ozon_operations VALUES
 ('old',((now() AT TIME ZONE 'UTC')::date-3)::timestamp AT TIME ZONE 'UTC','p0','{"posting":{"delivery_schema":"Fbo","products":[{"sku":"1","quantity":1,"commission":{"sale_price":{"amount":"10"}}}]}}'),
 ('new',((now() AT TIME ZONE 'UTC')::date-2)::timestamp AT TIME ZONE 'UTC','p1','{"posting":{"delivery_schema":"Fbs","products":[{"sku":"1","quantity":2,"commission":{"sale_price":{"amount":"20"}}}]}}');
INSERT INTO public.ozon_finance_control_days VALUES
 ('seller',(now() AT TIME ZONE 'UTC')::date-2,'[{"accrual_id":"new","unit_number":"p1","posting":{"delivery_schema":"Fbs","products":[{"sku":"1","quantity":2,"commission":{"sale_price":{"amount":"20"}}}]}},{"accrual_id":"fee","posting":null}]'),
 ('seller',(now() AT TIME ZONE 'UTC')::date-1,'[{"accrual_id":"last","unit_number":"p2","posting":{"delivery_schema":"Fbo","products":[{"sku":"1","quantity":1,"commission":{"sale_price":{"amount":"11"}}}]}}]');
INSERT INTO public.ozon_order_mirror VALUES ('seller','FBS','p1','delivered',now()-interval '4 days','[]'),('seller','FBO','p2','delivering',now()-interval '1 day','[]');
GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO service_role;
GRANT INSERT,UPDATE ON public.ozon_erp_reports TO service_role;
