create table if not exists public.ozon_import_links (
  seller text not null,
  task_id bigint not null check (task_id > 0),
  offer_id text not null check (length(offer_id) between 1 and 200),
  barcode text not null check (length(barcode) between 1 and 128),
  product_id uuid not null references public.products(id) on delete cascade,
  state text not null default 'pending' check (state in ('pending','linked','review')),
  detail text,
  next_check_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (seller,task_id,offer_id)
);
alter table public.ozon_import_links enable row level security;
revoke all on public.ozon_import_links from public,anon,authenticated;
grant select,insert,update on public.ozon_import_links to service_role;

create or replace function public.ozon_finish_import_link(
  p_seller text,p_task bigint,p_offer text,p_ozon bigint,p_skus bigint[]
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare q public.ozon_import_links%rowtype;
begin
  select * into q from public.ozon_import_links
    where seller=p_seller and task_id=p_task and offer_id=p_offer for update;
  if not found then return false; end if;
  if q.state='linked' then return true; end if;
  if q.state<>'pending' or p_ozon is null or p_ozon<=0
    or p_skus is null or cardinality(p_skus) not between 1 and 12
    or exists(select 1 from unnest(p_skus) s where s is null or s<=0) then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('ozon-import-link'),pg_catalog.hashtext(lower(p_offer)));
  if (select count(*) from public.products where is_active and lower(article)=lower(p_offer))<>1
    or not exists(select 1 from public.products where id=q.product_id and is_active and article=p_offer and barcode=q.barcode)
    or exists(select 1 from public.items where is_active and lower(article)=lower(p_offer) and source_table is distinct from 'products')
    or exists(select 1 from public.ozon_products where lower(offer_id)=lower(p_offer) and ozon_product_id<>p_ozon)
    or exists(select 1 from public.ozon_sku_mappings where sku=any(p_skus::text[]) and article<>p_offer) then
    raise exception 'ozon_import_mapping_conflict';
  end if;
  insert into public.ozon_products(ozon_product_id,offer_id,product_id,updated_at)
    values(p_ozon,p_offer,q.product_id,now())
    on conflict(ozon_product_id) do nothing;
  update public.ozon_products set product_id=q.product_id,updated_at=now()
    where ozon_product_id=p_ozon and offer_id=p_offer and (product_id is null or product_id=q.product_id);
  if not found then raise exception 'ozon_import_mapping_conflict'; end if;
  insert into public.ozon_sku_mappings(sku,article,updated_at)
    select distinct s::text,p_offer,now() from unnest(p_skus) s on conflict(sku) do nothing;
  if exists(select 1 from public.ozon_sku_mappings where sku=any(p_skus::text[]) and article<>p_offer) then
    raise exception 'ozon_import_mapping_conflict';
  end if;
  update public.ozon_import_links set state='linked',detail=null
    where seller=p_seller and task_id=p_task and offer_id=p_offer;
  return true;
end;
$$;
revoke all on function public.ozon_finish_import_link(text,bigint,text,bigint,bigint[]) from public,anon,authenticated;
grant execute on function public.ozon_finish_import_link(text,bigint,text,bigint,bigint[]) to service_role;
