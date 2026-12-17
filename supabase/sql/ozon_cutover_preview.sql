-- ERP 142. Prepared migration, no changes to historical records or activation.
-- Interlock uses the same transaction lock as the existing report RPC.
CREATE FUNCTION public.ozon_legacy_report_interlock() RETURNS trigger
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('ozon_erp_report_generation'));
 IF EXISTS(SELECT 1 FROM public.ozon_stock_posting_control WHERE enabled) THEN
  RAISE EXCEPTION 'legacy_report_blocked_by_auto_stock';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.ozon_legacy_report_interlock() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_legacy_report_interlock() TO service_role;
CREATE TRIGGER ozon_legacy_report_interlock BEFORE INSERT OR UPDATE ON public.ozon_erp_reports
 FOR EACH ROW EXECUTE FUNCTION public.ozon_legacy_report_interlock();

-- Extract only the lines matching the old report's positive sale_price rule.
-- Keep malformed positive sale candidates visible, rather than silently guessing.
CREATE FUNCTION public.ozon_cutover_sale_lines(p_raw jsonb)
 RETURNS TABLE(sku text,quantity numeric,revenue numeric,invalid boolean)
 LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH raw AS (
  SELECT trim(x->>'sku') sku,x->>'quantity' qty,
   CASE WHEN jsonb_typeof(x->'commission'->'sale_price')='object'
        THEN x->'commission'->'sale_price'->>'amount'
        ELSE x->'commission'->>'sale_price' END price
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_raw->'posting'->'products')='array'
    THEN p_raw->'posting'->'products' ELSE '[]'::jsonb END)x
  WHERE jsonb_typeof(x->'commission')='object'
 ), parsed AS (
  SELECT sku,CASE WHEN qty~'^[0-9]{1,9}$' THEN qty::numeric END quantity,
   CASE WHEN price~'^-?[0-9]{1,15}([.][0-9]{1,8})?$' THEN price::numeric END revenue,price
  FROM raw
 )
 SELECT sku,quantity,revenue,(coalesce(sku,'')='' OR quantity IS NULL OR quantity<=0 OR revenue IS NULL)
 FROM parsed WHERE revenue>0 OR (price IS NOT NULL AND revenue IS NULL)
