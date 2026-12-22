CREATE OR REPLACE FUNCTION public.ozon_fbs_cancel_stock_eligible(p_seller text,p_row uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'pg_catalog','public','pg_temp' AS $$
WITH base AS (
 SELECT r.*,u.fetched_at,u.warehouse_id,u.created_at,c.cutover_at,c.baseline_id,w.id wh,
 s.refreshed_at sync_at
 FROM public.ozon_fbs_publish_rows r JOIN public.ozon_fbs_publish_runs u ON u.id=r.run_id AND u.seller_client_id=p_seller
 JOIN public.ozon_fbs_auto_control c ON c.seller_client_id=p_seller AND c.enabled
 JOIN public.ozon_fbs_publish_control pc ON pc.seller_client_id=p_seller AND pc.enabled
 JOIN public.warehouses w ON w.code='OZON_FBS' AND w.is_active
 JOIN public.ozon_order_sync_state s ON s.seller_client_id=p_seller AND s.scheme='FBS' AND s.status='completed'
 WHERE p_seller='2755428' AND r.id=p_row AND u.warehouse_id='1020005000144499'
 AND r.reason IN ('candidate','reserve_review','historical_order_review','drift_review')
 AND r.local_free>r.remote_free AND r.remote_reserved=0 AND r.local_free>0 AND r.local_reserved>=0
 AND r.sku IS NOT NULL AND r.kind IN ('product','resale_product')
 AND s.refreshed_at BETWEEN now()-interval '15 minutes' AND now()
 AND (SELECT count(*) FROM public.ozon_sku_mappings m WHERE m.sku::text=r.sku)=1
 AND EXISTS(SELECT 1 FROM public.ozon_sku_mappings m WHERE m.sku::text=r.sku AND lower(trim(m.article))=lower(trim(r.article)))
), anchored AS (
 SELECT b.*,a.at,a.hand FROM base b CROSS JOIN LATERAL (
 SELECT * FROM (
 SELECT u.fetched_at at, p.local_free+p.local_reserved hand
 FROM public.ozon_fbs_publish_rows p JOIN public.ozon_fbs_publish_runs u ON u.id=p.run_id
 WHERE u.seller_client_id=p_seller AND u.warehouse_id=b.warehouse_id AND p.article=b.article AND p.sku=b.sku AND u.fetched_at<b.fetched_at AND p.reason='same' AND p.local_reserved=0 AND p.remote_reserved=0 AND p.remote_free=p.local_free
 UNION ALL
 SELECT a.finished_at at,a.target+p.local_reserved hand
 FROM public.ozon_fbs_publish_attempts a JOIN public.ozon_fbs_publish_rows p ON p.id=a.row_id
 WHERE a.seller_client_id=p_seller AND a.warehouse_id=b.warehouse_id AND a.article=b.article AND p.sku=b.sku AND a.state='verified' AND a.finished_at<b.fetched_at
 ) t ORDER BY at DESC LIMIT 1
 ) a
), lines AS (
 SELECT b.*,o.posting_number,o.status,o.order_at,o.first_seen_at,o.last_seen_at,o.products ordered_products,
 (x->>'quantity')::numeric qty,
 res.id reserve_id,rel.id release_id,rel.posted_at release_at,debit.id debit_id,
 h.cancelled_at,h.was_shipped
 FROM anchored b JOIN public.ozon_order_mirror o ON o.seller_client_id=p_seller AND o.scheme='FBS'
 CROSS JOIN LATERAL jsonb_array_elements(o.products) x
 LEFT JOIN public.ozon_stock_posted_operations res ON res.seller_client_id=p_seller AND res.scheme='FBS' AND res.posting_number=o.posting_number AND res.action='reserve'
 LEFT JOIN public.ozon_stock_posted_operations rel ON rel.seller_client_id=p_seller AND rel.scheme='FBS' AND rel.posting_number=o.posting_number AND rel.action='release'
 LEFT JOIN public.ozon_stock_posted_operations debit ON debit.seller_client_id=p_seller AND debit.scheme='FBS' AND debit.posting_number=o.posting_number AND debit.action='debit'
 CROSS JOIN LATERAL (SELECT min(h.observed_at) FILTER(WHERE h.status='cancelled') cancelled_at,coalesce(bool_or(h.status IN ('delivering','delivered','arbitration','client_arbitration')),false) was_shipped
 FROM public.ozon_shipment_status_history h WHERE h.seller_client_id=p_seller AND h.scheme='FBS' AND h.posting_number=o.posting_number) h
 WHERE lower(trim(x->>'offer_id'))=lower(trim(b.article)) AND x->>'sku'=b.sku AND x->>'quantity'~'^[1-9][0-9]{0,8}$'
), cancelled AS (
 SELECT * FROM lines l WHERE status='cancelled' AND last_seen_at=sync_at AND debit_id IS NULL AND NOT was_shipped AND cancelled_at IS NOT NULL
 AND cancelled_at<=sync_at AND order_at>cutover_at AND first_seen_at>cutover_at
 AND ((reserve_id IS NOT NULL AND release_id IS NOT NULL AND release_at>at)
   OR (reserve_id IS NULL AND order_at>at AND first_seen_at>at AND cancelled_at>at))
)
SELECT EXISTS(
 SELECT 1 FROM anchored b
 WHERE b.local_free-b.remote_free=(SELECT coalesce(sum(qty),0) FROM cancelled)
 AND b.local_free+b.local_reserved=b.hand
 AND NOT EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.warehouse_id=b.wh AND m.item_type=b.kind AND m.product_id IS NOT DISTINCT FROM b.product_id AND m.item_id IS NOT DISTINCT FROM b.item_id AND m.created_at>b.at)
 AND b.local_reserved=(SELECT coalesce(sum(qty),0) FROM lines WHERE status IN ('awaiting_packaging','awaiting_deliver') AND reserve_id IS NOT NULL AND release_id IS NULL AND debit_id IS NULL AND last_seen_at=sync_at)
 AND NOT EXISTS(SELECT 1 FROM lines l WHERE l.status IN ('awaiting_packaging','awaiting_deliver') AND (l.reserve_id IS NULL OR l.release_id IS NOT NULL OR l.debit_id IS NOT NULL OR l.last_seen_at<>l.sync_at))
 AND NOT EXISTS(SELECT 1 FROM lines l WHERE l.status IN ('delivering','delivered') AND l.order_at>b.at AND l.debit_id IS NULL)
 AND NOT EXISTS(SELECT 1 FROM lines l WHERE l.status NOT IN ('awaiting_packaging','awaiting_deliver','cancelled','delivering','delivered'))

);
$$;
REVOKE ALL ON FUNCTION public.ozon_fbs_cancel_stock_eligible(text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_fbs_cancel_stock_eligible(text,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.ozon_fbs_auto_transfer_eligible(p_seller text, p_row uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 SELECT public.ozon_fbs_cancel_stock_eligible(p_seller,p_row) OR (p_seller='2755428' AND EXISTS(
  SELECT 1
  FROM public.ozon_fbs_publish_rows r
  JOIN public.ozon_fbs_publish_runs u ON u.id=r.run_id AND u.seller_client_id=p_seller
  JOIN public.ozon_fbs_publish_control c ON c.seller_client_id=p_seller AND c.enabled AND c.enabled_at IS NOT NULL
  JOIN public.warehouses w ON w.code='OZON_FBS' AND w.is_active
  JOIN public.warehouses main ON main.code='PRIMARY' AND main.is_active
  LEFT JOIN LATERAL (
    SELECT max(prior.created_at) AS same_at
    FROM public.ozon_fbs_publish_runs prior JOIN public.ozon_fbs_publish_rows same ON same.run_id=prior.id
    WHERE prior.seller_client_id=p_seller AND prior.warehouse_id=u.warehouse_id
      AND prior.created_at<u.created_at AND same.article=r.article AND same.reason='same'
  ) anchor ON true
  WHERE r.id=p_row AND r.reason='candidate' AND u.warehouse_id='1020005000144499'
    AND u.created_at>=c.enabled_at AND r.local_free>0 AND r.remote_reserved=0 AND r.local_reserved=0
    AND r.local_free<>r.remote_free AND r.local_free-r.remote_free=(
      SELECT coalesce(sum(m.quantity),0)
      FROM public.stock_movements m JOIN public.stock_transfers t ON t.id=m.source_document_id AND t.status='posted'
      WHERE m.warehouse_id=w.id AND m.item_type=r.kind
        AND m.product_id IS NOT DISTINCT FROM r.product_id AND m.item_id IS NOT DISTINCT FROM r.item_id
        AND m.source_document_type='warehouse_transfer'
        AND m.created_at>greatest(c.enabled_at,anchor.same_at)
        AND ((t.to_warehouse_id=w.id AND t.from_warehouse_id=main.id AND m.movement_type='warehouse_transfer_in' AND m.quantity>0)
          OR (t.from_warehouse_id=w.id AND t.to_warehouse_id=main.id AND m.movement_type='warehouse_transfer_out' AND m.quantity<0))
    )
 ));
$function$;

CREATE OR REPLACE FUNCTION public.ozon_fbs_publish_claim(p_seller text, p_row uuid, p_fresh jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE r public.ozon_fbs_publish_rows%ROWTYPE; u public.ozon_fbs_publish_runs%ROWTYPE; w uuid; a uuid; current_free numeric; current_reserved numeric;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('ozon_fbs_publish'),hashtext(p_seller));
 IF NOT EXISTS(SELECT 1 FROM public.ozon_fbs_publish_control WHERE seller_client_id=p_seller AND enabled) OR NOT EXISTS(SELECT 1 FROM public.ozon_fbs_auto_control WHERE seller_client_id=p_seller AND enabled) THEN RAISE EXCEPTION 'publication_disabled';END IF;
 SELECT * INTO STRICT r FROM public.ozon_fbs_publish_rows WHERE id=p_row;
 SELECT * INTO STRICT u FROM public.ozon_fbs_publish_runs WHERE id=r.run_id AND seller_client_id=p_seller;
 IF (r.reason<>'candidate' AND NOT public.ozon_fbs_cancel_stock_eligible(p_seller,p_row)) OR r.local_free<=0 OR u.created_at<now()-interval '2 minutes' OR EXISTS(SELECT 1 FROM public.ozon_fbs_publish_runs WHERE seller_client_id=p_seller AND created_at>u.created_at) THEN RAISE EXCEPTION 'plan_stale_or_blocked';END IF;
 IF p_fresh->>'article' IS DISTINCT FROM r.article OR p_fresh->>'sku' IS DISTINCT FROM r.sku OR (p_fresh->>'free')::numeric IS DISTINCT FROM r.remote_free OR (p_fresh->>'reserved')::numeric IS DISTINCT FROM r.remote_reserved OR p_fresh->>'warehouseId' IS DISTINCT FROM u.warehouse_id OR (p_fresh->>'fetchedAt')::timestamptz IS NULL OR (p_fresh->>'fetchedAt')::timestamptz NOT BETWEEN now()-interval '30 seconds' AND now()+interval '1 minute' THEN RAISE EXCEPTION 'remote_changed';END IF;
 IF EXISTS(SELECT 1 FROM public.ozon_fbs_publish_attempts WHERE seller_client_id=p_seller AND warehouse_id=u.warehouse_id AND article=r.article AND (state IN ('sending','uncertain') OR started_at>now()-interval '30 seconds')) THEN RAISE EXCEPTION 'publication_needs_review';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ozon_order_sync_state WHERE seller_client_id=p_seller AND scheme='FBS' AND status='completed' AND refreshed_at BETWEEN now()-interval '15 minutes' AND now()) THEN RAISE EXCEPTION 'sync_not_fresh';END IF;
 LOCK TABLE public.stock_movements,public.stock_reservations IN SHARE MODE;
 SELECT id INTO STRICT w FROM public.warehouses WHERE code='OZON_FBS' AND is_active;
 SELECT coalesce(sum(quantity_available),0),coalesce(sum(quantity_reserved),0) INTO current_free,current_reserved FROM public.stock_available_by_warehouse WHERE warehouse_id=w AND item_type=r.kind AND product_id IS NOT DISTINCT FROM r.product_id AND item_id IS NOT DISTINCT FROM r.item_id;
 IF current_free IS DISTINCT FROM r.local_free OR current_reserved IS DISTINCT FROM r.local_reserved OR (current_reserved<>0 AND NOT public.ozon_fbs_cancel_stock_eligible(p_seller,p_row)) THEN RAISE EXCEPTION 'local_changed';END IF;
 INSERT INTO public.ozon_fbs_publish_attempts(seller_client_id,row_id,warehouse_id,article,target,state) VALUES(p_seller,r.id,u.warehouse_id,r.article,r.local_free,'sending') RETURNING id INTO a;
 RETURN jsonb_build_object('id',a,'warehouseId',u.warehouse_id,'article',r.article,'sku',r.sku,'target',r.local_free);
END $function$;