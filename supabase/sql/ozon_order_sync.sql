-- Separate read-only marketplace order mirror, no changes to ERP stock, finance or Ozon order statuses.
create table public.ozon_order_sync_state (
 seller_client_id text not null, scheme text not null check(scheme in ('FBO','FBS')),
 lease_token uuid, lease_until timestamptz,
 attempt_at timestamptz, refreshed_at timestamptz, baseline_at timestamptz,
 status text not null default 'idle' check(status in ('idle','running','completed','failed')),
 error_summary text, order_count integer not null default 0 check(order_count>=0),
 primary key(seller_client_id,scheme),
 check((lease_token is null)=(lease_until is null))
);
create table public.ozon_order_mirror (
 seller_client_id text not null, scheme text not null check(scheme in ('FBO','FBS')),
 posting_number text not null check(length(posting_number) between 1 and 128),
 status text not null, substatus text, order_at timestamptz, shipment_at timestamptz,
 products jsonb not null check(jsonb_typeof(products)='array'),
 first_seen_at timestamptz not null default now(), last_seen_at timestamptz not null default now(),
 primary key(seller_client_id,scheme,posting_number)
);
create index ozon_order_mirror_recent on public.ozon_order_mirror(seller_client_id,scheme,order_at desc);
create table public.ozon_fbs_push_outbox (
 seller_client_id text not null, posting_number text not null,
 subscription_id uuid not null, created_at timestamptz not null default now(),
 state text not null default 'pending' check(state in ('pending','sending','accepted','failed','skipped')),
 attempts integer not null default 0 check(attempts between 0 and 3),
 claimed_at timestamptz, claim_token uuid, finished_at timestamptz,
 primary key(seller_client_id,posting_number,subscription_id)
);
create index ozon_fbs_push_pending on public.ozon_fbs_push_outbox(seller_client_id,state,created_at);
alter table public.ozon_order_sync_state enable row level security;
alter table public.ozon_order_mirror enable row level security;
alter table public.ozon_fbs_push_outbox enable row level security;
revoke all on public.ozon_order_sync_state,public.ozon_order_mirror,public.ozon_fbs_push_outbox from public,anon,authenticated,service_role;
grant select,insert,update on public.ozon_order_sync_state,public.ozon_order_mirror,public.ozon_fbs_push_outbox to service_role;
-- Atomic publication after complete page collection. Initial baseline never notifies old orders.
create function public.ozon_publish_orders(p_seller text,p_scheme text,p_lease uuid,p_rows jsonb)
returns integer language plpgsql security invoker set search_path=pg_catalog,public,pg_temp
as $$
declare st public.ozon_order_sync_state%rowtype; n integer; t timestamptz:=now();
begin
 select * into st from public.ozon_order_sync_state where seller_client_id=p_seller and scheme=p_scheme for update;
 if not found or st.lease_token is distinct from p_lease or st.lease_until<=t then raise exception 'order lease lost'; end if;
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>5000 then raise exception 'invalid order batch'; end if;
 if p_scheme='FBS' and st.baseline_at is not null then
   insert into public.ozon_fbs_push_outbox(seller_client_id,posting_number,subscription_id)
   select p_seller,x.posting_number,s.id
   from jsonb_to_recordset(p_rows) as x(posting_number text,status text,order_at timestamptz)
   cross join public.erp_push_subscriptions s
   where x.status in ('awaiting_packaging','awaiting_deliver')
   and x.order_at >= st.baseline_at-interval '10 minutes'
   and not exists(select 1 from public.ozon_order_mirror o where o.seller_client_id=p_seller and o.scheme='FBS' and o.posting_number=x.posting_number)
   and s.enabled and exists(select 1 from public.employees e where e.auth_user_id=s.user_id and coalesce(e.app_role,e.role)='admin')
   on conflict do nothing;
 end if;
 insert into public.ozon_order_mirror(seller_client_id,scheme,posting_number,status,substatus,order_at,shipment_at,products,last_seen_at)
 select p_seller,p_scheme,x.posting_number,x.status,x.substatus,x.order_at,x.shipment_at,x.products,t
 from jsonb_to_recordset(p_rows) as x(posting_number text,status text,substatus text,order_at timestamptz,shipment_at timestamptz,products jsonb)
 on conflict(seller_client_id,scheme,posting_number) do update set status=excluded.status,substatus=excluded.substatus,order_at=excluded.order_at,shipment_at=excluded.shipment_at,products=excluded.products,last_seen_at=t;
 get diagnostics n=row_count;
 update public.ozon_order_sync_state set status='completed',refreshed_at=t,baseline_at=coalesce(baseline_at,attempt_at,t),order_count=n,error_summary=null,lease_token=null,lease_until=null
 where seller_client_id=p_seller and scheme=p_scheme and lease_token=p_lease;
 return n;
end $$;
revoke all on function public.ozon_publish_orders(text,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.ozon_publish_orders(text,text,uuid,jsonb) to service_role;
-- Dedicated scheduler credential; value never returned to client.
do $$ begin
 if not exists(select 1 from vault.secrets where name='ozon_order_cron_token') then
  perform vault.create_secret(replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),'ozon_order_cron_token','Ozon order polling');
 end if;
end $$;
create function public.ozon_order_cron_authorized(candidate text)
returns boolean language sql stable security invoker set search_path=pg_catalog,vault,pg_temp
as $$ select coalesce(candidate ~ '^[a-f0-9]{64}$' and exists(select 1 from vault.decrypted_secrets where name='ozon_order_cron_token' and sha256(convert_to(decrypted_secret,'UTF8'))=sha256(convert_to(candidate,'UTF8'))),false) $$;
revoke all on function public.ozon_order_cron_authorized(text) from public,anon,authenticated;
grant execute on function public.ozon_order_cron_authorized(text) to service_role;
