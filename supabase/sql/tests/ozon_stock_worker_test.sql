-- Fresh isolated database with 139 gate still enabled.
DO $$ BEGIN
 IF has_function_privilege('authenticated','public.ozon_stock_worker_run(text,text,integer)','EXECUTE') OR has_table_privilege('authenticated','public.ozon_stock_worker_results','SELECT') THEN RAISE EXCEPTION 'unsafe worker grants';END IF;
END $$;
SET ROLE service_role;
DO $$ DECLARE r jsonb;s jsonb;BEGIN
 r:=public.ozon_stock_worker_run('seller','preview',50);
 IF r->>'status'<>'completed' OR r#>>'{counts,candidate}'<>'2' OR r#>>'{counts,legacy_review}'<>'1' OR r#>>'{counts,review}'<>'1' THEN RAISE EXCEPTION 'preview %',r;END IF;
 IF (SELECT count(*) FROM public.ozon_stock_posted_operations)<>0 OR (SELECT count(*) FROM public.stock_movements)<>2 OR (SELECT count(*) FROM public.stock_reservations)<>0 THEN RAISE EXCEPTION 'preview mutated stock';END IF;
 r:=public.ozon_stock_worker_run('seller','live',50);
 IF r->>'reason'<>'posting_disabled' THEN RAISE EXCEPTION 'live gate %',r;END IF;
 s:=public.ozon_stock_worker_status('other');
 IF s->'latest'<>'null'::jsonb THEN RAISE EXCEPTION 'seller isolation';END IF;
 r:=public.ozon_stock_worker_run('seller','preview',1);
 IF r->>'status'<>'partial' OR r->>'processed'<>'1' THEN RAISE EXCEPTION 'bounded selection %',r;END IF;
END $$;
RESET ROLE;
-- Enable only inside isolated test DB; never in production.
ALTER TABLE public.ozon_stock_posting_control DROP CONSTRAINT ozon_posting_disabled_139;
INSERT INTO public.ozon_stock_posting_control VALUES('seller',true,(current_date-1)::timestamp AT TIME ZONE 'UTC',current_date-2);
SET ROLE service_role;
DO $$ DECLARE r jsonb;BEGIN
 r:=public.ozon_stock_worker_run('seller','live',50);
 IF r#>>'{counts,posted}'<>'1' OR r#>>'{counts,error}'<>'1' THEN RAISE EXCEPTION 'isolated live worker %',r;END IF;
 IF (SELECT count(*) FROM public.stock_reservations WHERE status='active')<>1 OR (SELECT count(*) FROM public.ozon_stock_posted_operations)<>1 THEN RAISE EXCEPTION 'live posting count';END IF;
 r:=public.ozon_stock_worker_run('seller','live',50);
 IF r#>>'{counts,already_posted}'<>'1' OR (SELECT count(*) FROM public.ozon_stock_posted_operations)<>1 THEN RAISE EXCEPTION 'duplicate live worker %',r;END IF;
END $$;
RESET ROLE;
UPDATE public.ozon_order_mirror SET status='delivering' WHERE posting_number='p1';
SET ROLE service_role;
DO $$ DECLARE r jsonb;BEGIN
 r:=public.ozon_stock_worker_run('seller','live',50);
 IF r#>>'{counts,posted}'<>'1' OR (SELECT count(*) FROM public.stock_reservations WHERE status='active')<>0 OR (SELECT count(*) FROM public.stock_movements)<>3 THEN RAISE EXCEPTION 'debit after reserve %',r;END IF;
END $$;
RESET ROLE;
UPDATE public.ozon_order_sync_state SET refreshed_at=now()-interval '2 hours';
SET ROLE service_role;
DO $$ DECLARE r jsonb;BEGIN
 r:=public.ozon_stock_worker_run('seller','preview',50);
 IF r->>'reason'<>'sync_not_fresh' THEN RAISE EXCEPTION 'stale gate %',r;END IF;
END $$;
RESET ROLE;
