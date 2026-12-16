-- Isolated Ozon analytics storage; no changes to ERP inventory or accounting.
create table public.ozon_analytics_stock_runs (
  id uuid primary key default gen_random_uuid(),
  seller_client_id text not null check (length(trim(seller_client_id)) > 0),
  snapshot_day date not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running','completed','failed')),
  requested_skus integer not null default 0 check (requested_skus >= 0),
  returned_skus integer not null default 0 check (returned_skus >= 0 and returned_skus <= requested_skus),
  expected_batches integer not null default 0 check (expected_batches >= 0),
  completed_batches integer not null default 0 check (completed_batches >= 0 and completed_batches <= expected_batches),
  row_count integer not null default 0 check (row_count >= 0),
  error_summary text,
  constraint ozon_stock_run_finish check ((status = 'running' and finished_at is null) or (status <> 'running' and finished_at is not null and finished_at >= started_at)),
  constraint ozon_stock_run_complete check (status <> 'completed' or (expected_batches > 0 and completed_batches = expected_batches and requested_skus > 0 and error_summary is null))
);
-- Only one accepted daily snapshot per seller; failed attempts remain auditable.
create unique index ozon_stock_runs_completed_day_uq
  on public.ozon_analytics_stock_runs (seller_client_id,snapshot_day) where status = 'completed';
create unique index ozon_stock_runs_running_day_uq
  on public.ozon_analytics_stock_runs (seller_client_id,snapshot_day) where status = 'running';
create index ozon_stock_runs_history_idx on public.ozon_analytics_stock_runs (seller_client_id,snapshot_day desc,started_at desc);
create table public.ozon_analytics_stock_rows (
  run_id uuid not null references public.ozon_analytics_stock_runs(id) on delete restrict,
  sku text not null check (sku ~ '^[1-9][0-9]{0,19}$'),
  warehouse_id text not null check (warehouse_id ~ '^[1-9][0-9]{0,19}$'),
  offer_id text,
  product_name text,
  warehouse_name text,
  cluster_id text,
  cluster_name text,
  macrolocal_cluster_id text,
  available_stock_count bigint check (available_stock_count >= 0),
  valid_stock_count bigint check (valid_stock_count >= 0),
  transit_stock_count bigint check (transit_stock_count >= 0),
  inbound_replenishment bigint check (inbound_replenishment >= 0),
  outbound_pending_delivery bigint check (outbound_pending_delivery >= 0),
  return_from_customer_stock_count bigint check (return_from_customer_stock_count >= 0),
  excess_stock_count bigint check (excess_stock_count >= 0),
  waiting_docs_stock_count bigint check (waiting_docs_stock_count >= 0),
  days_without_sales_cluster integer,
  ads_cluster numeric,
  idc_cluster numeric,
  turnover_grade_cluster text,
  turnover_grade text,
  ads numeric,
  idc numeric,
  days_without_sales integer,
  raw_item jsonb not null check (jsonb_typeof(raw_item) = 'object'),
  primary key (run_id,sku,warehouse_id)
);
create index ozon_stock_rows_sku_idx on public.ozon_analytics_stock_rows (sku,run_id);
create index ozon_stock_rows_warehouse_idx on public.ozon_analytics_stock_rows (warehouse_id,run_id);
alter table public.ozon_analytics_stock_runs enable row level security;
alter table public.ozon_analytics_stock_rows enable row level security;
revoke all on public.ozon_analytics_stock_runs, public.ozon_analytics_stock_rows from public, anon, authenticated, service_role;
grant select,insert,update on public.ozon_analytics_stock_runs to service_role;
grant select,insert on public.ozon_analytics_stock_rows to service_role;
comment on table public.ozon_analytics_stock_runs is 'Ozon read-only warehouse snapshot attempts. Consumers must select completed runs only; seller and day identify the accepted snapshot.';
comment on table public.ozon_analytics_stock_rows is 'Ozon warehouse-level analytics; missing measures remain NULL. Cluster/global demand metrics repeat across warehouses and must not be summed.';
