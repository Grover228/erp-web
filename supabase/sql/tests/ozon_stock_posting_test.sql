DO $$ BEGIN
 IF has_function_privilege('authenticated','public.ozon_post_stock_operation(text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'unsafe grant'; END IF;
 BEGIN PERFORM public.ozon_post_stock_operation('seller','FBS','p1'); RAISE EXCEPTION 'unexpected post'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'posting_disabled' THEN RAISE; END IF; END;
END $$;
-- The production migration deliberately disallows enablement. ONLY this isolated test drops the gate.
ALTER TABLE public.ozon_stock_posting_control DROP CONSTRAINT ozon_posting_disabled_139;
INSERT INTO public.ozon_stock_posting_control VALUES('seller',true,(current_date-1)::timestamp AT TIME ZONE 'UTC',current_date-2);
SET ROLE service_role;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.ozon_post_stock_operation('seller','FBS','p1'); IF r->>'action'<>'reserve' OR r->>'result'<>'posted' THEN RAISE EXCEPTION 'reserve %',r; END IF;
 r:=public.ozon_post_stock_operation('seller','FBS','p1'); IF r->>'result'<>'already_posted' THEN RAISE EXCEPTION 'duplicate %',r; END IF;
 IF (SELECT count(*) FROM public.stock_reservations)<>1 OR (SELECT sum(quantity_available) FROM public.stock_available_by_warehouse WHERE warehouse_id='00000000-0000-0000-0000-000000000002')<>3 THEN RAISE EXCEPTION 'reserve balance'; END IF;
 BEGIN PERFORM public.ozon_post_stock_operation('seller','FBS','p2');RAISE EXCEPTION 'unexpected shortage post';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'insufficient_channel_stock' THEN RAISE;END IF;END;
 r:=public.ozon_post_stock_operation('seller','FBS','p3');IF r->>'result'<>'review' THEN RAISE EXCEPTION 'cancel %',r;END IF;
END $$;
RESET ROLE;
UPDATE public.ozon_order_mirror SET status='delivering' WHERE posting_number='p1';
SET ROLE service_role;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.ozon_post_stock_operation('seller','FBS','p1');IF r->>'action'<>'debit' THEN RAISE EXCEPTION 'debit %',r;END IF;
 r:=public.ozon_post_stock_operation('seller','FBS','p1');IF r->>'result'<>'already_posted' THEN RAISE EXCEPTION 'duplicate debit %',r;END IF;
 IF (SELECT count(*) FROM public.stock_movements)<>3 OR (SELECT count(*) FROM public.stock_reservations WHERE status='active')<>0 OR (SELECT sum(quantity_available) FROM public.stock_available_by_warehouse WHERE warehouse_id='00000000-0000-0000-0000-000000000002')<>3 OR (SELECT sum(quantity_available) FROM public.stock_available_by_warehouse WHERE warehouse_id='00000000-0000-0000-0000-000000000001')<>100 THEN RAISE EXCEPTION 'stock mismatch';END IF;
END $$;
RESET ROLE;
UPDATE public.ozon_order_mirror SET products='[{"sku":"1","offer_id":"a","quantity":3}]' WHERE posting_number='p1';
SET ROLE service_role;
DO $$ BEGIN
 BEGIN PERFORM public.ozon_post_stock_operation('seller','FBS','p1');RAISE EXCEPTION 'unexpected changed payload post';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'posted_payload_changed' THEN RAISE;END IF;END;
END $$;
RESET ROLE;
INSERT INTO public.ozon_erp_reports VALUES(current_date-1);
SET ROLE service_role;
DO $$ BEGIN
 BEGIN PERFORM public.ozon_post_stock_operation('seller','FBS','p1');RAISE EXCEPTION 'unexpected overlapping report';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'legacy_boundary_changed' THEN RAISE;END IF;END;
END $$;
RESET ROLE;
DO $$ BEGIN IF (SELECT count(*) FROM public.ozon_stock_posted_operations)<>2 THEN RAISE EXCEPTION 'unexpected operation count'; END IF;END $$;
