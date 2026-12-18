-- Isolated test database only.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE FUNCTION public.erp_is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT coalesce(current_setting('test.is_admin',true),'')='yes';
$$;
CREATE TABLE public.ozon_finance_control_days (
 seller_client_id text NOT NULL,day date NOT NULL,refreshed_at timestamptz NOT NULL,
 summary jsonb NOT NULL,raw_accruals jsonb NOT NULL,PRIMARY KEY(seller_client_id,day)
);
INSERT INTO public.ozon_finance_control_days VALUES (
 'seller',DATE '2026-08-01',TIMESTAMPTZ '2026-08-02 12:00+00',
 '{"count":2,"net":8000,"sales":10000,"commission":-1200,"services":-800,"bonus":0,"residual":0,"differing_rows":0,"unclassified_rows":0,"missing_commission":0,"commission_conflicts":0,"fees":[{"type_id":"32","amount":-800,"count":1}]}',
 '[{"accrued_category":"POSTING","posting":{"products":[{"commission":{"sale_amount":{"amount":"125","currency":"RUB"}}}]}},{"accrued_category":"POSTING","posting":{"products":[{"commission":{"sale_amount":{"amount":"-25","currency":"RUB"}}}]}}]'
);
