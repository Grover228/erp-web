-- ERP 144: worker with auditable dry runs. Hard posting gate from 139 remains.
-- No scheduled live dispatch in this release. No migration of historical data.
CREATE TABLE public.ozon_stock_worker_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 seller_client_id text NOT NULL,
 mode text NOT NULL CHECK(mode IN ('preview','live')),
 started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finished_at timestamptz,
 status text NOT NULL CHECK(status IN ('running','completed','blocked','partial')),
 summary jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX ozon_stock_worker_runs_recent ON public.ozon_stock_worker_runs(seller_client_id,started_at DESC);
CREATE TABLE public.ozon_stock_worker_results (
 run_id uuid NOT NULL REFERENCES public.ozon_stock_worker_runs(id),
 scheme text NOT NULL CHECK(scheme IN ('FBS','FBO')),
 posting_number text NOT NULL,
 source_status text,
 action text,
 result text NOT NULL CHECK(result IN ('candidate','review','legacy_review','already_posted','posted','blocked','error')),
 detail text NOT NULL,
 operation_id uuid REFERENCES public.ozon_stock_posted_operations(id),
 PRIMARY KEY(run_id,scheme,posting_number)
);
ALTER TABLE public.ozon_stock_worker_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ozon_stock_worker_results ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ozon_stock_worker_runs,public.ozon_stock_worker_results FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.ozon_stock_worker_runs TO service_role;
GRANT SELECT,INSERT ON public.ozon_stock_worker_results TO service_role;

CREATE FUNCTION public.ozon_stock_worker_run(p_seller text,p_mode text DEFAULT 'preview',p_limit integer DEFAULT 50) RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 v_run uuid; v_control public.ozon_stock_posting_control%ROWTYPE;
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
 v_boundary:=coalesce(v_control.cutover_at,(v_legacy+1)::timestamp AT TIME ZONE 'UTC');
 -- A preview is independent of the real activation gate; it never calls the posting RPC.
 IF v_boundary IS NULL THEN v_gate:='legacy_boundary_missing';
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
    (o.order_at IS NULL OR o.first_seen_at IS NULL OR o.order_at<v_boundary OR o.first_seen_at<v_boundary) AS crosses
   FROM public.ozon_order_mirror o WHERE o.seller_client_id=p_seller AND
    (o.order_at IS NULL OR o.first_seen_at IS NULL OR o.order_at>=v_boundary OR o.status IS NULL OR o.status NOT IN ('delivered','cancelled'))
  )
  SELECT c.*,p.id AS existing_id,p.products AS existing_products
  FROM classified c LEFT JOIN public.ozon_stock_posted_operations p ON p.seller_client_id=c.seller_client_id AND p.scheme=c.scheme AND p.posting_number=c.posting_number AND p.action=c.wanted
  -- Live pending candidates first; already posted and review rows cannot starve new postings.
  ORDER BY CASE WHEN NOT c.crosses AND c.wanted IS NOT NULL AND p.id IS NULL THEN 0 WHEN c.crosses THEN 2 WHEN p.id IS NULL THEN 1 ELSE 3 END,
   c.order_at NULLS LAST,c.scheme,c.posting_number LIMIT p_limit
 LOOP
  v_seen:=v_seen+1;v_action:=v_row.wanted;v_op:=NULL;v_detail:='';v_result:='review';
  IF v_row.crosses THEN v_result:='legacy_review';v_detail:='crossing_order_requires_baseline';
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

CREATE FUNCTION public.ozon_stock_worker_status(p_seller text) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH latest AS (
  SELECT * FROM public.ozon_stock_worker_runs WHERE seller_client_id=p_seller ORDER BY started_at DESC,id DESC LIMIT 1
 )
 SELECT jsonb_build_object('testOnly',true,'enabled',coalesce((SELECT enabled FROM public.ozon_stock_posting_control WHERE seller_client_id=p_seller),false),
 'latest',(SELECT to_jsonb(l)-'seller_client_id' FROM latest l),
 'rows',coalesce((SELECT jsonb_agg(to_jsonb(r)-'run_id' ORDER BY r.scheme,r.posting_number) FROM public.ozon_stock_worker_results r JOIN latest l ON l.id=r.run_id),'[]'::jsonb),
 'recent',coalesce((SELECT jsonb_agg(to_jsonb(t)-'seller_client_id' ORDER BY t.started_at DESC) FROM (SELECT * FROM public.ozon_stock_worker_runs WHERE seller_client_id=p_seller ORDER BY started_at DESC LIMIT 10)t),'[]'::jsonb))
$$;
REVOKE ALL ON FUNCTION public.ozon_stock_worker_status(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_stock_worker_status(text) TO service_role;
