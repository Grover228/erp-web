-- Historical Ozon accrual export, separate from live accounting and stock.
CREATE SCHEMA IF NOT EXISTS erp_history;
REVOKE ALL ON SCHEMA erp_history FROM PUBLIC,anon,authenticated;
CREATE TABLE IF NOT EXISTS erp_history.ozon_accrual_batches (
 seller_client_id text PRIMARY KEY,
 source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
 coverage_start date NOT NULL CHECK (coverage_start = DATE '2026-05-01'),
 coverage_end date NOT NULL CHECK (coverage_end = DATE '2026-07-27'),
 verified_rows int NOT NULL CHECK (verified_rows>0),
 verified_net_cents bigint NOT NULL,
 verified_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS erp_history.ozon_accrual_archive (
 seller_client_id text NOT NULL REFERENCES erp_history.ozon_accrual_batches,
 source_row int NOT NULL CHECK (source_row>=3),
 day date NOT NULL CHECK (day BETWEEN DATE '2026-05-01' AND DATE '2026-07-27'),
 report_reference text NOT NULL,
 service_group text NOT NULL,
 operation text NOT NULL,
 article text NOT NULL,
 sku text NOT NULL,
 quantity numeric,
 seller_price_cents bigint NOT NULL,
 scheme text NOT NULL,
 signed_cents bigint NOT NULL,
 PRIMARY KEY(seller_client_id,source_row)
);
ALTER TABLE erp_history.ozon_accrual_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE erp_history.ozon_accrual_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA erp_history FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.ozon_finance_history_months()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $report$
DECLARE seller text; seller_count bigint; result jsonb;
BEGIN
 IF public.erp_is_admin() IS NOT TRUE THEN RAISE EXCEPTION 'admin_required' USING ERRCODE='42501'; END IF;
 SELECT count(*),min(d.seller_client_id) INTO seller_count,seller
 FROM (SELECT DISTINCT seller_client_id FROM public.ozon_finance_control_days) d;
 IF seller_count>1 THEN RAISE EXCEPTION 'multiple_ozon_sellers_not_scoped' USING ERRCODE='22023'; END IF;
 WITH horizon AS (
  SELECT DATE '2026-05-01' AS start_day,
    least((now() AT TIME ZONE 'Europe/Moscow')::date-1,coalesce(max(day),DATE '2026-07-27')) AS end_day
  FROM public.ozon_finance_control_days WHERE seller_client_id=seller
 ), ar AS MATERIALIZED (
  SELECT day,count(*) AS row_count,sum(signed_cents) AS net
  FROM erp_history.ozon_accrual_archive WHERE seller_client_id=seller GROUP BY day
 ), evidence AS (
  SELECT b.coverage_start,b.coverage_end
  FROM erp_history.ozon_accrual_batches b WHERE b.seller_client_id=seller
    AND b.verified_rows=(SELECT sum(row_count) FROM ar)
    AND b.verified_net_cents=(SELECT sum(net) FROM ar)
 ), daily AS (
  SELECT h.start_day+n AS day,
    CASE WHEN h.start_day+n<DATE '2026-07-28' AND EXISTS(SELECT 1 FROM evidence e WHERE h.start_day+n BETWEEN e.coverage_start AND e.coverage_end)
      THEN 'archive' WHEN h.start_day+n>=DATE '2026-07-28' AND d.summary ? 'net' AND d.summary ? 'count' THEN 'api' END AS src,
    CASE WHEN h.start_day+n<DATE '2026-07-28' THEN coalesce(ar.net,0) ELSE (d.summary->>'net')::bigint END AS net
  FROM horizon h CROSS JOIN LATERAL generate_series(0,h.end_day-h.start_day) n
  LEFT JOIN ar ON ar.day=h.start_day+n
  LEFT JOIN public.ozon_finance_control_days d ON d.seller_client_id=seller AND d.day=h.start_day+n
 ), monthly AS (
  SELECT date_trunc('month',day)::date AS month,max(day) AS through,count(*) AS expected_days,
   count(*) FILTER (WHERE src='archive') AS archive_days,count(*) FILTER (WHERE src='api') AS api_days,
   count(*) FILTER (WHERE src IS NULL) AS missing_days,
   CASE WHEN count(*) FILTER(WHERE src IS NULL)=0 THEN sum(net) END AS net_cents
  FROM daily GROUP BY 1
 )
 SELECT jsonb_build_object('source','ozon_finance_history','as_of',(SELECT end_day FROM horizon),
    'months',coalesce(jsonb_agg(to_jsonb(m) ORDER BY month),'[]'::jsonb),
    'net_cents',CASE WHEN sum(missing_days)=0 THEN sum(net_cents) END,
    'missing_days',coalesce(sum(missing_days),0))
 INTO result FROM monthly m;
 RETURN result;
END
$report$;
REVOKE ALL ON FUNCTION public.ozon_finance_history_months() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_finance_history_months() TO authenticated;
