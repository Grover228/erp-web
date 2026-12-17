-- ERP 139: real posting primitive, deliberately impossible to activate in this migration.
-- Do not apply in production before approval. No historical data is changed by DDL.
CREATE TABLE public.ozon_stock_posting_control (
 seller_client_id text PRIMARY KEY,
 enabled boolean NOT NULL DEFAULT false,
 cutover_at timestamptz,
 legacy_end date,
 CONSTRAINT ozon_posting_disabled_139 CHECK (NOT enabled),
 CHECK (NOT enabled OR (cutover_at IS NOT NULL AND legacy_end IS NOT NULL AND cutover_at=(legacy_end+1)::timestamp AT TIME ZONE 'UTC'))
);
CREATE TABLE public.ozon_stock_posted_operations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 seller_client_id text NOT NULL,
 scheme text NOT NULL CHECK (scheme IN ('FBS','FBO')),
 posting_number text NOT NULL,
 action text NOT NULL CHECK(action IN ('reserve','debit')),
 warehouse_id uuid NOT NULL REFERENCES public.warehouses(id),
 products jsonb NOT NULL CHECK(jsonb_typeof(products)='array'),
 posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(seller_client_id,scheme,posting_number,action)
);
ALTER TABLE public.ozon_stock_posting_control ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ozon_stock_posted_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ozon_stock_posting_control,public.ozon_stock_posted_operations FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.ozon_stock_posting_control TO service_role;
GRANT SELECT,INSERT ON public.ozon_stock_posted_operations TO service_role;
CREATE FUNCTION public.ozon_post_stock_operation(p_seller text,p_scheme text,p_posting text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 c public.ozon_stock_posting_control%ROWTYPE;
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
 IF c.cutover_at>now() OR (SELECT max(date_to) FROM public.ozon_erp_reports) IS DISTINCT FROM c.legacy_end THEN RAISE EXCEPTION 'legacy_boundary_changed'; END IF;
 -- Serialize against ALL writes to the existing stock ledgers, not only this worker.
 LOCK TABLE public.stock_movements,public.stock_reservations IN SHARE ROW EXCLUSIVE MODE;
 PERFORM 1 FROM public.ozon_order_sync_state WHERE seller_client_id=p_seller AND scheme=p_scheme FOR SHARE;
 IF NOT EXISTS(SELECT 1 FROM public.ozon_order_sync_state WHERE seller_client_id=p_seller AND scheme=p_scheme AND status='completed' AND refreshed_at BETWEEN now()-interval '1 hour' AND now()) THEN RAISE EXCEPTION 'sync_not_fresh'; END IF;
 SELECT * INTO o FROM public.ozon_order_mirror WHERE seller_client_id=p_seller AND scheme=p_scheme AND posting_number=p_posting;
 IF NOT FOUND OR o.order_at IS NULL OR o.first_seen_at IS NULL OR o.order_at<c.cutover_at OR o.first_seen_at<c.cutover_at OR o.order_at>now() THEN RAISE EXCEPTION 'legacy_or_missing_order'; END IF;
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
