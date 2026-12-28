-- Staged full-catalog automatic enrollment; no seed category assumptions, no stock or order writes.
create table public.primary_catalog_fbs_control(seller text primary key check(seller='2755428'),enabled boolean not null default false);
insert into public.primary_catalog_fbs_control(seller) values('2755428');
create table public.primary_unmarked_group_rules(
 id uuid primary key default gen_random_uuid(),tnved text not null check(tnved~'^[0-9]{10}$'),okpd text,
 classification text not null check(classification='unmarked'),subject text not null default 'exact_code_group' check(subject in ('exact_code_group','animal_apparel')),scope text not null check(scope in ('tnved_and_okpd','tnved_exact_legal_coverage')),
 all_groups_reviewed boolean not null default false,source_url text not null check(source_url~'^https://'),source_sha256 text not null check(source_sha256~'^[a-f0-9]{64}$'),
 reviewed_at timestamptz not null,valid_until timestamptz not null check(valid_until>reviewed_at),enabled boolean not null default true,
 check((scope='tnved_and_okpd' and okpd is not null) or (scope='tnved_exact_legal_coverage' and all_groups_reviewed))
);
create table public.primary_unmarked_fbs_scope(
 seller text not null check(seller='2755428'),article text not null,local_article text not null,sku text not null,external_product_id bigint not null,
 kind text not null check(kind in ('product','resale_product')),local_id uuid not null,rule_id uuid not null references public.primary_unmarked_group_rules(id),
 enabled boolean not null default true,created_at timestamptz not null default now(),
 primary key(seller,article),unique(seller,sku),unique(seller,kind,local_id)
);
create table public.primary_catalog_sku_repairs(
 id uuid primary key default gen_random_uuid(),seller text not null,article text not null,local_article text not null,sku text not null,
 product_id bigint not null,old_article text,kind text not null,local_id uuid not null,created_at timestamptz not null default now(),unique(seller,sku,article)
);
alter table public.primary_catalog_fbs_control enable row level security;
alter table public.primary_unmarked_group_rules enable row level security;
alter table public.primary_unmarked_fbs_scope enable row level security;
alter table public.primary_catalog_sku_repairs enable row level security;
revoke all on public.primary_catalog_fbs_control,public.primary_unmarked_group_rules,public.primary_unmarked_fbs_scope,public.primary_catalog_sku_repairs from public,anon,authenticated,service_role;
grant select on public.primary_catalog_fbs_control,public.primary_unmarked_group_rules,public.primary_unmarked_fbs_scope,public.primary_catalog_sku_repairs to service_role;
-- No fuzzy matching or article rename: unique casefold local identity with exact official offer/product ID/SKU.
create or replace function public.primary_catalog_assert_exact(p_article text,p_local_article text,p_kind text,p_local_id uuid,p_sku text,p_external bigint)
returns void language plpgsql stable set search_path=pg_catalog,public as $$
declare n integer;
begin
 if p_kind not in ('product','resale_product') or p_article is null or p_local_article is null or lower(trim(p_article))<>lower(trim(p_local_article)) or p_sku !~ '^[1-9][0-9]*$' then raise exception 'identity_invalid';end if;
 if p_kind='product' and not exists(select 1 from public.products where id=p_local_id and is_active and article=p_local_article)
 or p_kind='resale_product' and not exists(select 1 from public.items i where i.id=p_local_id and i.article=p_local_article and i.item_type='resale_product' and i.is_active and not exists(select 1 from public.products p where p.is_active and i.source_table='products' and p.id=i.source_id and p.article=i.article and p.item_id=i.id)) then raise exception 'local_identity_changed';end if;
 select count(*) into n from (
  select p.id from public.products p where p.is_active and lower(trim(p.article))=lower(trim(p_article))
  union all select i.id from public.items i where i.is_active and i.item_type='resale_product' and lower(trim(i.article))=lower(trim(p_article)) and not exists(select 1 from public.products p where p.is_active and i.source_table='products' and p.id=i.source_id and p.article=i.article and p.item_id=i.id)
 ) all_items;
 if n<>1 or (select count(*) from public.ozon_products where lower(trim(offer_id))=lower(trim(p_article)))<>1
 or not exists(select 1 from public.ozon_products where offer_id=p_article and ozon_product_id=p_external and (product_id is null or p_kind='product' and product_id=p_local_id)) then raise exception 'external_identity_changed';end if;
end $$;
-- Service-only RPC called after fresh Seller Card API confirms SKU/Product ID. Preserve old spelling in audit.
create or replace function public.primary_catalog_repair_sku(p_seller text,p_article text,p_local_article text,p_kind text,p_local_id uuid,p_sku text,p_external bigint,p_previous_article text)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
declare count_links integer;
begin
 if not exists(select 1 from public.primary_catalog_fbs_control where seller=p_seller and enabled) then raise exception 'catalog_control_off';end if;
 perform pg_advisory_xact_lock(hashtext('ozon_fbs_publish'),hashtext(p_seller));
 perform public.primary_catalog_assert_exact(p_article,p_local_article,p_kind,p_local_id,p_sku,p_external);
 if exists(select 1 from public.primary_marked_fbs_exclusions where seller=p_seller and lower(trim(article))=lower(trim(p_article))) then raise exception 'explicit_exclusion';end if;
 lock table public.ozon_sku_mappings in share row exclusive mode;
 select count(*) into count_links from public.ozon_sku_mappings where lower(trim(article))=lower(trim(p_article)) or sku::text=p_sku;
 if count_links=1 and exists(select 1 from public.ozon_sku_mappings where sku::text=p_sku and article=p_article) then return true;end if;
 if p_previous_article is null then
   if count_links<>0 then raise exception 'sku_collision';end if;
   insert into public.ozon_sku_mappings(sku,article,updated_at) values(p_sku,p_article,now());
 else
   if count_links<>1 or lower(trim(p_previous_article))<>lower(trim(p_article)) then raise exception 'sku_collision';end if;
   update public.ozon_sku_mappings set article=p_article,updated_at=now() where sku::text=p_sku and article=p_previous_article;
   if not found then raise exception 'sku_mapping_changed';end if;
 end if;
 insert into public.primary_catalog_sku_repairs(seller,article,local_article,sku,product_id,old_article,kind,local_id) values(p_seller,p_article,p_local_article,p_sku,p_external,p_previous_article,p_kind,p_local_id) on conflict(seller,sku,article) do nothing;
 return true;
