-- ERP 147. Separate the accrual closing date from the actual opening-stock snapshot instant.
-- Preserve the hard CHECK NOT enabled in ERP 139. No live activation or stock movement.
CREATE TABLE public.ozon_stock_cutover_baselines(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 seller_client_id text NOT NULL UNIQUE,
 snapshot_id uuid NOT NULL UNIQUE REFERENCES public.ozon_opening_stock_snapshots(id),
 report_id uuid NOT NULL UNIQUE REFERENCES public.ozon_erp_reports(id),
 legacy_end date NOT NULL,
 boundary_at timestamptz NOT NULL,
 captured_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 open_at_snapshot integer NOT NULL CHECK(open_at_snapshot>=0),
 CHECK(boundary_at<=captured_at)
);
CREATE TABLE public.ozon_stock_cutover_orders(
 baseline_id uuid NOT NULL REFERENCES public.ozon_stock_cutover_baselines(id),
 scheme text NOT NULL CHECK(scheme IN ('FBS','FBO')),
 posting_number text NOT NULL,
 observed_status text,
 order_at timestamptz,
 first_seen_at timestamptz,
 products jsonb NOT NULL CHECK(jsonb_typeof(products)='array'),
 PRIMARY KEY(baseline_id,scheme,posting_number)
);
ALTER TABLE public.ozon_stock_cutover_baselines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ozon_stock_cutover_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ozon_stock_cutover_baselines,public.ozon_stock_cutover_orders FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.ozon_stock_cutover_baselines,public.ozon_stock_cutover_orders TO service_role;
CREATE INDEX ozon_worker_results_retry ON public.ozon_stock_worker_results(scheme,posting_number,action,run_id);
CREATE FUNCTION public.ozon_register_opening_baseline(p_snapshot uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.ozon_opening_stock_snapshots%ROWTYPE; r public.ozon_erp_reports%ROWTYPE; b public.ozon_stock_cutover_baselines%ROWTYPE; n integer; fbs numeric; fbo numeric;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('ozon_erp_report_generation'));
 PERFORM pg_advisory_xact_lock(hashtext('stock_transfer_posting'));
 LOCK TABLE public.stock_movements,public.stock_reservations IN SHARE MODE;
 SELECT * INTO STRICT s FROM public.ozon_opening_stock_snapshots WHERE id=p_snapshot;
 SELECT * INTO b FROM public.ozon_stock_cutover_baselines WHERE seller_client_id=s.seller_client_id;
 IF FOUND THEN
  IF b.snapshot_id<>s.id THEN RAISE EXCEPTION 'baseline_already_exists';END IF;
  RETURN jsonb_build_object('id',b.id,'alreadyRegistered',true,'boundary',b.boundary_at);
 END IF;
 IF EXISTS(SELECT 1 FROM public.ozon_stock_posting_control WHERE enabled) OR EXISTS(SELECT 1 FROM public.ozon_stock_posted_operations WHERE seller_client_id=s.seller_client_id) THEN RAISE EXCEPTION 'posting_already_started';END IF;
 IF s.issues<>'[]'::jsonb OR s.remote_snapshot->>'complete' IS DISTINCT FROM 'true' OR s.source_fetched_at>now() OR s.report_to IS DISTINCT FROM (SELECT max(date_to) FROM public.ozon_erp_reports) THEN RAISE EXCEPTION 'snapshot_not_applied';END IF;
 SELECT * INTO STRICT r FROM public.ozon_erp_reports WHERE date_from=s.legacy_end+1 AND date_to=s.report_to;
 IF r.total_quantity IS DISTINCT FROM (s.cutover_snapshot->>'quantity')::numeric OR r.total_amount IS DISTINCT FROM (s.cutover_snapshot->>'legacyRoundedRevenue')::numeric THEN RAISE EXCEPTION 'report_mismatch';END IF;
 -- Confirm actual correction and transfer provenance, not just a draft snapshot.
 IF NOT EXISTS(SELECT 1 FROM public.stock_movements WHERE source_document_type='ozon_opening_stock_snapshot' AND source_document_id=s.id)
 OR (SELECT count(*) FROM public.stock_transfers t WHERE t.status='posted' AND t.comment LIKE '%Начальные остатки Ozon%по снимку '||s.id::text)<>2 THEN RAISE EXCEPTION 'opening_documents_missing';END IF;
 SELECT coalesce(sum(a.quantity_on_hand),0) INTO fbs FROM public.stock_available_by_warehouse a JOIN public.warehouses w ON w.id=a.warehouse_id WHERE w.code='OZON_FBS' AND a.item_type IN ('product','resale_product');
 SELECT coalesce(sum(a.quantity_on_hand),0) INTO fbo FROM public.stock_available_by_warehouse a JOIN public.warehouses w ON w.id=a.warehouse_id WHERE w.code='OZON_FBO' AND a.item_type IN ('product','resale_product');
 IF fbs IS DISTINCT FROM (s.summary->>'fbsPresent')::numeric OR fbo IS DISTINCT FROM (s.summary->>'fboPresent')::numeric THEN RAISE EXCEPTION 'opening_balances_changed';END IF;
 PERFORM 1 FROM public.ozon_order_sync_state WHERE seller_client_id=s.seller_client_id FOR SHARE;
 IF (SELECT count(*) FROM public.ozon_order_sync_state WHERE seller_client_id=s.seller_client_id AND scheme IN ('FBS','FBO') AND status='completed' AND refreshed_at BETWEEN now()-interval '1 hour' AND now())<>2 THEN RAISE EXCEPTION 'sync_not_fresh';END IF;
 INSERT INTO public.ozon_stock_cutover_baselines(seller_client_id,snapshot_id,report_id,legacy_end,boundary_at,open_at_snapshot)
 VALUES(s.seller_client_id,s.id,r.id,s.report_to,s.source_fetched_at,(s.cutover_snapshot->>'openOrders')::integer) RETURNING * INTO b;
 -- Current observed status is NOT asserted to be the status at snapshot time.
 -- All pre-snapshot identities are excluded from automated debit, including later arrivals.
 INSERT INTO public.ozon_stock_cutover_orders(baseline_id,scheme,posting_number,observed_status,order_at,first_seen_at,products)
 SELECT b.id,o.scheme,o.posting_number,o.status,o.order_at,o.first_seen_at,public.ozon_preview_canonical_products(o.products)
 FROM public.ozon_order_mirror o WHERE o.seller_client_id=s.seller_client_id AND (o.order_at IS NULL OR o.first_seen_at IS NULL OR o.order_at<=b.boundary_at OR o.first_seen_at<=b.boundary_at);
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN jsonb_build_object('id',b.id,'alreadyRegistered',false,'boundary',b.boundary_at,'observedOrders',n,'openAtSnapshot',b.open_at_snapshot);
END $$;
REVOKE ALL ON FUNCTION public.ozon_register_opening_baseline(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_register_opening_baseline(uuid) TO service_role;

-- Final old stock report already posted; after baseline registration block additional legacy stock reports,
-- even if the auto worker is still disabled or is stopped for an incident.
CREATE OR REPLACE FUNCTION public.ozon_legacy_report_interlock() RETURNS trigger
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('ozon_erp_report_generation'));
 IF EXISTS(SELECT 1 FROM public.ozon_stock_posting_control WHERE enabled) OR EXISTS(SELECT 1 FROM public.ozon_stock_cutover_baselines) THEN
  RAISE EXCEPTION 'legacy_report_blocked_by_auto_stock';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.ozon_legacy_report_interlock() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_legacy_report_interlock() TO service_role;

