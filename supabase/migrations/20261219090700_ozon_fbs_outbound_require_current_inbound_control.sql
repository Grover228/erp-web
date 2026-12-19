-- Require the active new-order FBS intake, not the retired legacy posting switch.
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
 IF r.reason<>'candidate' OR r.local_free<=0 OR u.created_at<now()-interval '2 minutes' OR EXISTS(SELECT 1 FROM public.ozon_fbs_publish_runs WHERE seller_client_id=p_seller AND created_at>u.created_at) THEN RAISE EXCEPTION 'plan_stale_or_blocked';END IF;
 IF p_fresh->>'article' IS DISTINCT FROM r.article OR p_fresh->>'sku' IS DISTINCT FROM r.sku OR (p_fresh->>'free')::numeric IS DISTINCT FROM r.remote_free OR (p_fresh->>'reserved')::numeric IS DISTINCT FROM r.remote_reserved OR p_fresh->>'warehouseId' IS DISTINCT FROM u.warehouse_id OR (p_fresh->>'fetchedAt')::timestamptz IS NULL OR (p_fresh->>'fetchedAt')::timestamptz NOT BETWEEN now()-interval '30 seconds' AND now()+interval '1 minute' THEN RAISE EXCEPTION 'remote_changed';END IF;
 IF EXISTS(SELECT 1 FROM public.ozon_fbs_publish_attempts WHERE seller_client_id=p_seller AND warehouse_id=u.warehouse_id AND article=r.article AND (state IN ('sending','uncertain') OR started_at>now()-interval '30 seconds')) THEN RAISE EXCEPTION 'publication_needs_review';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ozon_order_sync_state WHERE seller_client_id=p_seller AND scheme='FBS' AND status='completed' AND refreshed_at BETWEEN now()-interval '15 minutes' AND now()) THEN RAISE EXCEPTION 'sync_not_fresh';END IF;
 LOCK TABLE public.stock_movements,public.stock_reservations IN SHARE MODE;
 SELECT id INTO STRICT w FROM public.warehouses WHERE code='OZON_FBS' AND is_active;
 SELECT coalesce(sum(quantity_available),0),coalesce(sum(quantity_reserved),0) INTO current_free,current_reserved FROM public.stock_available_by_warehouse WHERE warehouse_id=w AND item_type=r.kind AND product_id IS NOT DISTINCT FROM r.product_id AND item_id IS NOT DISTINCT FROM r.item_id;
 IF current_free IS DISTINCT FROM r.local_free OR current_reserved IS DISTINCT FROM r.local_reserved OR current_reserved<>0 THEN RAISE EXCEPTION 'local_changed';END IF;
 INSERT INTO public.ozon_fbs_publish_attempts(seller_client_id,row_id,warehouse_id,article,target,state) VALUES(p_seller,r.id,u.warehouse_id,r.article,r.local_free,'sending') RETURNING id INTO a;
 RETURN jsonb_build_object('id',a,'warehouseId',u.warehouse_id,'article',r.article,'sku',r.sku,'target',r.local_free);
END $function$
;
