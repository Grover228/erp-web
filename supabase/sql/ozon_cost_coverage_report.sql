-- Read-only management-cost coverage; never creates a posting or writes cost.
CREATE OR REPLACE FUNCTION public.ozon_cost_coverage_report(p_from date,p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $report$
DECLARE seller text; seller_count bigint; result jsonb;
BEGIN
 IF public.erp_is_admin() IS NOT TRUE THEN RAISE EXCEPTION 'admin_required' USING ERRCODE='42501'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to)
 OR p_from<DATE '2000-01-01' OR p_to<p_from
 OR p_to>=(now() AT TIME ZONE 'Europe/Moscow')::date OR p_to-p_from>31 THEN
   RAISE EXCEPTION 'invalid_closed_date_range' USING ERRCODE='22023';
 END IF;
 SELECT count(*),min(d.seller_client_id) INTO seller_count,seller
 FROM (SELECT DISTINCT seller_client_id FROM public.ozon_finance_control_days) d;
 IF seller_count>1 THEN RAISE EXCEPTION 'multiple_ozon_sellers_not_scoped' USING ERRCODE='22023'; END IF;
 WITH days AS MATERIALIZED (
  SELECT day,summary,raw_accruals FROM public.ozon_finance_control_days
  WHERE seller_client_id=seller AND day <= p_to
), lines AS MATERIALIZED (
  SELECT d.day,a->>'accrual_id' AS aid,a->>'unit_number' AS posting,p->>'sku' AS sku,
    CASE WHEN p->>'quantity' ~ '^[1-9][0-9]{0,8}$' THEN (p->>'quantity')::numeric END AS qty,
    CASE WHEN price->>'currency'='RUB' AND price->>'amount' ~ '^-?[0-9]+([.][0-9]{1,2}0*)?$'
      THEN (price->>'amount')::numeric END AS gross
  FROM days d CROSS JOIN LATERAL jsonb_array_elements(d.raw_accruals) a
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN a->>'accrued_category'='POSTING' AND
      jsonb_typeof(a#>'{posting,products}')='array' THEN a#>'{posting,products}' ELSE '[]'::jsonb END) p
  CROSS JOIN LATERAL (SELECT coalesce(nullif(p#>'{commission,sale_amount}','null'),nullif(p#>'{commission,seller_price}','null')) AS price) x
  WHERE jsonb_typeof(p->'commission')='object'
), running AS (
  SELECT *,sum(qty) FILTER (WHERE gross>0) OVER (PARTITION BY sku ORDER BY day) AS sold_through_day
  FROM lines
), sales AS (
  SELECT day,aid,posting,count(*) AS lines,min(sku) AS sku,sum(qty) AS qty,
    sum(gross) AS gross, min(gross) AS min_gross,max(gross) AS max_gross,
    max(sold_through_day) AS sold_through_day,
    bool_and(gross IS NOT NULL AND qty IS NOT NULL AND sku IS NOT NULL) AS well_formed
  FROM running WHERE day>=p_from GROUP BY 1,2,3
  HAVING bool_or(gross<>0 OR gross IS NULL)
), exact AS (
  SELECT s.*,count(*) OVER(PARTITION BY s.aid) AS accrual_copies,
    o.cost_of_goods AS old_cost,o.posting_number AS old_posting,o.accruals_for_sale AS old_gross,
    o.operation_id IS NOT NULL AS matched
  FROM sales s LEFT JOIN public.ozon_operations o ON o.operation_id=s.aid
), sku_map AS MATERIALIZED (
  SELECT c.remote_snapshot#>>'{info,sku}' AS sku,min(c.offer_id) AS article,
    CASE WHEN count(*)=1 THEN (array_agg(c.product_id))[1] END AS product_id
  FROM public.ozon_product_cards c GROUP BY 1
), evidence AS (
  SELECT e.*,m.article,
    CASE WHEN e.well_formed AND e.accrual_copies=1 AND e.aid IS NOT NULL AND e.posting IS NOT NULL
          AND (e.min_gross>=0 OR e.max_gross<=0)
          AND e.matched AND e.old_posting=e.posting AND e.old_gross=e.gross THEN
      CASE WHEN e.old_cost<>0 AND sign(e.old_cost)=sign(e.gross) THEN e.old_cost END
    END AS recorded,
    CASE WHEN e.well_formed AND e.accrual_copies=1 AND e.aid IS NOT NULL AND e.posting IS NOT NULL
          AND e.lines=1 AND e.gross<>0 AND e.matched AND e.old_posting=e.posting AND e.old_gross=e.gross
          AND coalesce(e.old_cost,0)=0 AND coalesce(e.sold_through_day,0)<=r.received AND
          (e.gross>0 OR coalesce(e.sold_through_day,0)>=e.qty)
         THEN sign(e.gross)*e.qty*r.unit_price END AS reconstructed
  FROM exact e LEFT JOIN sku_map m ON e.lines=1 AND m.sku=e.sku
  LEFT JOIN public.products p ON p.id=m.product_id
  LEFT JOIN LATERAL (
    SELECT min(coalesce(i.landed_unit_cost,i.price)) AS unit_price,sum(i.quantity) AS received
    FROM public.supplier_receipt_items i JOIN public.supplier_receipts h ON h.id=i.supplier_receipt_id
    WHERE (i.product_id=p.id OR i.item_id=p.item_id) AND h.status='posted'
      AND h.receipt_date<e.day AND i.quantity>0
    HAVING count(*)=count(coalesce(i.landed_unit_cost,i.price))
      AND count(DISTINCT coalesce(i.landed_unit_cost,i.price))=1
      AND min(coalesce(i.landed_unit_cost,i.price))>0
  ) r ON p.id IS NOT NULL AND e.matched AND coalesce(e.old_cost,0)=0
), totals AS (
  SELECT coalesce(sum(recorded),0)*100 AS recorded_cents,coalesce(sum(reconstructed),0)*100 AS receipt_cents,
    count(*) FILTER (WHERE reconstructed IS NOT NULL) AS receipt_operations,
    count(*) FILTER (WHERE recorded IS NULL AND reconstructed IS NULL) AS missing_operations,
    coalesce(sum(gross),0)*100 AS gross_cents
  FROM evidence
), gaps AS (
  SELECT CASE WHEN lines=1 THEN sku END AS sku,article,count(*) AS operations,
    sum(qty) FILTER (WHERE lines=1 AND gross>0) AS sold,
    sum(qty) FILTER (WHERE lines=1 AND gross<0) AS returned
  FROM evidence WHERE recorded IS NULL AND reconstructed IS NULL GROUP BY 1,2
), control AS (
  SELECT count(*) AS loaded_days,sum((summary->>'net')::numeric) AS net_cents,
    sum((summary->>'sales')::numeric) AS gross_cents
  FROM days WHERE day>=p_from
)
SELECT jsonb_build_object('source','ozon_cost_coverage','from',p_from,'to',p_to,
  'loaded_days',c.loaded_days,'expected_days',p_to-p_from+1,'net_cents',c.net_cents,
  'reconciles',c.loaded_days=p_to-p_from+1 AND c.gross_cents IS NOT DISTINCT FROM t.gross_cents,
  'recorded_cents',t.recorded_cents,'receipt_cents',t.receipt_cents,'receipt_operations',t.receipt_operations,
  'missing_operations',t.missing_operations,
  'gaps',coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY operations DESC,sku) FROM gaps g),'[]'::jsonb))
INTO result FROM totals t CROSS JOIN control c;
 RETURN result;
END
$report$;
REVOKE ALL ON FUNCTION public.ozon_cost_coverage_report(date,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_cost_coverage_report(date,date) TO authenticated;
