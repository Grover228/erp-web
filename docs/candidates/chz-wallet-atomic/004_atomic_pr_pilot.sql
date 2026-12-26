-- NONPRODUCTION: atomic creation pilot for exact marked variant with existing consumable cost row.
-- No live grants, no config seed, no old order modifications. Apply only after owner approval/review.
begin;
create table public.chz_wallet_pilot_owner (
 group_id integer primary key references public.chz_wallet_settings(group_id),
 owner_id uuid not null,
 enabled boolean not null default false
);
alter table public.chz_wallet_pilot_owner enable row level security;
revoke all on public.chz_wallet_pilot_owner from public,anon,authenticated,service_role;
create table public.chz_pr_creation_requests (
 request_id uuid primary key,
 owner_id uuid not null,
 request_hash text not null check(request_hash~'^[0-9a-f]{64}$'),
 production_order_id uuid not null unique references public.production_orders(id),
 created_at timestamptz not null default now()
);
alter table public.chz_pr_creation_requests enable row level security;
revoke all on public.chz_pr_creation_requests from public,anon,authenticated,service_role;
create function public.chz_wallet_create_order_atomic_v2(p_order jsonb,p_quote jsonb,p_request_id uuid,p_fabric_source text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); saved public.chz_pr_creation_requests%rowtype; fingerprint text;
 quote jsonb; prod uuid; card uuid; n numeric; marked_id uuid; new_id uuid; plan_id uuid;
 material_rows jsonb:='[]'; consumable_rows jsonb:='[]'; operation_rows jsonb:='[]';
 reserve_rows jsonb:='[]'; stock_checks jsonb:='[]'; r record; x jsonb; sleeve_id uuid; roll_id uuid; material_id_selected uuid;
 material_sum_raw numeric:=0; consumable_sum_raw numeric:=0; op_sum_raw numeric:=0; time_sum_raw numeric:=0;
 material_sum numeric:=0; consumable_sum numeric:=0; op_sum numeric:=0; time_sum numeric:=0;
 factor numeric; unit_price numeric; qty numeric; row_total numeric; on_hand numeric; qty_reserved numeric;
 created public.production_orders%rowtype; prior_number text; reserve_count integer; expected_count integer;