end $$;
-- Register exact eligible ordinary cards, even at zero stock, for existing shared worker.
create or replace function public.primary_catalog_enroll_unmarked(p_seller text,p_article text,p_local_article text,p_kind text,p_local_id uuid,p_sku text,p_external bigint,p_rule uuid,p_remote_zero boolean)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
declare local_t text;local_name text;
begin
 if p_remote_zero is distinct from true or not exists(select 1 from public.primary_catalog_fbs_control where seller=p_seller and enabled) or not exists(select 1 from public.shared_fbs_mode where seller=p_seller and mode='shared' and enabled) then raise exception 'catalog_control_or_baseline';end if;
 perform pg_advisory_xact_lock(hashtext('ozon_fbs_publish'),hashtext(p_seller));
 perform public.primary_catalog_assert_exact(p_article,p_local_article,p_kind,p_local_id,p_sku,p_external);
 if (select count(*) from public.ozon_sku_mappings where lower(trim(article))=lower(trim(p_article)) or sku::text=p_sku)<>1 or not exists(select 1 from public.ozon_sku_mappings where sku::text=p_sku and article=p_article) then raise exception 'sku_not_exact';end if;
 if p_kind='product' then select substring(tnved from '^[0-9]{10}'),name into local_t,local_name from public.products where id=p_local_id;
 else select substring(tnved from '^[0-9]{10}'),name into local_t,local_name from public.items where id=p_local_id;end if;
 if not exists(select 1 from public.primary_unmarked_group_rules where id=p_rule and enabled and classification='unmarked' and tnved=local_t and reviewed_at<=now() and valid_until>now() and (subject<>'animal_apparel' or local_name ~* '(костюм|одежд|попон|комбинезон|куртк|жилет|свитер|плащ|дождевик).{0,100}(собак|кошек|животн|питомц)'))
 or p_kind='product' and exists(select 1 from public.chz_product_mappings where product_id=p_local_id and good_mark_flag)
 or left(local_t,4) in ('6104','6203','6505') then raise exception 'legal_group_unconfirmed';end if;
 if exists(select 1 from public.primary_marked_fbs_exclusions where seller=p_seller and lower(trim(article))=lower(trim(p_article)))
 or exists(select 1 from public.primary_marked_fbs_scope where seller=p_seller and (sku=p_sku or lower(trim(article))=lower(trim(p_article))))
 or exists(select 1 from public.shared_fbs_catalog where seller=p_seller and (sku=p_sku or lower(trim(article))=lower(trim(p_article))))
 or exists(select 1 from public.ozon_fbs_publish_attempts where seller_client_id=p_seller and article=p_article and state in ('sending','uncertain'))
 or exists(select 1 from public.shared_fbs_attempts where seller=p_seller and article=p_article and state in ('sending','uncertain'))
 or exists(select 1 from public.ozon_fbs_explicit_stock e where seller=p_seller and article=p_article and id=(select id from public.ozon_fbs_explicit_stock where seller=p_seller and article=p_article order by created_at desc limit 1) and (target=0 or state<>'verified')) then raise exception 'existing_or_paused';end if;
 insert into public.primary_unmarked_fbs_scope(seller,article,local_article,sku,external_product_id,kind,local_id,rule_id) values(p_seller,p_article,p_local_article,p_sku,p_external,p_kind,p_local_id,p_rule);
 insert into public.shared_fbs_catalog(seller,article,sku,kind,product_id,item_id,enabled,last_agreed_free) values(p_seller,p_article,p_sku,p_kind,case when p_kind='product' then p_local_id end,case when p_kind='resale_product' then p_local_id end,true,0);
 return true;
end $$;
revoke all on function public.primary_catalog_assert_exact(text,text,text,uuid,text,bigint),public.primary_catalog_repair_sku(text,text,text,text,uuid,text,bigint,text),public.primary_catalog_enroll_unmarked(text,text,text,text,uuid,text,bigint,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.primary_catalog_repair_sku(text,text,text,text,uuid,text,bigint,text),public.primary_catalog_enroll_unmarked(text,text,text,text,uuid,text,bigint,uuid,boolean) to service_role;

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
    select x->>'sku' sku,(x->>'free')::numeric free,(x->>'reserved')::numeric reserved,(x->>'present')::numeric present into r from jsonb_array_elements(p_remote->'initialZeros') x where x->>'article'=c.article and x->>'sku'=c.sku and x->>'source'='aggregate_zero_warehouse_absent' and x->>'warehouseId'='1020005000144499' and (x->>'warehouseFetchedAt')::timestamptz between now()-interval '30 seconds' and now()+interval '5 seconds' and (x->>'aggregateFetchedAt')::timestamptz between now()-interval '30 seconds' and now()+interval '5 seconds' and exists(select 1 from public.ozon_products where offer_id=c.article and ozon_product_id::text=x->>'productId') and x->>'free'='0' and x->>'reserved'='0' and x->>'present'='0';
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
 if p_fresh->>'source'='aggregate_zero_warehouse_absent' then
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
