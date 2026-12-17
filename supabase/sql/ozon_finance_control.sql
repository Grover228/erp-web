-- Financial control is separate from the existing ledger: no historical operation or cost updates.
create table public.ozon_finance_control_state (
 seller_client_id text primary key,
 lease_token uuid,lease_until timestamptz,
 status text not null default 'idle' check(status in ('idle','running','completed','failed')),
 attempt_at timestamptz,refreshed_at timestamptz,error_summary text,
 check((lease_token is null)=(lease_until is null))
);
create table public.ozon_finance_control_days (
 seller_client_id text not null,day date not null,refreshed_at timestamptz not null,
 raw_accruals jsonb not null check(jsonb_typeof(raw_accruals)='array' and jsonb_array_length(raw_accruals)<=10000),
 summary jsonb not null check(jsonb_typeof(summary)='object'),
 primary key(seller_client_id,day)
);
alter table public.ozon_finance_control_state enable row level security;
alter table public.ozon_finance_control_days enable row level security;
revoke all on public.ozon_finance_control_state,public.ozon_finance_control_days from public,anon,authenticated,service_role;
grant select,insert,update on public.ozon_finance_control_state,public.ozon_finance_control_days to service_role;
create function public.ozon_finance_control_publish(p_seller text,p_lease uuid,p_days jsonb)
returns integer language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare st public.ozon_finance_control_state%rowtype; n integer; t timestamptz:=now();
begin
 select * into st from public.ozon_finance_control_state where seller_client_id=p_seller for update;
 if not found or st.lease_token is distinct from p_lease or st.lease_until<=t then raise exception 'finance lease lost'; end if;
 if jsonb_typeof(p_days)<>'array' or jsonb_array_length(p_days)<>7 then raise exception 'invalid finance window'; end if;
 if exists(select 1 from jsonb_to_recordset(p_days) as x(day date,rows jsonb,summary jsonb)
 where x.day is null or x.day>=(t at time zone 'Europe/Moscow')::date or jsonb_typeof(x.rows) is distinct from 'array'
 or (x.summary->>'count')::int is distinct from jsonb_array_length(x.rows)) then raise exception 'invalid finance day'; end if;
 insert into public.ozon_finance_control_days(seller_client_id,day,refreshed_at,raw_accruals,summary)
 select p_seller,x.day,t,x.rows,x.summary from jsonb_to_recordset(p_days) as x(day date,rows jsonb,summary jsonb)
 on conflict(seller_client_id,day) do update set refreshed_at=excluded.refreshed_at,raw_accruals=excluded.raw_accruals,summary=excluded.summary;
 get diagnostics n=row_count;
 if n<>7 then raise exception 'incomplete finance window'; end if;
 update public.ozon_finance_control_state set status='completed',refreshed_at=t,error_summary=null,lease_token=null,lease_until=null
 where seller_client_id=p_seller and lease_token=p_lease;
 return n;
end $$;
revoke all on function public.ozon_finance_control_publish(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.ozon_finance_control_publish(text,uuid,jsonb) to service_role;
-- Existing operations are single-account; compare by accrual id, not posting number.
create function public.ozon_finance_control_status(p_seller text)
returns jsonb language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 with d as (select * from public.ozon_finance_control_days where seller_client_id=p_seller order by day desc limit 7),
 comparison as (
 select d.day,d.refreshed_at,d.summary,
   (select count(*) from public.ozon_operations o where o.operation_date>=d.day::timestamp at time zone 'UTC' and o.operation_date<(d.day+1)::timestamp at time zone 'UTC') as ledger_count,
   (select coalesce(sum(o.amount),0) from public.ozon_operations o where o.operation_date>=d.day::timestamp at time zone 'UTC' and o.operation_date<(d.day+1)::timestamp at time zone 'UTC') as ledger_net,
   (select coalesce(sum(o.sale_commission),0) from public.ozon_operations o where o.operation_date>=d.day::timestamp at time zone 'UTC' and o.operation_date<(d.day+1)::timestamp at time zone 'UTC') as ledger_commission,
   (select count(*) from jsonb_array_elements(d.raw_accruals) r left join public.ozon_operations o on o.operation_id=r->>'accrual_id' where o.id is null) as missing_in_erp,
   (select count(*) from jsonb_array_elements(d.raw_accruals) r join public.ozon_operations o on o.operation_id=r->>'accrual_id' where o.amount is distinct from (r#>>'{total_amount,amount}')::numeric or o.operation_date::date is distinct from d.day) as changed_in_erp,
   (select count(*) from public.ozon_operations o where o.operation_date>=d.day::timestamp at time zone 'UTC' and o.operation_date<(d.day+1)::timestamp at time zone 'UTC' and not exists(select 1 from jsonb_array_elements(d.raw_accruals) r where r->>'accrual_id'=o.operation_id)) as absent_from_api
 from d)
 select jsonb_build_object('state',(select to_jsonb(s)-'seller_client_id'-'lease_token'-'lease_until' from public.ozon_finance_control_state s where seller_client_id=p_seller),'days',coalesce((select jsonb_agg(to_jsonb(c) order by c.day desc) from comparison c),'[]'::jsonb));
$$;
revoke all on function public.ozon_finance_control_status(text) from public,anon,authenticated;
grant execute on function public.ozon_finance_control_status(text) to service_role;
do $$ begin
 if not exists(select 1 from vault.secrets where name='ozon_finance_control_cron_token') then
  perform vault.create_secret(replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),'ozon_finance_control_cron_token','Independent Ozon finance control');
 end if;
end $$;
create function public.ozon_finance_control_cron_authorized(candidate text)
returns boolean language sql stable security invoker set search_path=pg_catalog,vault,pg_temp
as $$ select coalesce(candidate ~ '^[a-f0-9]{64}$' and exists(select 1 from vault.decrypted_secrets where name='ozon_finance_control_cron_token' and sha256(convert_to(decrypted_secret,'UTF8'))=sha256(convert_to(candidate,'UTF8'))),false) $$;
revoke all on function public.ozon_finance_control_cron_authorized(text) from public,anon,authenticated;
grant execute on function public.ozon_finance_control_cron_authorized(text) to service_role;
