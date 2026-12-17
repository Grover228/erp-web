-- ERP 149. Durable evidence and a one-attempt publication outbox. No live dispatch in this migration.
CREATE TABLE public.ozon_fbs_publish_control(
 seller_client_id text PRIMARY KEY,
 enabled boolean NOT NULL DEFAULT false,
 CONSTRAINT ozon_fbs_publish_disabled_149 CHECK (NOT enabled)
);
CREATE TABLE public.ozon_fbs_publish_runs(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 seller_client_id text NOT NULL,
 baseline_id uuid NOT NULL REFERENCES public.ozon_stock_cutover_baselines(id),
 warehouse_id text NOT NULL,
 fetched_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 summary jsonb NOT NULL
);
CREATE INDEX ozon_fbs_publish_runs_recent ON public.ozon_fbs_publish_runs(seller_client_id,created_at DESC);
CREATE TABLE public.ozon_fbs_publish_rows(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 run_id uuid NOT NULL REFERENCES public.ozon_fbs_publish_runs(id),
 article text NOT NULL, sku text,
 kind text, product_id uuid,item_id uuid,
 remote_free numeric,remote_reserved numeric,local_free numeric,local_reserved numeric,
 reason text NOT NULL CHECK(reason IN ('same','candidate','zero_review','mapping_review','reserve_review','drift_review','unknown_remote','invalid_balance','historical_order_review')),
 UNIQUE(run_id,article)
);
CREATE TABLE public.ozon_fbs_publish_attempts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 seller_client_id text NOT NULL, row_id uuid NOT NULL UNIQUE REFERENCES public.ozon_fbs_publish_rows(id),
 warehouse_id text NOT NULL, article text NOT NULL, target numeric NOT NULL CHECK(target>0 AND target=trunc(target)),
 started_at timestamptz NOT NULL DEFAULT clock_timestamp(), finished_at timestamptz,
 state text NOT NULL CHECK(state IN ('sending','verified','uncertain','rejected')),
 detail text
);
CREATE INDEX ozon_fbs_publish_attempts_article ON public.ozon_fbs_publish_attempts(seller_client_id,warehouse_id,article,started_at DESC);
ALTER TABLE public.ozon_fbs_publish_control ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ozon_fbs_publish_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ozon_fbs_publish_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ozon_fbs_publish_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ozon_fbs_publish_control,public.ozon_fbs_publish_runs,public.ozon_fbs_publish_rows,public.ozon_fbs_publish_attempts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.ozon_fbs_publish_control TO service_role;
GRANT SELECT,INSERT ON public.ozon_fbs_publish_runs,public.ozon_fbs_publish_rows TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.ozon_fbs_publish_attempts TO service_role;

