-- ERP 138. Prepared migration; apply only with explicit approval.
-- Test journal only. No DML against inventory, orders, legacy reports or Ozon.
CREATE TABLE public.ozon_stock_preview_observations (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 seller_client_id text NOT NULL CHECK (length(trim(seller_client_id))>0),
 scheme text NOT NULL CHECK (scheme IN ('FBS','FBO')),
 posting_number text NOT NULL CHECK (length(posting_number) BETWEEN 1 AND 128),
 source_status text NOT NULL,
 source_substatus text,
 order_at timestamptz,
 shipment_at timestamptz,
 products jsonb NOT NULL CHECK (jsonb_typeof(products)='array'),
 legacy_end date NOT NULL,
 decision text NOT NULL CHECK (decision IN ('reserve','debit','wait','legacy','cancel_review','mapping_review','status_review')),
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX ozon_preview_observation_latest ON public.ozon_stock_preview_observations(seller_client_id,scheme,posting_number,id DESC);
CREATE TABLE public.ozon_stock_preview_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 seller_client_id text NOT NULL,
 scheme text NOT NULL CHECK (scheme IN ('FBS','FBO')),
 posting_number text NOT NULL,
 action text NOT NULL CHECK (action IN ('reserve','debit','cancel_review','mapping_review','status_review')),
 observation_id bigint NOT NULL REFERENCES public.ozon_stock_preview_observations(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(seller_client_id,scheme,posting_number,action)
);
ALTER TABLE public.ozon_stock_preview_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ozon_stock_preview_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ozon_stock_preview_observations, public.ozon_stock_preview_events FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.ozon_stock_preview_observations,public.ozon_stock_preview_events TO service_role;
REVOKE ALL ON SEQUENCE public.ozon_stock_preview_observations_id_seq,public.ozon_stock_preview_events_id_seq FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE,SELECT ON SEQUENCE public.ozon_stock_preview_observations_id_seq,public.ozon_stock_preview_events_id_seq TO service_role;
-- Canonical multiset, excluding mutable display names. Preserve malformed lines for review.
CREATE FUNCTION public.ozon_preview_canonical_products(p jsonb) RETURNS jsonb
 LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('sku',x->>'sku','offer_id',x->>'offer_id','quantity',x->>'quantity')
 ORDER BY x->>'sku',x->>'offer_id',x->>'quantity'),'[]'::jsonb)
 FROM jsonb_array_elements(p) x
$$;
REVOKE ALL ON FUNCTION public.ozon_preview_canonical_products(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_preview_canonical_products(jsonb) TO service_role;
CREATE FUNCTION public.ozon_preview_journal_capture(p_seller text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_cutoff date; v_observed bigint; v_events bigint;
BEGIN
 IF p_seller IS NULL OR length(trim(p_seller))=0 THEN RAISE EXCEPTION 'seller_required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ozon_preview_journal:'||p_seller,0));
 -- Lock only sync state during this short capture, so a new sync cannot start midway.
 PERFORM 1 FROM public.ozon_order_sync_state WHERE seller_client_id=p_seller AND scheme IN ('FBS','FBO') ORDER BY scheme FOR SHARE;
 IF (SELECT count(*) FROM public.ozon_order_sync_state WHERE seller_client_id=p_seller AND scheme IN ('FBS','FBO') AND status='completed' AND refreshed_at BETWEEN now()-interval '1 hour' AND now())<>2
 THEN RAISE EXCEPTION 'sync_not_fresh'; END IF;
 SELECT max(date_to) INTO v_cutoff FROM public.ozon_erp_reports;
 IF v_cutoff IS NULL THEN RAISE EXCEPTION 'legacy_boundary_missing'; END IF;
 WITH src AS (
  SELECT o.*,public.ozon_preview_canonical_products(o.products) AS canonical
  FROM public.ozon_order_mirror o WHERE o.seller_client_id=p_seller
 ), checked AS (
  SELECT s.*, CASE
   WHEN s.order_at IS NULL THEN 'status_review'
   WHEN (s.order_at AT TIME ZONE 'Europe/Moscow')::date<=v_cutoff THEN 'legacy'
   WHEN s.status='cancelled' THEN 'cancel_review'
   WHEN jsonb_array_length(s.canonical)=0 OR EXISTS (
     SELECT 1 FROM jsonb_array_elements(s.canonical) x
     WHERE coalesce(trim(x->>'sku'),'')='' OR coalesce(trim(x->>'offer_id'),'')=''
     OR coalesce(x->>'quantity','') !~ '^[1-9][0-9]{0,8}$'
     OR (SELECT count(*) FROM public.ozon_sku_mappings m WHERE m.sku::text=trim(x->>'sku'))<>1
     OR NOT EXISTS (SELECT 1 FROM public.ozon_sku_mappings m WHERE m.sku::text=trim(x->>'sku') AND lower(trim(m.article))=lower(trim(x->>'offer_id')))
     OR ((SELECT count(*) FROM public.products p WHERE p.is_active AND lower(trim(p.article))=lower(trim(x->>'offer_id')))
        +(SELECT count(*) FROM public.items i WHERE i.is_active AND i.item_type='resale_product' AND lower(trim(i.article))=lower(trim(x->>'offer_id'))))<>1
   ) OR (SELECT count(DISTINCT lower(trim(x->>'sku'))) FROM jsonb_array_elements(s.canonical) x)<>jsonb_array_length(s.canonical)
     OR (SELECT count(DISTINCT lower(trim(x->>'offer_id'))) FROM jsonb_array_elements(s.canonical) x)<>jsonb_array_length(s.canonical)
   THEN 'mapping_review'
   WHEN s.scheme='FBS' AND s.status IN ('awaiting_packaging','awaiting_deliver') THEN 'reserve'
   WHEN s.scheme='FBS' AND s.status IN ('delivering','delivered') THEN 'debit'
   WHEN s.scheme='FBO' AND s.status='delivered' THEN 'debit'
   WHEN s.scheme='FBO' AND s.status IN ('awaiting_packaging','awaiting_deliver','delivering') THEN 'wait'
   ELSE 'status_review' END AS decision
  FROM src s
 ), observed AS (
  INSERT INTO public.ozon_stock_preview_observations(seller_client_id,scheme,posting_number,source_status,source_substatus,order_at,shipment_at,products,legacy_end,decision)
  SELECT c.seller_client_id,c.scheme,c.posting_number,coalesce(c.status,''),c.substatus,c.order_at,c.shipment_at,c.canonical,v_cutoff,c.decision
  FROM checked c LEFT JOIN LATERAL (
   SELECT * FROM public.ozon_stock_preview_observations b
   WHERE b.seller_client_id=c.seller_client_id AND b.scheme=c.scheme AND b.posting_number=c.posting_number
   ORDER BY b.id DESC LIMIT 1
  ) b ON true
  WHERE b.id IS NULL OR ROW(b.source_status,b.source_substatus,b.order_at,b.shipment_at,b.products,b.legacy_end,b.decision)
    IS DISTINCT FROM ROW(coalesce(c.status,''),c.substatus,c.order_at,c.shipment_at,c.canonical,v_cutoff,c.decision)
  RETURNING *
 ), proposed AS (
  INSERT INTO public.ozon_stock_preview_events(seller_client_id,scheme,posting_number,action,observation_id)
  SELECT seller_client_id,scheme,posting_number,decision,id FROM observed
  WHERE decision IN ('reserve','debit','cancel_review','mapping_review','status_review')
  ON CONFLICT(seller_client_id,scheme,posting_number,action) DO NOTHING
  RETURNING id
 )
 SELECT (SELECT count(*) FROM observed),(SELECT count(*) FROM proposed) INTO v_observed,v_events;
 RETURN jsonb_build_object('observations_added',v_observed,'events_added',v_events,'legacy_end',v_cutoff,'test_only',true);
