-- Additive task evidence. Never store a KIZ, payload or customer information in this journal.
create table public.ozon_fbs_kiz_task_observations (
 seller_client_id text not null,posting_number text not null,sku text not null,warehouse_id text not null,
 state text not null check(state in ('bound','required')),observed_at timestamptz not null,
 primary key(seller_client_id,posting_number)
);
alter table public.ozon_fbs_kiz_task_observations enable row level security;
revoke all on public.ozon_fbs_kiz_task_observations from public,anon,authenticated;
grant select,insert,update on public.ozon_fbs_kiz_task_observations to service_role;

-- Same single daily claim, two independently verified counts; null is unknown, never zero.
alter table public.chz_intro_reminder_claims alter column code_count drop not null, add column scan_count integer check(scan_count>=0), add column scan_unknown integer check(scan_unknown>=0);
