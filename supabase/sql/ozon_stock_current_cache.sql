-- Independent operational cache, not inventory movements or daily history.
create table public.ozon_stock_current_cache (
  seller_client_id text primary key check (length(trim(seller_client_id))>0),
  lease_token uuid,
  lease_expires_at timestamptz,
  attempt_status text not null default 'idle' check (attempt_status in ('idle','running','completed','failed')),
  attempt_at timestamptz,
  attempt_finished_at timestamptz,
  error_summary text,
  refreshed_at timestamptz,
  rows jsonb not null default '[]'::jsonb check (jsonb_typeof(rows)='array' and jsonb_array_length(rows)<=10000),
  summary jsonb check (summary is null or jsonb_typeof(summary)='object'),
  check ((lease_token is null)=(lease_expires_at is null)),
  check ((refreshed_at is null)=(summary is null))
);
alter table public.ozon_stock_current_cache enable row level security;
revoke all on public.ozon_stock_current_cache from public,anon,authenticated,service_role;
grant select,insert,update on public.ozon_stock_current_cache to service_role;
comment on table public.ozon_stock_current_cache is 'Atomic last successful Ozon operational stock cache per seller; shared expiring lease prevents overlap with daily snapshot. Not ERP inventory. Failed refresh never replaces rows.';
