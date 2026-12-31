-- ISOLATED DESIGN PROTOTYPE. Not a reviewed production migration.
BEGIN;
CREATE TABLE public.erp_production_creation_requests(
 request_id uuid PRIMARY KEY, owner_id uuid NOT NULL, input_hash text NOT NULL,
 production_order_id uuid NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.erp_production_creation_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp_production_creation_requests FROM PUBLIC,anon,authenticated;
-- Owner-only tariff evidence: written only by existing verified Edge service.
-- Client never supplies price, owner, product mapping, or evidence fields to creation RPC.
CREATE TABLE public.erp_production_marking_proofs(
 request_id uuid PRIMARY KEY, owner_id uuid NOT NULL, product_id uuid NOT NULL, tech_card_id uuid NOT NULL, consumable_id uuid NOT NULL,
 group_id integer NOT NULL, unit_kopecks integer NOT NULL CHECK(unit_kopecks>0), checked_on date NOT NULL,
 tariff_expires_at timestamptz NOT NULL, source text NOT NULL, source_kind text NOT NULL,
 proof_expires_at timestamptz NOT NULL, used_order_id uuid UNIQUE, created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(proof_expires_at<=tariff_expires_at), CHECK(group_id=1)
);
ALTER TABLE public.erp_production_marking_proofs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp_production_marking_proofs FROM PUBLIC,anon,authenticated;
REVOKE ALL ON public.erp_production_marking_proofs FROM service_role;
-- Issue service-only through a bounded transaction. Existing proof remains immutable.
CREATE FUNCTION public.erp_issue_production_marking_proof(p_proof jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.erp_production_marking_proofs%ROWTYPE; prior public.erp_production_marking_proofs%ROWTYPE;
BEGIN
 IF jsonb_typeof(p_proof)<>'object' OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p_proof) key) IS DISTINCT FROM ARRAY['checked_on','consumable_id','group_id','owner_id','product_id','proof_expires_at','request_id','source','source_kind','tariff_expires_at','tech_card_id','unit_kopecks']::text[] THEN RETURN false; END IF;
 SELECT * INTO q FROM jsonb_populate_record(NULL::public.erp_production_marking_proofs,p_proof);
 IF q.request_id IS NULL OR q.owner_id IS NULL OR q.product_id IS NULL OR q.tech_card_id IS NULL OR q.consumable_id IS DISTINCT FROM '14b6a33a-2c55-4a26-ac63-c329a83ff73e'::uuid
 OR q.group_id IS DISTINCT FROM 1 OR q.unit_kopecks IS DISTINCT FROM 61 OR q.checked_on IS DISTINCT FROM '2026-12-26'::date OR q.tariff_expires_at IS DISTINCT FROM '2027-01-25T00:00:00Z'::timestamptz
 OR q.source_kind IS DISTINCT FROM 'dated_official_observation' OR q.source IS DISTINCT FROM 'https://markirovka.ru/knowledge/tovarnie-gruppy/legkaya-promishlennost/stoimost-i-oplata-kodov-markirovki-legprom'
 OR q.proof_expires_at IS NULL OR q.proof_expires_at<=now() OR q.proof_expires_at>now()+interval '15 minutes' OR q.proof_expires_at>q.tariff_expires_at THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtext(q.owner_id::text),373);
 SELECT * INTO prior FROM public.erp_production_marking_proofs WHERE request_id=q.request_id;
 IF FOUND THEN
  RETURN (prior.owner_id,prior.product_id,prior.tech_card_id,prior.consumable_id,prior.group_id,prior.unit_kopecks,prior.checked_on,prior.tariff_expires_at,prior.source,prior.source_kind)
   IS NOT DISTINCT FROM (q.owner_id,q.product_id,q.tech_card_id,q.consumable_id,q.group_id,q.unit_kopecks,q.checked_on,q.tariff_expires_at,q.source,q.source_kind)
   AND prior.proof_expires_at>now();
 END IF;
 -- No cron or polling. Prune at most 100 unused expired proofs older than seven days
 -- on a new issue. Preserve used audit evidence indefinitely with its order.
 DELETE FROM public.erp_production_marking_proofs WHERE request_id IN (
  SELECT request_id FROM public.erp_production_marking_proofs WHERE owner_id=q.owner_id AND used_order_id IS NULL AND proof_expires_at<now()-interval '7 days' ORDER BY proof_expires_at LIMIT 100
 );
 IF (SELECT count(*) FROM public.erp_production_marking_proofs WHERE owner_id=q.owner_id AND used_order_id IS NULL AND proof_expires_at>now())>=20 THEN RETURN false; END IF;
 INSERT INTO public.erp_production_marking_proofs(request_id,owner_id,product_id,tech_card_id,consumable_id,group_id,unit_kopecks,checked_on,tariff_expires_at,source,source_kind,proof_expires_at)
 VALUES(q.request_id,q.owner_id,q.product_id,q.tech_card_id,q.consumable_id,q.group_id,q.unit_kopecks,q.checked_on,q.tariff_expires_at,q.source,q.source_kind,q.proof_expires_at)
 ON CONFLICT(request_id) DO NOTHING;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.erp_issue_production_marking_proof(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.erp_issue_production_marking_proof(jsonb) TO service_role;
-- One source selection and stock-unit conversion shared by preview and commit.
CREATE FUNCTION public.erp_production_material_selection(p_card uuid,p_source text)
RETURNS TABLE(material_id uuid,norm numeric,comment text)
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE v_product public.products%ROWTYPE; v_sleeve uuid; v_roll uuid;
BEGIN
 SELECT p.* INTO v_product FROM public.tech_cards c JOIN public.products p ON p.id=c.product_id WHERE c.id=p_card AND c.is_active AND p.is_active;
 IF NOT FOUND THEN RAISE EXCEPTION 'Активная техкарта не найдена.'; END IF;
 IF p_source NOT IN ('sleeve','roll') THEN RAISE EXCEPTION 'Неизвестный источник ткани.'; END IF;
 IF p_source='roll' THEN
  IF NOT (coalesce(v_product.article,'')~*'^bini-black(-|$)' OR coalesce(v_product.name,'')~*'шапка[[:space:]]+бини.*черн') THEN RAISE EXCEPTION 'Рулон недоступен для изделия.'; END IF;
  SELECT m.id INTO v_sleeve FROM public.materials m WHERE m.article='кулирка-черный' AND m.is_active;
  SELECT m.id INTO v_roll FROM public.materials m WHERE m.article='кулирка-черный-рулон-185-190' AND m.is_active;
  IF v_sleeve IS NULL OR v_roll IS NULL OR (SELECT count(*) FROM public.tech_card_materials t WHERE t.tech_card_id=p_card AND t.material_id=v_sleeve)<>1 THEN RAISE EXCEPTION 'Нет однозначного материала рукав/рулон.'; END IF;
 END IF;
 RETURN QUERY SELECT CASE WHEN p_source='roll' AND t.material_id=v_sleeve THEN v_roll ELSE t.material_id END,t.quantity,t.comment FROM public.tech_card_materials t WHERE t.tech_card_id=p_card;
END $$;
REVOKE ALL ON FUNCTION public.erp_production_material_selection(uuid,text) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.erp_production_need_snapshot(p_card uuid,p_source text)
RETURNS TABLE(item_type text,item_id uuid,item_name text,unit text,per_unit_stock numeric,available numeric)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH m AS (
  SELECT x.material_id id, sum(x.norm/coalesce(nullif(m.production_units_per_purchase_unit,0),1)) need
  FROM public.erp_production_material_selection(p_card,p_source) x JOIN public.materials m ON m.id=x.material_id
  GROUP BY x.material_id
 ), c AS (
  SELECT t.consumable_id id,sum(t.quantity) need FROM public.tech_card_consumables t WHERE t.tech_card_id=p_card GROUP BY t.consumable_id
 ), inventory AS (
  SELECT s.item_type,coalesce(s.material_id,s.consumable_id) id,sum(s.quantity_available) available
  FROM public.stock_available s WHERE s.item_type IN ('material','consumable') GROUP BY s.item_type,coalesce(s.material_id,s.consumable_id)
 )
 SELECT 'material',m.id,concat_ws(' · ',a.name,a.article),coalesce(p.short_name,u.short_name,a.purchase_unit,'ед.'),m.need,coalesce(i.available,0)
 FROM m JOIN public.materials a ON a.id=m.id LEFT JOIN public.units p ON p.id=a.purchase_unit_id LEFT JOIN public.units u ON u.id=a.unit_id
 LEFT JOIN inventory i ON i.id=m.id AND i.item_type='material'
 UNION ALL
 SELECT 'consumable',c.id,a.name,coalesce(u.short_name,'ед.'),c.need,coalesce(i.available,0)
 FROM c JOIN public.consumables a ON a.id=c.id LEFT JOIN public.units u ON u.id=a.unit_id
 LEFT JOIN inventory i ON i.id=c.id AND i.item_type='consumable'
$$;
REVOKE ALL ON FUNCTION public.erp_production_need_snapshot(uuid,text) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.erp_production_preview_v2(p_card uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE r jsonb; alt jsonb;
BEGIN
 IF NOT public.erp_production_staff_manager() OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Нет доступа к производству'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n.item_type,n.item_id),'[]') INTO r FROM public.erp_production_need_snapshot(p_card,'sleeve') n;
 BEGIN
  SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n.item_type,n.item_id),'[]') INTO alt FROM public.erp_production_need_snapshot(p_card,'roll') n;
 EXCEPTION WHEN raise_exception THEN alt:=NULL; END;
 RETURN jsonb_build_object('snapshot_at',now(),'sleeve',r,'roll',alt);
