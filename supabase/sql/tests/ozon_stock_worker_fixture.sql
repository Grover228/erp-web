-- Reuse real posting fixture; add worker-only prerequisites and pre-cutover order.
ALTER TABLE public.ozon_order_mirror ADD COLUMN substatus text;
INSERT INTO public.ozon_order_mirror(seller_client_id,scheme,posting_number,status,order_at,first_seen_at,products)
 VALUES('seller','FBS','old-open','delivering',now()-interval '5 days',now()-interval '5 days','[{"sku":"1","offer_id":"a","quantity":1}]');