begin
 if actor is null or not public.erp_is_admin() or not exists(select 1 from public.chz_wallet_pilot_owner where group_id=1 and enabled and owner_id=actor) then raise exception 'owner_atomic_pilot_required'; end if;
 if p_request_id is null or jsonb_typeof(p_order)<>'object' or jsonb_typeof(p_quote)<>'object' or p_fabric_source not in ('sleeve','roll') then raise exception 'atomic_request_invalid'; end if;
 fingerprint:=encode(sha256(convert_to(jsonb_build_object('order',p_order,'quote',p_quote,'fabric',p_fabric_source)::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,17));
 select * into saved from public.chz_pr_creation_requests where request_id=p_request_id;
 if found then
  if saved.owner_id<>actor or saved.request_hash<>fingerprint then raise exception 'request_conflict'; end if;
  select * into created from public.production_orders where id=saved.production_order_id;
  if not found then raise exception 'prior_request_missing'; end if;
  return jsonb_build_object('id',created.id,'order_number',created.order_number,'replayed',true);
 end if;
 prod:=(p_order->>'product_id')::uuid;card:=(p_order->>'tech_card_id')::uuid;n:=(p_order->>'quantity')::numeric;plan_id:=(p_order->>'production_plan_item_id')::uuid;
 prior_number:=p_order->>'order_number';
 if coalesce(prior_number,'')!~'^PR-[0-9]{6}$' or coalesce(p_order->>'status','')<>'draft' then raise exception 'invalid_new_pr'; end if;
 perform pg_advisory_xact_lock(hashtextextended(prior_number,0));
 if exists(select 1 from public.production_orders where order_number=prior_number) then raise exception 'production_order_exists'; end if;
 -- Stable short transaction. SHARE protects card/catalog snapshot from concurrent writes.
 -- SHARE ROW EXCLUSIVE conflicts with legacy stock writers, serializing physical reservation checks.
 lock table public.tech_card_materials,public.tech_card_consumables,public.tech_card_operations,public.materials,public.consumables in share mode;
 lock table public.stock_movements,public.stock_reservations in share row exclusive mode;
 perform 1 from public.tech_cards where id=card and product_id=prod and is_active for share;
 if not found then raise exception 'tech_card_changed'; end if;
 perform 1 from public.products where id=prod and is_active for share;
 if not found then raise exception 'product_changed'; end if;
 if plan_id is not null then
  perform 1 from public.production_plan_items where id=plan_id and product_id=prod for share;
  if not found then raise exception 'production_plan_product_mismatch';end if;
 end if;
 quote:=public.chz_wallet_quote_v1(prod,card,n);
 if quote<>p_quote or quote->>'kind'<>'marked' then raise exception 'marking_quote_changed'; end if;
 marked_id:=(quote->>'consumableId')::uuid;
 if marked_id is null then raise exception 'virtual_marking_requires_separate_cost_route'; end if;
 -- First pilot only normal one GTIN / one KM per garment; kits and other unverified lines remain outside.
 if jsonb_array_length(quote->'lines')<>1 or (quote->'lines'->0->>'kind')<>'UNIT' or (quote->>'qty')::numeric<>n then raise exception 'only_confirmed_unit_pilot'; end if;
 if p_fabric_source='roll' then
  if not exists(select 1 from public.products where id=prod and (article~*'^bini-black(-|$)' or name~*'шапка[[:space:]]+бини.*черн')) then raise exception 'roll_product_invalid'; end if;
  if (select count(*) from public.materials where article='кулирка-черный' and is_active)<>1 or (select count(*) from public.materials where article='кулирка-черный-рулон-185-190' and is_active)<>1 then raise exception 'roll_mapping_ambiguous'; end if;
  select id into sleeve_id from public.materials where article='кулирка-черный' and is_active;
  select id into roll_id from public.materials where article='кулирка-черный-рулон-185-190' and is_active;
  if (select count(*) from public.tech_card_materials where tech_card_id=card and material_id=sleeve_id)<>1 then raise exception 'roll_mapping_ambiguous'; end if;
  if not exists(select 1 from public.materials where id=roll_id and production_units_per_purchase_unit>0) then raise exception 'roll_conversion_invalid'; end if;
 end if;
 -- Build child rows from server tables only. No client-supplied child or stock quantities.
 for r in select t.*,m.id selected_id,m.default_price,m.production_units_per_purchase_unit,m.is_active from public.tech_card_materials t join public.materials m on m.id=case when t.material_id=sleeve_id then roll_id else t.material_id end where t.tech_card_id=card order by t.id loop
  if not r.is_active or r.quantity is null or r.quantity<0 or coalesce(r.default_price,0)<0 or coalesce(r.production_units_per_purchase_unit,1)<0 then raise exception 'material_invalid'; end if;
  factor:=coalesce(nullif(r.production_units_per_purchase_unit,0),1);qty:=r.quantity*n;unit_price:=round(coalesce(r.default_price,0),2);
  material_sum_raw:=material_sum_raw+qty/factor*coalesce(r.default_price,0);
  row_total:=round(qty/factor*unit_price,2);material_sum:=material_sum+row_total;
  material_rows:=material_rows||jsonb_build_array(jsonb_build_object('id',r.selected_id,'quantity_per_unit',r.quantity,'total_quantity',qty,'planned_price',unit_price,'planned_total',row_total,'comment',case when p_fabric_source='roll' then concat_ws('; ',r.comment,'Источник: Рулон 185 см, 190 г/м²; расход по техкарте '||r.quantity::text||' пог. м/шт.') else r.comment end));
  if qty>0 then reserve_rows:=reserve_rows||jsonb_build_array(jsonb_build_object('kind','material','id',r.selected_id,'qty',qty/factor)); end if;
 end loop;
 for r in select t.*,c.default_price,c.is_active from public.tech_card_consumables t join public.consumables c on c.id=t.consumable_id where t.tech_card_id=card order by t.id loop
  if not r.is_active or r.quantity is null or r.quantity<0 or coalesce(r.default_price,0)<0 then raise exception 'consumable_invalid'; end if;
  qty:=r.quantity*n;
  unit_price:=case when r.consumable_id=marked_id then (quote->>'unitKopecks')::numeric/100 else coalesce(r.default_price,0) end;
  consumable_sum_raw:=consumable_sum_raw+qty*unit_price;
  row_total:=round(qty*unit_price,2);consumable_sum:=consumable_sum+row_total;
  consumable_rows:=consumable_rows||jsonb_build_array(jsonb_build_object('id',r.consumable_id,'quantity_per_unit',r.quantity,'total_quantity',qty,'planned_price',round(unit_price,2),'planned_total',row_total,'comment',r.comment));
  if qty>0 then reserve_rows:=reserve_rows||jsonb_build_array(jsonb_build_object('kind','consumable','id',r.consumable_id,'qty',qty)); end if;
 end loop;
 for r in select * from public.tech_card_operations where tech_card_id=card order by sort_order,id loop
  if nullif(trim(r.operation_name),'') is null or coalesce(r.planned_time_min,0)<0 or coalesce(r.price,0)<0 then raise exception 'operation_invalid'; end if;
  unit_price:=coalesce(r.price,0);op_sum_raw:=op_sum_raw+unit_price*n;time_sum_raw:=time_sum_raw+coalesce(r.planned_time_min,0)*n;
  row_total:=round(unit_price*n,2);op_sum:=op_sum+row_total;time_sum:=time_sum+round(coalesce(r.planned_time_min,0)*n,2);
  operation_rows:=operation_rows||jsonb_build_array(jsonb_build_object('operation_name',r.operation_name,'sort_order',r.sort_order,'planned_time_min_per_unit',r.planned_time_min,'planned_total_time_min',round(coalesce(r.planned_time_min,0)*n,2),'price_per_unit',unit_price,'planned_total_price',row_total,'comment',r.comment));
 end loop;
 if jsonb_array_length(operation_rows)=0 then raise exception 'operation_route_empty'; end if;
 -- UI quote may be stale; verify client raw totals, then DB-standard per-line rounding drives final totals.
 if (p_order->>'planned_materials_cost') is null or (p_order->>'planned_consumables_cost') is null or (p_order->>'planned_operations_cost') is null or (p_order->>'planned_total_cost') is null or (p_order->>'planned_time_min') is null
 or abs((p_order->>'planned_materials_cost')::numeric-material_sum_raw)>.0001
 or abs((p_order->>'planned_consumables_cost')::numeric-consumable_sum_raw)>.0001
 or abs((p_order->>'planned_operations_cost')::numeric-op_sum_raw)>.0001
 or abs((p_order->>'planned_total_cost')::numeric-material_sum_raw-consumable_sum_raw-op_sum_raw)>.0001
 or abs((p_order->>'planned_time_min')::numeric-time_sum_raw)>.0001 then raise exception 'production_cost_changed'; end if;
 -- Exact stock requirements aggregated per actual numeric inventory key, not per child row.
 for r in select value->>'kind' kind,(value->>'id')::uuid item,sum((value->>'qty')::numeric) need from jsonb_array_elements(reserve_rows) group by 1,2 order by 1,2 loop
  select coalesce(sum(quantity_available),0) into on_hand from public.stock_available where item_type=r.kind and ((r.kind='material' and material_id=r.item) or (r.kind='consumable' and consumable_id=r.item));
  if on_hand<r.need then raise exception 'stock_shortage:%',r.kind; end if;
  stock_checks:=stock_checks||jsonb_build_array(jsonb_build_object('kind',r.kind,'id',r.item,'available_before',on_hand,'need',r.need));
 end loop;
 insert into public.production_orders(product_id,tech_card_id,production_plan_item_id,order_number,quantity,status,comment,planned_materials_cost,planned_consumables_cost,planned_operations_cost,planned_total_cost,planned_time_min)
 values(prod,card,plan_id,prior_number,n,'draft',p_order->>'comment',material_sum,consumable_sum,op_sum,material_sum+consumable_sum+op_sum,time_sum)
 returning id into new_id;
 insert into public.chz_pr_cost_snapshot(production_order_id,policy_id,rate_evidence_id,snapshot_at,tariff_status,unit_kopecks,qty,planned_kopecks,lines)
 values(new_id,(quote->>'policyId')::uuid,(quote->>'rateEvidenceId')::uuid,now(),quote->>'status',(quote->>'unitKopecks')::int,(quote->>'qty')::int,(quote->>'plannedKopecks')::bigint,quote->'lines');
 for x in select value from jsonb_array_elements(material_rows) loop
  insert into public.production_order_materials(production_order_id,material_id,quantity_per_unit,total_quantity,planned_price,planned_total,comment)
  values(new_id,(x->>'id')::uuid,(x->>'quantity_per_unit')::numeric,(x->>'total_quantity')::numeric,(x->>'planned_price')::numeric,(x->>'planned_total')::numeric,x->>'comment');
 end loop;
 for x in select value from jsonb_array_elements(consumable_rows) loop
  insert into public.production_order_consumables(production_order_id,consumable_id,quantity_per_unit,total_quantity,planned_price,planned_total,comment)
  values(new_id,(x->>'id')::uuid,(x->>'quantity_per_unit')::numeric,(x->>'total_quantity')::numeric,(x->>'planned_price')::numeric,(x->>'planned_total')::numeric,x->>'comment');
 end loop;
 for x in select value from jsonb_array_elements(operation_rows) loop
  insert into public.production_order_operations(production_order_id,operation_name,sort_order,planned_time_min_per_unit,planned_total_time_min,price_per_unit,planned_total_price,status,completed_quantity,comment)
  values(new_id,x->>'operation_name',(x->>'sort_order')::int,coalesce((x->>'planned_time_min_per_unit')::numeric,0),(x->>'planned_total_time_min')::numeric,(x->>'price_per_unit')::numeric,(x->>'planned_total_price')::numeric,'pending',0,x->>'comment');
 end loop;
 -- Preserve original reservation semantics (one row per existing materials/consumable child), no stock_movements.
 for x in select value from jsonb_array_elements(reserve_rows) loop
  insert into public.stock_reservations(source_document_type,source_document_id,production_order_id,item_type,material_id,consumable_id,product_id,quantity,status)
  values('production_order',new_id,new_id,x->>'kind',case when x->>'kind'='material' then (x->>'id')::uuid end,case when x->>'kind'='consumable' then (x->>'id')::uuid end,null,(x->>'qty')::numeric,'active');
 end loop;
 if jsonb_array_length(reserve_rows)>0 then update public.production_orders set materials_reserved_at=now() where id=new_id; end if;
 -- Assert final actual trigger-recalculated values and row counts before commit. Any trigger anomaly rolls back everything.
 select * into created from public.production_orders where id=new_id;
 if created.planned_materials_cost is distinct from material_sum or created.planned_consumables_cost is distinct from consumable_sum or created.planned_operations_cost is distinct from op_sum or created.planned_total_cost is distinct from material_sum+consumable_sum+op_sum or created.planned_time_min is distinct from time_sum then raise exception 'post_trigger_cost_mismatch'; end if;
 if (select count(*) from public.production_order_materials where production_order_id=new_id)<>jsonb_array_length(material_rows) or (select count(*) from public.production_order_consumables where production_order_id=new_id)<>jsonb_array_length(consumable_rows) or (select count(*) from public.production_order_operations where production_order_id=new_id)<>jsonb_array_length(operation_rows) or (select count(*) from public.stock_reservations where production_order_id=new_id and status='active')<>jsonb_array_length(reserve_rows) then raise exception 'post_insert_count_mismatch'; end if;
 for x in select value from jsonb_array_elements(stock_checks) loop
  select coalesce(sum(quantity_available),0) into on_hand from public.stock_available where item_type=x->>'kind' and ((x->>'kind'='material' and material_id=(x->>'id')::uuid) or (x->>'kind'='consumable' and consumable_id=(x->>'id')::uuid));
  select coalesce(sum(quantity),0) into qty_reserved from public.stock_reservations where production_order_id=new_id and status='active' and item_type=x->>'kind' and ((x->>'kind'='material' and material_id=(x->>'id')::uuid) or (x->>'kind'='consumable' and consumable_id=(x->>'id')::uuid));
  if qty_reserved is distinct from (x->>'need')::numeric or on_hand is distinct from (x->>'available_before')::numeric-(x->>'need')::numeric or on_hand<0 then raise exception 'post_reservation_balance_mismatch'; end if;
 end loop;
 if exists(select 1 from public.stock_movements where source_document_id=new_id) then raise exception 'unexpected_stock_writeoff'; end if;
 insert into public.chz_pr_creation_requests(request_id,owner_id,request_hash,production_order_id) values(p_request_id,actor,fingerprint,new_id);
 return jsonb_build_object('id',created.id,'order_number',created.order_number,'replayed',false);
end $$;
revoke all on function public.chz_wallet_create_order_atomic_v2(jsonb,jsonb,uuid,text) from public,anon,authenticated,service_role;
-- v1 parent-only remains revoked; never grant.
commit;
