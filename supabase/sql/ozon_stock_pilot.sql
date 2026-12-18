-- ERP 151: one explicitly armed FBS posting, no global activation.
CREATE TABLE public.ozon_stock_pilots(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 seller_client_id text NOT NULL UNIQUE,
 baseline_id uuid NOT NULL UNIQUE REFERENCES public.ozon_stock_cutover_baselines(id),
 authorized_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 state text NOT NULL DEFAULT 'waiting' CHECK(state IN ('waiting','selected','reserved','completed','blocked','expired')),
 posting_number text,
 products jsonb,
 last_result text,
 last_checked_at timestamptz,
 CHECK(expires_at>authorized_at AND expires_at<=authorized_at+interval '7 days'),
 CHECK((posting_number IS NULL AND products IS NULL) OR (posting_number IS NOT NULL AND jsonb_typeof(products)='array'))
);
CREATE TABLE public.ozon_stock_pilot_checks(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 pilot_id uuid NOT NULL REFERENCES public.ozon_stock_pilots(id),
 operation_id uuid NOT NULL UNIQUE REFERENCES public.ozon_stock_posted_operations(id),
 publication_run_id uuid NOT NULL REFERENCES public.ozon_fbs_publish_runs(id),
 action text NOT NULL CHECK(action IN ('reserve','debit','release')),
 balances jsonb NOT NULL CHECK(jsonb_typeof(balances)='array'),
 checked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.ozon_stock_pilots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ozon_stock_pilot_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ozon_stock_pilots,public.ozon_stock_pilot_checks FROM PUBLIC,anon,authenticated,service_role;
-- Only postgres can create/arm a pilot. Service can progress existing pilot, not change authorization or create another.
GRANT SELECT ON public.ozon_stock_pilots TO service_role;
GRANT UPDATE(state,posting_number,products,last_result,last_checked_at) ON public.ozon_stock_pilots TO service_role;
GRANT SELECT,INSERT ON public.ozon_stock_pilot_checks TO service_role;

CREATE FUNCTION public.ozon_post_pilot_operation(p_seller text,p_scheme text,p_posting text,p_run uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 c public.ozon_stock_posting_control%ROWTYPE;
 pilot public.ozon_stock_pilots%ROWTYPE;
 evidence public.ozon_fbs_publish_runs%ROWTYPE;
 rr public.ozon_fbs_publish_rows%ROWTYPE;
 v_expected_hand numeric; v_expected_reserve numeric; v_expected_free numeric; v_after_hand numeric; v_after_reserved numeric; v_after_free numeric;
 b public.ozon_stock_cutover_baselines%ROWTYPE;
 o public.ozon_order_mirror%ROWTYPE;
 previous public.ozon_stock_posted_operations%ROWTYPE;
 reserved_op public.ozon_stock_posted_operations%ROWTYPE;
 v_warehouse uuid; v_action text; v_products jsonb; v_id uuid; v_line jsonb;
 v_sku text; v_article text; v_qty numeric; v_kind text; v_product uuid; v_item uuid;
 v_on_hand numeric; v_available numeric; v_own_reserve numeric; v_n bigint;
 v_lines jsonb:='[]'::jsonb;
BEGIN
 IF p_scheme IS NULL OR p_scheme NOT IN ('FBS','FBO') OR coalesce(trim(p_seller),'')='' OR coalesce(trim(p_posting),'')='' THEN RAISE EXCEPTION 'invalid_identity'; END IF;
 -- Shared with existing legacy report RPC; no posting in 139 even if invoked.
 PERFORM pg_advisory_xact_lock(hashtext('ozon_erp_report_generation'));
 SELECT * INTO pilot FROM public.ozon_stock_pilots WHERE seller_client_id=p_seller FOR UPDATE;
 IF NOT FOUND OR pilot.state NOT IN ('selected','reserved') OR pilot.expires_at<=clock_timestamp() OR pilot.posting_number IS DISTINCT FROM p_posting OR p_scheme<>'FBS' THEN RAISE EXCEPTION 'pilot_not_authorized';END IF;
 IF EXISTS(SELECT 1 FROM public.ozon_stock_posting_control WHERE seller_client_id=p_seller AND enabled) OR EXISTS(SELECT 1 FROM public.ozon_fbs_publish_control WHERE seller_client_id=p_seller AND enabled) THEN RAISE EXCEPTION 'unexpected_global_activation';END IF;
 SELECT * INTO b FROM public.ozon_stock_cutover_baselines WHERE seller_client_id=p_seller;
 IF NOT FOUND OR b.id<>pilot.baseline_id THEN RAISE EXCEPTION 'opening_baseline_missing';END IF;
 c.legacy_end:=b.legacy_end;c.cutover_at:=b.boundary_at;
 SELECT * INTO evidence FROM public.ozon_fbs_publish_runs WHERE id=p_run AND seller_client_id=p_seller AND baseline_id=b.id;
 IF NOT FOUND OR evidence.fetched_at NOT BETWEEN now()-interval '2 minutes' AND now()+interval '1 minute' OR EXISTS(SELECT 1 FROM public.ozon_fbs_publish_runs WHERE seller_client_id=p_seller AND created_at>evidence.created_at) THEN RAISE EXCEPTION 'pilot_evidence_stale';END IF;
 IF EXISTS(SELECT 1 FROM public.ozon_stock_cutover_orders q WHERE q.baseline_id=b.id AND q.scheme=p_scheme AND q.posting_number=p_posting) THEN RAISE EXCEPTION 'opening_order_review'; END IF;
 IF c.cutover_at>now() OR (SELECT max(date_to) FROM public.ozon_erp_reports) IS DISTINCT FROM c.legacy_end THEN RAISE EXCEPTION 'legacy_boundary_changed'; END IF;
 -- Serialize against ALL writes to the existing stock ledgers, not only this worker.
 LOCK TABLE public.stock_movements,public.stock_reservations IN SHARE ROW EXCLUSIVE MODE;
 PERFORM 1 FROM public.ozon_order_sync_state WHERE seller_client_id=p_seller AND scheme=p_scheme FOR SHARE;
 IF NOT EXISTS(SELECT 1 FROM public.ozon_order_sync_state WHERE seller_client_id=p_seller AND scheme=p_scheme AND status='completed' AND refreshed_at BETWEEN now()-interval '1 hour' AND now()) THEN RAISE EXCEPTION 'sync_not_fresh'; END IF;
 SELECT * INTO o FROM public.ozon_order_mirror WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting;
 IF NOT FOUND OR o.order_at IS NULL OR o.first_seen_at IS NULL OR o.order_at<=b.boundary_at OR o.first_seen_at<=b.boundary_at OR o.order_at<c.cutover_at OR o.first_seen_at<c.cutover_at OR o.order_at>now() THEN RAISE EXCEPTION 'legacy_or_missing_order'; END IF;
 -- Only future orders. Open orders crossing the cutover require separate baseline evidence.
 IF NOT EXISTS(SELECT 1 FROM public.ozon_order_sync_state s WHERE s.seller_client_id=p_seller AND s.scheme=p_scheme AND s.status='completed' AND o.last_seen_at=s.refreshed_at AND s.refreshed_at BETWEEN now()-interval '15 minutes' AND now()) THEN RAISE EXCEPTION 'order_not_in_latest_sync';END IF;
 v_action:=CASE WHEN p_scheme='FBS' AND o.status IN ('awaiting_packaging','awaiting_deliver') THEN 'reserve'
 WHEN p_scheme='FBS' AND o.status IN ('delivering','delivered') THEN 'debit'
 WHEN p_scheme='FBO' AND o.status='delivered' THEN 'debit'
 WHEN p_scheme='FBS' AND o.status='cancelled'
 AND EXISTS(SELECT 1 FROM public.ozon_stock_posted_operations WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting AND action='reserve')
 AND NOT EXISTS(SELECT 1 FROM public.ozon_stock_posted_operations WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting AND action='debit') THEN 'release' END;
 IF v_action IS NULL THEN RETURN jsonb_build_object('result','review','status',o.status); END IF;
 IF v_action<>'release' AND EXISTS(SELECT 1 FROM public.ozon_stock_posted_operations WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting AND action='release') THEN RAISE EXCEPTION 'cancelled_reserve_already_released';END IF;
 SELECT count(*) INTO v_n FROM public.warehouses WHERE code='OZON_'||p_scheme AND is_active;
 IF v_n<>1 THEN RAISE EXCEPTION 'warehouse_not_unique'; END IF;
 SELECT id INTO v_warehouse FROM public.warehouses WHERE code='OZON_'||p_scheme AND is_active;
 v_products:=public.ozon_preview_canonical_products(o.products);
 IF v_products IS DISTINCT FROM pilot.products THEN RAISE EXCEPTION 'pilot_order_changed';END IF;
 IF jsonb_array_length(v_products)=0 OR
 (SELECT count(DISTINCT x->>'sku') FROM jsonb_array_elements(v_products)x)<>jsonb_array_length(v_products) OR
 (SELECT count(DISTINCT lower(trim(x->>'offer_id'))) FROM jsonb_array_elements(v_products)x)<>jsonb_array_length(v_products)
 THEN RAISE EXCEPTION 'ambiguous_lines'; END IF;
 SELECT * INTO previous FROM public.ozon_stock_posted_operations WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting AND action=v_action;
 IF FOUND THEN
  IF previous.products IS DISTINCT FROM v_products OR previous.warehouse_id<>v_warehouse THEN RAISE EXCEPTION 'posted_payload_changed'; END IF;
  RETURN jsonb_build_object('result','already_posted','operation_id',previous.id,'action',v_action);
 END IF;
 IF v_action='reserve' AND EXISTS(SELECT 1 FROM public.ozon_stock_posted_operations WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting AND action='debit') THEN RAISE EXCEPTION 'status_regression'; END IF;
 SELECT * INTO reserved_op FROM public.ozon_stock_posted_operations WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting AND action='reserve';
 IF FOUND AND (reserved_op.products IS DISTINCT FROM v_products OR reserved_op.warehouse_id<>v_warehouse) THEN RAISE EXCEPTION 'reserved_payload_changed'; END IF;
 IF v_action='release' AND reserved_op.id IS NULL THEN RAISE EXCEPTION 'reserve_missing';END IF;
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
  IF v_action<>'release' AND (v_on_hand<v_qty OR v_available+v_own_reserve<v_qty OR v_available<0) THEN RAISE EXCEPTION 'insufficient_channel_stock'; END IF;
  -- Reconcile available stock with fresh Ozon evidence. For reserve, the exact
  -- current posting proves the commitment; Ozon may omit it from aggregate reserved.
  -- No other pending order or historical reserve for this article is allowed.
  IF EXISTS (
   SELECT 1 FROM public.ozon_order_mirror q
   CROSS JOIN LATERAL jsonb_array_elements(q.products) x
   WHERE q.seller_client_id=p_seller AND q.scheme='FBS' AND q.posting_number<>p_posting
     AND (q.status IS NULL OR q.status NOT IN ('delivered','cancelled'))
     AND lower(trim(x->>'offer_id'))=v_article
     -- Already in carrier delivery at opening, with unchanged order and quantities:
     -- the opening FBS balance already uses Ozon's post-handoff stock.
     AND NOT (
       q.status IS NOT DISTINCT FROM 'delivering'
       AND q.order_at IS NOT NULL AND q.first_seen_at IS NOT NULL
       AND q.order_at<=b.boundary_at AND q.first_seen_at<=b.boundary_at
       AND (q.order_at AT TIME ZONE 'Europe/Moscow')::date<=b.legacy_end
       AND EXISTS (
         SELECT 1 FROM public.ozon_stock_cutover_orders old
         WHERE old.baseline_id=b.id AND old.scheme='FBS' AND old.posting_number=q.posting_number
           AND old.observed_status='delivering'
           AND old.order_at=q.order_at AND old.first_seen_at=q.first_seen_at
           AND public.ozon_preview_canonical_products(old.products)=public.ozon_preview_canonical_products(q.products)
       )
     )
  ) THEN RAISE EXCEPTION 'pilot_other_open_order'; END IF;
  IF v_on_hand-v_available<>v_own_reserve THEN RAISE EXCEPTION 'pilot_other_reservation';END IF;
  SELECT * INTO STRICT rr FROM public.ozon_fbs_publish_rows WHERE run_id=p_run AND lower(trim(article))=v_article AND sku=v_sku;
  IF rr.kind IS DISTINCT FROM v_kind OR rr.product_id IS DISTINCT FROM v_product OR rr.item_id IS DISTINCT FROM v_item OR rr.local_free IS DISTINCT FROM v_available OR rr.local_reserved IS DISTINCT FROM v_own_reserve THEN RAISE EXCEPTION 'pilot_local_evidence_changed';END IF;
  v_expected_hand:=v_on_hand-CASE WHEN v_action='debit' THEN v_qty ELSE 0 END;
  v_expected_reserve:=CASE WHEN v_action='reserve' THEN v_qty ELSE 0 END;
  v_expected_free:=v_expected_hand-v_expected_reserve;
  IF v_expected_free<0 OR rr.remote_free IS DISTINCT FROM v_expected_free OR (rr.remote_reserved IS DISTINCT FROM v_expected_reserve
      AND NOT (v_action='reserve' AND rr.remote_reserved IS NOT DISTINCT FROM 0))
  THEN RAISE EXCEPTION 'pilot_remote_balance_mismatch';END IF;
  v_lines:=v_lines||jsonb_build_array(jsonb_build_object('kind',v_kind,'product',v_product,'item',v_item,'quantity',v_qty,'article',v_article,'beforeHand',v_on_hand,'beforeReserved',v_own_reserve,'beforeFree',v_available,'afterHand',v_expected_hand,'afterReserved',v_expected_reserve,'afterFree',v_expected_free,'ozonFree',rr.remote_free,'ozonReserved',rr.remote_reserved));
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
  SELECT coalesce(sum(quantity_on_hand),0),coalesce(sum(quantity_reserved),0),coalesce(sum(quantity_available),0) INTO v_after_hand,v_after_reserved,v_after_free FROM public.stock_available_by_warehouse WHERE warehouse_id=v_warehouse AND item_type=v_line->>'kind' AND product_id IS NOT DISTINCT FROM (v_line->>'product')::uuid AND item_id IS NOT DISTINCT FROM (v_line->>'item')::uuid;
  IF v_after_hand IS DISTINCT FROM (v_line->>'afterHand')::numeric OR v_after_reserved IS DISTINCT FROM (v_line->>'afterReserved')::numeric OR v_after_free IS DISTINCT FROM (v_line->>'afterFree')::numeric THEN RAISE EXCEPTION 'pilot_after_balance_mismatch';END IF;
 END LOOP;
 INSERT INTO public.ozon_stock_pilot_checks(pilot_id,operation_id,publication_run_id,action,balances) VALUES(pilot.id,v_id,p_run,v_action,v_lines);
 UPDATE public.ozon_stock_pilots SET state=CASE WHEN v_action='reserve' THEN 'reserved' ELSE 'completed' END,last_result=v_action,last_checked_at=clock_timestamp() WHERE id=pilot.id;
 RETURN jsonb_build_object('result','posted','operation_id',v_id,'action',v_action,'lines',jsonb_array_length(v_lines));
END $$;
REVOKE ALL ON FUNCTION public.ozon_post_pilot_operation(text,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_post_pilot_operation(text,text,text,uuid) TO service_role;




CREATE FUNCTION public.ozon_run_stock_pilot(p_seller text,p_run uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.ozon_stock_pilots%ROWTYPE; b public.ozon_stock_cutover_baselines%ROWTYPE; o public.ozon_order_mirror%ROWTYPE; v jsonb; code text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('ozon_erp_report_generation'));
 SELECT * INTO p FROM public.ozon_stock_pilots WHERE seller_client_id=p_seller FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','not_armed');END IF;
 IF p.state IN ('completed','blocked','expired') THEN RETURN jsonb_build_object('state',p.state,'posting',p.posting_number,'detail',p.last_result);END IF;
 IF p.expires_at<=clock_timestamp() THEN UPDATE public.ozon_stock_pilots SET state='expired',last_result='pilot_expired',last_checked_at=clock_timestamp() WHERE id=p.id;RETURN jsonb_build_object('state','expired');END IF;
 SELECT * INTO STRICT b FROM public.ozon_stock_cutover_baselines WHERE id=p.baseline_id AND seller_client_id=p_seller;
 IF EXISTS(SELECT 1 FROM public.ozon_stock_posting_control WHERE seller_client_id=p_seller AND enabled) OR EXISTS(SELECT 1 FROM public.ozon_fbs_publish_control WHERE seller_client_id=p_seller AND enabled) THEN RAISE EXCEPTION 'unexpected_global_activation';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ozon_fbs_publish_runs WHERE id=p_run AND seller_client_id=p_seller AND baseline_id=b.id AND fetched_at BETWEEN now()-interval '2 minutes' AND now()+interval '1 minute') THEN RAISE EXCEPTION 'pilot_evidence_stale';END IF;
 IF p.state='waiting' THEN
  -- Choose the first fresh NEW FBS posting, even if not yet actionable. Never skip to another after selection.
  SELECT q.* INTO o FROM public.ozon_order_mirror q JOIN public.ozon_order_sync_state s USING(seller_client_id,scheme) WHERE q.seller_client_id=p_seller AND q.scheme='FBS' AND q.order_at>b.boundary_at AND q.first_seen_at>b.boundary_at AND q.last_seen_at=s.refreshed_at AND s.status='completed' AND s.refreshed_at BETWEEN now()-interval '15 minutes' AND now() AND NOT EXISTS(SELECT 1 FROM public.ozon_stock_cutover_orders z WHERE z.baseline_id=b.id AND z.scheme=q.scheme AND z.posting_number=q.posting_number) ORDER BY q.order_at,q.posting_number LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','waiting');END IF;
  UPDATE public.ozon_stock_pilots SET state='selected',posting_number=o.posting_number,products=public.ozon_preview_canonical_products(o.products),last_checked_at=clock_timestamp() WHERE id=p.id RETURNING * INTO p;
 END IF;
 SELECT * INTO o FROM public.ozon_order_mirror WHERE seller_client_id=p_seller AND scheme='FBS' AND posting_number=p.posting_number;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.ozon_order_sync_state s WHERE s.seller_client_id=p_seller AND s.scheme='FBS' AND s.status='completed' AND o.last_seen_at=s.refreshed_at AND s.refreshed_at BETWEEN now()-interval '15 minutes' AND now()) THEN RETURN jsonb_build_object('state',p.state,'posting',p.posting_number,'detail','order_not_fresh');END IF;
 IF o.status='cancelled' AND p.state='selected' THEN
  UPDATE public.ozon_stock_pilots SET state='completed',last_result='cancelled_without_reserve',last_checked_at=clock_timestamp() WHERE id=p.id;
  RETURN jsonb_build_object('state','completed','posting',p.posting_number,'detail','cancelled_without_reserve');
 END IF;
 IF p.state='reserved' AND o.status IN ('awaiting_packaging','awaiting_deliver') THEN RETURN jsonb_build_object('state','reserved','posting',p.posting_number,'detail','awaiting_shipment');END IF;
 IF o.status IS NULL OR o.status NOT IN ('awaiting_packaging','awaiting_deliver','delivering','delivered','cancelled') THEN RETURN jsonb_build_object('state',p.state,'posting',p.posting_number,'detail','status_requires_evidence');END IF;
 BEGIN
  v:=public.ozon_post_pilot_operation(p_seller,'FBS',p.posting_number,p_run);
 EXCEPTION WHEN OTHERS THEN
  code:=CASE WHEN SQLERRM~'^[a-z0-9_]{1,80}$' THEN SQLERRM ELSE 'pilot_failed_'||SQLSTATE END;
  UPDATE public.ozon_stock_pilots SET state='blocked',last_result=code,last_checked_at=clock_timestamp() WHERE id=p.id;
  RETURN jsonb_build_object('state','blocked','posting',p.posting_number,'detail',code);
 END;
 SELECT * INTO p FROM public.ozon_stock_pilots WHERE id=p.id;
 RETURN jsonb_build_object('state',p.state,'posting',p.posting_number,'operation',v);
END $$;
REVOKE ALL ON FUNCTION public.ozon_run_stock_pilot(text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_run_stock_pilot(text,uuid) TO service_role;
CREATE FUNCTION public.ozon_stock_pilot_status(p_seller text) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('pilot',(SELECT to_jsonb(p)-'seller_client_id'-'products' FROM public.ozon_stock_pilots p WHERE seller_client_id=p_seller),'checks',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.checked_at) FROM public.ozon_stock_pilot_checks c JOIN public.ozon_stock_pilots p ON p.id=c.pilot_id WHERE p.seller_client_id=p_seller),'[]'::jsonb))
$$;
REVOKE ALL ON FUNCTION public.ozon_stock_pilot_status(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_stock_pilot_status(text) TO service_role;
