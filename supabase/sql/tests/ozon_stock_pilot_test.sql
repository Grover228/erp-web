-- Isolated PostgreSQL only. Both global hard-disabled gates remain.
SET ROLE service_role;
DO $$ DECLARE e jsonb;r jsonb;BEGIN
 e:=jsonb_build_object('complete',true,'warehouse',jsonb_build_object('id','123','isRfbs',false),'fetchedAt',now(),'stocks','[{"article":"a","sku":"1","free":5,"reserved":1,"present":6}]'::jsonb);
 r:=public.ozon_fbs_publish_preview('seller',e);
 IF public.ozon_run_stock_pilot('seller',(r->>'runId')::uuid)->>'state'<>'not_armed' THEN RAISE EXCEPTION 'unarmed pilot';END IF;
END$$;
RESET ROLE;
INSERT INTO public.ozon_stock_pilots(seller_client_id,baseline_id,expires_at) SELECT seller_client_id,id,now()+interval '1 day' FROM public.ozon_stock_cutover_baselines;
SET ROLE service_role;
DO $$ DECLARE e jsonb;r jsonb;BEGIN
 e:=jsonb_build_object('complete',true,'warehouse',jsonb_build_object('id','123','isRfbs',false),'fetchedAt',now(),'stocks','[{"article":"a","sku":"1","free":5,"reserved":1,"present":6}]'::jsonb);
 r:=public.ozon_fbs_publish_preview('seller',e);
 r:=public.ozon_run_stock_pilot('seller',(r->>'runId')::uuid);
 IF r->>'state'<>'reserved' OR (SELECT count(*) FROM public.ozon_stock_pilot_checks)<>1 OR (SELECT count(*) FROM public.stock_movements)<>3 THEN RAISE EXCEPTION 'reserve failed %',r;END IF;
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