END $$;
REVOKE ALL ON FUNCTION public.erp_production_preview_v2(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.erp_production_preview_v2(uuid) TO authenticated;
-- Commit uses same need source ONCE under a short transaction lock across existing
-- stock writers. Per-item advisory locks alone cannot coordinate legacy direct writes.
-- Preserve old order PR rows; no trigger/second check during start.
CREATE FUNCTION public.erp_create_production_order_v2(
 p_request_id uuid,p_card uuid,p_quantity numeric,p_source text,p_comment text DEFAULT NULL,p_plan_item uuid DEFAULT NULL,
 p_marking_proof_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_owner uuid:=auth.uid(); v_input_hash text; v_existing record; v_product uuid; v_article text; v_order uuid; v_order_no text;
 v_req jsonb; v_short jsonb; v_material_cost numeric; v_consumable_cost numeric; v_operation_cost numeric; v_time numeric;
 v_mark_id uuid:='14b6a33a-2c55-4a26-ac63-c329a83ff73e'; v_mark_price numeric; v_mark_note text; v_proof public.erp_production_marking_proofs%ROWTYPE;
BEGIN
 IF NOT public.erp_production_staff_manager() OR v_owner IS NULL THEN RAISE EXCEPTION 'Нет доступа к производству'; END IF;
 IF p_request_id IS NULL OR p_quantity IS NULL OR p_quantity<=0 OR p_quantity<>trunc(p_quantity) OR p_quantity>100000 OR p_source NOT IN ('sleeve','roll') THEN RAISE EXCEPTION 'Неверные параметры заказа'; END IF;
 -- Quote is not in idempotency key: if order was committed, its original price remains frozen.
 v_input_hash:=md5(jsonb_build_object('card',p_card,'quantity',p_quantity,'source',p_source,'comment',p_comment,'plan',p_plan_item)::text);
 PERFORM pg_advisory_xact_lock(hashtext(p_request_id::text));
 SELECT q.*,o.order_number INTO v_existing FROM public.erp_production_creation_requests q JOIN public.production_orders o ON o.id=q.production_order_id WHERE q.request_id=p_request_id;
 IF FOUND THEN
  IF v_existing.owner_id<>v_owner OR v_existing.input_hash<>v_input_hash THEN RAISE EXCEPTION 'Ключ повтора относится к другому заказу'; END IF;
  RETURN jsonb_build_object('ok',true,'replayed',true,'order_id',v_existing.production_order_id,'order_number',v_existing.order_number);
 END IF;
 -- NOWAIT avoids holding up sewing/cutting. On contention UI asks explicit retry with same key.
 LOCK TABLE public.stock_movements,public.stock_reservations IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 LOCK TABLE public.tech_cards,public.tech_card_materials,public.tech_card_consumables,public.tech_card_operations,public.materials,public.consumables IN SHARE MODE NOWAIT;
 SELECT c.product_id,p.article INTO v_product,v_article FROM public.tech_cards c JOIN public.products p ON p.id=c.product_id WHERE c.id=p_card AND c.is_active AND p.is_active;
 IF NOT FOUND THEN RAISE EXCEPTION 'Активная техкарта не найдена'; END IF;
 IF p_plan_item IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.production_plan_items WHERE id=p_plan_item AND product_id=v_product) THEN RAISE EXCEPTION 'План относится к другому изделию'; END IF;
 -- Fail closed on inactive / missing references including old gram-disabled black bobbin norms.
 IF EXISTS(SELECT 1 FROM public.erp_production_material_selection(p_card,p_source) s LEFT JOIN public.materials m ON s.material_id=m.id WHERE m.id IS NULL OR NOT m.is_active OR s.norm<=0 OR m.production_units_per_purchase_unit IS NULL OR m.production_units_per_purchase_unit<=0)
 OR EXISTS(SELECT 1 FROM public.tech_card_consumables t LEFT JOIN public.consumables c ON c.id=t.consumable_id WHERE t.tech_card_id=p_card AND (c.id IS NULL OR NOT c.is_active OR t.quantity<=0 OR (c.id='b5212790-b36c-4a0c-b07f-8a502b4e4e95' AND EXISTS(SELECT 1 FROM public.consumables gg WHERE gg.id='aa5a0264-1dd0-4e41-a93b-084766ce910d' AND gg.is_active)))) THEN RAISE EXCEPTION 'Неактивная или неверная норма'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(n)||jsonb_build_object('required',n.per_unit_stock*p_quantity,'shortage',greatest(n.per_unit_stock*p_quantity-n.available,0)) ORDER BY n.item_type,n.item_id),'[]')
 INTO v_req FROM public.erp_production_need_snapshot(p_card,p_source) n;
 SELECT coalesce(jsonb_agg(x),'[]') INTO v_short FROM jsonb_array_elements(v_req) x WHERE (x->>'shortage')::numeric>0;
 IF jsonb_array_length(v_short)>0 THEN RETURN jsonb_build_object('ok',false,'kind','shortage','requirements',v_req,'shortages',v_short); END IF;
 -- Existing marking fallback kept. Any eligible dated exact quote is restricted to same
 -- card/product and same official fixed tariff. Production release must test parity with existing edge helper.
 IF coalesce(v_article,'')~'^bini-(black|gr[ae]y)-(50|52|54|56|58)$'
 AND (SELECT count(*) FROM public.tech_card_consumables WHERE tech_card_id=p_card AND consumable_id=v_mark_id)=1 AND (SELECT count(*) FROM public.tech_card_consumables WHERE tech_card_id=p_card AND consumable_id=v_mark_id AND quantity=1)=1 THEN
  v_mark_note:='Плановая цена КМ из справочника; актуальный официальный тариф или соответствие карточки не подтверждено. Фактическое списание не подтверждено.';
  -- Only service-issued evidence bound to this exact request and owner can override catalog.
  IF p_marking_proof_id=p_request_id THEN
   SELECT * INTO v_proof FROM public.erp_production_marking_proofs q
   WHERE q.request_id=p_request_id AND q.owner_id=v_owner AND q.product_id=v_product AND q.tech_card_id=p_card
   AND q.consumable_id=v_mark_id AND q.group_id=1 AND q.unit_kopecks=61 AND q.checked_on='2026-12-26'::date
   AND q.tariff_expires_at='2027-01-25T00:00:00Z'::timestamptz AND q.proof_expires_at>now() AND q.tariff_expires_at>now()
   AND q.source_kind='dated_official_observation' AND q.source='https://markirovka.ru/knowledge/tovarnie-gruppy/legkaya-promishlennost/stoimost-i-oplata-kodov-markirovki-legprom'
   AND q.used_order_id IS NULL FOR UPDATE;
   IF FOUND THEN v_mark_price:=v_proof.unit_kopecks/100.0; v_mark_note:='Плановая цена КМ 0.61 ₽; официальный тариф 26.12.2026; фактическое списание не подтверждено. '||v_proof.source; END IF;
  END IF;
 END IF;
 SELECT coalesce(sum(x.norm*p_quantity/coalesce(nullif(m.production_units_per_purchase_unit,0),1)*coalesce(m.default_price,0)),0) INTO v_material_cost FROM public.erp_production_material_selection(p_card,p_source) x JOIN public.materials m ON m.id=x.material_id;
 SELECT coalesce(sum(t.quantity*p_quantity*CASE WHEN t.consumable_id=v_mark_id AND v_mark_price IS NOT NULL THEN v_mark_price ELSE coalesce(c.default_price,0) END),0) INTO v_consumable_cost FROM public.tech_card_consumables t JOIN public.consumables c ON c.id=t.consumable_id WHERE t.tech_card_id=p_card;
 SELECT coalesce(sum(coalesce(price,0)*p_quantity),0),coalesce(sum(coalesce(planned_time_min,0)*p_quantity),0) INTO v_operation_cost,v_time FROM public.tech_card_operations WHERE tech_card_id=p_card;
 v_order_no:='PR-'||right((extract(epoch from clock_timestamp())*1000)::bigint::text,6);
 INSERT INTO public.production_orders(product_id,tech_card_id,production_plan_item_id,order_number,quantity,status,comment,planned_materials_cost,planned_consumables_cost,planned_operations_cost,planned_total_cost,planned_time_min)
 VALUES(v_product,p_card,p_plan_item,v_order_no,p_quantity,'draft',nullif(concat_ws(E'\n',nullif(trim(p_comment),''),CASE WHEN p_source='roll' THEN 'Ткань: Рулон 185 см, 190 г/м²; расход по техкарте' END),''),v_material_cost,v_consumable_cost,v_operation_cost,v_material_cost+v_consumable_cost+v_operation_cost,v_time)
 RETURNING id INTO v_order;
 INSERT INTO public.production_order_materials(production_order_id,material_id,quantity_per_unit,total_quantity,planned_price,planned_total,comment)
 SELECT v_order,x.material_id,x.norm,x.norm*p_quantity,coalesce(m.default_price,0),x.norm*p_quantity/coalesce(nullif(m.production_units_per_purchase_unit,0),1)*coalesce(m.default_price,0),CASE WHEN p_source='roll' THEN nullif(concat_ws('; ',x.comment,'Источник: Рулон 185 см, 190 г/м²; расход по техкарте '||x.norm||' пог. м/шт.'),'') ELSE x.comment END
 FROM public.erp_production_material_selection(p_card,p_source) x JOIN public.materials m ON m.id=x.material_id;
 INSERT INTO public.production_order_consumables(production_order_id,consumable_id,quantity_per_unit,total_quantity,planned_price,planned_total,comment)
 SELECT v_order,t.consumable_id,t.quantity,t.quantity*p_quantity,CASE WHEN t.consumable_id=v_mark_id AND v_mark_price IS NOT NULL THEN v_mark_price ELSE coalesce(c.default_price,0) END,
 t.quantity*p_quantity*CASE WHEN t.consumable_id=v_mark_id AND v_mark_price IS NOT NULL THEN v_mark_price ELSE coalesce(c.default_price,0) END,
 CASE WHEN t.consumable_id=v_mark_id THEN nullif(concat_ws(E'\n',t.comment,v_mark_note),'') ELSE t.comment END
 FROM public.tech_card_consumables t JOIN public.consumables c ON c.id=t.consumable_id WHERE t.tech_card_id=p_card;
 INSERT INTO public.production_order_operations(production_order_id,operation_name,sort_order,planned_time_min_per_unit,planned_total_time_min,price_per_unit,planned_total_price,status,completed_quantity,comment)
 SELECT v_order,t.operation_name,t.sort_order,coalesce(t.planned_time_min,0),coalesce(t.planned_time_min,0)*p_quantity,coalesce(t.price,0),coalesce(t.price,0)*p_quantity,'pending',0,t.comment
 FROM public.tech_card_operations t WHERE t.tech_card_id=p_card;
 -- Reuse exact requirements computed under lock. No repeat stock query.
 INSERT INTO public.stock_reservations(source_document_type,source_document_id,production_order_id,item_type,material_id,consumable_id,quantity,status)
 SELECT 'production_order',v_order,v_order,x->>'item_type',CASE WHEN x->>'item_type'='material' THEN (x->>'item_id')::uuid END,
 CASE WHEN x->>'item_type'='consumable' THEN (x->>'item_id')::uuid END,(x->>'required')::numeric,'active' FROM jsonb_array_elements(v_req) x WHERE (x->>'required')::numeric>0;
 UPDATE public.production_orders SET materials_reserved_at=now() WHERE id=v_order;
 IF v_mark_price IS NOT NULL THEN
  UPDATE public.erp_production_marking_proofs SET used_order_id=v_order WHERE request_id=p_request_id AND used_order_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Подтверждение тарифа изменилось'; END IF;
 END IF;
 INSERT INTO public.erp_production_creation_requests(request_id,owner_id,input_hash,production_order_id) VALUES(p_request_id,v_owner,v_input_hash,v_order);
 RETURN jsonb_build_object('ok',true,'replayed',false,'order_id',v_order,'order_number',v_order_no);
