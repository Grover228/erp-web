CREATE OR REPLACE FUNCTION public.ozon_reconcile_fbo_snapshot(p_seller text,p_snapshot jsonb,p_apply boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE w uuid; snap uuid:=gen_random_uuid(); fetched timestamptz; x jsonb; a text; v_sku text; pid uuid; iid uuid; k text; n int; hand numeric; res numeric; rh numeric; rr numeric; line uuid; changes jsonb:='[]'; unknown int:=0; rows_seen int:=0; matched int:=0; total_hand numeric:=0; total_res numeric:=0; seen_ids uuid[]:='{}'; 
BEGIN
 IF p_seller<>'2755428' OR p_snapshot->>'complete' IS DISTINCT FROM 'true' OR jsonb_typeof(p_snapshot->'records') IS DISTINCT FROM 'array' OR jsonb_array_length(p_snapshot->'records') NOT BETWEEN 1 AND 6000 THEN RAISE EXCEPTION 'invalid_snapshot'; END IF;
 fetched:=(p_snapshot->>'fetchedAt')::timestamptz;
 IF fetched IS NULL OR fetched NOT BETWEEN now()-interval '3 minutes' AND now()+interval '30 seconds' THEN RAISE EXCEPTION 'snapshot_stale'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_snapshot->'records') j GROUP BY lower(trim(j->>'article')) HAVING count(*)<>1) THEN RAISE EXCEPTION 'duplicate_article'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('ozon_erp_report_generation'));
 IF EXISTS(SELECT 1 FROM public.ozon_stock_posting_control WHERE enabled) THEN RAISE EXCEPTION 'competing_stock_writer'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ozon_stock_cutover_baselines b WHERE b.seller_client_id=p_seller AND b.legacy_end=(SELECT max(date_to) FROM public.ozon_erp_reports)) THEN RAISE EXCEPTION 'legacy_boundary_changed'; END IF;
 LOCK TABLE public.stock_movements,public.stock_reservations IN SHARE ROW EXCLUSIVE MODE;
 SELECT id INTO STRICT w FROM public.warehouses WHERE code='OZON_FBO' AND is_active;
 IF EXISTS(SELECT 1 FROM public.ozon_fbo_stock_snapshots WHERE snapshot_at>=fetched) THEN RETURN jsonb_build_object('status','already_seen','fetchedAt',fetched); END IF;
 FOR x IN SELECT * FROM jsonb_array_elements(p_snapshot->'records') LOOP
  a:=lower(trim(x->>'article'));v_sku:=x->>'sku';pid:=NULL;iid:=NULL;k:=NULL;
  IF coalesce(a,'')='' OR coalesce(x->>'productId','')!~'^[1-9][0-9]{0,19}$' OR x->>'known' NOT IN ('true','false') THEN RAISE EXCEPTION 'invalid_row'; END IF;
  SELECT count(*) INTO n FROM (SELECT id FROM public.products WHERE is_active AND lower(trim(article))=a UNION ALL SELECT id FROM public.items WHERE is_active AND item_type='resale_product' AND lower(trim(article))=a)t;
  IF n=1 THEN
   SELECT id INTO pid FROM public.products WHERE is_active AND lower(trim(article))=a;
   IF pid IS NULL THEN SELECT id INTO iid FROM public.items WHERE is_active AND item_type='resale_product' AND lower(trim(article))=a;k:='resale_product'; ELSE k:='product'; END IF;
  END IF;
  SELECT coalesce(sum(quantity_on_hand),0),coalesce(sum(quantity_reserved),0) INTO hand,res FROM public.stock_available_by_warehouse WHERE warehouse_id=w AND item_type=k AND product_id IS NOT DISTINCT FROM pid AND item_id IS NOT DISTINCT FROM iid;
  IF x->>'known'='false' THEN unknown:=unknown+1;IF hand<>0 OR res<>0 THEN RAISE EXCEPTION 'positive_stock_missing_at_ozon'; END IF;CONTINUE; END IF;
  IF coalesce(x->>'present','')!~'^[0-9]{1,9}$' OR coalesce(x->>'reserved','')!~'^[0-9]{1,9}$' THEN RAISE EXCEPTION 'invalid_quantities'; END IF;
  rh:=(x->>'present')::numeric;rr:=(x->>'reserved')::numeric;
  IF rr>rh THEN RAISE EXCEPTION 'invalid_reserve'; END IF;
  rows_seen:=rows_seen+1;total_hand:=total_hand+rh;total_res:=total_res+rr;
  IF p_apply THEN INSERT INTO public.ozon_fbo_stock_snapshots(snapshot_batch_id,snapshot_at,product_id,offer_id,fbo_sku,fbo_present,fbo_reserved) VALUES(snap,fetched,x->>'productId',x->>'article',nullif(v_sku,''),rh,rr) RETURNING id INTO line; END IF;
  IF n<>1 OR (SELECT count(*) FROM public.ozon_sku_mappings m WHERE m.sku::text=v_sku)<>1 OR NOT EXISTS(SELECT 1 FROM public.ozon_sku_mappings m WHERE m.sku::text=v_sku AND lower(trim(m.article))=a) THEN
   IF rh<>0 OR hand<>0 OR res<>0 THEN RAISE EXCEPTION 'positive_stock_mapping_missing'; END IF; CONTINUE;
  END IF;
  IF coalesce(pid,iid)=ANY(seen_ids) THEN RAISE EXCEPTION 'duplicate_inventory_target'; END IF;
  seen_ids:=array_append(seen_ids,coalesce(pid,iid));matched:=matched+1;
  IF hand<0 OR res<0 OR res>hand THEN RAISE EXCEPTION 'invalid_local_balance'; END IF;
  IF EXISTS(SELECT 1 FROM public.stock_reservations v WHERE v.warehouse_id=w AND v.item_type=k AND v.product_id IS NOT DISTINCT FROM pid AND v.item_id IS NOT DISTINCT FROM iid AND v.status='active' AND v.source_document_type IS DISTINCT FROM 'ozon_fbo_snapshot') THEN RAISE EXCEPTION 'non_snapshot_reservation'; END IF;
  IF hand<>rh OR res<>rr THEN
   changes:=changes||jsonb_build_array(jsonb_build_object('article',x->>'article','sku',v_sku,'before',hand,'after',rh,'reserveBefore',res,'reserveAfter',rr));
   IF p_apply THEN
    IF hand<>rh THEN INSERT INTO public.stock_movements(movement_type,source_document_type,source_document_id,item_type,product_id,item_id,warehouse_id,quantity) VALUES('manual_correction','ozon_fbo_snapshot',line,k,pid,iid,w,rh-hand); END IF;
    IF res<>rr THEN
     UPDATE public.stock_reservations SET status='released',updated_at=now() WHERE warehouse_id=w AND item_type=k AND product_id IS NOT DISTINCT FROM pid AND item_id IS NOT DISTINCT FROM iid AND status='active' AND source_document_type='ozon_fbo_snapshot';
     IF rr>0 THEN INSERT INTO public.stock_reservations(source_document_type,source_document_id,item_type,product_id,item_id,warehouse_id,quantity,status) VALUES('ozon_fbo_snapshot',line,k,pid,iid,w,rr,'active'); END IF;
    END IF;
    IF NOT EXISTS(SELECT 1 FROM public.stock_available_by_warehouse v WHERE v.warehouse_id=w AND v.item_type=k AND v.product_id IS NOT DISTINCT FROM pid AND v.item_id IS NOT DISTINCT FROM iid AND v.quantity_on_hand=rh AND v.quantity_reserved=rr AND v.quantity_available=rh-rr) THEN RAISE EXCEPTION 'after_balance_mismatch'; END IF;
   END IF;
  END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.stock_available_by_warehouse v WHERE v.warehouse_id=w AND v.item_type IN('product','resale_product') AND (v.quantity_on_hand<>0 OR v.quantity_reserved<>0) AND NOT coalesce(v.product_id,v.item_id)=ANY(seen_ids)) THEN RAISE EXCEPTION 'local_positive_missing_or_unmapped'; END IF;
 RETURN jsonb_build_object('status',CASE WHEN p_apply THEN 'reconciled' ELSE 'preview' END,'fetchedAt',fetched,'batchId',snap,'known',rows_seen,'unknown',unknown,'mapped',matched,'present',total_hand,'reserved',total_res,'available',total_hand-total_res,'changes',changes);
END $$;
REVOKE ALL ON FUNCTION public.ozon_reconcile_fbo_snapshot(text,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_reconcile_fbo_snapshot(text,jsonb,boolean) TO service_role;

SELECT cron.schedule('ozon-fbo-stock-reconcile-10min','6,16,26,36,46,56 * * * *',$job$SELECT net.http_post(url:='https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/ozon-fbo-stock-auto',body:='{"action":"reconcile_fbo"}'::jsonb,headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||decrypted_secret),timeout_milliseconds:=50000) FROM vault.decrypted_secrets WHERE name='ozon_stock_history_cron_token'$job$);
