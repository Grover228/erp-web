-- Management diagnostics. Cash disbursements are not automatically period expenses.
CREATE OR REPLACE FUNCTION public.erp_operating_cost_controls(p_from date,p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $report$
DECLARE result jsonb; latest_closed date:=(now() AT TIME ZONE 'Europe/Moscow')::date-1;
BEGIN
 IF public.erp_is_admin() IS NOT TRUE THEN RAISE EXCEPTION 'admin_required' USING ERRCODE='42501'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to)
   OR p_from<DATE '2000-01-01' OR p_to<p_from OR p_to>latest_closed OR p_to-p_from>31
 THEN RAISE EXCEPTION 'invalid_closed_date_range' USING ERRCODE='22023'; END IF;
 WITH ledger AS MATERIALIZED (
 SELECT f.operation_date AS day,f.source_document_type AS doc,f.source_document_id AS ref,
   lower(btrim(coalesce(f.comment,''))) AS note,lower(coalesce(f.description,'')) AS label,
   abs(f.amount) AS paid,c.name AS category
 FROM public.finance_transactions f LEFT JOIN public.finance_categories c ON c.id=f.category_id
 WHERE f.type='expense' AND (
   (f.operation_date BETWEEN p_from AND p_to AND (c.name IN ('Налоги','Зарплата') OR f.source_document_type IN ('employee_combined_payout','employee_salary_payment','employee_payout')))
   OR (c.name='Аренда помещения' AND f.operation_date BETWEEN p_from-interval '2 months' AND least(p_to+interval '2 months',latest_closed))
 )
), parsed AS (
 SELECT *,count(*) OVER(PARTITION BY doc,ref) AS ref_uses,
  substring(note from 'оклад:?[[:space:]]+([0-9]+(?:[.][0-9]+)?)([[:space:]]*;|[[:space:]]*$)')::numeric AS fixed,
  substring(note from 'сдельно:?[[:space:]]+([0-9]+(?:[.][0-9]+)?)([[:space:]]*;|[[:space:]]*$)')::numeric AS piece
 FROM ledger WHERE category='Зарплата' OR doc IN ('employee_combined_payout','employee_salary_payment','employee_payout')
), payroll AS (
 SELECT *,CASE
  WHEN ref IS NOT NULL AND ref_uses=1 AND doc='employee_combined_payout' AND fixed>0 AND piece>0 AND round(fixed+piece,2)=paid THEN round(fixed,2)
  WHEN ref IS NOT NULL AND ref_uses=1 AND doc='employee_salary_payment' AND (fixed=paid OR note ~ '^оклад за неделю с [0-9]{4}-[0-9]{2}-[0-9]{2}$') AND coalesce(piece,0)=0 THEN paid
  WHEN ref IS NOT NULL AND ref_uses=1 AND doc='employee_payout' AND (piece=paid OR note ~ '^смен к оплате:[[:space:]]*[0-9]+$') AND coalesce(fixed,0)=0 THEN 0
 END AS fixed_paid
 FROM parsed
), rent_labeled AS (
 SELECT l.*,months.hits,months.month_index,substring(l.label from '(20[0-9]{2})')::int AS named_year
 FROM ledger l CROSS JOIN LATERAL(
   SELECT count(*) AS hits,min(m.n) AS month_index
   FROM unnest(ARRAY['январ','феврал','март','апрел','ма[йяе]','июн','июл','август','сентябр','октябр','ноябр','декабр']) WITH ORDINALITY m(word,n)
   WHERE l.label ~ ('(^|[^а-яё])'||m.word)
 ) months WHERE l.category='Аренда помещения'
), rent_dates AS (
 SELECT *,
   CASE WHEN hits=1 AND named_year IS NOT NULL THEN make_date(named_year,month_index::int,1)
        WHEN hits=1 AND abs(extract(month from day)::int-month_index::int)<=2
        THEN make_date(extract(year from day)::int,month_index::int,1)
   END AS rent_month
 FROM rent_labeled
), rent AS (
 SELECT
  coalesce(sum(paid) FILTER (WHERE day BETWEEN p_from AND p_to),0)*100 AS rent_paid_cents,
  coalesce(sum(paid) FILTER (WHERE day BETWEEN p_from AND p_to AND rent_month IS NULL),0)*100 AS rent_period_unclear_cents,
  coalesce(sum(paid) FILTER (WHERE rent_month >= date_trunc('month',p_from)::date AND rent_month <= date_trunc('month',p_to)::date),0)*100 AS rent_attributed_cents
 FROM rent_dates
), salaries AS (
 SELECT coalesce(sum(paid),0)*100 AS payroll_paid_cents,
  coalesce(sum(fixed_paid),0)*100 AS fixed_paid_cents,
  coalesce(sum(paid-fixed_paid),0)*100 AS piece_paid_cents,
  coalesce(sum(paid) FILTER(WHERE fixed_paid IS NULL),0)*100 AS payroll_unclassified_cents,
  count(*) FILTER(WHERE fixed_paid IS NULL) AS payroll_unclassified_rows
 FROM payroll
)
SELECT jsonb_build_object('source','erp_cost_controls','from',p_from,'to',p_to,
 'taxes_paid_cents',coalesce((SELECT sum(paid) FROM ledger WHERE category='Налоги' AND day BETWEEN p_from AND p_to),0)*100)
 || to_jsonb(r) || to_jsonb(s)
INTO result FROM rent r CROSS JOIN salaries s;
 RETURN result;
END
$report$;
REVOKE ALL ON FUNCTION public.erp_operating_cost_controls(date,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.erp_operating_cost_controls(date,date) TO authenticated;
