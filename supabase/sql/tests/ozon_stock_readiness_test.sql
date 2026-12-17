SET ROLE service_role;
DO $$ DECLARE r jsonb;e jsonb; BEGIN
 r:=public.ozon_stock_activation_readiness('seller');
 IF r->>'canActivate'<>'false' OR r->>'preflightOk'<>'false' OR r->>'stockEnabled'<>'false' THEN RAISE EXCEPTION 'unsafe readiness %',r;END IF;
 e:=jsonb_build_object('complete',true,'warehouse',jsonb_build_object('id','123','isRfbs',false),'fetchedAt',now(),'stocks','[{"article":"a","sku":"1","free":6,"reserved":0,"present":6}]'::jsonb);
 PERFORM public.ozon_fbs_publish_preview('seller',e);
 PERFORM public.ozon_stock_worker_run('seller','preview',100);
 r:=public.ozon_stock_activation_readiness('seller');
 IF r->>'preflightOk'<>'true' OR r->>'canActivate'<>'false' THEN RAISE EXCEPTION 'preflight %',r;END IF;
END$$;
RESET ROLE;
UPDATE public.ozon_order_mirror SET last_seen_at=now()-interval '2 hours' WHERE posting_number='new-after';
SET ROLE service_role;
DO $$ DECLARE r jsonb;BEGIN
 r:=public.ozon_stock_worker_run('seller','preview',100);
 IF r#>>'{counts,candidate}' IS NOT NULL OR r#>>'{counts,review}'<>'1' THEN RAISE EXCEPTION 'stale order candidate %',r;END IF;
 IF (public.ozon_stock_activation_readiness('seller')->>'preflightOk')<>'false' THEN RAISE EXCEPTION 'stale preflight allowed';END IF;
END$$;
RESET ROLE;
ALTER TABLE public.ozon_stock_posting_control DROP CONSTRAINT ozon_posting_disabled_139;
INSERT INTO public.ozon_stock_posting_control VALUES('seller',true,(current_date-1)::timestamp AT TIME ZONE 'UTC',current_date-2);
SET ROLE service_role;
DO $$ BEGIN
 BEGIN PERFORM public.ozon_post_stock_operation('seller','FBS','new-after');RAISE EXCEPTION 'stale order posted';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'order_not_in_latest_sync' THEN RAISE;END IF;END;
 IF (SELECT count(*) FROM public.ozon_stock_posted_operations)<>0 THEN RAISE EXCEPTION 'unexpected post';END IF;
END$$;
RESET ROLE;
DO $$ BEGIN IF has_function_privilege('authenticated','public.ozon_stock_activation_readiness(text)','EXECUTE') THEN RAISE EXCEPTION 'unsafe grants';END IF;END$$;
