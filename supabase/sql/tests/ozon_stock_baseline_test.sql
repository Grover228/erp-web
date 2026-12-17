DO $$ BEGIN IF has_function_privilege('authenticated','public.ozon_register_opening_baseline(uuid)','EXECUTE') OR has_table_privilege('authenticated','public.ozon_stock_cutover_orders','SELECT') THEN RAISE EXCEPTION 'unsafe grants';END IF;END$$;
SET ROLE service_role;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.ozon_stock_worker_run('seller','preview',100);IF r->>'reason'<>'opening_baseline_missing' THEN RAISE EXCEPTION 'missing baseline %',r;END IF;
 r:=public.ozon_register_opening_baseline('00000000-0000-0000-0000-000000000100');IF r->>'observedOrders'<>'4' THEN RAISE EXCEPTION 'baseline %',r;END IF;
 r:=public.ozon_register_opening_baseline('00000000-0000-0000-0000-000000000100');IF r->>'alreadyRegistered'<>'true' THEN RAISE EXCEPTION 'duplicate baseline';END IF;
 r:=public.ozon_stock_worker_run('seller','preview',100);IF r#>>'{counts,candidate}'<>'1' OR r#>>'{counts,legacy_review}'<>'3' THEN RAISE EXCEPTION 'boundary %',r;END IF;
 r:=public.ozon_stock_worker_run('seller','live',100);IF r->>'reason'<>'posting_disabled' THEN RAISE EXCEPTION 'live gate %',r;END IF;
 BEGIN INSERT INTO public.ozon_erp_reports(date_to) VALUES(current_date);RAISE EXCEPTION 'unexpected legacy report';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'legacy_report_blocked_by_auto_stock' THEN RAISE;END IF;END;
 IF (SELECT count(*) FROM public.stock_movements)<>3 OR (SELECT count(*) FROM public.ozon_stock_posted_operations)<>0 THEN RAISE EXCEPTION 'stock changed';END IF;
END $$;
RESET ROLE;
-- Enable only in isolated test database: old identities and late-arriving historical orders remain blocked.
ALTER TABLE public.ozon_stock_posting_control DROP CONSTRAINT ozon_posting_disabled_139;
INSERT INTO public.ozon_stock_posting_control VALUES('seller',true,(current_date-1)::timestamp AT TIME ZONE 'UTC',current_date-2);
SET ROLE service_role;
DO $$ DECLARE r jsonb;BEGIN
 BEGIN PERFORM public.ozon_post_stock_operation('seller','FBS','p1');RAISE EXCEPTION 'old posting allowed';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'opening_order_review' THEN RAISE;END IF;END;
 r:=public.ozon_stock_worker_run('seller','live',100);
 IF r#>>'{counts,posted}'<>'1' THEN RAISE EXCEPTION 'new post %',r;END IF;
 r:=public.ozon_stock_worker_run('seller','live',100);
 IF r#>>'{counts,already_posted}'<>'1' OR (SELECT count(*) FROM public.ozon_stock_posted_operations)<>1 THEN RAISE EXCEPTION 'duplicate %',r;END IF;
END$$;
RESET ROLE;
INSERT INTO public.ozon_order_mirror SELECT 'seller','FBS','late-old','delivering',now()-interval '2 hours',now(),'[{"sku":"1","offer_id":"a","quantity":1}]';
SET ROLE service_role;
DO $$ BEGIN
 BEGIN PERFORM public.ozon_post_stock_operation('seller','FBS','late-old');RAISE EXCEPTION 'late old allowed';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'legacy_or_missing_order' THEN RAISE;END IF;END;
END$$;
RESET ROLE;
