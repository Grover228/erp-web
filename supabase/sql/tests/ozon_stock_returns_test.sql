-- Isolated PostgreSQL only. Baseline registration before enabling simulated live mode.
SET ROLE service_role;
DO $$ DECLARE r jsonb;BEGIN
 r:=public.ozon_register_opening_baseline('00000000-0000-0000-0000-000000000100');
 BEGIN PERFORM public.ozon_credit_confirmed_return('seller','{}','00000000-0000-0000-0000-000000000099');RAISE EXCEPTION 'disabled return allowed';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'posting_disabled' THEN RAISE;END IF;END;
END$$;
RESET ROLE;
ALTER TABLE public.ozon_stock_posting_control DROP CONSTRAINT ozon_posting_disabled_139;
INSERT INTO public.ozon_stock_posting_control VALUES('seller',true,(current_date-1)::timestamp AT TIME ZONE 'UTC',current_date-2);
SET ROLE service_role;
DO $$ DECLARE r jsonb;BEGIN
 r:=public.ozon_post_stock_operation('seller','FBS','new-after');IF r->>'action'<>'reserve' THEN RAISE EXCEPTION 'reserve %',r;END IF;
END$$;
RESET ROLE;
UPDATE public.ozon_order_mirror SET status='cancelled' WHERE posting_number='new-after';
SET ROLE service_role;
DO $$ DECLARE r jsonb;BEGIN
 r:=public.ozon_stock_worker_run('seller','live',100);
 IF r#>>'{counts,posted}'<>'1' OR (SELECT count(*) FROM public.stock_reservations WHERE status='active')<>0 OR (SELECT count(*) FROM public.stock_movements)<>3 THEN RAISE EXCEPTION 'release %',r;END IF;
 r:=public.ozon_post_stock_operation('seller','FBS','new-after');IF r->>'result'<>'already_posted' OR r->>'action'<>'release' THEN RAISE EXCEPTION 'duplicate release %',r;END IF;
END$$;
RESET ROLE;
UPDATE public.ozon_order_mirror SET status='delivering' WHERE posting_number='new-after';
INSERT INTO public.ozon_order_mirror SELECT 'seller','FBS','new-debit','delivering',now()-interval '5 minutes',now()-interval '5 minutes','[{"sku":"1","offer_id":"a","quantity":2}]';
SET ROLE service_role;
DO $$ DECLARE r jsonb;e jsonb;BEGIN
 BEGIN PERFORM public.ozon_post_stock_operation('seller','FBS','new-after');RAISE EXCEPTION 'released order debited';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'cancelled_reserve_already_released' THEN RAISE;END IF;END;
 r:=public.ozon_post_stock_operation('seller','FBS','new-debit');IF r->>'action'<>'debit' THEN RAISE EXCEPTION 'debit %',r;END IF;
 e:=jsonb_build_object('id','11','scheme','FBS','posting','new-debit','sku','1','article','a','quantity',1,'status','received','changedAt',now()-interval '1 minute','fetchedAt',now(),'confirmedUsable',true,'destination','PRIMARY');
 BEGIN PERFORM public.ozon_credit_confirmed_return('seller',e||'{"confirmedUsable":false}','00000000-0000-0000-0000-000000000099');RAISE EXCEPTION 'unconfirmed receipt';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'physical_confirmation_required' THEN RAISE;END IF;END;
 r:=public.ozon_credit_confirmed_return('seller',e,'00000000-0000-0000-0000-000000000099');IF r->>'result'<>'posted' THEN RAISE EXCEPTION 'receipt %',r;END IF;
 r:=public.ozon_credit_confirmed_return('seller',e,'00000000-0000-0000-0000-000000000099');IF r->>'result'<>'already_posted' THEN RAISE EXCEPTION 'duplicate receipt %',r;END IF;
 BEGIN PERFORM public.ozon_credit_confirmed_return('seller',e||'{"id":"12","quantity":2}','00000000-0000-0000-0000-000000000099');RAISE EXCEPTION 'overcredit';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'return_exceeds_debit' THEN RAISE;END IF;END;
 BEGIN PERFORM public.ozon_credit_confirmed_return('seller',e||'{"id":"13","posting":"p1"}','00000000-0000-0000-0000-000000000099');RAISE EXCEPTION 'legacy receipt';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'return_without_new_debit' THEN RAISE;END IF;END;
 IF (SELECT count(*) FROM public.stock_movements)<>5 OR (SELECT count(*) FROM public.ozon_stock_return_receipts)<>1 OR (SELECT sum(quantity) FROM public.stock_movements WHERE warehouse_id='00000000-0000-0000-0000-000000000001')<>101 THEN RAISE EXCEPTION 'wrong stock';END IF;
END$$;
RESET ROLE;
DO $$ BEGIN IF has_function_privilege('authenticated','public.ozon_credit_confirmed_return(text,jsonb,uuid)','EXECUTE') OR has_table_privilege('authenticated','public.ozon_stock_return_receipts','INSERT') THEN RAISE EXCEPTION 'unsafe grants';END IF;END$$;
