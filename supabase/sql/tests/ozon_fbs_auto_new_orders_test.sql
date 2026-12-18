-- Runs after the isolated one-order pilot fixture. Stock is 5 after the prior debit.
BEGIN;
DO $$BEGIN
 IF public.ozon_run_new_fbs_auto('seller')->>'status' IS DISTINCT FROM 'disabled' THEN RAISE EXCEPTION 'opened without approval';END IF;
 IF has_function_privilege('authenticated','public.ozon_run_new_fbs_auto(text)','EXECUTE')
 OR has_table_privilege('service_role','public.ozon_fbs_auto_control','UPDATE') THEN RAISE EXCEPTION 'unsafe control grants';END IF;
END$$;
INSERT INTO public.ozon_fbs_auto_control(seller_client_id,baseline_id,enabled,cutover_at,legacy_end)
SELECT seller_client_id,id,true,now()-interval '3 minutes',legacy_end FROM public.ozon_stock_cutover_baselines WHERE seller_client_id='seller';
UPDATE public.ozon_order_mirror SET order_at=now()-interval '1 hour',first_seen_at=now()-interval '1 hour' WHERE posting_number='new-after';
INSERT INTO public.ozon_order_mirror(seller_client_id,scheme,posting_number,status,order_at,first_seen_at,products,last_seen_at)
SELECT 'seller','FBS',name,'awaiting_deliver',now()-interval '2 minutes',now()-interval '1 minute','[{"sku":"1","offer_id":"a","quantity":1}]'::jsonb,s.refreshed_at
FROM public.ozon_order_sync_state s CROSS JOIN unnest(ARRAY['parallel-a','parallel-b']) name WHERE s.seller_client_id='seller' AND s.scheme='FBS';
INSERT INTO public.ozon_order_mirror(seller_client_id,scheme,posting_number,status,order_at,first_seen_at,products,last_seen_at)
SELECT 'seller','FBO','untouched-fbo','delivered',now()-interval '2 minutes',now()-interval '1 minute','[{"sku":"1","offer_id":"a","quantity":1}]'::jsonb,now();
SET ROLE service_role;
DO $$DECLARE r jsonb;BEGIN
 r:=public.ozon_run_new_fbs_auto('seller');
 IF r->>'status' IS DISTINCT FROM 'completed' OR r->>'processed' IS DISTINCT FROM '2'
 OR (SELECT count(*) FROM public.ozon_stock_posted_operations WHERE posting_number IN ('parallel-a','parallel-b') AND action='reserve')<>2
 OR (SELECT count(*) FROM public.stock_movements)<>4
 OR (SELECT count(*) FROM public.stock_reservations WHERE status='active')<>2
 THEN RAISE EXCEPTION 'parallel reserve failed: %',r;END IF;
END$$;
RESET ROLE;
UPDATE public.ozon_order_mirror SET status=CASE WHEN posting_number='parallel-a' THEN 'delivering' ELSE 'cancelled' END
WHERE posting_number IN ('parallel-a','parallel-b');
SET ROLE service_role;
DO $$DECLARE r jsonb;BEGIN
 r:=public.ozon_run_new_fbs_auto('seller');
 IF r->>'status' IS DISTINCT FROM 'completed' OR r->>'processed' IS DISTINCT FROM '2'
 OR (SELECT count(*) FROM public.ozon_stock_posted_operations WHERE posting_number='parallel-a' AND action='debit')<>1
 OR (SELECT count(*) FROM public.ozon_stock_posted_operations WHERE posting_number='parallel-b' AND action='release')<>1
 OR EXISTS(SELECT 1 FROM public.ozon_stock_posted_operations WHERE posting_number='untouched-fbo')
 OR (SELECT count(*) FROM public.stock_movements)<>5
 OR EXISTS(SELECT 1 FROM public.stock_reservations WHERE status='active')
 THEN RAISE EXCEPTION 'handoff/cancellation failed: %',r;END IF;
 IF public.ozon_run_new_fbs_auto('seller')->>'processed' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'replayed';END IF;
END$$;
RESET ROLE;
INSERT INTO public.ozon_order_mirror(seller_client_id,scheme,posting_number,status,order_at,first_seen_at,products,last_seen_at)
SELECT 'seller','FBS','missing-reserve','delivering',now()-interval '2 minutes',now()-interval '1 minute','[{"sku":"1","offer_id":"a","quantity":1}]'::jsonb,s.refreshed_at
FROM public.ozon_order_sync_state s WHERE s.seller_client_id='seller' AND s.scheme='FBS';
SET ROLE service_role;
DO $$DECLARE r jsonb;BEGIN
 r:=public.ozon_run_new_fbs_auto('seller');
 IF r->>'status' IS DISTINCT FROM 'partial' OR r->>'errors' IS DISTINCT FROM '1'
 OR NOT EXISTS(SELECT 1 FROM public.ozon_stock_worker_results WHERE run_id=(r->>'runId')::uuid AND posting_number='missing-reserve' AND detail='reserve_missing')
 OR (SELECT count(*) FROM public.stock_movements)<>5 THEN RAISE EXCEPTION 'warehouse mutated on exception: %',r;END IF;
END$$;
RESET ROLE;
ROLLBACK;
