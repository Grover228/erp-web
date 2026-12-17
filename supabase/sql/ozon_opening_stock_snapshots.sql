-- Immutable evidence of opening inventory. No mutation of stock or reports.
CREATE TABLE public.ozon_opening_stock_snapshots(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 seller_client_id text NOT NULL,
 warehouse_id text NOT NULL,
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 source_started_at timestamptz NOT NULL,
 source_fetched_at timestamptz NOT NULL,
 legacy_end date NOT NULL,
 report_to date NOT NULL,
 summary jsonb NOT NULL CHECK(jsonb_typeof(summary)='object'),
 issues jsonb NOT NULL CHECK(jsonb_typeof(issues)='array'),
 remote_snapshot jsonb NOT NULL CHECK(jsonb_typeof(remote_snapshot)='object'),
 cutover_snapshot jsonb NOT NULL CHECK(jsonb_typeof(cutover_snapshot)='object'),
 CHECK(report_to>=legacy_end),
 CHECK(source_fetched_at>=source_started_at AND source_fetched_at<=created_at+interval '1 minute')
);
CREATE INDEX ozon_opening_stock_snapshots_recent ON public.ozon_opening_stock_snapshots(seller_client_id,created_at DESC);
ALTER TABLE public.ozon_opening_stock_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ozon_opening_stock_snapshots FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.ozon_opening_stock_snapshots TO service_role;
