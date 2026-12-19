CREATE OR REPLACE FUNCTION public.ozon_shipments_journal(p_seller text,p_scheme text,p_status text,p_query text,p_page int)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $journal$
WITH base AS MATERIALIZED (
 SELECT o.*, li.sku,li.article,li.name AS product_name,li.quantity
 FROM public.ozon_order_mirror o
 CROSS JOIN LATERAL (
  SELECT x->>'sku' AS sku,coalesce(x->>'offer_id','') AS article,
    max(coalesce(x->>'name','')) AS name,sum(case when coalesce(x->>'quantity','')~'^[1-9][0-9]{0,8}
 SELECT * FROM base ORDER BY coalesce(order_at,first_seen_at) DESC,scheme,posting_number,sku,article
 LIMIT 25 OFFSET least(10000,greatest(0,coalesce(p_page,0)))*25
)
SELECT jsonb_build_object(
 'total',(SELECT count(*) FROM base),
 'sync',coalesce((SELECT jsonb_agg(jsonb_build_object('scheme',s.scheme,'refreshedAt',s.refreshed_at,'status',s.status)) FROM public.ozon_order_sync_state s WHERE s.seller_client_id=p_seller),'[]'::jsonb),
 'rows',coalesce((SELECT jsonb_agg(jsonb_build_object(
  'scheme',o.scheme,'postingNumber',o.posting_number,'orderNumber',o.ozon_order_number,'orderId',o.ozon_order_id,'status',o.status,'substatus',o.substatus,
  'orderedAt',o.order_at,'shipmentDate',o.shipment_at,'seenAt',o.last_seen_at,'product',jsonb_build_object('sku',o.sku,'offer_id',o.article,'name',o.product_name,'quantity',o.quantity),
  'operations',coalesce((SELECT jsonb_agg(jsonb_build_object('action',a.action,'at',a.posted_at,'warehouse',w.code,'quantity',(SELECT sum((e->>'quantity')::numeric) FROM jsonb_array_elements(a.products) e WHERE e->>'sku'=o.sku AND coalesce(e->>'quantity','')~'^[1-9][0-9]{0,8}) ORDER BY a.posted_at)
   FROM public.ozon_stock_posted_operations a LEFT JOIN public.warehouses w ON w.id=a.warehouse_id
   WHERE a.seller_client_id=p_seller AND a.scheme=o.scheme AND a.posting_number=o.posting_number AND EXISTS(SELECT 1 FROM jsonb_array_elements(a.products) e WHERE e->>'sku'=o.sku)),'[]'::jsonb),
  'returns',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.return_id,'at',r.confirmed_at,'sku',r.sku,'article',r.article,'quantity',r.quantity,'warehouse',w.code) ORDER BY r.confirmed_at)
   FROM public.ozon_stock_return_receipts r LEFT JOIN public.warehouses w ON w.id=r.warehouse_id
   WHERE r.seller_client_id=p_seller AND r.scheme=o.scheme AND r.posting_number=o.posting_number AND r.sku::text=o.sku),'[]'::jsonb),
  'history',coalesce((SELECT jsonb_agg(jsonb_build_object('status',h.status,'substatus',h.substatus,'observedAt',h.observed_at) ORDER BY h.observed_at,h.id)
   FROM (SELECT * FROM public.ozon_shipment_status_history h0 WHERE h0.seller_client_id=p_seller AND h0.scheme=o.scheme AND h0.posting_number=o.posting_number ORDER BY h0.observed_at DESC,h0.id DESC LIMIT 50) h),'[]'::jsonb)
 ) ORDER BY coalesce(o.order_at,o.first_seen_at) DESC,o.scheme,o.posting_number,o.sku,o.article) FROM page o),'[]'::jsonb)
);
$journal$;
REVOKE ALL ON FUNCTION public.ozon_shipments_journal(text,text,text,text,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_shipments_journal(text,text,text,text,int) TO service_role;
 then (x->>'quantity')::numeric else 0 end) AS quantity
  FROM jsonb_array_elements(o.products) x
  WHERE coalesce(x->>'sku','')~'^[1-9][0-9]{0,19}
 SELECT * FROM base ORDER BY coalesce(order_at,first_seen_at) DESC,scheme,posting_number,sku,article
 LIMIT 25 OFFSET least(10000,greatest(0,coalesce(p_page,0)))*25
)
SELECT jsonb_build_object(
 'total',(SELECT count(*) FROM base),
 'sync',coalesce((SELECT jsonb_agg(jsonb_build_object('scheme',s.scheme,'refreshedAt',s.refreshed_at,'status',s.status)) FROM public.ozon_order_sync_state s WHERE s.seller_client_id=p_seller),'[]'::jsonb),
 'rows',coalesce((SELECT jsonb_agg(jsonb_build_object(
  'scheme',o.scheme,'postingNumber',o.posting_number,'orderNumber',o.ozon_order_number,'orderId',o.ozon_order_id,'status',o.status,'substatus',o.substatus,
  'orderedAt',o.order_at,'shipmentDate',o.shipment_at,'seenAt',o.last_seen_at,'products',o.products,
  'operations',coalesce((SELECT jsonb_agg(jsonb_build_object('action',a.action,'at',a.posted_at,'warehouse',w.code,'products',a.products) ORDER BY a.posted_at)
   FROM public.ozon_stock_posted_operations a LEFT JOIN public.warehouses w ON w.id=a.warehouse_id
   WHERE a.seller_client_id=p_seller AND a.scheme=o.scheme AND a.posting_number=o.posting_number),'[]'::jsonb),
  'returns',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.return_id,'at',r.confirmed_at,'sku',r.sku,'article',r.article,'quantity',r.quantity,'warehouse',w.code) ORDER BY r.confirmed_at)
   FROM public.ozon_stock_return_receipts r LEFT JOIN public.warehouses w ON w.id=r.warehouse_id
   WHERE r.seller_client_id=p_seller AND r.scheme=o.scheme AND r.posting_number=o.posting_number),'[]'::jsonb),
  'history',coalesce((SELECT jsonb_agg(jsonb_build_object('status',h.status,'substatus',h.substatus,'observedAt',h.observed_at) ORDER BY h.observed_at,h.id)
   FROM (SELECT * FROM public.ozon_shipment_status_history h0 WHERE h0.seller_client_id=p_seller AND h0.scheme=o.scheme AND h0.posting_number=o.posting_number ORDER BY h0.observed_at DESC,h0.id DESC LIMIT 50) h),'[]'::jsonb)
 ) ORDER BY coalesce(o.order_at,o.first_seen_at) DESC,o.scheme,o.posting_number) FROM page o),'[]'::jsonb)
);
$journal$;
REVOKE ALL ON FUNCTION public.ozon_shipments_journal(text,text,text,text,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_shipments_journal(text,text,text,text,int) TO service_role;

  GROUP BY 1,2
 ) li
 WHERE o.seller_client_id=p_seller AND (p_scheme IS NULL OR o.scheme=p_scheme)
 AND (p_status IS NULL OR o.status=p_status)
 AND (coalesce(p_query,'')='' OR
   strpos(lower(o.posting_number),lower(p_query))>0 OR strpos(lower(coalesce(o.ozon_order_number,'')),lower(p_query))>0 OR
   strpos(lower(coalesce(o.ozon_order_id,'')),lower(p_query))>0 OR
   strpos(lower(li.article),lower(p_query))>0 OR strpos(lower(li.name),lower(p_query))>0 OR li.sku=p_query)
), page AS (
 SELECT * FROM base ORDER BY coalesce(order_at,first_seen_at) DESC,scheme,posting_number,sku,article
 LIMIT 25 OFFSET least(10000,greatest(0,coalesce(p_page,0)))*25
)
SELECT jsonb_build_object(
 'total',(SELECT count(*) FROM base),
 'sync',coalesce((SELECT jsonb_agg(jsonb_build_object('scheme',s.scheme,'refreshedAt',s.refreshed_at,'status',s.status)) FROM public.ozon_order_sync_state s WHERE s.seller_client_id=p_seller),'[]'::jsonb),
 'rows',coalesce((SELECT jsonb_agg(jsonb_build_object(
  'scheme',o.scheme,'postingNumber',o.posting_number,'orderNumber',o.ozon_order_number,'orderId',o.ozon_order_id,'status',o.status,'substatus',o.substatus,
  'orderedAt',o.order_at,'shipmentDate',o.shipment_at,'seenAt',o.last_seen_at,'products',o.products,
  'operations',coalesce((SELECT jsonb_agg(jsonb_build_object('action',a.action,'at',a.posted_at,'warehouse',w.code,'products',a.products) ORDER BY a.posted_at)
   FROM public.ozon_stock_posted_operations a LEFT JOIN public.warehouses w ON w.id=a.warehouse_id
   WHERE a.seller_client_id=p_seller AND a.scheme=o.scheme AND a.posting_number=o.posting_number),'[]'::jsonb),
  'returns',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.return_id,'at',r.confirmed_at,'sku',r.sku,'article',r.article,'quantity',r.quantity,'warehouse',w.code) ORDER BY r.confirmed_at)
   FROM public.ozon_stock_return_receipts r LEFT JOIN public.warehouses w ON w.id=r.warehouse_id
   WHERE r.seller_client_id=p_seller AND r.scheme=o.scheme AND r.posting_number=o.posting_number),'[]'::jsonb),
  'history',coalesce((SELECT jsonb_agg(jsonb_build_object('status',h.status,'substatus',h.substatus,'observedAt',h.observed_at) ORDER BY h.observed_at,h.id)
   FROM (SELECT * FROM public.ozon_shipment_status_history h0 WHERE h0.seller_client_id=p_seller AND h0.scheme=o.scheme AND h0.posting_number=o.posting_number ORDER BY h0.observed_at DESC,h0.id DESC LIMIT 50) h),'[]'::jsonb)
 ) ORDER BY coalesce(o.order_at,o.first_seen_at) DESC,o.scheme,o.posting_number) FROM page o),'[]'::jsonb)
);
$journal$;
REVOKE ALL ON FUNCTION public.ozon_shipments_journal(text,text,text,text,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_shipments_journal(text,text,text,text,int) TO service_role;
)) ORDER BY a.posted_at)
   FROM public.ozon_stock_posted_operations a LEFT JOIN public.warehouses w ON w.id=a.warehouse_id
   WHERE a.seller_client_id=p_seller AND a.scheme=o.scheme AND a.posting_number=o.posting_number),'[]'::jsonb),
  'returns',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.return_id,'at',r.confirmed_at,'sku',r.sku,'article',r.article,'quantity',r.quantity,'warehouse',w.code) ORDER BY r.confirmed_at)
   FROM public.ozon_stock_return_receipts r LEFT JOIN public.warehouses w ON w.id=r.warehouse_id
   WHERE r.seller_client_id=p_seller AND r.scheme=o.scheme AND r.posting_number=o.posting_number),'[]'::jsonb),
  'history',coalesce((SELECT jsonb_agg(jsonb_build_object('status',h.status,'substatus',h.substatus,'observedAt',h.observed_at) ORDER BY h.observed_at,h.id)
   FROM (SELECT * FROM public.ozon_shipment_status_history h0 WHERE h0.seller_client_id=p_seller AND h0.scheme=o.scheme AND h0.posting_number=o.posting_number ORDER BY h0.observed_at DESC,h0.id DESC LIMIT 50) h),'[]'::jsonb)
 ) ORDER BY coalesce(o.order_at,o.first_seen_at) DESC,o.scheme,o.posting_number) FROM page o),'[]'::jsonb)
);
$journal$;
REVOKE ALL ON FUNCTION public.ozon_shipments_journal(text,text,text,text,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_shipments_journal(text,text,text,text,int) TO service_role;
 then (x->>'quantity')::numeric else 0 end) AS quantity
  FROM jsonb_array_elements(o.products) x
  WHERE coalesce(x->>'sku','')~'^[1-9][0-9]{0,19}
 SELECT * FROM base ORDER BY coalesce(order_at,first_seen_at) DESC,scheme,posting_number,sku,article
 LIMIT 25 OFFSET least(10000,greatest(0,coalesce(p_page,0)))*25
)
SELECT jsonb_build_object(
 'total',(SELECT count(*) FROM base),
 'sync',coalesce((SELECT jsonb_agg(jsonb_build_object('scheme',s.scheme,'refreshedAt',s.refreshed_at,'status',s.status)) FROM public.ozon_order_sync_state s WHERE s.seller_client_id=p_seller),'[]'::jsonb),
 'rows',coalesce((SELECT jsonb_agg(jsonb_build_object(
  'scheme',o.scheme,'postingNumber',o.posting_number,'orderNumber',o.ozon_order_number,'orderId',o.ozon_order_id,'status',o.status,'substatus',o.substatus,
  'orderedAt',o.order_at,'shipmentDate',o.shipment_at,'seenAt',o.last_seen_at,'products',o.products,
  'operations',coalesce((SELECT jsonb_agg(jsonb_build_object('action',a.action,'at',a.posted_at,'warehouse',w.code,'products',a.products) ORDER BY a.posted_at)
   FROM public.ozon_stock_posted_operations a LEFT JOIN public.warehouses w ON w.id=a.warehouse_id
   WHERE a.seller_client_id=p_seller AND a.scheme=o.scheme AND a.posting_number=o.posting_number),'[]'::jsonb),
  'returns',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.return_id,'at',r.confirmed_at,'sku',r.sku,'article',r.article,'quantity',r.quantity,'warehouse',w.code) ORDER BY r.confirmed_at)
   FROM public.ozon_stock_return_receipts r LEFT JOIN public.warehouses w ON w.id=r.warehouse_id
   WHERE r.seller_client_id=p_seller AND r.scheme=o.scheme AND r.posting_number=o.posting_number),'[]'::jsonb),
  'history',coalesce((SELECT jsonb_agg(jsonb_build_object('status',h.status,'substatus',h.substatus,'observedAt',h.observed_at) ORDER BY h.observed_at,h.id)
   FROM (SELECT * FROM public.ozon_shipment_status_history h0 WHERE h0.seller_client_id=p_seller AND h0.scheme=o.scheme AND h0.posting_number=o.posting_number ORDER BY h0.observed_at DESC,h0.id DESC LIMIT 50) h),'[]'::jsonb)
 ) ORDER BY coalesce(o.order_at,o.first_seen_at) DESC,o.scheme,o.posting_number) FROM page o),'[]'::jsonb)
);
$journal$;
REVOKE ALL ON FUNCTION public.ozon_shipments_journal(text,text,text,text,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_shipments_journal(text,text,text,text,int) TO service_role;

  GROUP BY 1,2
 ) li
 WHERE o.seller_client_id=p_seller AND (p_scheme IS NULL OR o.scheme=p_scheme)
 AND (p_status IS NULL OR o.status=p_status)
 AND (coalesce(p_query,'')='' OR
   strpos(lower(o.posting_number),lower(p_query))>0 OR strpos(lower(coalesce(o.ozon_order_number,'')),lower(p_query))>0 OR
   strpos(lower(coalesce(o.ozon_order_id,'')),lower(p_query))>0 OR
   strpos(lower(li.article),lower(p_query))>0 OR strpos(lower(li.name),lower(p_query))>0 OR li.sku=p_query)
), page AS (
 SELECT * FROM base ORDER BY coalesce(order_at,first_seen_at) DESC,scheme,posting_number,sku,article
 LIMIT 25 OFFSET least(10000,greatest(0,coalesce(p_page,0)))*25
)
SELECT jsonb_build_object(
 'total',(SELECT count(*) FROM base),
 'sync',coalesce((SELECT jsonb_agg(jsonb_build_object('scheme',s.scheme,'refreshedAt',s.refreshed_at,'status',s.status)) FROM public.ozon_order_sync_state s WHERE s.seller_client_id=p_seller),'[]'::jsonb),
 'rows',coalesce((SELECT jsonb_agg(jsonb_build_object(
  'scheme',o.scheme,'postingNumber',o.posting_number,'orderNumber',o.ozon_order_number,'orderId',o.ozon_order_id,'status',o.status,'substatus',o.substatus,
  'orderedAt',o.order_at,'shipmentDate',o.shipment_at,'seenAt',o.last_seen_at,'products',o.products,
  'operations',coalesce((SELECT jsonb_agg(jsonb_build_object('action',a.action,'at',a.posted_at,'warehouse',w.code,'products',a.products) ORDER BY a.posted_at)
   FROM public.ozon_stock_posted_operations a LEFT JOIN public.warehouses w ON w.id=a.warehouse_id
   WHERE a.seller_client_id=p_seller AND a.scheme=o.scheme AND a.posting_number=o.posting_number),'[]'::jsonb),
  'returns',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.return_id,'at',r.confirmed_at,'sku',r.sku,'article',r.article,'quantity',r.quantity,'warehouse',w.code) ORDER BY r.confirmed_at)
   FROM public.ozon_stock_return_receipts r LEFT JOIN public.warehouses w ON w.id=r.warehouse_id
   WHERE r.seller_client_id=p_seller AND r.scheme=o.scheme AND r.posting_number=o.posting_number),'[]'::jsonb),
  'history',coalesce((SELECT jsonb_agg(jsonb_build_object('status',h.status,'substatus',h.substatus,'observedAt',h.observed_at) ORDER BY h.observed_at,h.id)
   FROM (SELECT * FROM public.ozon_shipment_status_history h0 WHERE h0.seller_client_id=p_seller AND h0.scheme=o.scheme AND h0.posting_number=o.posting_number ORDER BY h0.observed_at DESC,h0.id DESC LIMIT 50) h),'[]'::jsonb)
 ) ORDER BY coalesce(o.order_at,o.first_seen_at) DESC,o.scheme,o.posting_number) FROM page o),'[]'::jsonb)
);
$journal$;
REVOKE ALL ON FUNCTION public.ozon_shipments_journal(text,text,text,text,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_shipments_journal(text,text,text,text,int) TO service_role;

