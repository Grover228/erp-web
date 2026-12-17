DO $$ BEGIN
 IF has_function_privilege('authenticated','public.ozon_cutover_preview(text,date)','EXECUTE') THEN RAISE EXCEPTION 'unsafe grant';END IF;
END $$;
SET ROLE service_role;
DO $$ DECLARE r jsonb;BEGIN
 r:=public.ozon_cutover_preview('seller',(now() AT TIME ZONE 'UTC')::date-1);
 IF r->>'quantity'<>'3' OR r->>'revenue'<>'31' OR r->>'historicalDifferences'<>'0' OR r->>'overlapSaleDifferences'<>'0' OR r->>'openOrders'<>'1' OR r->>'preBoundaryOrders'<>'2' OR r->>'canActivate'<>'false' OR r#>>'{articles,0,projected}'<>'-1' THEN RAISE EXCEPTION 'unexpected baseline %',r;END IF;
END $$;
RESET ROLE;
UPDATE public.ozon_finance_control_days SET raw_accruals=jsonb_set(raw_accruals,'{0,posting,products,0,quantity}','3') WHERE day=(now() AT TIME ZONE 'UTC')::date-2;
UPDATE public.customer_shipment_items SET quantity=2;
SET ROLE service_role;
DO $$ DECLARE r jsonb;BEGIN
 r:=public.ozon_cutover_preview('seller',(now() AT TIME ZONE 'UTC')::date-1);
 IF r->>'overlapSaleDifferences'<>'2' OR r->>'historicalDifferences'<>'1' OR r->>'canActivate'<>'false' THEN RAISE EXCEPTION 'missed differences %',r;END IF;
END $$;
RESET ROLE;
INSERT INTO public.ozon_stock_posting_control VALUES(true);
SET ROLE service_role;
DO $$ BEGIN
 BEGIN INSERT INTO public.ozon_erp_reports(date_from,date_to) VALUES(current_date,current_date);RAISE EXCEPTION 'unexpected legacy report';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'legacy_report_blocked_by_auto_stock' THEN RAISE;END IF;END;
END $$;
RESET ROLE;
UPDATE public.ozon_stock_posting_control SET enabled=false;
SET ROLE service_role;
INSERT INTO public.ozon_erp_reports(date_from,date_to) VALUES(current_date,current_date);
RESET ROLE;
