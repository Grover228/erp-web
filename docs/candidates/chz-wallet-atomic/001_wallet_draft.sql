-- NON-PRODUCTION PROPOSAL. No seeds, no historical updates, no existing relation changes.
-- Review all function/permissions separately before deployment; no writes exposed.
begin;
create table public.chz_wallet_settings (
  group_id integer primary key check(group_id=1),
  enabled boolean not null default false,
  cutover_at timestamptz,
  opening_kopecks bigint check(opening_kopecks>=0),
  opening_observed_at timestamptz,
  opening_source text,
  check(not enabled or (cutover_at is not null and opening_kopecks is not null and opening_observed_at=cutover_at and opening_source is not null))
);
create table public.chz_marking_rate_evidence (
  id uuid primary key default gen_random_uuid(),
  group_id integer not null check(group_id=1),
  currency text not null default 'RUB' check(currency='RUB'),
  source_kind text not null check(source_kind in ('official_tariff','confirmed_billed_unit')),
  source_ref text not null check(length(source_ref)>0),
  effective_at timestamptz not null,
  verified_at timestamptz not null check(verified_at>=effective_at),
  valid_until timestamptz check(valid_until>effective_at),
  unit_kopecks integer not null check(unit_kopecks>0),
  source_digest text not null check(source_digest~'^[0-9a-f]{64}$'),
  unique(group_id,source_kind,source_ref,effective_at,source_digest)
);
create table public.chz_marking_product_policy (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id),
  tech_card_id uuid not null references public.tech_cards(id),
  revision integer not null check(revision>0),
  product_group_id integer not null check(product_group_id=1),
  marked boolean not null,
  -- Current cost source for replacement. No name heuristics.
  consumable_id uuid references public.consumables(id),
  verified_gtin_lines jsonb not null check(jsonb_typeof(verified_gtin_lines)='array'),
  evidence_ref text not null check(length(evidence_ref)>0),
  effective_at timestamptz not null,
  verified_at timestamptz not null check(verified_at>=effective_at),
  unique(product_id,tech_card_id,revision)
);
create table public.chz_pr_cost_snapshot (
  production_order_id uuid primary key references public.production_orders(id),
  policy_id uuid not null references public.chz_marking_product_policy(id),
  rate_evidence_id uuid references public.chz_marking_rate_evidence(id),
  snapshot_at timestamptz not null,
  tariff_status text not null check(tariff_status in ('confirmed','planned_unverified')),
  unit_kopecks integer not null check(unit_kopecks>0),
  qty integer not null check(qty>=0),
  planned_kopecks bigint not null check(planned_kopecks>=0),
  lines jsonb not null check(jsonb_typeof(lines)='array'),
  check((tariff_status='confirmed')=(rate_evidence_id is not null)),
  check(planned_kopecks=unit_kopecks::bigint*qty)
);
create table public.chz_wallet_event (
  id uuid primary key default gen_random_uuid(),
  group_id integer not null references public.chz_wallet_settings(group_id),
  event_kind text not null check(event_kind in ('bank_topup','provider_credit','provider_charge')),
  observed_at timestamptz not null,
  occurred_at timestamptz not null check(occurred_at<=observed_at),
  amount_kopecks bigint not null check(amount_kopecks>0),
  bank_reference text,
  finance_transaction_id uuid unique references public.finance_transactions(id),
  bank_event_id uuid unique references public.chz_wallet_event(id),
  provider_reference text,
  evidence_kind text not null check(evidence_kind in ('bank_confirmed','operator_credit','operator_charge_record','operator_document_exact_order')),
  evidence_digest text not null check(evidence_digest~'^[0-9a-f]{64}$'),
  erp_order_id uuid references public.chz_code_orders(id),
  external_order_id text,
  paid_quantity integer check(paid_quantity>0),
  unique(group_id,provider_reference),
  unique(group_id,bank_reference),
  check(
    (event_kind='bank_topup' and bank_reference is not null and finance_transaction_id is not null and bank_event_id is null and provider_reference is null and erp_order_id is null and external_order_id is null and paid_quantity is null and evidence_kind='bank_confirmed')
    or (event_kind='provider_credit' and bank_reference is null and finance_transaction_id is null and bank_event_id is not null and provider_reference is not null and erp_order_id is null and external_order_id is null and paid_quantity is null and evidence_kind='operator_credit')
    or (event_kind='provider_charge' and bank_reference is null and finance_transaction_id is null and bank_event_id is null and provider_reference is not null and erp_order_id is not null and external_order_id is not null and paid_quantity is not null and evidence_kind in ('operator_charge_record','operator_document_exact_order'))
  )
);
create table public.chz_paid_cis_cost (
  code_id uuid primary key references public.chz_marking_codes(id),
  charge_event_id uuid not null references public.chz_wallet_event(id),
  cost_kopecks bigint not null check(cost_kopecks>=0),
  observed_at timestamptz not null
);
-- Only later owner-authorized private server RPC can expose read projections or book events.
-- No direct client/anon access. All tables start empty and no service role insert grant.
do $$
declare rel text;
begin
 foreach rel in array array['chz_wallet_settings','chz_marking_rate_evidence','chz_marking_product_policy','chz_pr_cost_snapshot','chz_wallet_event','chz_paid_cis_cost'] loop
  execute format('alter table public.%I enable row level security',rel);
  execute format('revoke all on table public.%I from public,anon,authenticated,service_role',rel);
 end loop;
end $$;
commit;
