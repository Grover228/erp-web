DO $test$
BEGIN
 IF has_function_privilege('anon','public.ozon_independent_accrual_report(date,date)','EXECUTE')
 OR has_table_privilege('authenticated','public.ozon_finance_control_days','SELECT') THEN
  RAISE EXCEPTION 'raw finance was exposed';
 END IF;
END $test$;
SET ROLE authenticated;
DO $test$
BEGIN
 BEGIN
  PERFORM public.ozon_independent_accrual_report('2026-08-01','2026-08-02');
  RAISE EXCEPTION 'nonadmin admitted';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $test$;
SET test.is_admin='yes';
DO $test$
DECLARE r jsonb;
BEGIN
 r:=public.ozon_independent_accrual_report('2026-08-01','2026-08-02');
 IF (r->>'loaded_days')::int<>1 OR r->'missing_days'<>'["2026-08-02"]'::jsonb
 OR (r->'totals'->>'net_cents')::int<>8000 OR (r->'totals'->>'sales_cents')::int<>12500
 OR (r->'totals'->>'returns_cents')::int<>-2500 OR (r->'fees'->0->>'amount_cents')::int<>-800 THEN
  RAISE EXCEPTION 'report totals, gap or fees incorrect: %',r;
 END IF;
 r:=public.ozon_independent_accrual_report('2026-08-02','2026-08-02');
 IF r->'totals'<>'null'::jsonb THEN RAISE EXCEPTION 'empty month treated as zero';END IF;
 BEGIN
  PERFORM public.ozon_independent_accrual_report('2026-08-01','2099-08-02');
  RAISE EXCEPTION 'future dates allowed';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;
 END;
END $test$;
RESET ROLE;
INSERT INTO public.ozon_finance_control_days VALUES ('other',DATE '2026-08-05',now(),'{}','[]');
SET ROLE authenticated;
DO $test$
BEGIN
 BEGIN
  PERFORM public.ozon_independent_accrual_report('2026-08-01','2026-08-02');
  RAISE EXCEPTION 'mixed sellers allowed';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;
 END;
END $test$;
RESET ROLE;
