-- Run only in a fresh isolated CI database.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE TABLE public.ozon_order_sync_state(seller_client_id text,scheme text,status text,refreshed_at timestamptz,PRIMARY KEY(seller_client_id,scheme));
CREATE TABLE public.ozon_order_mirror(seller_client_id text,scheme text,posting_number text,status text,substatus text,order_at timestamptz,shipment_at timestamptz,products jsonb,PRIMARY KEY(seller_client_id,scheme,posting_number));
CREATE TABLE public.ozon_erp_reports(date_to date);
CREATE TABLE public.ozon_sku_mappings(sku text,article text);
CREATE TABLE public.products(article text,is_active boolean);
CREATE TABLE public.items(article text,is_active boolean,item_type text);
CREATE TABLE public.stock_movements(id int);
INSERT INTO public.stock_movements VALUES(1);
INSERT INTO public.ozon_erp_reports VALUES('2026-11-29');
INSERT INTO public.ozon_sku_mappings VALUES('1','a'),('2','b');
INSERT INTO public.products VALUES('a',true),('b',true);
INSERT INTO public.ozon_order_sync_state SELECT seller,scheme,'completed',now() FROM (VALUES('seller'),('other'))s(seller) CROSS JOIN (VALUES('FBS'),('FBO'))t(scheme);
INSERT INTO public.ozon_order_mirror VALUES
 ('seller','FBS','p1','awaiting_packaging',null,'2026-12-02T10:00Z',null,'[{"sku":"1","offer_id":"a","quantity":2},{"sku":"2","offer_id":"b","quantity":1}]'),
 ('seller','FBO','old','delivered',null,'2026-11-29T10:00Z',null,'[{"sku":"1","offer_id":"a","quantity":2}]'),
 ('seller','FBO','p2','delivering',null,'2026-12-02T10:00Z',null,'[{"sku":"1","offer_id":"a","quantity":3}]'),
 ('seller','FBS','bad','delivered',null,'2026-12-02T10:00Z',null,'[{"sku":"99","offer_id":"a","quantity":1}]'),
 ('other','FBS','p1','delivered',null,'2026-12-02T10:00Z',null,'[{"sku":"1","offer_id":"a","quantity":1}]');
GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT ON public.ozon_order_mirror,public.ozon_erp_reports,public.ozon_sku_mappings,public.products,public.items TO service_role;
GRANT SELECT,UPDATE ON public.ozon_order_sync_state TO service_role;
