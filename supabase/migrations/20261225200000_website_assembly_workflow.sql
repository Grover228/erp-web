-- Candidate: scoped website assembly state, no migration-time stock changes.
create table public.website_assembly_authorizations (
 external_id uuid primary key, enabled boolean not null default false,
 allow_test_reservation boolean not null default false, created_at timestamptz not null default now()
);
alter table public.website_assembly_authorizations enable row level security;
revoke all on table public.website_assembly_authorizations from public,anon,authenticated;
grant select on table public.website_assembly_authorizations to service_role;
create table public.website_order_assembly (
 external_id uuid primary key, test boolean not null, status text not null check(status in ('in_assembly','assembled','cancelled')),
 lines jsonb not null check(jsonb_typeof(lines)='array'), actor uuid not null,
 updated_at timestamptz not null default now()
);
alter table public.website_order_assembly enable row level security;
revoke all on table public.website_order_assembly from public,anon,authenticated;
grant select on table public.website_order_assembly to service_role;
create or replace function public.website_order_assembly_transition(p_external_id uuid,p_action text,p_lines jsonb,p_test boolean,p_actor uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare
 v_seller constant text:='2755428'; w uuid; prior public.website_order_assembly%rowtype;
 l record; v_product uuid; v_item uuid; v_article text; v_free numeric; v_count integer; v_next text; normalized jsonb:='[]';
begin
 if p_external_id is null or p_actor is null or p_test is null or p_action is null or p_action not in ('reserve','assemble','cancel') then raise exception 'invalid_request'; end if;
 if not exists(select 1 from public.website_assembly_authorizations where external_id=p_external_id and enabled and (not p_test or allow_test_reservation)) then raise exception 'assembly_not_authorized'; end if;
 -- Same serialization as current Ozon stock publisher and Ozon order writer. Table locks also protect manual/other ledger writers.
 perform pg_advisory_xact_lock(hashtext('ozon_fbs_publish'),hashtext(v_seller));
 lock table public.stock_movements,public.stock_reservations in share row exclusive mode;
 if exists(select 1 from public.stock_movements where source_document_type='website_test_stock_issue' and source_document_id=p_external_id) then raise exception 'test_already_issued';end if;
 select * into prior from public.website_order_assembly where external_id=p_external_id for update;
 if found then
  if prior.test<>p_test then raise exception 'identity_conflict';end if;
  if (p_action='reserve' and prior.status in ('in_assembly','assembled')) or (p_action='assemble' and prior.status='assembled') or (p_action='cancel' and prior.status='cancelled') then return jsonb_build_object('status',prior.status,'replayed',true);end if;
  if prior.status not in ('in_assembly','assembled') or p_action='reserve' or (p_action='assemble' and prior.status<>'in_assembly') then raise exception 'state_conflict';end if;
  v_next:=case p_action when 'assemble' then 'assembled' else 'cancelled' end;
  if not exists(select 1 from public.status_transitions t join public.statuses f on f.id=t.from_status_id join public.statuses d on d.id=t.to_status_id join public.status_categories c on c.id=f.category_id where c.code='website_orders' and d.category_id=c.id and f.code=prior.status and d.code=v_next and f.is_active and d.is_active) then raise exception 'transition_not_defined';end if;
  -- Use stored exact reservation IDs, never caller-provided quantities.
  for l in select value from jsonb_array_elements(prior.lines) loop
   select count(*) into v_count from public.stock_reservations where id=(l.value->>'reservationId')::uuid and source_document_type='website_order' and source_document_id=p_external_id and status='active' and quantity=(l.value->>'quantity')::numeric and warehouse_id=(l.value->>'warehouseId')::uuid and product_id=(l.value->>'productId')::uuid and item_id is not distinct from (l.value->>'itemId')::uuid;
   if v_count<>1 then raise exception 'reservation_changed';end if;
   if p_action='cancel' then
    if exists(select 1 from public.shared_fbs_attempts where seller=v_seller and article=l.value->>'article' and state in ('sending','uncertain')) then raise exception 'publication_pending';end if;
    update public.stock_reservations set status='released',updated_at=now() where id=(l.value->>'reservationId')::uuid;
   end if;
  end loop;
  -- Assembled keeps the reserve active. No shipping/physical movement is enacted here.
  update public.website_order_assembly set status=v_next,updated_at=now(),actor=p_actor where external_id=p_external_id returning * into prior;
  return jsonb_build_object('status',prior.status,'replayed',false);
 end if;
 if p_action<>'reserve' then raise exception 'state_conflict';end if;
 if not exists(select 1 from public.status_transitions t join public.statuses f on f.id=t.from_status_id join public.statuses d on d.id=t.to_status_id join public.status_categories c on c.id=f.category_id where c.code='website_orders' and d.category_id=c.id and f.code='new' and d.code='in_assembly' and f.is_active and d.is_active) then raise exception 'transition_not_defined';end if;
 if not exists(select 1 from public.shared_fbs_mode where seller=v_seller and mode='shared' and enabled) then raise exception 'shared_mode_disabled';end if;
 select id into strict w from public.warehouses where code='PRIMARY' and is_active;
 if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines)<1 or jsonb_array_length(p_lines)>50 then raise exception 'invalid_lines';end if;
 if (select count(distinct value->>'id') from jsonb_array_elements(p_lines))<>jsonb_array_length(p_lines) then raise exception 'duplicate_line';end if;
 for l in select value from jsonb_array_elements(p_lines) order by value->>'id' loop
  if jsonb_typeof(l.value->'quantity') is distinct from 'number' or (l.value->>'quantity')::numeric not between 1 and 1000 or (l.value->>'quantity')::numeric<>trunc((l.value->>'quantity')::numeric) then raise exception 'invalid_quantity';end if;
  -- Only previously confirmed shared products, never generic or unverified stock. Exact SKU/product pair is checked against live catalog.
  v_article:=case l.value->>'id' when 'wipes-3' then 'sal-001' when 'wipes-5' then 'sal-005' else null end;
  if v_article is null then raise exception 'unconfirmed_product';end if;
  select c.product_id,c.item_id into strict v_product,v_item from public.shared_fbs_catalog c join public.products p on p.id=c.product_id where c.seller=v_seller and c.enabled and c.kind='product' and c.article=v_article and p.article=v_article and p.is_active and c.sku=case v_article when 'sal-001' then '6693390039' else '6735909597' end;
  if (select count(*) from public.ozon_sku_mappings where sku::text=case v_article when 'sal-001' then '6693390039' else '6735909597' end)<>1 or not exists(select 1 from public.ozon_sku_mappings where article=v_article and sku::text=case v_article when 'sal-001' then '6693390039' else '6735909597' end) then raise exception 'mapping_changed';end if;
  select coalesce(sum(quantity_available),0) into v_free from public.stock_available_by_warehouse where warehouse_id=w and item_type='product' and product_id=v_product and item_id is not distinct from v_item;
  if v_free<(l.value->>'quantity')::numeric then raise exception 'insufficient_stock';end if;
  if exists(select 1 from public.shared_fbs_attempts where seller=v_seller and article=v_article and state in ('sending','uncertain')) then raise exception 'publication_pending';end if;
  normalized:=normalized||jsonb_build_array(jsonb_build_object('article',v_article,'productId',v_product,'itemId',v_item,'warehouseId',w,'quantity',(l.value->>'quantity')::numeric,'reservationId',gen_random_uuid()));
 end loop;
 for l in select value from jsonb_array_elements(normalized) loop
  insert into public.stock_reservations(id,source_document_type,source_document_id,item_type,product_id,item_id,warehouse_id,quantity,status) values((l.value->>'reservationId')::uuid,'website_order',p_external_id,'product',(l.value->>'productId')::uuid,(l.value->>'itemId')::uuid,w,(l.value->>'quantity')::numeric,'active');
 end loop;
 insert into public.website_order_assembly(external_id,test,status,lines,actor) values(p_external_id,p_test,'in_assembly',normalized,p_actor);
 return jsonb_build_object('status','in_assembly','replayed',false);
end $$;
revoke all on function public.website_order_assembly_transition(uuid,text,jsonb,boolean,uuid) from public,anon,authenticated;
grant execute on function public.website_order_assembly_transition(uuid,text,jsonb,boolean,uuid) to service_role;