CREATE OR REPLACE FUNCTION public.ozon_post_stock_operation(p_seller text,p_scheme text,p_posting text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 c public.ozon_stock_posting_control%ROWTYPE;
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
 SELECT * INTO c FROM public.ozon_stock_posting_control WHERE seller_client_id=p_seller;
 IF NOT FOUND OR NOT c.enabled THEN RAISE EXCEPTION 'posting_disabled'; END IF;
 SELECT * INTO b FROM public.ozon_stock_cutover_baselines WHERE seller_client_id=p_seller;
 IF NOT FOUND OR b.legacy_end IS DISTINCT FROM c.legacy_end THEN RAISE EXCEPTION 'opening_baseline_missing'; END IF;
 IF EXISTS(SELECT 1 FROM public.ozon_stock_cutover_orders q WHERE q.baseline_id=b.id AND q.scheme=p_scheme AND q.posting_number=p_posting) THEN RAISE EXCEPTION 'opening_order_review'; END IF;
 IF c.cutover_at>now() OR (SELECT max(date_to) FROM public.ozon_erp_reports) IS DISTINCT FROM c.legacy_end THEN RAISE EXCEPTION 'legacy_boundary_changed'; END IF;
 -- Serialize against ALL writes to the existing stock ledgers, not only this worker.
 LOCK TABLE public.stock_movements,public.stock_reservations IN SHARE ROW EXCLUSIVE MODE;
 PERFORM 1 FROM public.ozon_order_sync_state WHERE seller_client_id=p_seller AND scheme=p_scheme FOR SHARE;
 IF NOT EXISTS(SELECT 1 FROM public.ozon_order_sync_state WHERE seller_client_id=p_seller AND scheme=p_scheme AND status='completed' AND refreshed_at BETWEEN now()-interval '1 hour' AND now()) THEN RAISE EXCEPTION 'sync_not_fresh'; END IF;
 SELECT * INTO o FROM public.ozon_order_mirror WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting;
 IF NOT FOUND OR o.order_at IS NULL OR o.first_seen_at IS NULL OR o.order_at<=b.boundary_at OR o.first_seen_at<=b.boundary_at OR o.order_at<c.cutover_at OR o.first_seen_at<c.cutover_at OR o.order_at>now() THEN RAISE EXCEPTION 'legacy_or_missing_order'; END IF;
 -- Only future orders. Open orders crossing the cutover require separate baseline evidence.
 v_action:=CASE WHEN p_scheme='FBS' AND o.status IN ('awaiting_packaging','awaiting_deliver') THEN 'reserve'
 WHEN p_scheme='FBS' AND o.status IN ('delivering','delivered') THEN 'debit'
 WHEN p_scheme='FBO' AND o.status='delivered' THEN 'debit' END;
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
 IF v_action='reserve' AND EXISTS(SELECT 1 FROM public.ozon_stock_posted_operations WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting AND action='debit') THEN RAISE EXCEPTION 'status_regression'; END IF;
 SELECT * INTO reserved_op FROM public.ozon_stock_posted_operations WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting AND action='reserve';
 IF FOUND AND (reserved_op.products IS DISTINCT FROM v_products OR reserved_op.warehouse_id<>v_warehouse) THEN RAISE EXCEPTION 'reserved_payload_changed'; END IF;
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
  IF v_on_hand<v_qty OR v_available+v_own_reserve<v_qty OR v_available<0 THEN RAISE EXCEPTION 'insufficient_channel_stock'; END IF;
  v_lines:=v_lines||jsonb_build_array(jsonb_build_object('kind',v_kind,'product',v_product,'item',v_item,'quantity',v_qty));
 END LOOP;
 IF (SELECT count(DISTINCT coalesce(x->>'product',x->>'item')) FROM jsonb_array_elements(v_lines)x)<>jsonb_array_length(v_lines) THEN RAISE EXCEPTION 'duplicate_inventory_target'; END IF;
 IF reserved_op.id IS NOT NULL AND (SELECT count(*) FROM public.stock_reservations WHERE source_document_type='ozon_auto_stock' AND source_document_id=reserved_op.id AND status='active')<>jsonb_array_length(v_lines) THEN RAISE EXCEPTION 'extra_reservation'; END IF;
 INSERT INTO public.ozon_stock_posted_operations(seller_client_id,scheme,posting_number,action,warehouse_id,products) VALUES(p_seller,p_scheme,p_posting,v_action,v_warehouse,v_products) RETURNING id INTO v_id;
 FOR v_line IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
  IF v_action='reserve' THEN
   INSERT INTO public.stock_reservations(source_document_type,source_document_id,item_type,product_id,item_id,warehouse_id,quantity,status)
   VALUES('ozon_auto_stock',v_id,v_line->>'kind',(v_line->>'product')::uuid,(v_line->>'item')::uuid,v_warehouse,(v_line->>'quantity')::numeric,'active');
  ELSE
   INSERT INTO public.stock_movements(movement_type,source_document_type,source_document_id,item_type,product_id,item_id,warehouse_id,quantity)
   VALUES('outgoing','ozon_auto_stock',v_id,v_line->>'kind',(v_line->>'product')::uuid,(v_line->>'item')::uuid,v_warehouse,-(v_line->>'quantity')::numeric);
  END IF;
 END LOOP;
 IF v_action='debit' AND reserved_op.id IS NOT NULL THEN
  UPDATE public.stock_reservations SET status='released',updated_at=now() WHERE source_document_type='ozon_auto_stock' AND source_document_id=reserved_op.id AND status='active';
 END IF;
 RETURN jsonb_build_object('result','posted','operation_id',v_id,'action',v_action,'lines',jsonb_array_length(v_lines));
END $$;
REVOKE ALL ON FUNCTION public.ozon_post_stock_operation(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_post_stock_operation(text,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.ozon_stock_worker_run(p_seller text,p_mode text DEFAULT 'preview',p_limit integer DEFAULT 50) RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 v_run uuid; v_control public.ozon_stock_posting_control%ROWTYPE; v_baseline public.ozon_stock_cutover_baselines%ROWTYPE;
 v_legacy date; v_boundary timestamptz; v_gate text; v_row record; v_action text;
 v_result text; v_detail text; v_op uuid; v_reply jsonb; v_counts jsonb; v_status text;
 v_total bigint; v_seen integer:=0;
BEGIN
 IF coalesce(trim(p_seller),'')='' OR p_mode IS NULL OR p_mode NOT IN ('preview','live') OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'invalid_worker_request'; END IF;
 -- Do not block the next scheduler behind another run.
 IF NOT pg_try_advisory_xact_lock(hashtext('ozon_stock_worker'),hashtext(p_seller)) THEN
  RETURN jsonb_build_object('status','busy','mode',p_mode,'canPost',false);
 END IF;
 SELECT * INTO v_control FROM public.ozon_stock_posting_control WHERE seller_client_id=p_seller;
 SELECT max(date_to) INTO v_legacy FROM public.ozon_erp_reports;
 SELECT * INTO v_baseline FROM public.ozon_stock_cutover_baselines WHERE seller_client_id=p_seller;
 v_boundary:=v_baseline.boundary_at;
 -- A preview is independent of the real activation gate; it never calls the posting RPC.
 IF v_boundary IS NULL THEN v_gate:='opening_baseline_missing';
 ELSIF v_baseline.legacy_end IS DISTINCT FROM v_legacy THEN v_gate:='legacy_boundary_changed';
 ELSIF (SELECT count(*) FROM public.ozon_order_sync_state WHERE seller_client_id=p_seller AND scheme IN ('FBS','FBO') AND status='completed' AND refreshed_at BETWEEN now()-interval '1 hour' AND now())<>2 THEN v_gate:='sync_not_fresh';
 ELSIF p_mode='live' AND NOT coalesce(v_control.enabled,false) THEN v_gate:='posting_disabled';
 ELSIF p_mode='live' AND (v_control.legacy_end IS DISTINCT FROM v_legacy OR v_boundary>now()) THEN v_gate:='legacy_boundary_changed';
 END IF;
 INSERT INTO public.ozon_stock_worker_runs(seller_client_id,mode,status) VALUES(p_seller,p_mode,'running') RETURNING id INTO v_run;
 IF v_gate IS NOT NULL THEN
  UPDATE public.ozon_stock_worker_runs SET status='blocked',finished_at=clock_timestamp(),summary=jsonb_build_object('reason',v_gate,'processed',0) WHERE id=v_run;
  RETURN jsonb_build_object('runId',v_run,'status','blocked','mode',p_mode,'reason',v_gate,'canPost',false);
 END IF;
 -- The list is bounded. Terminal legacy orders are not reprocessed.
 -- Never discard a post-boundary cancelled/unknown status; it requires review.
 SELECT count(*) INTO v_total FROM public.ozon_order_mirror o WHERE o.seller_client_id=p_seller AND
  (o.order_at IS NULL OR o.first_seen_at IS NULL OR o.order_at>=v_boundary OR o.status IS NULL OR o.status NOT IN ('delivered','cancelled'));
 FOR v_row IN
  WITH classified AS (
   SELECT o.*,CASE WHEN o.scheme='FBS' AND o.status IN ('awaiting_packaging','awaiting_deliver') THEN 'reserve'
    WHEN o.scheme='FBS' AND o.status IN ('delivering','delivered') THEN 'debit'
    WHEN o.scheme='FBO' AND o.status='delivered' THEN 'debit' END AS wanted,
    (o.order_at IS NULL OR o.first_seen_at IS NULL OR o.order_at<=v_boundary OR o.first_seen_at<=v_boundary OR EXISTS(SELECT 1 FROM public.ozon_stock_cutover_orders q WHERE q.baseline_id=v_baseline.id AND q.scheme=o.scheme AND q.posting_number=o.posting_number)) AS crosses
   FROM public.ozon_order_mirror o WHERE o.seller_client_id=p_seller AND
    (o.order_at IS NULL OR o.first_seen_at IS NULL OR o.order_at>=v_boundary OR o.status IS NULL OR o.status NOT IN ('delivered','cancelled'))
  )
  SELECT c.*,p.id AS existing_id,p.products AS existing_products
  FROM classified c LEFT JOIN public.ozon_stock_posted_operations p ON p.seller_client_id=c.seller_client_id AND p.scheme=c.scheme AND p.posting_number=c.posting_number AND p.action=c.wanted
  LEFT JOIN LATERAL (SELECT max(r.started_at) last_attempt FROM public.ozon_stock_worker_results z JOIN public.ozon_stock_worker_runs r ON r.id=z.run_id WHERE r.seller_client_id=p_seller AND r.mode=p_mode AND z.scheme=c.scheme AND z.posting_number=c.posting_number AND z.action IS NOT DISTINCT FROM c.wanted) a ON true
  -- Never attempted candidates first, then oldest attempted, so persistent errors cannot starve new work.
  ORDER BY CASE WHEN NOT c.crosses AND c.wanted IS NOT NULL AND p.id IS NULL THEN 0 WHEN c.crosses THEN 2 WHEN p.id IS NULL THEN 1 ELSE 3 END,
   a.last_attempt NULLS FIRST,c.order_at NULLS LAST,c.scheme,c.posting_number LIMIT p_limit
 LOOP
  v_seen:=v_seen+1;v_action:=v_row.wanted;v_op:=NULL;v_detail:='';v_result:='review';
  IF v_row.crosses THEN v_result:='legacy_review';v_detail:='pre_snapshot_order_no_automatic_debit';
  ELSIF v_action IS NULL THEN v_detail:='status_requires_evidence';
  ELSIF v_row.existing_id IS NOT NULL THEN
   IF v_row.existing_products IS DISTINCT FROM public.ozon_preview_canonical_products(v_row.products) THEN v_result:='error';v_detail:='posted_payload_changed';
   ELSE v_result:='already_posted';v_detail:='operation_exists';v_op:=v_row.existing_id;END IF;
  ELSIF p_mode='preview' THEN v_result:='candidate';v_detail:='not_posted_stock_validation_pending';
  ELSE
   -- Each failed posting rolls back its own subtransaction; never invent a stock correction.
   BEGIN
    v_reply:=public.ozon_post_stock_operation(p_seller,v_row.scheme,v_row.posting_number);
    v_result:=v_reply->>'result';
    IF v_result NOT IN ('posted','already_posted','review') OR v_result IS NULL THEN RAISE EXCEPTION 'unexpected_posting_result'; END IF;
    v_op:=(v_reply->>'operation_id')::uuid;v_detail:=coalesce(v_reply->>'action','status_requires_evidence');
   EXCEPTION WHEN OTHERS THEN
    v_op:=NULL;v_result:='error';
    v_detail:=CASE WHEN SQLERRM~'^[a-z0-9_]{1,80}$' THEN SQLERRM ELSE 'posting_failed_'||SQLSTATE END;
   END;
  END IF;
  INSERT INTO public.ozon_stock_worker_results(run_id,scheme,posting_number,source_status,action,result,detail,operation_id)
  VALUES(v_run,v_row.scheme,v_row.posting_number,v_row.status,v_action,v_result,v_detail,v_op);
 END LOOP;
 SELECT coalesce(jsonb_object_agg(result,n),'{}'::jsonb) INTO v_counts FROM (SELECT result,count(*) n FROM public.ozon_stock_worker_results WHERE run_id=v_run GROUP BY result)t;
 v_status:=CASE WHEN coalesce((v_counts->>'error')::int,0)>0 OR v_seen<v_total THEN 'partial' ELSE 'completed' END;
 UPDATE public.ozon_stock_worker_runs SET status=v_status,finished_at=clock_timestamp(),summary=jsonb_build_object('processed',v_seen,'visibleOrders',v_total,'truncated',v_seen<v_total,'boundary',v_boundary,'counts',v_counts) WHERE id=v_run;
 RETURN jsonb_build_object('runId',v_run,'status',v_status,'mode',p_mode,'processed',v_seen,'visibleOrders',v_total,'counts',v_counts,'canPost',false);
END $$;
REVOKE ALL ON FUNCTION public.ozon_stock_worker_run(text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_stock_worker_run(text,text,integer) TO service_role;


CREATE OR REPLACE FUNCTION public.ozon_stock_worker_status(p_seller text) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH latest AS (
  SELECT * FROM public.ozon_stock_worker_runs WHERE seller_client_id=p_seller ORDER BY started_at DESC,id DESC LIMIT 1
 )
 SELECT jsonb_build_object('testOnly',true,'enabled',coalesce((SELECT enabled FROM public.ozon_stock_posting_control WHERE seller_client_id=p_seller),false),
 'baseline',(SELECT jsonb_build_object('id',b.id,'snapshotId',b.snapshot_id,'boundary',b.boundary_at,'legacyEnd',b.legacy_end,'capturedAt',b.captured_at,'observedOrders',(SELECT count(*) FROM public.ozon_stock_cutover_orders q WHERE q.baseline_id=b.id),'openAtSnapshot',b.open_at_snapshot) FROM public.ozon_stock_cutover_baselines b WHERE b.seller_client_id=p_seller),
 'latest',(SELECT to_jsonb(l)-'seller_client_id' FROM latest l),
 'rows',coalesce((SELECT jsonb_agg(to_jsonb(r)-'run_id' ORDER BY r.scheme,r.posting_number) FROM public.ozon_stock_worker_results r JOIN latest l ON l.id=r.run_id),'[]'::jsonb),
 'recent',coalesce((SELECT jsonb_agg(to_jsonb(t)-'seller_client_id' ORDER BY t.started_at DESC) FROM (SELECT * FROM public.ozon_stock_worker_runs WHERE seller_client_id=p_seller ORDER BY started_at DESC LIMIT 10)t),'[]'::jsonb))
$$;
REVOKE ALL ON FUNCTION public.ozon_stock_worker_status(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_stock_worker_status(text) TO service_role;

