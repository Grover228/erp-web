create table public.ozon_fbs_explicit_stock (
  id uuid primary key default gen_random_uuid(),
  seller text not null,
  warehouse text not null,
  article text not null,
  sku text not null check (sku ~ '^[1-9][0-9]{0,17}$'),
  product_id uuid not null references public.products(id),
  external_product_id bigint not null,
  expected_erp_free integer not null check (expected_erp_free > 0),
  target integer not null check (target >= 0 and (target=0 or target=expected_erp_free)),
  state text not null default 'pending' check(state in ('pending','sending','verified','accepted','blocked','uncertain')),
  detail text, created_at timestamptz not null default now(), finished_at timestamptz
);
create unique index ozon_fbs_explicit_stock_inflight on public.ozon_fbs_explicit_stock(seller,warehouse,article)
 where state in ('pending','sending','accepted','uncertain');
alter table public.ozon_fbs_explicit_stock enable row level security;
revoke all on public.ozon_fbs_explicit_stock from public,anon,authenticated;
grant select,insert,update on public.ozon_fbs_explicit_stock to service_role;