END $$;
REVOKE ALL ON FUNCTION public.erp_create_production_order_v2(uuid,uuid,numeric,text,text,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.erp_create_production_order_v2(uuid,uuid,numeric,text,text,uuid,uuid) TO authenticated;
-- Explicit recovery only after an uncertain response; not a stock check.
CREATE FUNCTION public.erp_production_creation_status_v2(p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r record; owner uuid:=auth.uid();
BEGIN
 IF owner IS NULL OR NOT public.erp_production_staff_manager() THEN RAISE EXCEPTION 'Нет доступа к производству'; END IF;
 IF p_request_id IS NULL THEN RAISE EXCEPTION 'Неизвестный ключ попытки'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtext(p_request_id::text)) THEN RETURN jsonb_build_object('status','pending'); END IF;
 SELECT q.owner_id,o.id,o.order_number INTO r FROM public.erp_production_creation_requests q JOIN public.production_orders o ON o.id=q.production_order_id WHERE q.request_id=p_request_id;
 IF NOT FOUND OR r.owner_id<>owner THEN RETURN jsonb_build_object('status','not_found'); END IF;
 RETURN jsonb_build_object('status','created','order_id',r.id,'order_number',r.order_number);
END $$;
REVOKE ALL ON FUNCTION public.erp_production_creation_status_v2(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.erp_production_creation_status_v2(uuid) TO authenticated;
COMMIT;
