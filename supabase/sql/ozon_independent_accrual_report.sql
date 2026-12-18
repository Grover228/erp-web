-- Admin-only, read-only report. No legacy, bank or profit inputs.
CREATE OR REPLACE FUNCTION public.ozon_independent_accrual_report(p_from date,p_to date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=''
AS $report$
DECLARE
  latest_closed date:=(now() AT TIME ZONE 'Europe/Moscow')::date-1;
  seller text;
  seller_count bigint;
  result jsonb;
BEGIN
  IF public.erp_is_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'admin_required' USING ERRCODE='42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to)
    OR p_from<DATE '2000-01-01' OR p_to<p_from OR p_to>latest_closed OR p_to-p_from>91 THEN
    RAISE EXCEPTION 'invalid_closed_date_range' USING ERRCODE='22023';
  END IF;
  SELECT count(*),min(s.seller_client_id) INTO seller_count,seller
  FROM (SELECT DISTINCT d.seller_client_id FROM public.ozon_finance_control_days d) s;
  IF seller_count>1 THEN
    RAISE EXCEPTION 'multiple_ozon_sellers_not_scoped' USING ERRCODE='22023';
  END IF;
  WITH data AS MATERIALIZED (
    SELECT d.day,d.refreshed_at,d.summary,d.raw_accruals
    FROM public.ozon_finance_control_days d
    WHERE d.seller_client_id=seller AND d.day BETWEEN p_from AND p_to
  ), summary AS (
    SELECT count(*) AS loaded_days,max(refreshed_at) AS latest_import,
      sum((summary->>'count')::bigint) AS operation_count,
      sum((summary->>'net')::bigint) AS net_cents,
      sum((summary->>'sales')::bigint) AS sales_net_returns_cents,
      sum((summary->>'commission')::bigint) AS commission_cents,
      sum((summary->>'services')::bigint) AS service_cents,
      sum((summary->>'bonus')::bigint) AS bonus_cents,
      sum(abs((summary->>'residual')::bigint)) AS abs_daily_residual_cents,
      sum((summary->>'differing_rows')::bigint) AS differing_rows,
      sum((summary->>'unclassified_rows')::bigint) AS unclassified_rows,
      sum((summary->>'missing_commission')::bigint) AS missing_commission,
      sum((summary->>'commission_conflicts')::bigint) AS commission_conflicts,
      count(*) FILTER(WHERE summary ?& ARRAY['count','net','sales','commission','services','bonus','residual','differing_rows','unclassified_rows','missing_commission','commission_conflicts']) AS validated_days
    FROM data
  ), fees AS (
    SELECT f->>'type_id' AS type_id,sum((f->>'amount')::bigint) AS amount_cents,sum((f->>'count')::bigint) AS entry_count
    FROM data CROSS JOIN LATERAL jsonb_array_elements(coalesce(summary->'fees','[]'::jsonb)) f
    GROUP BY f->>'type_id'
  ), sale_values AS (
    SELECT CASE WHEN v.price->>'currency'='RUB' AND v.price->>'amount' ~ '^-?[0-9]+([.][0-9]{1,2}0*)?$'
             THEN (v.price->>'amount')::numeric*100 END AS amount_cents
    FROM data d
    CROSS JOIN LATERAL jsonb_array_elements(d.raw_accruals) a
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN a->>'accrued_category'='POSTING' THEN a->'posting'->'products' ELSE '[]'::jsonb END) p
    CROSS JOIN LATERAL (
      SELECT COALESCE(NULLIF(p->'commission'->'sale_amount','null'::jsonb),NULLIF(p->'commission'->'seller_price','null'::jsonb)) price
    ) v
    WHERE jsonb_typeof(p->'commission')='object'
  ), split AS (
    SELECT coalesce(sum(amount_cents) FILTER (WHERE amount_cents>0),0) AS sales_cents,
           coalesce(sum(amount_cents) FILTER (WHERE amount_cents<0),0) AS returns_cents,
           count(*) FILTER (WHERE amount_cents IS NULL) AS invalid
    FROM sale_values
  )
  SELECT jsonb_build_object(
    'source','ozon_accrual_api','from',p_from,'to',p_to,'expected_days',p_to-p_from+1,
    'loaded_days',s.loaded_days,'latest_import',s.latest_import,
    'fees',coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY abs(f.amount_cents) DESC,f.type_id) FROM fees f),'[]'::jsonb),
    'missing_days',coalesce((
      SELECT jsonb_agg((p_from+n) ORDER BY n) FROM generate_series(0,p_to-p_from) g(n)
      WHERE NOT EXISTS (SELECT 1 FROM data d WHERE d.day=p_from+g.n)
    ),'[]'::jsonb),
    'totals',CASE WHEN s.loaded_days=0 OR s.validated_days<>s.loaded_days THEN NULL
      ELSE to_jsonb(s)-ARRAY['latest_import','loaded_days','validated_days'] ||
        CASE WHEN x.invalid=0 AND x.sales_cents+x.returns_cents=s.sales_net_returns_cents
          THEN jsonb_build_object('sales_cents',x.sales_cents,'returns_cents',x.returns_cents)
          ELSE jsonb_build_object('sales_cents',NULL,'returns_cents',NULL) END END
  ) INTO result FROM summary s CROSS JOIN split x;
  RETURN result;
END;
$report$;
REVOKE ALL ON FUNCTION public.ozon_independent_accrual_report(date,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ozon_independent_accrual_report(date,date) TO authenticated;
