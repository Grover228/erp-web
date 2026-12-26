-- NON-PRODUCTION; additive only after 001/002. No provider report task created.
begin;
create table public.chz_paid_report_daily_evidence (
 id uuid primary key default gen_random_uuid(),
 group_id integer not null references public.chz_wallet_settings(group_id),
 server_report_id text not null,
 row_digest text not null check(row_digest~'^[a-f0-9]{64}$'),
 report_day date not null,
 gtin text not null check(gtin~'^[0-9]{14}$'),
 paid_quantity integer not null check(paid_quantity>=0),
 free_quantity integer not null check(free_quantity>=0),
 correction_quantity integer not null,
 provider_net_kopecks bigint not null,
 independently_confirmed_gross_kopecks bigint,
 scope_state text not null check(scope_state in ('needs_review','aggregate_reconciled')),
 coverage_evidence_ref text,
 checked_at timestamptz not null,
 unique(group_id,server_report_id,row_digest),
 check(scope_state<>'aggregate_reconciled' or (free_quantity=0 and correction_quantity=0 and independently_confirmed_gross_kopecks>=0 and coverage_evidence_ref is not null))
);
create table public.chz_wallet_aggregate_postings (
 id uuid primary key default gen_random_uuid(),
 report_id uuid not null unique references public.chz_paid_report_daily_evidence(id),
 group_id integer not null references public.chz_wallet_settings(group_id),
 report_day date not null,
 gtin text not null check(gtin~'^[0-9]{14}$'),
 actual_posted_reference text not null unique,
 posted_evidence_ref text not null,
 posted_at timestamptz not null,
 amount_kopecks bigint not null check(amount_kopecks>0),
 unique(group_id,report_day,gtin)
);
create table public.chz_pr_aggregate_cost_evidence (
 id uuid primary key default gen_random_uuid(),
 report_id uuid not null references public.chz_paid_report_daily_evidence(id),
 posting_id uuid references public.chz_wallet_aggregate_postings(id),
 production_order_id uuid not null references public.chz_pr_cost_snapshot(production_order_id),
 code_order_id uuid not null unique references public.chz_code_orders(id),
 paid_quantity integer not null check(paid_quantity>0),
 allocated_kopecks bigint not null check(allocated_kopecks>=0),
 basis text not null default 'aggregate_only' check(basis='aggregate_only'),
 unique(report_id,production_order_id,code_order_id)
);
-- Future private atomic provider posting RPC must lock same group across exact + aggregate ledgers,
-- reject reused provider IDs/order IDs across both tables, use paid-CIS report scope/digest and exact
-- operator deposit/debit source. No direct grants. Never assign individual CIS based on aggregate evidence.
do $$ declare rel text; begin
 foreach rel in array array['chz_paid_report_daily_evidence','chz_wallet_aggregate_postings','chz_pr_aggregate_cost_evidence'] loop
 execute format('alter table public.%I enable row level security',rel);
 execute format('revoke all on table public.%I from public,anon,authenticated,service_role',rel);
 end loop;
end $$;
commit;