CREATE FUNCTION public.ozon_fbs_publish_preview(p_seller text,p_remote jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE b public.ozon_stock_cutover_baselines%ROWTYPE; s public.ozon_opening_stock_snapshots%ROWTYPE; w uuid; rid uuid; fetched timestamptz; counts jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('ozon_fbs_publish'),hashtext(p_seller));
 SELECT * INTO STRICT b FROM public.ozon_stock_cutover_baselines WHERE seller_client_id=p_seller;
 SELECT * INTO STRICT s FROM public.ozon_opening_stock_snapshots WHERE id=b.snapshot_id;
 IF p_remote->>'complete' IS DISTINCT FROM 'true' OR p_remote->'warehouse'->>'id' IS DISTINCT FROM s.warehouse_id OR p_remote->'warehouse'->>'isRfbs' IS DISTINCT FROM 'false' OR jsonb_typeof(p_remote->'stocks') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'warehouse_evidence_invalid';END IF;
 fetched:=(p_remote->>'fetchedAt')::timestamptz;
 IF fetched IS NULL OR fetched NOT BETWEEN now()-interval '2 minutes' AND now()+interval '1 minute' THEN RAISE EXCEPTION 'warehouse_evidence_stale';END IF;
 IF jsonb_array_length(p_remote->'stocks')>6000 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_remote->'stocks') x WHERE coalesce(trim(x->>'article'),'')='' OR coalesce(x->>'sku','')!~'^[1-9][0-9]{0,19}$' OR coalesce(x->>'free','')!~'^[0-9]{1,9}$' OR coalesce(x->>'reserved','')!~'^[0-9]{1,9}$' OR coalesce(x->>'present','')!~'^[0-9]{1,9}$') THEN RAISE EXCEPTION 'remote_rows_invalid';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_remote->'stocks') x GROUP BY lower(trim(x->>'article')) HAVING count(*)<>1) OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_remote->'stocks') x WHERE (x->>'free')::numeric+(x->>'reserved')::numeric<>(x->>'present')::numeric) THEN RAISE EXCEPTION 'remote_rows_inconsistent';END IF;
 IF (SELECT max(date_to) FROM public.ozon_erp_reports) IS DISTINCT FROM b.legacy_end THEN RAISE EXCEPTION 'legacy_boundary_changed';END IF;
 IF (SELECT count(*) FROM public.ozon_order_sync_state WHERE seller_client_id=p_seller AND scheme='FBS' AND status='completed' AND refreshed_at BETWEEN now()-interval '15 minutes' AND now())<>1 THEN RAISE EXCEPTION 'sync_not_fresh';END IF;
 SELECT id INTO STRICT w FROM public.warehouses WHERE code='OZON_FBS' AND is_active;
 INSERT INTO public.ozon_fbs_publish_runs(seller_client_id,baseline_id,warehouse_id,fetched_at,summary) VALUES(p_seller,b.id,s.warehouse_id,fetched,'{}') RETURNING id INTO rid;
 WITH rem AS (
  SELECT lower(trim(x->>'article')) key,x->>'article' article,x->>'sku' sku,(x->>'free')::numeric free,(x->>'reserved')::numeric reserved FROM jsonb_array_elements(p_remote->'stocks') x
 ), cat AS (
  SELECT lower(trim(article)) key,'product' kind,id product_id,null::uuid item_id FROM public.products WHERE is_active
  UNION ALL SELECT lower(trim(article)),'resale_product',null::uuid,id FROM public.items WHERE is_active AND item_type='resale_product'
 ), local AS (
  SELECT c.*,coalesce(v.quantity_available,0) free,coalesce(v.quantity_reserved,0) reserved,coalesce(v.quantity_on_hand,0) hand FROM cat c LEFT JOIN public.stock_available_by_warehouse v ON v.warehouse_id=w AND v.item_type=c.kind AND v.product_id IS NOT DISTINCT FROM c.product_id AND v.item_id IS NOT DISTINCT FROM c.item_id
 ), keys AS (SELECT key FROM rem UNION SELECT key FROM local WHERE key IS NOT NULL AND key<>'' AND (free<>0 OR reserved<>0 OR hand<>0)),
 compared AS (
  SELECT k.key,r.article,r.sku,r.free remote_free,r.reserved remote_reserved,l.kind,l.product_id,l.item_id,l.free local_free,l.reserved local_reserved,l.hand,
   (SELECT count(*) FROM local t WHERE t.key=k.key) ncat,
   (SELECT count(*) FROM public.ozon_sku_mappings m WHERE m.sku::text=r.sku) nsku,
   EXISTS(SELECT 1 FROM public.ozon_sku_mappings m WHERE m.sku::text=r.sku AND lower(trim(m.article))=k.key) mapped,
   a.local_free anchor_free,a.anchor_at,
   EXISTS(SELECT 1 FROM public.ozon_order_mirror o CROSS JOIN LATERAL jsonb_array_elements(o.products) x WHERE o.seller_client_id=p_seller AND o.scheme='FBS' AND lower(trim(x->>'offer_id'))=k.key AND o.status NOT IN ('delivered','cancelled') AND (o.order_at IS NULL OR o.order_at<=b.boundary_at OR o.first_seen_at IS NULL OR o.first_seen_at<=b.boundary_at)) legacy_open
  FROM keys k LEFT JOIN rem r USING(key) LEFT JOIN LATERAL (SELECT * FROM local t WHERE t.key=k.key LIMIT 1) l ON true
  LEFT JOIN LATERAL (
    SELECT v.local_free,u.created_at anchor_at FROM public.ozon_fbs_publish_rows v JOIN public.ozon_fbs_publish_runs u ON u.id=v.run_id
    WHERE u.seller_client_id=p_seller AND u.warehouse_id=s.warehouse_id AND lower(trim(v.article))=k.key AND v.reason='same' ORDER BY u.created_at DESC LIMIT 1
  ) a ON true
 ), anchored AS (
  SELECT c.*,coalesce(c.anchor_free,(SELECT (x->>'free')::numeric FROM jsonb_array_elements(s.remote_snapshot->'fbs') x WHERE lower(trim(x->>'article'))=c.key)) old_free,coalesce(c.anchor_at,b.boundary_at) since FROM compared c
 ), changes AS (
  SELECT a.*,coalesce((SELECT sum(m.quantity) FROM public.stock_movements m WHERE m.warehouse_id=w AND m.item_type=a.kind AND m.product_id IS NOT DISTINCT FROM a.product_id AND m.item_id IS NOT DISTINCT FROM a.item_id AND m.created_at>a.since AND m.movement_type IN ('warehouse_transfer_in','warehouse_transfer_out') AND m.source_document_type='warehouse_transfer'),0) transfer_delta,
  EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.warehouse_id=w AND m.item_type=a.kind AND m.product_id IS NOT DISTINCT FROM a.product_id AND m.item_id IS NOT DISTINCT FROM a.item_id AND m.created_at>a.since AND NOT (m.movement_type IN ('warehouse_transfer_in','warehouse_transfer_out') AND m.source_document_type='warehouse_transfer')) other_change
  FROM anchored a
 )
 INSERT INTO public.ozon_fbs_publish_rows(run_id,article,sku,kind,product_id,item_id,remote_free,remote_reserved,local_free,local_reserved,reason)
 SELECT rid,coalesce(article,key),sku,kind,product_id,item_id,remote_free,remote_reserved,local_free,local_reserved,
 CASE WHEN article IS NULL THEN 'unknown_remote'
 WHEN ncat<>1 OR nsku<>1 OR NOT mapped THEN 'mapping_review'
 WHEN local_free<0 OR local_reserved<0 OR hand<>local_free+local_reserved OR local_free<>trunc(local_free) THEN 'invalid_balance'
 WHEN remote_reserved<>0 OR local_reserved<>0 THEN 'reserve_review'
 WHEN local_free=remote_free THEN 'same'
 WHEN local_free=0 THEN 'zero_review'
 WHEN legacy_open THEN 'historical_order_review'
 WHEN old_free IS NULL OR remote_free<>old_free OR local_free<>old_free+transfer_delta OR other_change OR transfer_delta=0 THEN 'drift_review'
 ELSE 'candidate' END FROM changes;
 SELECT coalesce(jsonb_object_agg(reason,n),'{}'::jsonb) INTO counts FROM (SELECT reason,count(*) n FROM public.ozon_fbs_publish_rows WHERE run_id=rid GROUP BY reason)t;
 -- Immutable runs: aggregate on read rather than update.
 RETURN jsonb_build_object('runId',rid,'counts',counts,'canPublish',false);
