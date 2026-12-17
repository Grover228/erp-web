-- Independent locality history, never alters stock, production, or finance.
create table public.ozon_locality_state (
 seller_client_id text primary key,lease_token uuid,lease_until timestamptz,status text not null default 'idle' check(status in ('idle','running','completed','failed')),attempt_at timestamptz,refreshed_at timestamptz,error_summary text,
 check((lease_token is null)=(lease_until is null))
);
create table public.ozon_locality_snapshots (
 seller_client_id text not null,snapshot_day date not null,refreshed_at timestamptz not null,payload jsonb not null check(jsonb_typeof(payload)='object'),primary key(seller_client_id,snapshot_day)
);
alter table public.ozon_locality_state enable row level security;
alter table public.ozon_locality_snapshots enable row level security;
revoke all on public.ozon_locality_state,public.ozon_locality_snapshots from public,anon,authenticated,service_role;
grant select,insert,update on public.ozon_locality_state to service_role;
grant select,insert on public.ozon_locality_snapshots to service_role;
create function public.ozon_locality_publish(p_seller text,p_lease uuid,p_day date,p_payload jsonb)
returns integer language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare st public.ozon_locality_state%rowtype;t timestamptz:=now();
begin
 select * into st from public.ozon_locality_state where seller_client_id=p_seller for update;
 if not found or st.lease_token is distinct from p_lease or st.lease_until<=t then raise exception 'locality lease lost';end if;
 if p_day<>(t at time zone 'Europe/Moscow')::date or jsonb_typeof(p_payload->'rows') is distinct from 'array' or jsonb_typeof(p_payload->'raw_rows') is distinct from 'array' or jsonb_array_length(p_payload->'rows')<>jsonb_array_length(p_payload->'raw_rows') or (p_payload#>>'{period,to}')::date is distinct from p_day-1 or (p_payload#>>'{period,from}')::date is distinct from p_day-30 then raise exception 'locality payload invalid';end if;
 insert into public.ozon_locality_snapshots values(p_seller,p_day,t,p_payload) on conflict do nothing;
 update public.ozon_locality_state set status='completed',refreshed_at=t,error_summary=null,lease_token=null,lease_until=null where seller_client_id=p_seller and lease_token=p_lease;
 return 1;
end $$;
revoke all on function public.ozon_locality_publish(text,uuid,date,jsonb) from public,anon,authenticated;
grant execute on function public.ozon_locality_publish(text,uuid,date,jsonb) to service_role;
-- Global SKU metrics repeat on warehouses; conflicting values become null, never summed.
create function public.ozon_locality_status(p_seller text)
returns jsonb language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
with latest as (select * from public.ozon_locality_snapshots where seller_client_id=p_seller order by snapshot_day desc limit 1),
 stock as (select id,snapshot_day,finished_at,requested_skus,returned_skus from public.ozon_analytics_stock_runs where seller_client_id=p_seller and status='completed' order by snapshot_day desc limit 1),
 turnover as (select sku,max(offer_id) article,sum(available_stock_count) available,count(*) filter(where available_stock_count is null) unknown_available,
 case when count(distinct ads)=1 then min(ads) end ads,case when count(distinct idc)=1 then min(idc) end idc,
 case when count(distinct turnover_grade)=1 then min(turnover_grade) end grade,
 case when count(distinct days_without_sales)=1 then min(days_without_sales) end idle,
 (count(distinct ads)>1 or count(distinct idc)>1 or count(distinct turnover_grade)>1 or count(distinct days_without_sales)>1) conflict
 from public.ozon_analytics_stock_rows where run_id=(select id from stock) group by sku)
 select jsonb_build_object('state',(select to_jsonb(s)-'seller_client_id'-'lease_token'-'lease_until' from public.ozon_locality_state s where seller_client_id=p_seller),
 'latest',(select jsonb_build_object('day',snapshot_day,'refreshed_at',refreshed_at,'payload',payload-'raw_total'-'raw_rows') from latest),
 'stock',(select to_jsonb(stock)-'id' from stock),'turnover',coalesce((select jsonb_agg(to_jsonb(t) order by available desc nulls last) from turnover t),'[]'::jsonb));
$$;
revoke all on function public.ozon_locality_status(text) from public,anon,authenticated;
grant execute on function public.ozon_locality_status(text) to service_role;
do $$ begin if not exists(select 1 from vault.secrets where name='ozon_locality_cron_token') then perform vault.create_secret(replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),'ozon_locality_cron_token','Independent locality snapshot');end if;end $$;
create function public.ozon_locality_cron_authorized(candidate text) returns boolean language sql stable security invoker set search_path=pg_catalog,vault,pg_temp as $$ select coalesce(candidate ~ '^[a-f0-9]{64}$' and exists(select 1 from vault.decrypted_secrets where name='ozon_locality_cron_token' and sha256(convert_to(decrypted_secret,'UTF8'))=sha256(convert_to(candidate,'UTF8'))),false) $$;
revoke all on function public.ozon_locality_cron_authorized(text) from public,anon,authenticated;
grant execute on function public.ozon_locality_cron_authorized(text) to service_role;
