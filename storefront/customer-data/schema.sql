begin;
create table public.customer_profiles (
  user_id uuid primary key references auth.users(id) on delete restrict,
  display_name text check (char_length(display_name) <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.customer_carts (
  user_id uuid primary key references auth.users(id) on delete restrict,
  items jsonb not null default '{}'::jsonb check (jsonb_typeof(items)='object' and octet_length(items::text)<=20000),
  updated_at timestamptz not null default now()
);
create table public.customer_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  order_number text not null unique,
  status text not null,
  items jsonb not null check (jsonb_typeof(items)='array'),
  total_kopecks bigint not null check(total_kopecks>=0),
  created_at timestamptz not null default now()
);
create index customer_orders_user_created on public.customer_orders(user_id,created_at desc);
alter table public.customer_profiles enable row level security;
alter table public.customer_carts enable row level security;
alter table public.customer_orders enable row level security;
revoke all on public.customer_profiles, public.customer_carts, public.customer_orders from anon, authenticated;
grant select,insert,update on public.customer_profiles,public.customer_carts to authenticated;
grant select on public.customer_orders to authenticated;
grant select,insert,update on public.customer_orders to service_role;
create policy customer_own_profile_select on public.customer_profiles for select to authenticated using ((select auth.uid())=user_id);
create policy customer_own_profile_insert on public.customer_profiles for insert to authenticated with check ((select auth.uid())=user_id);
create policy customer_own_profile_update on public.customer_profiles for update to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
create policy customer_own_cart_select on public.customer_carts for select to authenticated using ((select auth.uid())=user_id);
create policy customer_own_cart_insert on public.customer_carts for insert to authenticated with check ((select auth.uid())=user_id);
create policy customer_own_cart_update on public.customer_carts for update to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
create policy customer_own_orders_select on public.customer_orders for select to authenticated using ((select auth.uid())=user_id);
commit;