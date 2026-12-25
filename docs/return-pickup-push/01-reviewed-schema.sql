-- PROPOSED ONLY. No operational inventory/receipt/mirror writes. Review separately.
begin;
create table public.erp_return_pickup_push_claims (
 claim_key text not null,
 subscription_id uuid not null,
 user_id uuid not null,
 state text not null default 'claimed' check(state in ('claimed','accepted','failed','skipped')),
 claimed_at timestamptz not null default now(),
 finished_at timestamptz,
 primary key(claim_key,subscription_id)
);
alter table public.erp_return_pickup_push_claims enable row level security;
revoke all on public.erp_return_pickup_push_claims from public,anon,authenticated;
grant select,insert,update on public.erp_return_pickup_push_claims to service_role;

-- Admin read-only view through an RPC: receipt evidence is protected, so return
-- only actionable rows and minimal safe fields. No raw receipts, customer or KIZ.
create function public.erp_fbs_pickup_ready() returns jsonb language plpgsql stable security definer
set search_path=pg_catalog as $$
declare result jsonb;
begin
 if auth.uid() is null or (select count(*) from public.employees e where e.auth_user_id=auth.uid())<>1
 or not exists(select 1 from public.employees e where e.auth_user_id=auth.uid() and e.is_active is true and e.app_role='admin') then
  raise exception 'admin_required' using errcode='42501';
 end if;
 with eligible as (
  select m.seller_client_id, m.return_id::text as return_id, m.scheme, m.article, m.product_name,
   m.quantity, m.visual_status_code, m.status_changed_at, m.observed_at
  from public.ozon_returns_mirror m where m.scheme='FBS' and m.visual_status_code='ArrivedAtReturnPlace'
  and not exists(select 1 from public.ozon_stock_return_receipts r where r.seller_client_id=m.seller_client_id and r.return_id=m.return_id::text and r.scheme='FBS')
 ), displayed as (select * from eligible order by observed_at desc,status_changed_at desc nulls last,return_id limit 200)
 select jsonb_build_object('total',(select count(*) from eligible),
   'latest_seen',(select max(observed_at) from public.ozon_returns_mirror where scheme='FBS'),
   'rows',coalesce((select jsonb_agg(to_jsonb(d)) from displayed d),'[]'::jsonb)) into result;
 return result;
end $$;
revoke all on function public.erp_fbs_pickup_ready() from public,anon,authenticated;
grant execute on function public.erp_fbs_pickup_ready() to authenticated;

-- Claim the exact event (seller + return ID + Ozon status change moment) for
-- one still-enabled admin subscription before any delivery. Current source
-- must be fresh, ready for pickup, and not physically recorded in ERP.
create function public.erp_claim_fbs_pickup_push(p_subscription uuid,p_limit integer default 100)
returns table(claim_key text,seller_client_id text,return_id text,status_changed_at timestamptz)
language sql set search_path=pg_catalog as $$
 with authorized as (
  select s.id,s.user_id from public.erp_push_subscriptions s where s.id=p_subscription and s.enabled
  and (select count(*) from public.employees e where e.auth_user_id=s.user_id)=1
  and exists(select 1 from public.employees e where e.auth_user_id=s.user_id and e.is_active is true and e.app_role='admin')
 ), eligible as (
  select 'return:'||m.seller_client_id||':'||m.return_id||':'||to_char(m.status_changed_at at time zone 'UTC','YYYYMMDDHH24MISS.US') as event_key,
   m.seller_client_id,m.return_id::text as return_id,m.status_changed_at,a.id,a.user_id
  from public.ozon_returns_mirror m cross join authorized a
  where m.scheme='FBS' and m.visual_status_code='ArrivedAtReturnPlace' and m.status_changed_at is not null and m.status_changed_at<=now()
  and m.observed_at between now()-interval '2 hours' and now()
  and not exists(select 1 from public.ozon_stock_return_receipts r where r.seller_client_id=m.seller_client_id and r.return_id=m.return_id::text and r.scheme='FBS')
 ), batch as (
  select e.* from eligible e where not exists(select 1 from public.erp_return_pickup_push_claims c where c.claim_key=e.event_key and c.subscription_id=e.id)
  order by e.status_changed_at,e.event_key limit greatest(1,least(coalesce(p_limit,100),200))
 ), inserted as (
  insert into public.erp_return_pickup_push_claims(claim_key,subscription_id,user_id)
  select event_key,id,user_id from batch
  on conflict on constraint erp_return_pickup_push_claims_pkey do nothing
  returning erp_return_pickup_push_claims.claim_key
 )
 select i.claim_key,b.seller_client_id,b.return_id,b.status_changed_at from inserted i join batch b on b.event_key=i.claim_key;
$$;
revoke all on function public.erp_claim_fbs_pickup_push(uuid,integer) from public,anon,authenticated;
grant execute on function public.erp_claim_fbs_pickup_push(uuid,integer) to service_role;

-- Baseline: existing visible pickup events are already existing, not new.
-- Mark them skipped for current admin devices at migration; later distinct
-- status change moments are new events. No push or network action here.
insert into public.erp_return_pickup_push_claims(claim_key,subscription_id,user_id,state,finished_at)
select 'return:'||m.seller_client_id||':'||m.return_id||':'||to_char(m.status_changed_at at time zone 'UTC','YYYYMMDDHH24MISS.US'),s.id,s.user_id,'skipped',now()
from public.ozon_returns_mirror m cross join public.erp_push_subscriptions s
where m.scheme='FBS' and m.visual_status_code='ArrivedAtReturnPlace' and m.status_changed_at is not null and s.enabled
and (select count(*) from public.employees e where e.auth_user_id=s.user_id)=1
and exists(select 1 from public.employees e where e.auth_user_id=s.user_id and e.is_active is true and e.app_role='admin')
on conflict on constraint erp_return_pickup_push_claims_pkey do nothing;
commit;
