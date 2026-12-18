-- Separate new-order FBS rollout; old global mode remains hard-disabled.
-- No production writes until an operator explicitly inserts an enabled rollout row.
CREATE TABLE public.ozon_fbs_auto_control (
 seller_client_id text PRIMARY KEY,
 baseline_id uuid NOT NULL REFERENCES public.ozon_stock_cutover_baselines(id),
 enabled boolean NOT NULL DEFAULT false,
 cutover_at timestamptz NOT NULL,
 legacy_end date NOT NULL
);
ALTER TABLE public.ozon_fbs_auto_control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ozon_fbs_auto_control FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.ozon_fbs_auto_control TO service_role;

CREATE FUNCTION public.ozon_post_new_fbs_operation(p_seller text,p_posting text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 c public.ozon_fbs_auto_control%ROWTYPE;
 p_scheme CONSTANT text:='FBS';
 v_expected_hand numeric; v_expected_free numeric; v_actual_hand numeric; v_actual_free numeric;
 o public.ozon_order_mirror%ROWTYPE;
 previous public.ozon_stock_posted_operations%ROWTYPE;
 reserved_op public.ozon_stock_posted_operations%ROWTYPE;
 v_warehouse uuid; v_action text; v_products jsonb; v_id uuid; v_line jsonb;
 v_sku text; v_article text; v_qty numeric; v_kind text; v_product uuid; v_item uuid;
 v_on_hand numeric; v_available numeric; v_own_reserve numeric; v_n bigint;
 v_lines jsonb:='[]'::jsonb;
BEGIN
 IF coalesce(trim(p_seller),'')='' OR coalesce(trim(p_posting),'')='' THEN RAISE EXCEPTION 'invalid_identity'; END IF;
 -- Shared with existing legacy report RPC; no posting in 139 even if invoked.
 PERFORM pg_advisory_xact_lock(hashtext('ozon_erp_report_generation'));
 SELECT * INTO c FROM public.ozon_fbs_auto_control WHERE seller_client_id=p_seller FOR SHARE;
 IF NOT FOUND OR NOT c.enabled THEN RAISE EXCEPTION 'posting_disabled'; END IF;
 IF EXISTS(SELECT 1 FROM public.ozon_stock_posting_control WHERE enabled)
 OR EXISTS(SELECT 1 FROM public.ozon_stock_pilots WHERE seller_client_id=p_seller AND state IN ('waiting','selected','reserved'))
 THEN RAISE EXCEPTION 'competing_posting_mode'; END IF;
 IF c.cutover_at>now() OR (SELECT max(date_to) FROM public.ozon_erp_reports) IS DISTINCT FROM c.legacy_end THEN RAISE EXCEPTION 'legacy_boundary_changed'; END IF;
 -- Serialize against ALL writes to the existing stock ledgers, not only this worker.
 LOCK TABLE public.stock_movements,public.stock_reservations IN SHARE ROW EXCLUSIVE MODE;
 PERFORM 1 FROM public.ozon_order_sync_state WHERE seller_client_id=p_seller AND scheme=p_scheme FOR SHARE;
 IF NOT EXISTS(SELECT 1 FROM public.ozon_order_sync_state WHERE seller_client_id=p_seller AND scheme=p_scheme AND status='completed' AND refreshed_at BETWEEN now()-interval '15 minutes' AND now()) THEN RAISE EXCEPTION 'sync_not_fresh'; END IF;
 SELECT * INTO o FROM public.ozon_order_mirror WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting;
 IF NOT FOUND OR o.order_at IS NULL OR o.first_seen_at IS NULL OR o.order_at<=c.cutover_at OR o.first_seen_at<=c.cutover_at OR o.order_at>now() THEN RAISE EXCEPTION 'legacy_or_missing_order'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ozon_order_sync_state WHERE seller_client_id=p_seller AND scheme=p_scheme AND refreshed_at=o.last_seen_at) THEN RAISE EXCEPTION 'order_not_in_latest_sync'; END IF;
 v_action:=CASE WHEN p_scheme='FBS' AND o.status IN ('awaiting_packaging','awaiting_deliver') THEN 'reserve'
 WHEN p_scheme='FBS' AND o.status IN ('delivering','delivered') THEN 'debit'
 WHEN o.status='cancelled' AND EXISTS(SELECT 1 FROM public.ozon_stock_posted_operations WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting AND action='reserve')
 AND NOT EXISTS(SELECT 1 FROM public.ozon_stock_posted_operations WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting AND action='debit') THEN 'release' END;
 IF v_action IS NULL THEN RETURN jsonb_build_object('result','review','status',o.status); END IF;
 SELECT count(*) INTO v_n FROM public.warehouses WHERE code='OZON_'||p_scheme AND is_active;
 IF v_n<>1 THEN RAISE EXCEPTION 'warehouse_not_unique'; END IF;
 SELECT id INTO v_warehouse FROM public.warehouses WHERE code='OZON_'||p_scheme AND is_active;
 v_products:=public.ozon_preview_canonical_products(o.products);
 IF jsonb_array_length(v_products)=0 OR
 (SELECT count(DISTINCT x->>'sku') FROM jsonb_array_elements(v_products)x)<>jsonb_array_length(v_products) OR
 (SELECT count(DISTINCT lower(trim(x->>'offer_id'))) FROM jsonb_array_elements(v_products)x)<>jsonb_array_length(v_products)
 THEN RAISE EXCEPTION 'ambiguous_lines'; END IF;
 SELECT * INTO previous FROM public.ozon_stock_posted_operations WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting AND action=v_action;
 IF FOUND THEN
  IF previous.products IS DISTINCT FROM v_products OR previous.warehouse_id<>v_warehouse THEN RAISE EXCEPTION 'posted_payload_changed'; END IF;
  RETURN jsonb_build_object('result','already_posted','operation_id',previous.id,'action',v_action);
 END IF;
 IF v_action<>'release' AND EXISTS(SELECT 1 FROM public.ozon_stock_posted_operations WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting AND action='release') THEN RAISE EXCEPTION 'cancelled_reserve_already_released'; END IF;
 IF v_action='reserve' AND EXISTS(SELECT 1 FROM public.ozon_stock_posted_operations WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting AND action='debit') THEN RAISE EXCEPTION 'status_regression'; END IF;
 SELECT * INTO reserved_op FROM public.ozon_stock_posted_operations WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting AND action='reserve';
 IF FOUND AND (reserved_op.products IS DISTINCT FROM v_products OR reserved_op.warehouse_id<>v_warehouse) THEN RAISE EXCEPTION 'reserved_payload_changed'; END IF;
 IF v_action IN ('debit','release') AND reserved_op.id IS NULL THEN RAISE EXCEPTION 'reserve_missing'; END IF;
 -- Validate all lines before writing. Use only the channel warehouse; never PRIMARY.
 FOR v_line IN SELECT * FROM jsonb_array_elements(v_products) LOOP
  v_sku:=trim(v_line->>'sku');v_article:=lower(trim(v_line->>'offer_id'));
  IF coalesce(v_sku,'')='' OR coalesce(v_article,'')='' OR coalesce(v_line->>'quantity','') !~ '^[1-9][0-9]{0,8}$' THEN RAISE EXCEPTION 'invalid_line'; END IF;
  v_qty:=(v_line->>'quantity')::numeric;
  IF (SELECT count(*) FROM public.ozon_sku_mappings WHERE sku::text=v_sku)<>1 OR NOT EXISTS(SELECT 1 FROM public.ozon_sku_mappings WHERE sku::text=v_sku AND lower(trim(article))=v_article) THEN RAISE EXCEPTION 'sku_mapping_invalid'; END IF;
  SELECT count(*) INTO v_n FROM (SELECT id FROM public.products WHERE is_active AND lower(trim(article))=v_article UNION ALL SELECT id FROM public.items WHERE is_active AND item_type='resale_product' AND lower(trim(article))=v_article)t;
  IF v_n<>1 THEN RAISE EXCEPTION 'catalog_mapping_invalid'; END IF;
  v_product:=NULL;v_item:=NULL;
  SELECT id INTO v_product FROM public.products WHERE is_active AND lower(trim(article))=v_article;
  IF v_product IS NOT NULL THEN v_kind:='product'; ELSE v_kind:='resale_product'; SELECT id INTO v_item FROM public.items WHERE is_active AND item_type='resale_product' AND lower(trim(article))=v_article; END IF;
  SELECT count(*),coalesce(sum(quantity_on_hand),0),coalesce(sum(quantity_available),0) INTO v_n,v_on_hand,v_available
  FROM public.stock_available_by_warehouse WHERE warehouse_id=v_warehouse AND item_type=v_kind AND product_id IS NOT DISTINCT FROM v_product AND item_id IS NOT DISTINCT FROM v_item;
  IF v_n>1 THEN RAISE EXCEPTION 'ambiguous_balance'; END IF;
  v_own_reserve:=0;
  IF reserved_op.id IS NOT NULL THEN
   SELECT count(*),coalesce(sum(quantity),0) INTO v_n,v_own_reserve FROM public.stock_reservations WHERE source_document_type='ozon_auto_stock' AND source_document_id=reserved_op.id AND warehouse_id=v_warehouse AND item_type=v_kind AND product_id IS NOT DISTINCT FROM v_product AND item_id IS NOT DISTINCT FROM v_item AND status='active';
   IF v_n<>1 OR v_own_reserve<>v_qty THEN RAISE EXCEPTION 'reserve_mismatch'; END IF;
  END IF;
  IF v_action='reserve' AND EXISTS(
   SELECT 1 FROM public.ozon_order_mirror old CROSS JOIN LATERAL jsonb_array_elements(old.products) x
   WHERE old.seller_client_id=p_seller AND old.scheme='FBS' AND old.posting_number<>p_posting
     AND (old.order_at IS NULL OR old.first_seen_at IS NULL OR old.order_at<=c.cutover_at OR old.first_seen_at<=c.cutover_at)
     AND old.status NOT IN ('delivered','cancelled') AND lower(trim(x->>'offer_id'))=v_article
     AND NOT EXISTS(SELECT 1 FROM public.ozon_stock_posted_operations d
       WHERE d.seller_client_id=p_seller AND d.scheme='FBS' AND d.posting_number=old.posting_number
        AND d.action='debit' AND d.warehouse_id=v_warehouse AND d.products=public.ozon_preview_canonical_products(old.products))
     AND NOT EXISTS(SELECT 1 FROM public.ozon_stock_cutover_orders b
       WHERE b.baseline_id=c.baseline_id AND b.scheme='FBS' AND b.posting_number=old.posting_number
        AND old.status='delivering' AND b.observed_status='delivering' AND b.order_at=old.order_at
        AND b.first_seen_at=old.first_seen_at AND public.ozon_preview_canonical_products(b.products)=public.ozon_preview_canonical_products(old.products))
  ) THEN RAISE EXCEPTION 'old_order_requires_reconciliation'; END IF;
  IF v_action<>'release' AND (v_on_hand<v_qty OR v_available+v_own_reserve<v_qty OR v_available<0) THEN RAISE EXCEPTION 'insufficient_channel_stock'; END IF;
  v_expected_hand:=v_on_hand-CASE WHEN v_action='debit' THEN v_qty ELSE 0 END;
  v_expected_free:=v_available+CASE v_action WHEN 'reserve' THEN -v_qty WHEN 'release' THEN v_qty ELSE 0 END;
  v_lines:=v_lines||jsonb_build_array(jsonb_build_object('kind',v_kind,'product',v_product,'item',v_item,'quantity',v_qty,'afterHand',v_expected_hand,'afterFree',v_expected_free));
 END LOOP;
 IF (SELECT count(DISTINCT coalesce(x->>'product',x->>'item')) FROM jsonb_array_elements(v_lines)x)<>jsonb_array_length(v_lines) THEN RAISE EXCEPTION 'duplicate_inventory_target'; END IF;
 IF reserved_op.id IS NOT NULL AND (SELECT count(*) FROM public.stock_reservations WHERE source_document_type='ozon_auto_stock' AND source_document_id=reserved_op.id AND status='active')<>jsonb_array_length(v_lines) THEN RAISE EXCEPTION 'extra_reservation'; END IF;
 INSERT INTO public.ozon_stock_posted_operations(seller_client_id,scheme,posting_number,action,warehouse_id,products) VALUES(p_seller,p_scheme,p_posting,v_action,v_warehouse,v_products) RETURNING id INTO v_id;
 FOR v_line IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
  IF v_action='reserve' THEN
   INSERT INTO public.stock_reservations(source_document_type,source_document_id,item_type,product_id,item_id,warehouse_id,quantity,status)
   VALUES('ozon_auto_stock',v_id,v_line->>'kind',(v_line->>'product')::uuid,(v_line->>'item')::uuid,v_warehouse,(v_line->>'quantity')::numeric,'active');
  ELSIF v_action='debit' THEN
   INSERT INTO public.stock_movements(movement_type,source_document_type,source_document_id,item_type,product_id,item_id,warehouse_id,quantity)
   VALUES('outgoing','ozon_auto_stock',v_id,v_line->>'kind',(v_line->>'product')::uuid,(v_line->>'item')::uuid,v_warehouse,-(v_line->>'quantity')::numeric);
  END IF;
 END LOOP;
 IF v_action IN ('debit','release') AND reserved_op.id IS NOT NULL THEN
  UPDATE public.stock_reservations SET status='released',updated_at=now() WHERE source_document_type='ozon_auto_stock' AND source_document_id=reserved_op.id AND status='active';
 END IF;
 FOR v_line IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
  SELECT coalesce(sum(quantity_on_hand),0),coalesce(sum(quantity_available),0) INTO v_actual_hand,v_actual_free FROM public.stock_available_by_warehouse WHERE warehouse_id=v_warehouse AND item_type=v_line->>'kind' AND product_id IS NOT DISTINCT FROM (v_line->>'product')::uuid AND item_id IS NOT DISTINCT FROM (v_line->>'item')::uuid;
  IF v_actual_hand IS DISTINCT FROM (v_line->>'afterHand')::numeric OR v_actual_free IS DISTINCT FROM (v_line->>'afterFree')::numeric THEN RAISE EXCEPTION 'after_balance_mismatch'; END IF;
 END LOOP;
 RETURN jsonb_build_object('result','posted','operation_id',v_id,'action',v_action,'lines',jsonb_array_length(v_lines));
