-- Isolated PostgreSQL only. Both global hard-disabled gates remain.
SET ROLE service_role;
DO $$ DECLARE e jsonb;r jsonb;BEGIN
 e:=jsonb_build_object('complete',true,'warehouse',jsonb_build_object('id','123','isRfbs',false),'fetchedAt',now(),'stocks','[{"article":"a","sku":"1","free":5,"reserved":1,"present":6}]'::jsonb);
 r:=public.ozon_fbs_publish_preview('seller',e);
 IF public.ozon_run_stock_pilot('seller',(r->>'runId')::uuid)->>'state'<>'not_armed' THEN RAISE EXCEPTION 'unarmed pilot';END IF;
END$$;
RESET ROLE;
INSERT INTO public.ozon_stock_pilots(seller_client_id,baseline_id,expires_at) SELECT seller_client_id,id,now()+interval '1 day' FROM public.ozon_stock_cutover_baselines;

-- Previous handoff recorded in the exact opening baseline must not block the next order.
WITH b AS (SELECT * FROM public.ozon_stock_cutover_baselines WHERE seller_client_id='seller')
INSERT INTO public.ozon_order_mirror(seller_client_id,scheme,posting_number,status,order_at,first_seen_at,products,last_seen_at)
SELECT 'seller','FBS','old-at-carrier','delivering',b.legacy_end::timestamptz-interval '1 day',b.legacy_end::timestamptz-interval '1 day',
 '[{"sku":"1","offer_id":"a","quantity":1}]'::jsonb,s.refreshed_at
FROM b JOIN public.ozon_order_sync_state s ON s.seller_client_id=b.seller_client_id AND s.scheme='FBS';
INSERT INTO public.ozon_stock_cutover_orders(baseline_id,scheme,posting_number,observed_status,order_at,first_seen_at,products)
SELECT b.id,o.scheme,o.posting_number,o.status,o.order_at,o.first_seen_at,o.products
FROM public.ozon_stock_cutover_baselines b JOIN public.ozon_order_mirror o ON o.seller_client_id=b.seller_client_id
WHERE o.posting_number='old-at-carrier';
-- Boundary exception is narrow: a different unresolved order, with no opening proof, still blocks.
INSERT INTO public.ozon_order_mirror(seller_client_id,scheme,posting_number,status,order_at,first_seen_at,products,last_seen_at)
SELECT seller_client_id,scheme,'unproven-at-carrier',status,order_at,first_seen_at,products,last_seen_at
FROM public.ozon_order_mirror WHERE posting_number='old-at-carrier';
UPDATE public.ozon_stock_pilots p SET state='selected',posting_number=o.posting_number,products=public.ozon_preview_canonical_products(o.products)
FROM public.ozon_order_mirror o WHERE p.seller_client_id=o.seller_client_id AND o.posting_number='new-after';
SET ROLE service_role;
DO $$ DECLARE r jsonb;
BEGIN
 r:=public.ozon_fbs_publish_preview('seller',jsonb_build_object('complete',true,'warehouse',jsonb_build_object('id','123','isRfbs',false),'fetchedAt',now(),'stocks','[{"article":"a","sku":"1","free":5,"reserved":1,"present":6}]'::jsonb));
 BEGIN
  PERFORM public.ozon_post_pilot_operation('seller','FBS','new-after',(r->>'runId')::uuid);
  RAISE EXCEPTION 'unproven old order was ignored';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'pilot_other_open_order' THEN RAISE; END IF; END;
END$$;
RESET ROLE;
DELETE FROM public.ozon_order_mirror WHERE posting_number='unproven-at-carrier';
-- An unknown nonzero Ozon reserve is still a discrepancy, even with matching available stock.
SET ROLE service_role;
DO $$ DECLARE r jsonb;
BEGIN
 r:=public.ozon_fbs_publish_preview('seller',jsonb_build_object('complete',true,'warehouse',jsonb_build_object('id','123','isRfbs',false),'fetchedAt',now(),'stocks','[{"article":"a","sku":"1","free":5,"reserved":2,"present":7}]'::jsonb));
 BEGIN
  PERFORM public.ozon_post_pilot_operation('seller','FBS','new-after',(r->>'runId')::uuid);
  RAISE EXCEPTION 'unexplained Ozon reserve';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'pilot_remote_balance_mismatch' THEN RAISE; END IF; END;
END$$;
RESET ROLE;

-- Reproduce the Mitsubishi case: exact active posting, matched availability, zero aggregate Ozon reserve.
UPDATE public.ozon_order_mirror SET status='awaiting_deliver',substatus='posting_transferring_to_delivery' WHERE posting_number='new-after';
SET ROLE service_role;
DO $$ DECLARE e jsonb;r jsonb;BEGIN
 e:=jsonb_build_object('complete',true,'warehouse',jsonb_build_object('id','123','isRfbs',false),'fetchedAt',now(),'stocks','[{"article":"a","sku":"1","free":5,"reserved":0,"present":5}]'::jsonb);
 r:=public.ozon_fbs_publish_preview('seller',e);
 r:=public.ozon_run_stock_pilot('seller',(r->>'runId')::uuid);
 IF r->>'state'<>'reserved' OR NOT EXISTS(
   SELECT 1 FROM public.ozon_stock_pilot_checks WHERE action='reserve'
     AND balances->0 @> '{"beforeHand":6,"afterHand":6,"beforeFree":6,"afterFree":5,"afterReserved":1,"ozonReserved":0}'::jsonb
 ) OR (SELECT count(*) FROM public.ozon_stock_pilot_checks)<>1 OR (SELECT count(*) FROM public.stock_movements)<>3 THEN RAISE EXCEPTION 'reserve failed %',r;END IF;
