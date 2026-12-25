-- ERP ONLY; additive isolated state, no operational tables changed.
begin;
create table public.erp_support_feed_state(singleton bool primary key default true check(singleton),observed_at timestamptz not null);
create table public.erp_support_events(id text primary key check(id ~ '^[1-9][0-9]{0,18}$'),at timestamptz not null,waiting boolean not null);
create table public.erp_support_push_outbox(event_id text references public.erp_support_events(id),subscription_id uuid not null,user_id uuid not null,
 state text not null default 'pending' check(state in ('pending','claimed','accepted','failed','skipped')),claimed_at timestamptz,finished_at timestamptz,primary key(event_id,subscription_id));
alter table public.erp_support_feed_state enable row level security;
alter table public.erp_support_events enable row level security;
alter table public.erp_support_push_outbox enable row level security;
revoke all on public.erp_support_feed_state,public.erp_support_events,public.erp_support_push_outbox from public,anon,authenticated;
grant select,insert,update on public.erp_support_feed_state,public.erp_support_events,public.erp_support_push_outbox to service_role;
create function public.erp_support_ingest_snapshot(p_snapshot jsonb) returns jsonb language plpgsql set search_path=pg_catalog as $$
declare baseline bool; prev timestamptz; observed timestamptz:=(p_snapshot->>'observedAt')::timestamptz;
begin
 perform pg_advisory_xact_lock(87246119);
 select observed_at into prev from public.erp_support_feed_state where singleton;
 baseline:=prev is null;
 if observed is null or observed not between now()-interval '2 minutes' and now()+interval '15 seconds' or jsonb_typeof(p_snapshot->'events') is distinct from 'array' or jsonb_array_length(p_snapshot->'events')>4000 then raise exception 'invalid_feed'; end if;
 if exists(select 1 from jsonb_array_elements(p_snapshot->'events') x
 where jsonb_typeof(x) is distinct from 'object' or (select count(*) from jsonb_object_keys(x))<>3
 or jsonb_typeof(x->'id') is distinct from 'string' or (x->>'id') !~ '^[1-9][0-9]{0,18}$'
 or (x->>'id')::numeric>9223372036854775807 or jsonb_typeof(x->'at') is distinct from 'string'
 or (x->>'at')::timestamptz is null or (x->>'at')::timestamptz>observed or jsonb_typeof(x->'waiting') is distinct from 'boolean')
 or exists(select 1 from jsonb_array_elements(p_snapshot->'events') x group by x->>'id' having count(*)>1)
 then raise exception 'invalid_event'; end if;
 if prev is not null and observed<=prev then return jsonb_build_object('ok',true,'baseline',false); end if;
 -- Full snapshots must not suddenly lose historical IDs; no false zero.
 if exists(select 1 from public.erp_support_events e where not exists(select 1 from jsonb_array_elements(p_snapshot->'events') x where x->>'id'=e.id and (x->>'at')::timestamptz=e.at)) then raise exception 'incomplete_feed'; end if;
 with added as (
 insert into public.erp_support_events(id,at,waiting)
 select x->>'id',(x->>'at')::timestamptz,(x->>'waiting')::bool from jsonb_array_elements(p_snapshot->'events') x
 on conflict(id) do nothing returning id
 )
 insert into public.erp_support_push_outbox(event_id,subscription_id,user_id)
 select a.id,s.id,s.user_id from added a cross join public.erp_push_subscriptions s
 where not baseline and s.enabled and (select count(*) from public.employees e where e.auth_user_id=s.user_id)=1
 and exists(select 1 from public.employees e where e.auth_user_id=s.user_id and e.is_active and e.app_role='admin')
 and exists(select 1 from public.user_profiles p where p.id=s.user_id and p.role_code='admin' and p.is_active)
 on conflict do nothing;
 update public.erp_support_events e set waiting=(x->>'waiting')::bool from jsonb_array_elements(p_snapshot->'events') x where e.id=x->>'id';
 insert into public.erp_support_feed_state(singleton,observed_at) values(true,observed) on conflict(singleton) do update set observed_at=excluded.observed_at;
 return jsonb_build_object('ok',true,'baseline',baseline);
end $$;
create function public.erp_support_authorized_device(p_subscription uuid,p_user uuid)
returns table(id uuid,user_id uuid,endpoint text,p256dh text,auth text) language sql stable set search_path=pg_catalog as $$
 select s.id,s.user_id,s.endpoint,s.p256dh,s.auth from public.erp_push_subscriptions s where s.id=p_subscription and s.user_id=p_user and s.enabled
 and (select count(*) from public.employees e where e.auth_user_id=s.user_id)=1
 and exists(select 1 from public.employees e where e.auth_user_id=s.user_id and e.is_active and e.app_role='admin')
 and exists(select 1 from public.user_profiles p where p.id=s.user_id and p.role_code='admin' and p.is_active)
$$;
create function public.erp_support_claim_next(p_limit integer default 100) returns table(event_id text,subscription_id uuid,user_id uuid) language sql set search_path=pg_catalog as $$
 with candidates as (
 select o.event_id,o.subscription_id from public.erp_support_push_outbox o where o.state='pending' order by o.event_id::bigint
 limit greatest(1,least(100,coalesce(p_limit,100))) for update skip locked
 ), claimed as (
 update public.erp_support_push_outbox o set state='claimed',claimed_at=now() from candidates c where o.event_id=c.event_id and o.subscription_id=c.subscription_id and o.state='pending' returning o.event_id,o.subscription_id,o.user_id
 ) select * from claimed
$$;
create function public.erp_support_read_summary() returns jsonb language plpgsql security definer stable set search_path=pg_catalog as $$
declare latest timestamptz;
begin
 if public.erp_is_admin() is distinct from true or auth.uid() is null
 or (select count(*) from public.employees e where e.auth_user_id=auth.uid())<>1
 or not exists(select 1 from public.employees e where e.auth_user_id=auth.uid() and e.is_active and e.app_role='admin')
 then raise exception 'admin_required' using errcode='42501'; end if;
 select observed_at into latest from public.erp_support_feed_state where singleton;
 if latest is null or latest<now()-interval '5 minutes' then return jsonb_build_object('ok',false,'code','feed_unavailable'); end if;
 return jsonb_build_object('ok',true,'waitingDialogs',(select count(*) from public.erp_support_events where waiting),
 'events',coalesce((select jsonb_agg(jsonb_build_object('id',id,'at',at,'waiting',waiting) order by id::bigint desc) from public.erp_support_events),'[]'::jsonb));
end $$;
revoke all on function public.erp_support_ingest_snapshot(jsonb),public.erp_support_authorized_device(uuid,uuid),public.erp_support_claim_next(integer),public.erp_support_read_summary() from public,anon,authenticated;
grant execute on function public.erp_support_ingest_snapshot(jsonb),public.erp_support_authorized_device(uuid,uuid),public.erp_support_claim_next(integer) to service_role;
grant execute on function public.erp_support_read_summary() to authenticated;
commit;