END $$;

REVOKE ALL ON FUNCTION public.ozon_post_new_fbs_operation(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_post_new_fbs_operation(text,text) TO service_role;

CREATE FUNCTION public.ozon_run_new_fbs_auto(p_seller text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE c public.ozon_fbs_auto_control%ROWTYPE; r record; v_run uuid; v_reply jsonb; v_operation uuid; v_result text; v_detail text; v_errors int:=0; v_processed int:=0; v_gate text;
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtext('ozon_erp_report_generation')::bigint) THEN RETURN jsonb_build_object('status','busy');END IF;
 SELECT * INTO c FROM public.ozon_fbs_auto_control WHERE seller_client_id=p_seller FOR SHARE;
 IF NOT FOUND OR NOT c.enabled THEN RETURN jsonb_build_object('status','disabled');END IF;
 INSERT INTO public.ozon_stock_worker_runs(seller_client_id,mode,status,summary)
 VALUES(p_seller,'live','running',jsonb_build_object('scope','new_fbs')) RETURNING id INTO v_run;
 IF NOT EXISTS(SELECT 1 FROM public.ozon_order_sync_state WHERE seller_client_id=p_seller AND scheme='FBS' AND status='completed' AND refreshed_at BETWEEN now()-interval '15 minutes' AND now())
 THEN v_gate:='sync_not_fresh';
 ELSIF c.legacy_end IS DISTINCT FROM (SELECT max(date_to) FROM public.ozon_erp_reports) THEN v_gate:='legacy_boundary_changed'; END IF;
 IF v_gate IS NOT NULL THEN
  UPDATE public.ozon_stock_worker_runs SET status='blocked',finished_at=clock_timestamp(),summary=summary||jsonb_build_object('reason',v_gate) WHERE id=v_run;
  RETURN jsonb_build_object('status','blocked','reason',v_gate,'runId',v_run);
 END IF;
 FOR r IN
  SELECT o.posting_number,o.status,w.action
  FROM public.ozon_order_mirror o JOIN public.ozon_order_sync_state f
   ON f.seller_client_id=o.seller_client_id AND f.scheme=o.scheme AND f.refreshed_at=o.last_seen_at
  LEFT JOIN public.ozon_stock_posted_operations reserved ON reserved.seller_client_id=o.seller_client_id AND reserved.scheme='FBS' AND reserved.posting_number=o.posting_number AND reserved.action='reserve'
  LEFT JOIN public.ozon_stock_posted_operations debited ON debited.seller_client_id=o.seller_client_id AND debited.scheme='FBS' AND debited.posting_number=o.posting_number AND debited.action='debit'
  CROSS JOIN LATERAL (SELECT CASE
   WHEN o.status IN ('awaiting_packaging','awaiting_deliver') THEN 'reserve'
   WHEN o.status IN ('delivering','delivered') THEN 'debit'
   WHEN o.status='cancelled' AND reserved.id IS NOT NULL AND debited.id IS NULL THEN 'release' END AS action) w
  LEFT JOIN public.ozon_stock_posted_operations done ON done.seller_client_id=o.seller_client_id AND done.scheme='FBS' AND done.posting_number=o.posting_number AND done.action=w.action
  WHERE o.seller_client_id=p_seller AND o.scheme='FBS' AND o.order_at>c.cutover_at AND o.first_seen_at>c.cutover_at AND w.action IS NOT NULL AND done.id IS NULL
  ORDER BY (w.action='reserve'), o.order_at,o.posting_number
 LOOP
  v_processed:=v_processed+1;v_operation:=NULL;
  BEGIN
   v_reply:=public.ozon_post_new_fbs_operation(p_seller,r.posting_number);
   v_result:=v_reply->>'result';v_detail:=coalesce(v_reply->>'action','status_requires_evidence');
   IF v_result NOT IN ('posted','already_posted','review') OR v_result IS NULL THEN RAISE EXCEPTION 'unexpected_posting_result'; END IF;
   v_operation:=(v_reply->>'operation_id')::uuid;
  EXCEPTION WHEN OTHERS THEN
   v_errors:=v_errors+1;v_result:='error';v_detail:=CASE WHEN SQLERRM~'^[a-z0-9_]{1,80}$' THEN SQLERRM ELSE 'posting_failed_'||SQLSTATE END;
  END;
  INSERT INTO public.ozon_stock_worker_results(run_id,scheme,posting_number,source_status,action,result,detail,operation_id)
  VALUES(v_run,'FBS',r.posting_number,r.status,r.action,v_result,v_detail,v_operation);
 END LOOP;
 UPDATE public.ozon_stock_worker_runs SET status=CASE WHEN v_errors>0 THEN 'partial' ELSE 'completed' END,finished_at=clock_timestamp(),
  summary=summary||jsonb_build_object('processed',v_processed,'errors',v_errors) WHERE id=v_run;
 RETURN jsonb_build_object('status',CASE WHEN v_errors>0 THEN 'partial' ELSE 'completed' END,'runId',v_run,'processed',v_processed,'errors',v_errors);
END $$;
REVOKE ALL ON FUNCTION public.ozon_run_new_fbs_auto(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_run_new_fbs_auto(text) TO service_role;
