create table if not exists public.ozon_gallery_edits (
  offer text primary key,
  product_id bigint not null,
  request_id uuid not null unique,
  state text not null check (state in ('sending','accepted','rejected','uncertain','verified')),
  plan jsonb not null,
  issue text,
  updated_at timestamptz not null default now()
);
alter table public.ozon_gallery_edits enable row level security;
revoke all on public.ozon_gallery_edits from anon, authenticated;
grant select,insert,update on public.ozon_gallery_edits to service_role;
