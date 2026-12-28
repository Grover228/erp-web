-- Replace only the two existing, scoped shared publication RPCs. Never invent warehouse rows or alter stock data.
CREATE OR REPLACE FUNCTION public.shared_fbs_preview(p_seller text, p_remote jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare c record; r record; w uuid; v_free numeric; v_reserved numeric; v_ceiling numeric; v_controlled boolean; v_waiting boolean; v_initial boolean; v_general boolean; v_group_valid boolean; v_id uuid; out jsonb:='[]';
begin
 perform pg_advisory_xact_lock(hashtext('ozon_fbs_publish'),hashtext(p_seller));
 if p_remote->>'complete' is distinct from 'true' or p_remote->'warehouse'->>'id' is distinct from '1020005000144499' or p_remote->'warehouse'->>'isRfbs' is distinct from 'false' then raise exception 'warehouse_evidence_invalid'; end if;
 if not coalesce((p_remote->>'fetchedAt')::timestamptz between now()-interval '30 seconds' and now()+interval '5 seconds',false) or jsonb_typeof(p_remote->'stocks') is distinct from 'array' then raise exception 'warehouse_evidence_stale'; end if;
 if not exists(select 1 from public.ozon_order_sync_state where seller_client_id=p_seller and scheme='FBS' and status='completed' and refreshed_at between now()-interval '180 seconds' and now()) then raise exception 'orders_not_fresh'; end if;
 if not exists(select 1 from public.shared_fbs_mode where seller=p_seller and mode='shared' and enabled) then raise exception 'shared_mode_disabled';end if;
 select id into strict w from public.warehouses where code='PRIMARY' and is_active;
 for c in select * from public.shared_fbs_catalog where seller=p_seller and enabled order by article loop
  if exists(select 1 from public.shared_fbs_attempts where seller=p_seller and article=c.article and state in ('sending','uncertain')) then continue; end if;
  if exists(select 1 from public.ozon_fbs_explicit_stock x where x.seller=p_seller and x.article=c.article and x.id=(select y.id from public.ozon_fbs_explicit_stock y where y.seller=p_seller and y.article=c.article order by y.created_at desc limit 1) and (x.target=0 or x.state<>'verified')) then continue;end if;
  v_initial:=false;
  v_general:=exists(select 1 from public.primary_unmarked_fbs_scope where seller=p_seller and article=c.article);
  v_group_valid:=not v_general or exists(select 1 from public.primary_unmarked_fbs_scope s join public.primary_unmarked_group_rules g on g.id=s.rule_id join public.primary_catalog_fbs_control ctl on ctl.seller=s.seller where s.seller=p_seller and s.article=c.article and s.enabled and g.enabled and g.valid_until>now() and ctl.enabled);
  if (select count(*) from jsonb_array_elements(p_remote->'stocks') x where lower(trim(x->>'article'))=lower(trim(c.article)))=1 then
    select x->>'sku' sku,(x->>'free')::numeric free,(x->>'reserved')::numeric reserved,(x->>'present')::numeric present into r from jsonb_array_elements(p_remote->'stocks') x where x->>'article'=c.article;
  elsif (select count(*) from jsonb_array_elements(p_remote->'stocks') x where lower(trim(x->>'article'))=lower(trim(c.article)) or x->>'sku'=c.sku)=0
   and (v_general or exists(select 1 from public.primary_marked_fbs_scope where seller=p_seller and article=c.article and enabled)) and exists(select 1 from public.primary_catalog_fbs_control where seller=p_seller and enabled)
   and jsonb_typeof(p_remote->'initialZeros')='array' then
    select x->>'sku' sku,(x->>'free')::numeric free,(x->>'reserved')::numeric reserved,(x->>'present')::numeric present into r from jsonb_array_elements(p_remote->'initialZeros') x where x->>'article'=c.article and x->>'sku'=c.sku and (x->>'source'='aggregate_zero_warehouse_absent' or (v_general and x->>'source'='targeted_complete_empty_warehouse_absent' and x->>'aggregateState'='exact_product_no_fbs_row' and x->>'targetedRows'='0' and (x->>'targetedFetchedAt')::timestamptz between now()-interval '30 seconds' and now()+interval '5 seconds')) and x->>'warehouseId'='1020005000144499' and (x->>'warehouseFetchedAt')::timestamptz between now()-interval '30 seconds' and now()+interval '5 seconds' and (x->>'aggregateFetchedAt')::timestamptz between now()-interval '30 seconds' and now()+interval '5 seconds' and exists(select 1 from public.ozon_products where offer_id=c.article and ozon_product_id::text=x->>'productId') and x->>'free'='0' and x->>'reserved'='0' and x->>'present'='0';
    if not found or (select count(*) from jsonb_array_elements(p_remote->'initialZeros') x where x->>'article'=c.article)<>1 then continue;end if;
    v_initial:=true;
  else continue;end if;
  if not found or r.sku is distinct from c.sku or r.reserved<>0 or r.present<>r.free or r.free<0 or r.free<>trunc(r.free) then continue;end if;
  if (select count(*) from public.ozon_sku_mappings where sku::text=c.sku)<>1 or not exists(select 1 from public.ozon_sku_mappings where sku::text=c.sku and article=c.article) then continue;end if;
  select coalesce(sum(quantity_available),0),coalesce(sum(quantity_reserved),0) into v_free,v_reserved from public.stock_available_by_warehouse where warehouse_id=w and item_type=c.kind and product_id is not distinct from c.product_id and item_id is not distinct from c.item_id;
  if v_free<0 or v_reserved<0 or v_free<>trunc(v_free) or v_reserved<>trunc(v_reserved) then continue; end if;
  select exists(select 1 from public.primary_marked_fbs_scope s where s.seller=p_seller and s.article=c.article) into v_controlled;
  select exists(select 1 from public.primary_marked_transfer_manifest m where m.product_id=c.product_id and m.state in ('pending','review')) into v_waiting;
  if v_controlled then
    v_ceiling:=public.primary_marked_fbs_cap(p_seller,c.article,w);
    if v_ceiling is null then continue;end if;
    v_free:=least(v_free,v_ceiling);
  elsif v_waiting and exists(select 1 from public.primary_marked_fbs_control where seller=p_seller and enabled) then
    -- Existing marked SKU, newly transferred pack awaiting attribution: do not expand its old listing.
    v_free:=least(v_free,coalesce(c.last_agreed_free,0));
  end if;
  if v_general and not v_group_valid and v_free>=r.free then continue;end if;
  if v_free=r.free then update public.shared_fbs_catalog set last_agreed_free=r.free where seller=p_seller and article=c.article;continue;end if;
  -- A changed remote quantity must first reconcile with imported Ozon orders.
  if c.last_agreed_free is distinct from r.free then
    if (v_controlled or v_waiting and exists(select 1 from public.primary_marked_fbs_control where seller=p_seller and enabled)) and v_free<r.free then update public.shared_fbs_catalog set last_agreed_free=r.free where seller=p_seller and article=c.article;
    else continue;end if;
  end if;
  insert into public.shared_fbs_plans(seller,article,sku,warehouse,previous,target,reserved) values(p_seller,c.article,c.sku,'1020005000144499',r.free,v_free,v_reserved) returning id into v_id;
  out:=out||jsonb_build_array(jsonb_build_object('id',v_id,'article',c.article,'sku',c.sku,'previous',r.free,'target',v_free,'initialZero',v_initial));
 end loop;
 return jsonb_build_object('changes',out);
end $function$;
CREATE OR REPLACE FUNCTION public.shared_fbs_claim(p_seller text, p_id uuid, p_fresh jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare p public.shared_fbs_plans%rowtype; c public.shared_fbs_catalog%rowtype; w uuid; f numeric; r numeric; v_ceiling numeric; v_general boolean; a uuid;
begin
 perform pg_advisory_xact_lock(hashtext('ozon_fbs_publish'),hashtext(p_seller));
 select * into strict p from public.shared_fbs_plans where id=p_id and seller=p_seller;
 select * into strict c from public.shared_fbs_catalog where seller=p_seller and article=p.article;
 if not c.enabled or c.sku<>p.sku or c.last_agreed_free is distinct from p.previous or p.created_at<now()-interval '60 seconds' then return '{"status":"blocked","reason":"plan_stale"}';end if;
 if exists(select 1 from public.shared_fbs_attempts where seller=p_seller and (state in ('sending','uncertain') or started_at>now()-interval '10 seconds')) then return '{"status":"blocked","reason":"publisher_busy"}';end if;
 if exists(select 1 from public.ozon_fbs_explicit_stock x where x.seller=p_seller and x.article=c.article and x.id=(select y.id from public.ozon_fbs_explicit_stock y where y.seller=p_seller and y.article=c.article order by y.created_at desc limit 1) and (x.target=0 or x.state<>'verified')) then return '{"status":"blocked","reason":"paused"}';end if;
 v_general:=exists(select 1 from public.primary_unmarked_fbs_scope where seller=p_seller and article=c.article);
 if p_fresh->>'source' in ('aggregate_zero_warehouse_absent','targeted_complete_empty_warehouse_absent') then
  if p_fresh->>'source'='targeted_complete_empty_warehouse_absent' and (not v_general or p_fresh->>'aggregateState' is distinct from 'exact_product_no_fbs_row' or p_fresh->>'targetedRows' is distinct from '0' or not coalesce((p_fresh->>'targetedFetchedAt')::timestamptz between now()-interval '30 seconds' and now()+interval '5 seconds',false)) then return '{"status":"blocked","reason":"targeted_initial_zero_unconfirmed"}';end if;
  if p.previous<>0 or not (v_general or exists(select 1 from public.primary_marked_fbs_scope where seller=p_seller and article=c.article and enabled)) or not exists(select 1 from public.primary_catalog_fbs_control where seller=p_seller and enabled) or p_fresh->>'article' is distinct from p.article or p_fresh->>'sku' is distinct from p.sku or p_fresh->>'warehouseId' is distinct from p.warehouse or p_fresh->>'free' is distinct from '0' or p_fresh->>'present' is distinct from '0' or p_fresh->>'reserved' is distinct from '0' or not coalesce((p_fresh->>'warehouseFetchedAt')::timestamptz between now()-interval '30 seconds' and now()+interval '5 seconds',false) or not coalesce((p_fresh->>'aggregateFetchedAt')::timestamptz between now()-interval '30 seconds' and now()+interval '5 seconds',false) or not exists(select 1 from public.ozon_products where offer_id=c.article and ozon_product_id::text=p_fresh->>'productId') then return '{"status":"blocked","reason":"initial_zero_unconfirmed"}';end if;
 elsif p_fresh->>'article' is distinct from p.article or p_fresh->>'sku' is distinct from p.sku or p_fresh->>'warehouseId' is distinct from p.warehouse or (p_fresh->>'free')::numeric is distinct from p.previous or (p_fresh->>'reserved')::numeric is distinct from 0 or (p_fresh->>'present')::numeric is distinct from p.previous or not coalesce((p_fresh->>'fetchedAt')::timestamptz between now()-interval '30 seconds' and now()+interval '5 seconds',false) then return '{"status":"blocked","reason":"remote_changed"}';end if;
 if v_general and p.target>p.previous and not exists(select 1 from public.primary_unmarked_fbs_scope s join public.primary_unmarked_group_rules g on g.id=s.rule_id join public.primary_catalog_fbs_control ctl on ctl.seller=s.seller where s.seller=p_seller and s.article=c.article and s.enabled and g.enabled and g.valid_until>now() and ctl.enabled) then return '{"status":"blocked","reason":"legal_group_expired"}';end if;
 if not exists(select 1 from public.ozon_order_sync_state where seller_client_id=p_seller and scheme='FBS' and status='completed' and refreshed_at between now()-interval '180 seconds' and now()) then return '{"status":"blocked","reason":"orders_not_fresh"}';end if;
 if (select count(*) from public.ozon_sku_mappings where sku::text=c.sku)<>1 or not exists(select 1 from public.ozon_sku_mappings where sku::text=c.sku and article=c.article) then return '{"status":"blocked","reason":"mapping_changed"}';end if;
 lock table public.stock_movements,public.stock_reservations in share mode;
 if not exists(select 1 from public.shared_fbs_mode where seller=p_seller and mode='shared' and enabled) then raise exception 'shared_mode_disabled';end if;
 select id into strict w from public.warehouses where code='PRIMARY' and is_active;
 select coalesce(sum(quantity_available),0),coalesce(sum(quantity_reserved),0) into f,r from public.stock_available_by_warehouse where warehouse_id=w and item_type=c.kind and product_id is not distinct from c.product_id and item_id is not distinct from c.item_id;

 if exists(select 1 from public.primary_marked_fbs_scope s where s.seller=p_seller and s.article=c.article) then
   v_ceiling:=public.primary_marked_fbs_cap(p_seller,c.article,w);
   if v_ceiling is null then return '{"status":"blocked","reason":"verified_marked_stock_unconfirmed"}';end if;
   f:=least(f,v_ceiling);
 elsif exists(select 1 from public.primary_marked_fbs_control where seller=p_seller and enabled) and exists(select 1 from public.primary_marked_transfer_manifest m where m.product_id=c.product_id and m.state in ('pending','review')) then
   f:=least(f,coalesce(c.last_agreed_free,0));
 end if;
 if f is distinct from p.target or r is distinct from p.reserved then return '{"status":"blocked","reason":"local_changed"}';end if;
 insert into public.shared_fbs_attempts(plan_id,seller,article,state) values(p.id,p_seller,p.article,'sending') returning id into a;
 return jsonb_build_object('id',a,'article',p.article,'sku',p.sku,'warehouseId',p.warehouse,'target',p.target);
end $function$;
