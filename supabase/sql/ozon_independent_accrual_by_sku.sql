-- Read-only SKU breakdown from the daily Ozon register. No guessed allocations.
CREATE OR REPLACE FUNCTION public.ozon_independent_accrual_by_sku(p_from date,p_to date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=''
AS $report$
DECLARE
  seller text;
  seller_count bigint;
  result jsonb;
BEGIN
  IF public.erp_is_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'admin_required' USING ERRCODE='42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to)
     OR p_from<DATE '2000-01-01' OR p_to<p_from
     OR p_to>=(now() AT TIME ZONE 'Europe/Moscow')::date OR p_to-p_from>31 THEN
    RAISE EXCEPTION 'invalid_closed_date_range' USING ERRCODE='22023';
  END IF;
  SELECT count(*),min(s.seller_client_id) INTO seller_count,seller
  FROM (SELECT DISTINCT d.seller_client_id FROM public.ozon_finance_control_days d) s;
  IF seller_count>1 THEN
    RAISE EXCEPTION 'multiple_ozon_sellers_not_scoped' USING ERRCODE='22023';
  END IF;
  WITH days AS MATERIALIZED (
    SELECT day,raw_accruals,summary
    FROM public.ozon_finance_control_days
    WHERE seller_client_id=seller AND day BETWEEN p_from AND p_to
  ), raw AS MATERIALIZED (
    SELECT day,a,a->>'accrual_id' id,a->>'accrued_category' category,
      CASE WHEN a#>>'{total_amount,currency}'='RUB' AND a#>>'{total_amount,amount}' ~ '^-?[0-9]+([.][0-9]{1,2}0*)?$'
        THEN (a#>>'{total_amount,amount}')::numeric*100 END AS cents
    FROM days CROSS JOIN LATERAL jsonb_array_elements(raw_accruals) a
  ), posting AS (
    SELECT r.day,r.id,p->>'sku' sku,p,c,
      (c IS NOT NULL AND (
        nullif(c->'sale_amount','null') IS NULL AND nullif(c->'seller_price','null') IS NULL
        OR nullif(c->'sale_commission','null') IS NULL AND nullif(c->'commission','null') IS NULL
        OR nullif(c->'sale_commission','null') IS NOT NULL AND nullif(c->'commission','null') IS NOT NULL
          AND (c#>>'{sale_commission,amount}')::numeric IS DISTINCT FROM (c#>>'{commission,amount}')::numeric
      )) AS uncertain
    FROM raw r CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN r.category='POSTING' THEN r.a#>'{posting,products}' ELSE '[]'::jsonb END
    ) p CROSS JOIN LATERAL (SELECT nullif(p->'commission','null') c) v
  ), components AS (
    SELECT day,id,sku,uncertain,'sale' kind,
      coalesce(nullif(c->'sale_amount','null'),nullif(c->'seller_price','null')) amount
    FROM posting WHERE c IS NOT NULL
    UNION ALL
    SELECT day,id,sku,uncertain,'commission',coalesce(nullif(c->'sale_commission','null'),nullif(c->'commission','null'))
    FROM posting WHERE c IS NOT NULL
    UNION ALL
    SELECT day,id,sku,uncertain,'bonus',nullif(c->'bonus','null')
    FROM posting WHERE nullif(c->'sale_commission','null') IS NULL AND nullif(c->'commission','null') IS NOT NULL
    UNION ALL
    SELECT day,id,sku,uncertain,'service',x->'accrued'
    FROM posting CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(p#>'{delivery,services}')='array' THEN p#>'{delivery,services}' ELSE '[]'::jsonb END
    ) x
    UNION ALL
    SELECT day,id,sku,uncertain,'service',p#>'{delivery,total_accrued}'
    FROM posting WHERE nullif(p#>'{delivery,total_accrued}','null') IS NOT NULL
      AND CASE WHEN jsonb_typeof(p#>'{delivery,services}')='array'
           THEN jsonb_array_length(p#>'{delivery,services}')=0 ELSE true END
    UNION ALL
    SELECT r.day,r.id,g->>'sku',false,'service',x->'accrued'
    FROM raw r CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN r.category='ITEM' THEN r.a#>'{item_fees,fees}' ELSE '[]'::jsonb END
    ) g CROSS JOIN LATERAL jsonb_array_elements(g->'fees') x
  ), amounts AS MATERIALIZED (
    SELECT day,id,CASE WHEN sku ~ '^[1-9][0-9]{0,19}$' AND NOT uncertain THEN sku END sku,kind,
      CASE WHEN amount->>'currency'='RUB' AND amount->>'amount' ~ '^-?[0-9]+([.][0-9]{1,2}0*)?$'
        THEN (amount->>'amount')::numeric*100 END cents
    FROM components WHERE nullif(amount,'null') IS NOT NULL
  ), by_accrual AS (
    SELECT day,id,sum(cents) FILTER(WHERE sku IS NOT NULL) assigned
    FROM amounts GROUP BY day,id
  ), control AS (
    SELECT d.day,(summary->>'net')::numeric stored,(summary->>'count')::bigint stored_count,
      t.raw_count,t.unique_ids,t.net,t.valid,t.unassigned,t.without_sku,t.remainder,t.without_sku_count,t.remainder_count
    FROM days d CROSS JOIN LATERAL (
      SELECT count(*) raw_count,count(DISTINCT r.id) unique_ids,coalesce(sum(r.cents),0) net,
        count(r.cents)=count(*) AND count(*) FILTER(WHERE r.a->>'date' IS DISTINCT FROM d.day::text)=0
          AND count(*) FILTER(WHERE r.id IS NULL OR r.id !~ '^[1-9][0-9]{0,19}$')=0 valid,
        coalesce(sum(r.cents-coalesce(b.assigned,0)),0) unassigned,
        coalesce(sum(r.cents) FILTER(WHERE r.category='NON_ITEM'),0) without_sku,
        coalesce(sum(r.cents-coalesce(b.assigned,0)) FILTER(WHERE r.category IS DISTINCT FROM 'NON_ITEM'),0) remainder,
        count(*) FILTER(WHERE r.category='NON_ITEM') without_sku_count,
        count(*) FILTER(WHERE r.category IS DISTINCT FROM 'NON_ITEM' AND r.cents<>coalesce(b.assigned,0)) remainder_count
      FROM raw r LEFT JOIN by_accrual b USING(day,id) WHERE r.day=d.day
    ) t
  ), sku_totals AS (
    SELECT sku,coalesce(sum(cents) FILTER(WHERE kind='sale' AND cents>0),0) sales_cents,
      coalesce(sum(cents) FILTER(WHERE kind='sale' AND cents<0),0) returns_cents,
      coalesce(sum(cents) FILTER(WHERE kind='commission'),0) commission_cents,
      coalesce(sum(cents) FILTER(WHERE kind='service'),0) service_cents,
      coalesce(sum(cents) FILTER(WHERE kind='bonus'),0) bonus_cents,
      sum(cents) net_cents
    FROM amounts WHERE sku IS NOT NULL GROUP BY sku
  ), sku_rows AS (
    SELECT t.*,m.article,coalesce(i.name,p.name) name
    FROM sku_totals t LEFT JOIN public.ozon_sku_mappings m ON m.sku=t.sku
    LEFT JOIN LATERAL (SELECT i.name FROM public.items i WHERE lower(i.article)=lower(m.article)
      AND i.item_type IN ('product','resale_product') ORDER BY i.is_active DESC NULLS LAST,i.id LIMIT 1) i ON true
    LEFT JOIN LATERAL (SELECT p.name FROM public.products p WHERE lower(p.article)=lower(m.article)
      ORDER BY p.is_active DESC NULLS LAST,p.id LIMIT 1) p ON true
  ), checks AS (
    SELECT count(*) AS loaded_days,coalesce(sum(net),0) net_cents,
      coalesce(sum(unassigned),0) unassigned_cents,coalesce(sum(without_sku),0) without_sku_cents,
      coalesce(sum(without_sku_count),0) without_sku_count,
      coalesce(sum(remainder),0) unexplained_cents,coalesce(sum(remainder_count),0) unexplained_count,
      count(*) FILTER(WHERE NOT valid OR raw_count<>unique_ids OR raw_count IS DISTINCT FROM stored_count
         OR net IS DISTINCT FROM stored) bad_days FROM control
  ), sku_sum AS (SELECT coalesce(sum(net_cents),0) assigned_cents FROM sku_totals)
  SELECT CASE WHEN c.bad_days>0 OR c.net_cents<>s.assigned_cents+c.unassigned_cents
      OR EXISTS (SELECT 1 FROM amounts WHERE cents IS NULL)
      OR EXISTS (SELECT 1 FROM raw GROUP BY id HAVING count(*)>1)
    THEN jsonb_build_object('source','ozon_sku_accruals','status','needs_reconciliation','loaded_days',c.loaded_days)
    ELSE (to_jsonb(c)-'bad_days')||to_jsonb(s)||jsonb_build_object(
      'source','ozon_sku_accruals','status',CASE WHEN c.loaded_days=0 THEN 'empty' ELSE 'ok' END,
      'from',p_from,'to',p_to,'expected_days',p_to-p_from+1,
      'rows',coalesce((SELECT jsonb_agg(to_jsonb(sr) ORDER BY abs(sr.net_cents) DESC,sr.sku) FROM sku_rows sr),'[]'::jsonb))
    END
  INTO result FROM checks c CROSS JOIN sku_sum s;
  RETURN result;
END;
$report$;
REVOKE ALL ON FUNCTION public.ozon_independent_accrual_by_sku(date,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ozon_independent_accrual_by_sku(date,date) TO authenticated;
