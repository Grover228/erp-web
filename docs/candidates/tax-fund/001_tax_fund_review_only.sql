-- CANDIDATE ONLY. Do not apply until verified regime, source ingestion and account scope are agreed.
-- No seed rows; no existing financial/account/receipt updates; no live migration.
create table public.erp_tax_fund_config (
  tax_year integer primary key check (tax_year=2027),
  owner_id uuid not null references auth.users(id),
  enabled boolean not null default false,
  regime text not null check (regime='usn_income_6'),
  effective_date date not null check (effective_date=date '2027-01-01'),
  no_employees boolean not null,
  vat_exempt_confirmed boolean not null,
  transition_evidence text not null check (length(transition_evidence) between 1 and 200),
  deduct_additional boolean not null,
  liquid_account_ids uuid[] not null default '{}',
  reviewed_at timestamptz not null,
  check (not enabled or (no_employees and vat_exempt_confirmed and reviewed_at>=timestamptz '2027-01-01 00:00:00+03'))
);
create table public.erp_tax_fund_reconciliation (
  id uuid primary key default gen_random_uuid(),
  tax_year integer not null references public.erp_tax_fund_config(tax_year),
  revision bigint not null check (revision>0),
  predecessor_id uuid references public.erp_tax_fund_reconciliation(id),
  cash_through date not null check(cash_through between date '2027-01-01' and date '2027-12-31'),
  ens_through date not null check(ens_through>=date '2027-01-01'),
  cash_evidence text not null check(length(cash_evidence) between 1 and 200),
  ens_evidence text not null check(length(ens_evidence) between 1 and 200),
  complete boolean not null check(complete),
  ens_complete boolean not null check(ens_complete),
  receipts jsonb not null check(jsonb_typeof(receipts)='array' and jsonb_array_length(receipts)<=30000),
  payments jsonb not null check(jsonb_typeof(payments)='array' and jsonb_array_length(payments)<=1000),
  content_sha256 text not null check(content_sha256 ~ '^[0-9a-f]{64}$'),
  confirmed_by uuid not null references auth.users(id),
  confirmed_at timestamptz not null,
  unique(tax_year,revision),unique(tax_year,content_sha256)
);
alter table public.erp_tax_fund_config enable row level security;
alter table public.erp_tax_fund_reconciliation enable row level security;
revoke all on public.erp_tax_fund_config,public.erp_tax_fund_reconciliation from public,anon,authenticated;
grant select on public.erp_tax_fund_config,public.erp_tax_fund_reconciliation to service_role;
-- Candidate Edge is read-only. No direct authenticated grants. No INSERT RPC in this first review-only step.
-- Future trusted import: lock config row, authenticate exact owner and active admin; validate full cumulative
-- register using cash event canonical IDs across channels, payment allocation IDs, predecessor revision,
-- coverage and evidence; produce SHA server-side; append immutable revision with idempotent exact digest.
-- Never infer the paid tax from ENP deposit, or select accounts by descriptive name.
-- Rollback before live use: leave gate false; future historical confirmed reconciliation is never deleted.
