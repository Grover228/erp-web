-- Dormant until explicit activation. Existing claim still validates reservations, fresh
-- orders, current ERP stock, warehouse, remote evidence and possible prior sends.
ALTER TABLE public.ozon_fbs_publish_control
  DROP CONSTRAINT ozon_fbs_publish_disabled_149,
  ADD COLUMN enabled_at timestamptz,
  ADD CONSTRAINT ozon_fbs_publish_activation_cutoff CHECK (NOT enabled OR enabled_at IS NOT NULL);

CREATE FUNCTION public.ozon_fbs_auto_transfer_eligible(p_seller text,p_row uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT p_seller='2755428' AND EXISTS(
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
 );
$$;
REVOKE ALL ON FUNCTION public.ozon_fbs_auto_transfer_eligible(text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_fbs_auto_transfer_eligible(text,uuid) TO service_role;

CREATE FUNCTION public.ozon_fbs_auto_claim(p_seller text,p_row uuid,p_fresh jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE claim jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('ozon_fbs_publish'),hashtext(p_seller));
 IF NOT public.ozon_fbs_auto_transfer_eligible(p_seller,p_row) THEN RAISE EXCEPTION 'transfer_not_eligible'; END IF;
 IF EXISTS(SELECT 1 FROM public.ozon_fbs_publish_attempts WHERE seller_client_id=p_seller AND started_at>now()-interval '60 seconds') THEN RAISE EXCEPTION 'run_busy'; END IF;
 claim:=public.ozon_fbs_publish_claim(p_seller,p_row,p_fresh);
 IF NOT public.ozon_fbs_auto_transfer_eligible(p_seller,p_row) THEN RAISE EXCEPTION 'transfer_not_eligible'; END IF;
 RETURN claim;
END $$;
REVOKE ALL ON FUNCTION public.ozon_fbs_auto_claim(text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_fbs_auto_claim(text,uuid,jsonb) TO service_role;
-- Only the guarded auto entry point is callable from an Edge function. The
-- original entry point is needed by the invoker wrapper, and has no HTTP route.