END;
$$;
REVOKE ALL ON FUNCTION public.ozon_preview_journal_capture(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_preview_journal_capture(text) TO service_role;
CREATE FUNCTION public.ozon_preview_journal_status(p_seller text) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH boundary AS (SELECT max(date_to) AS cutoff FROM public.ozon_erp_reports),
 events AS (
  SELECT e.id,e.scheme,e.posting_number,e.action,e.created_at,b.products,b.source_status,b.order_at,
  CASE
   WHEN z.cutoff IS NULL THEN 'review'
   WHEN b.order_at IS NOT NULL AND (b.order_at AT TIME ZONE 'Europe/Moscow')::date<=z.cutoff THEN 'legacy'
   WHEN m.posting_number IS NULL THEN 'missing'
   WHEN latest.products IS DISTINCT FROM b.products THEN 'conflict'
   WHEN latest.decision IS DISTINCT FROM e.action THEN 'superseded'
   WHEN ROW(latest.source_status,latest.source_substatus,latest.order_at,latest.shipment_at,latest.products,latest.legacy_end)
    IS DISTINCT FROM ROW(coalesce(m.status,''),m.substatus,m.order_at,m.shipment_at,public.ozon_preview_canonical_products(m.products),z.cutoff) THEN 'stale'
   WHEN NOT EXISTS (SELECT 1 FROM public.ozon_order_sync_state s WHERE s.seller_client_id=e.seller_client_id AND s.scheme=e.scheme AND s.status='completed' AND s.refreshed_at BETWEEN now()-interval '1 hour' AND now()) THEN 'stale'
   WHEN e.action IN ('reserve','debit') THEN 'candidate'
   ELSE 'review' END AS state
  FROM public.ozon_stock_preview_events e
  JOIN public.ozon_stock_preview_observations b ON b.id=e.observation_id
  CROSS JOIN boundary z
  LEFT JOIN public.ozon_order_mirror m ON m.seller_client_id=e.seller_client_id AND m.scheme=e.scheme AND m.posting_number=e.posting_number
  LEFT JOIN LATERAL (SELECT * FROM public.ozon_stock_preview_observations x WHERE x.seller_client_id=e.seller_client_id AND x.scheme=e.scheme AND x.posting_number=e.posting_number ORDER BY x.id DESC LIMIT 1) latest ON true
  WHERE e.seller_client_id=p_seller
 ), counts AS (SELECT state,count(*) AS n FROM events GROUP BY state)
 SELECT jsonb_build_object('test_only',true,'legacy_end',(SELECT cutoff FROM boundary),
  'observation_count',(SELECT count(*) FROM public.ozon_stock_preview_observations WHERE seller_client_id=p_seller),
  'event_count',(SELECT count(*) FROM events),
  'counts',coalesce((SELECT jsonb_object_agg(state,n) FROM counts),'{}'::jsonb),
  'events',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id DESC) FROM (SELECT * FROM events ORDER BY id DESC LIMIT 200)t),'[]'::jsonb))
$$;
REVOKE ALL ON FUNCTION public.ozon_preview_journal_status(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_preview_journal_status(text) TO service_role;