END $$;
REVOKE ALL ON FUNCTION public.ozon_fbs_publish_preview(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_fbs_publish_preview(text,jsonb) TO service_role;

CREATE FUNCTION public.ozon_fbs_publish_status(p_seller text) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH latest AS (SELECT * FROM public.ozon_fbs_publish_runs WHERE seller_client_id=p_seller ORDER BY created_at DESC LIMIT 1),
 rows AS (SELECT r.* FROM public.ozon_fbs_publish_rows r JOIN latest l ON l.id=r.run_id)
 SELECT jsonb_build_object('enabled',coalesce((SELECT enabled FROM public.ozon_fbs_publish_control WHERE seller_client_id=p_seller),false),'latest',(SELECT to_jsonb(l)-'seller_client_id' FROM latest l),'rows',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY article) FROM rows r),'[]'::jsonb),'attempts',coalesce((SELECT jsonb_agg(to_jsonb(a)-'seller_client_id' ORDER BY started_at DESC) FROM (SELECT * FROM public.ozon_fbs_publish_attempts WHERE seller_client_id=p_seller ORDER BY started_at DESC LIMIT 20)a),'[]'::jsonb))
$$;
REVOKE ALL ON FUNCTION public.ozon_fbs_publish_status(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_fbs_publish_status(text) TO service_role;

-- Future worker only. No HTTP action calls this function in 149.
CREATE FUNCTION public.ozon_fbs_publish_claim(p_seller text,p_row uuid,p_fresh jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.ozon_fbs_publish_rows%ROWTYPE; u public.ozon_fbs_publish_runs%ROWTYPE; w uuid; a uuid; current_free numeric; current_reserved numeric;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('ozon_fbs_publish'),hashtext(p_seller));
 IF NOT EXISTS(SELECT 1 FROM public.ozon_fbs_publish_control WHERE seller_client_id=p_seller AND enabled) OR NOT EXISTS(SELECT 1 FROM public.ozon_stock_posting_control WHERE seller_client_id=p_seller AND enabled) THEN RAISE EXCEPTION 'publication_disabled';END IF;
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
END $$;
REVOKE ALL ON FUNCTION public.ozon_fbs_publish_claim(text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_fbs_publish_claim(text,uuid,jsonb) TO service_role;

CREATE FUNCTION public.ozon_fbs_publish_finish(p_seller text,p_attempt uuid,p_state text,p_detail text) RETURNS boolean
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF p_state IS NULL OR p_state NOT IN ('verified','uncertain','rejected') OR coalesce(p_detail,'')!~'^[a-z0-9_]{1,80}$' THEN RAISE EXCEPTION 'invalid_finish';END IF;
 UPDATE public.ozon_fbs_publish_attempts SET state=p_state,detail=p_detail,finished_at=clock_timestamp() WHERE id=p_attempt AND seller_client_id=p_seller AND state='sending';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.ozon_fbs_publish_finish(text,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_fbs_publish_finish(text,uuid,text,text) TO service_role;
