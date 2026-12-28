-- Isolated one-pilot rollout switch. Both capabilities disabled on creation.
-- Does not update stock, documents, admissions, or any existing relation.
create table public.chz_fbs_hat_pilot_control (
 seller_client_id text primary key check(seller_client_id='2755428'),
 enabled boolean not null default false,
 stock_enabled boolean not null default false,
 check(not stock_enabled or enabled)
);
alter table public.chz_fbs_hat_pilot_control enable row level security;
revoke all on public.chz_fbs_hat_pilot_control from public,anon,authenticated,service_role;
grant select on public.chz_fbs_hat_pilot_control to service_role;
insert into public.chz_fbs_hat_pilot_control(seller_client_id) values('2755428');
