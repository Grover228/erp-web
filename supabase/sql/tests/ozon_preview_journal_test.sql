-- Run only after fixture and migration on a clean CI database.
DO $$ BEGIN
 IF has_function_privilege('anon','public.ozon_preview_journal_capture(text)','EXECUTE') OR has_function_privilege('authenticated','public.ozon_preview_journal_status(text)','EXECUTE') OR has_table_privilege('authenticated','public.ozon_stock_preview_events','SELECT') OR has_table_privilege('service_role','public.ozon_stock_preview_events','UPDATE') THEN RAISE EXCEPTION 'unsafe grants'; END IF;
END $$;
SET ROLE service_role;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.ozon_preview_journal_capture('seller');
 IF r->>'observations_added'<>'4' OR r->>'events_added'<>'2' THEN RAISE EXCEPTION 'initial capture %',r; END IF;
 r:=public.ozon_preview_journal_capture('seller');
 IF r->>'observations_added'<>'0' OR r->>'events_added'<>'0' THEN RAISE EXCEPTION 'duplicate capture %',r; END IF;
 r:=public.ozon_preview_journal_status('other');
 IF r->>'event_count'<>'0' THEN RAISE EXCEPTION 'seller isolation'; END IF;
END $$;
RESET ROLE;
UPDATE public.ozon_order_mirror SET products='[{"sku":"2","offer_id":"b","quantity":1},{"sku":"1","offer_id":"a","quantity":2}]' WHERE seller_client_id='seller' AND posting_number='p1';
SET ROLE service_role;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.ozon_preview_journal_capture('seller');
 IF r->>'observations_added'<>'0' THEN RAISE EXCEPTION 'reorder dedup %',r; END IF;
END $$;
RESET ROLE;
UPDATE public.ozon_order_mirror SET status='delivered' WHERE seller_client_id='seller' AND posting_number IN ('p1','p2');
SET ROLE service_role;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.ozon_preview_journal_capture('seller');
 IF r->>'events_added'<>'2' THEN RAISE EXCEPTION 'debit proposals %',r; END IF;
 r:=public.ozon_preview_journal_status('seller');
 IF r#>>'{counts,candidate}'<>'2' OR r#>>'{counts,superseded}'<>'1' THEN RAISE EXCEPTION 'state %',r; END IF;
END $$;
RESET ROLE;
UPDATE public.ozon_order_mirror SET status='cancelled' WHERE seller_client_id='seller' AND posting_number='p1';
UPDATE public.ozon_order_mirror SET products='[{"sku":"1","offer_id":"a","quantity":4}]' WHERE seller_client_id='seller' AND posting_number='p2';
SET ROLE service_role;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.ozon_preview_journal_capture('seller');
 IF r->>'events_added'<>'1' THEN RAISE EXCEPTION 'cancel proposal %',r; END IF;
 r:=public.ozon_preview_journal_status('seller');
 IF r#>>'{counts,conflict}'<>'1' OR r#>>'{counts,review}'<>'2' THEN RAISE EXCEPTION 'conflict or cancellation %',r; END IF;
END $$;
RESET ROLE;
INSERT INTO public.ozon_erp_reports VALUES('2026-12-03');
SET ROLE service_role;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.ozon_preview_journal_status('seller');
 IF r#>>'{counts,legacy}'<>'5' THEN RAISE EXCEPTION 'legacy protection %',r; END IF;
 r:=public.ozon_preview_journal_capture('seller');
 IF r->>'events_added'<>'0' THEN RAISE EXCEPTION 'legacy insertion %',r; END IF;
END $$;
RESET ROLE;
UPDATE public.ozon_order_sync_state SET refreshed_at=now()-interval '2 hours' WHERE seller_client_id='seller';
SET ROLE service_role;
DO $$ BEGIN
 BEGIN PERFORM public.ozon_preview_journal_capture('seller'); RAISE EXCEPTION 'unexpected capture';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'sync_not_fresh' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DO $$ BEGIN IF (SELECT count(*) FROM public.stock_movements)<>1 THEN RAISE EXCEPTION 'inventory modified'; END IF; END $$;