END$$;
RESET ROLE;
UPDATE public.ozon_order_mirror SET status='delivering' WHERE posting_number='new-after';
SET ROLE service_role;
DO $$ DECLARE e jsonb;r jsonb;BEGIN
 e:=jsonb_build_object('complete',true,'warehouse',jsonb_build_object('id','123','isRfbs',false),'fetchedAt',now(),'stocks','[{"article":"a","sku":"1","free":5,"reserved":0,"present":5}]'::jsonb);
 r:=public.ozon_fbs_publish_preview('seller',e);
 r:=public.ozon_run_stock_pilot('seller',(r->>'runId')::uuid);
 IF r->>'state'<>'completed' OR (SELECT count(*) FROM public.ozon_stock_pilot_checks)<>2 OR (SELECT count(*) FROM public.stock_movements)<>4 OR (SELECT count(*) FROM public.stock_reservations WHERE status='active')<>0 THEN RAISE EXCEPTION 'debit failed %',r;END IF;
 IF public.ozon_run_stock_pilot('seller',gen_random_uuid())->>'state'<>'completed' OR (SELECT count(*) FROM public.ozon_stock_posted_operations)<>2 THEN RAISE EXCEPTION 'pilot repeats';END IF;
 BEGIN PERFORM public.ozon_post_stock_operation('seller','FBS','new-after');RAISE EXCEPTION 'global gate bypassed';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'posting_disabled' THEN RAISE;END IF;END;
END$$;
RESET ROLE;
DO $$ BEGIN IF has_function_privilege('authenticated','public.ozon_run_stock_pilot(text,uuid)','EXECUTE') OR has_table_privilege('service_role','public.ozon_stock_pilots','INSERT') OR has_column_privilege('service_role','public.ozon_stock_pilots','expires_at','UPDATE') THEN RAISE EXCEPTION 'unsafe grants';END IF;END$$;

-- Independent scenario on the fixture: reserve, cancel, replay. Do not mutate
-- shipped fixture assertions or add a stock movement for the cancellation.
BEGIN;
INSERT INTO public.ozon_order_mirror(seller_client_id,scheme,posting_number,status,order_at,first_seen_at,products,last_seen_at)
SELECT seller_client_id,scheme,'new-cancel-after','awaiting_packaging',order_at,first_seen_at,products,last_seen_at
FROM public.ozon_order_mirror WHERE posting_number='new-after';
UPDATE public.ozon_order_mirror SET status='delivered' WHERE posting_number='new-after';
UPDATE public.ozon_stock_pilots p SET state='selected',posting_number=o.posting_number,products=public.ozon_preview_canonical_products(o.products),last_result=NULL
FROM public.ozon_order_mirror o WHERE p.seller_client_id=o.seller_client_id AND o.posting_number='new-cancel-after';
SET ROLE service_role;
DO $$ DECLARE r jsonb;
BEGIN
 r:=public.ozon_fbs_publish_preview('seller',jsonb_build_object('complete',true,'warehouse',jsonb_build_object('id','123','isRfbs',false),'fetchedAt',now(),'stocks','[{"article":"a","sku":"1","free":4,"reserved":1,"present":5}]'::jsonb));
 r:=public.ozon_run_stock_pilot('seller',(r->>'runId')::uuid);
 IF r->>'state'<>'reserved' OR (SELECT count(*) FROM public.stock_reservations WHERE status='active')<>1
    OR (SELECT count(*) FROM public.stock_movements)<>4 THEN RAISE EXCEPTION 'cancel scenario reserve failed %',r; END IF;
END$$;
RESET ROLE;
UPDATE public.ozon_order_mirror SET status='cancelled' WHERE posting_number='new-cancel-after';
SET ROLE service_role;
DO $$ DECLARE r jsonb; b jsonb;
BEGIN
 r:=public.ozon_fbs_publish_preview('seller',jsonb_build_object('complete',true,'warehouse',jsonb_build_object('id','123','isRfbs',false),'fetchedAt',now(),'stocks','[{"article":"a","sku":"1","free":5,"reserved":0,"present":5}]'::jsonb));
 r:=public.ozon_run_stock_pilot('seller',(r->>'runId')::uuid);
 SELECT c.balances->0 INTO b
 FROM public.ozon_stock_pilot_checks c JOIN public.ozon_stock_posted_operations o ON o.id=c.operation_id
 WHERE o.posting_number='new-cancel-after' AND c.action='release';
 IF r->>'state'<>'completed' OR r->'operation'->>'action' IS DISTINCT FROM 'release'
    OR (SELECT count(*) FROM public.ozon_stock_posted_operations WHERE posting_number='new-cancel-after' AND action='release')<>1
    OR EXISTS(SELECT 1 FROM public.stock_reservations WHERE status='active')
    OR (SELECT count(*) FROM public.stock_movements)<>4
    OR b->>'beforeHand' IS DISTINCT FROM '5' OR b->>'afterHand' IS DISTINCT FROM '5'
    OR b->>'beforeFree' IS DISTINCT FROM '4' OR b->>'afterFree' IS DISTINCT FROM '5'
    OR b->>'beforeReserved' IS DISTINCT FROM '1' OR b->>'afterReserved' IS DISTINCT FROM '0'
 THEN RAISE EXCEPTION 'cancellation did not release without deduction: %, %',r,b; END IF;
 IF public.ozon_run_stock_pilot('seller',gen_random_uuid())->>'state'<>'completed'
    OR (SELECT count(*) FROM public.ozon_stock_posted_operations WHERE posting_number='new-cancel-after')<>2
    OR (SELECT count(*) FROM public.stock_movements)<>4 THEN RAISE EXCEPTION 'cancellation replay produced another action'; END IF;
END$$;
RESET ROLE;
ROLLBACK;