$$;
REVOKE ALL ON FUNCTION public.ozon_cutover_sale_lines(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_cutover_sale_lines(jsonb) TO service_role;

CREATE FUNCTION public.ozon_cutover_preview(p_seller text,p_to date) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_end date; v_from date; v_result jsonb;
BEGIN
 SELECT max(date_to) INTO v_end FROM public.ozon_erp_reports;
 IF coalesce(trim(p_seller),'')='' OR v_end IS NULL OR p_to IS NULL OR p_to>=(now() AT TIME ZONE 'UTC')::date OR p_to<v_end OR p_to-v_end>31 THEN RAISE EXCEPTION 'cutover_period_invalid'; END IF;
 v_from:=v_end+1;
 WITH days AS (
  SELECT d::date AS day,
    EXISTS(SELECT 1 FROM public.ozon_sync_runs r WHERE r.status='completed' AND d::date BETWEEN r.date_from AND r.date_to) AS old_covered,
    EXISTS(SELECT 1 FROM public.ozon_finance_control_days f WHERE f.seller_client_id=p_seller AND f.day=d::date AND jsonb_typeof(f.raw_accruals)='array') AS new_covered
  FROM generate_series(v_from::timestamp,p_to::timestamp,interval '1 day')d
 ), old_source AS (
  SELECT (o.operation_date AT TIME ZONE 'UTC')::date AS day,o.operation_id id,o.posting_number posting,o.raw_data raw
  FROM public.ozon_operations o WHERE o.operation_date>=v_from::timestamp AT TIME ZONE 'UTC' AND o.operation_date<(p_to+1)::timestamp AT TIME ZONE 'UTC'
 ), new_source AS (
  SELECT f.day,x->>'accrual_id' id,x->>'unit_number' posting,x raw
  FROM public.ozon_finance_control_days f CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(f.raw_accruals)='array' THEN f.raw_accruals ELSE '[]'::jsonb END)x
  WHERE f.seller_client_id=p_seller AND f.day BETWEEN v_from AND p_to
 ), old_lines AS (
  SELECT s.day,s.id,s.posting,upper(s.raw->'posting'->>'delivery_schema') scheme,l.*
  FROM old_source s CROSS JOIN LATERAL public.ozon_cutover_sale_lines(s.raw)l
 ), new_lines AS (
  SELECT s.day,s.id,s.posting,upper(s.raw->'posting'->>'delivery_schema') scheme,l.*
  FROM new_source s CROSS JOIN LATERAL public.ozon_cutover_sale_lines(s.raw)l
 ), overlap_old AS (
  SELECT l.* FROM old_lines l JOIN days d USING(day) WHERE d.old_covered AND d.new_covered
 ), overlap_new AS (
  SELECT l.* FROM new_lines l JOIN days d USING(day) WHERE d.old_covered AND d.new_covered
 ), overlap_diff AS (
  (SELECT * FROM overlap_old EXCEPT ALL SELECT * FROM overlap_new)
  UNION ALL
  (SELECT * FROM overlap_new EXCEPT ALL SELECT * FROM overlap_old)
 ), pending AS (
  SELECT l.* FROM new_lines l JOIN days d USING(day) WHERE d.new_covered
  UNION ALL SELECT l.* FROM old_lines l JOIN days d USING(day) WHERE d.old_covered AND NOT d.new_covered
 ), mapped AS (
  SELECT l.*,m.article,m.n mapping_count,
   (SELECT count(*) FROM public.products p WHERE p.is_active AND lower(trim(p.article))=lower(trim(m.article)))+
   (SELECT count(*) FROM public.items i WHERE i.is_active AND i.item_type='resale_product' AND lower(trim(i.article))=lower(trim(m.article))) target_count,
   (SELECT min(o.order_at) FROM public.ozon_order_mirror o WHERE o.seller_client_id=p_seller AND o.scheme=l.scheme AND o.posting_number=l.posting) order_at
  FROM pending l LEFT JOIN LATERAL (SELECT min(article) article,count(*) n FROM public.ozon_sku_mappings WHERE sku=l.sku)m ON true
 ), duplicates AS (
  SELECT posting,sku,count(*) n FROM pending GROUP BY posting,sku HAVING count(*)>1
 ), articles AS (
  SELECT lower(trim(article)) article,sum(quantity) quantity,sum(revenue) revenue,
   sum(quantity) FILTER(WHERE scheme='FBS') fbs,
   sum(quantity) FILTER(WHERE scheme='FBO') fbo
  FROM mapped WHERE NOT invalid AND mapping_count=1 AND target_count=1 AND scheme IN ('FBS','FBO') AND coalesce(trim(posting),'')<>'' AND coalesce(trim(id),'')<>''
  GROUP BY lower(trim(article))
 ), stock AS (
  SELECT lower(trim(p.article)) article,s.quantity_available available FROM public.stock_available_by_warehouse s JOIN public.warehouses w ON w.id=s.warehouse_id AND w.code='PRIMARY' JOIN public.products p ON p.id=s.product_id AND s.item_type='product'
  UNION ALL SELECT lower(trim(i.article)),s.quantity_available FROM public.stock_available_by_warehouse s JOIN public.warehouses w ON w.id=s.warehouse_id AND w.code='PRIMARY' JOIN public.items i ON i.id=s.item_id AND s.item_type='resale_product'
 ), stock_sum AS (SELECT article,sum(available) available FROM stock GROUP BY article),
 report_lines AS (
  SELECT r.id report_id,coalesce(lower(trim(p.article)),lower(trim(i.article))) article,sum(si.quantity) quantity
  FROM public.ozon_erp_reports r JOIN public.customer_shipment_items si ON si.customer_shipment_id=r.shipment_id
  LEFT JOIN public.products p ON si.item_type='product' AND p.id=si.product_id
  LEFT JOIN public.items i ON si.item_type='resale_product' AND i.id=si.item_id
  GROUP BY r.id,coalesce(lower(trim(p.article)),lower(trim(i.article)))
 ), old_report_sales AS (
  SELECT r.id report_id,lower(trim(m.article)) article,sum(l.quantity) quantity
  FROM public.ozon_erp_reports r JOIN public.ozon_operations o ON o.operation_date>=r.date_from::timestamp AT TIME ZONE 'UTC' AND o.operation_date<(r.date_to+1)::timestamp AT TIME ZONE 'UTC'
  CROSS JOIN LATERAL public.ozon_cutover_sale_lines(o.raw_data)l
  LEFT JOIN LATERAL (SELECT min(article) article,count(*) n FROM public.ozon_sku_mappings WHERE sku=l.sku)m ON true
  WHERE NOT l.invalid AND m.n=1 GROUP BY r.id,lower(trim(m.article))
 ), old_report_diff AS (
  SELECT coalesce(a.report_id,b.report_id) report_id,coalesce(a.article,b.article) article,coalesce(a.quantity,0) recorded,coalesce(b.quantity,0) reconstructed
  FROM report_lines a FULL JOIN old_report_sales b USING(report_id,article)
  WHERE coalesce(a.quantity,0)<>coalesce(b.quantity,0)
 ), crossing AS (
  SELECT m.scheme,m.posting_number,m.status,m.order_at,m.products
  FROM public.ozon_order_mirror m WHERE m.seller_client_id=p_seller AND (m.status IS NULL OR m.status NOT IN ('delivered','cancelled'))
 ), result AS (
  SELECT jsonb_build_object(
   'testOnly',true,'canActivate',false,'legacyEnd',v_end,'from',v_from,'to',p_to,
   'quantity',(SELECT coalesce(sum(quantity),0) FROM articles),
   'revenue',(SELECT coalesce(sum(revenue),0) FROM articles),
   'legacyRoundedRevenue',(SELECT coalesce(sum(round(revenue/quantity,2)*quantity),0) FROM articles),
   'articleCount',(SELECT count(*) FROM articles),
   'fbs',(SELECT coalesce(sum(fbs),0) FROM articles),'fbo',(SELECT coalesce(sum(fbo),0) FROM articles),
   'missingDays',coalesce((SELECT jsonb_agg(day ORDER BY day) FROM days WHERE NOT old_covered AND NOT new_covered),'[]'::jsonb),
   'overlapSaleDifferences',(SELECT count(*) FROM overlap_diff),
   'duplicateSaleKeys',(SELECT count(*) FROM duplicates),
   'invalidLines',(SELECT count(*) FROM mapped WHERE invalid OR mapping_count<>1 OR target_count<>1 OR scheme IS NULL OR scheme NOT IN ('FBS','FBO') OR coalesce(trim(posting),'')='' OR coalesce(trim(id),'')=''),
   'preBoundaryOrders',(SELECT coalesce(sum(quantity),0) FROM mapped WHERE order_at<v_from::timestamp AT TIME ZONE 'UTC'),
   'missingMirrorOrders',(SELECT count(*) FROM mapped WHERE order_at IS NULL),
   'historicalDifferences',(SELECT count(*) FROM old_report_diff),
   'historicalReportsWithDifferences',(SELECT count(DISTINCT report_id) FROM old_report_diff),
   'historicalExamples',coalesce((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT r.date_from,r.date_to,d.article,d.recorded,d.reconstructed FROM old_report_diff d JOIN public.ozon_erp_reports r ON r.id=d.report_id ORDER BY r.date_to DESC,d.article LIMIT 30)t),'[]'::jsonb),
   'openOrders',(SELECT count(*) FROM crossing),
   'openOrderExamples',coalesce((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM crossing ORDER BY order_at LIMIT 200)t),'[]'::jsonb),
   'articles',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.article) FROM (SELECT a.*,coalesce(s.available,0) available,coalesce(s.available,0)-a.quantity projected FROM articles a LEFT JOIN stock_sum s USING(article))t),'[]'::jsonb),
   'blockers',jsonb_build_array('Автосписание технически заблокировано','Старые отчёты содержат итоги по артикулам, не идентификаторы продаж','Не утверждены фактические начальные остатки FBS/FBO и переходящие отправления','Нет рабочего автоматического исполнителя и подтверждённых возвратных проводок','Публикация остатков Ozon отключена')
  ) data
 )
 SELECT data INTO v_result FROM result;
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.ozon_cutover_preview(text,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_cutover_preview(text,date) TO service_role;
