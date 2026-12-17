SET ROLE service_role;
DO $$ DECLARE r jsonb;e jsonb;BEGIN
 e:=jsonb_build_object('complete',true,'warehouse',jsonb_build_object('id','123','isRfbs',false),'fetchedAt',now(),'stocks','[{"article":"a","sku":"1","free":6,"reserved":0,"present":6}]'::jsonb);
 r:=public.ozon_fbs_publish_preview('seller',e);
 IF r#>>'{counts,same}'<>'1' THEN RAISE EXCEPTION 'opening equality %',r;END IF;
 BEGIN PERFORM public.ozon_fbs_publish_claim('seller',gen_random_uuid(),'{}');RAISE EXCEPTION 'disabled claim';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'publication_disabled' THEN RAISE;END IF;END;
END$$;
RESET ROLE;
INSERT INTO public.stock_movements(movement_type,source_document_type,item_type,product_id,warehouse_id,quantity,created_at) VALUES('warehouse_transfer_in','warehouse_transfer','product','00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000002',2,clock_timestamp()+interval '1 second');
SET ROLE service_role;
DO $$ DECLARE r jsonb;e jsonb;BEGIN
 e:=jsonb_build_object('complete',true,'warehouse',jsonb_build_object('id','123','isRfbs',false),'fetchedAt',now(),'stocks','[{"article":"a","sku":"1","free":6,"reserved":0,"present":6}]'::jsonb);
 r:=public.ozon_fbs_publish_preview('seller',e);
 IF r#>>'{counts,candidate}'<>'1' THEN RAISE EXCEPTION 'transfer candidate %',r;END IF;
 r:=public.ozon_fbs_publish_preview('seller',e||'{"stocks":[{"article":"a","sku":"1","free":5,"reserved":0,"present":5}]}');
 IF r#>>'{counts,drift_review}'<>'1' THEN RAISE EXCEPTION 'unexplained drift %',r;END IF;
 r:=public.ozon_fbs_publish_preview('seller',e||'{"stocks":[{"article":"a","sku":"1","free":5,"reserved":1,"present":6}]}');
 IF r#>>'{counts,reserve_review}'<>'1' THEN RAISE EXCEPTION 'reserved %',r;END IF;
 IF (SELECT count(*) FROM public.ozon_fbs_publish_attempts)<>0 THEN RAISE EXCEPTION 'preview sent stock';END IF;
END$$;
RESET ROLE;
DO $$ BEGIN IF has_function_privilege('authenticated','public.ozon_fbs_publish_claim(text,uuid,jsonb)','EXECUTE') OR has_table_privilege('authenticated','public.ozon_fbs_publish_attempts','INSERT') THEN RAISE EXCEPTION 'unsafe grants';END IF;END$$;
