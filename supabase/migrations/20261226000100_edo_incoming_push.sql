-- Additive isolated notification journal; no document, signature, stock, or financial writes.
begin;
create table public.erp_edo_incoming_push_baseline (
 owner_id uuid primary key, last_success_at timestamptz not null default now()
);
create table public.erp_edo_incoming_push_events (
 owner_id uuid not null, document_key text not null check(document_key ~ '^[0-9a-f]{64}$'),
 pending boolean not null default true, baseline boolean not null, first_seen_at timestamptz not null default now(), last_seen_at timestamptz not null default now(),
 primary key(owner_id,document_key)
);
create table public.erp_edo_incoming_push_claims (
 owner_id uuid not null, subscription_id uuid not null, claim_key text not null, state text not null default 'claimed' check(state in ('claimed','accepted','failed','skipped')),
 created_at timestamptz not null default now(), finished_at timestamptz,
 primary key(owner_id,subscription_id,claim_key)
);
alter table public.erp_edo_incoming_push_baseline enable row level security;
alter table public.erp_edo_incoming_push_events enable row level security;
alter table public.erp_edo_incoming_push_claims enable row level security;
revoke all on public.erp_edo_incoming_push_baseline,public.erp_edo_incoming_push_events,public.erp_edo_incoming_push_claims from public,anon,authenticated;
grant select on public.erp_edo_incoming_push_baseline,public.erp_edo_incoming_push_events to service_role;
grant select,update on public.erp_edo_incoming_push_claims to service_role;
create function public.erp_edo_incoming_push_owner_valid(p_owner uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select p_owner is not null and (select count(*) from public.employees where auth_user_id=p_owner)=1
 and exists(select 1 from public.employees where auth_user_id=p_owner and app_role='admin' and is_active=true)
 and exists(select 1 from public.edo_lite_auth_state where user_id=p_owner and unified_token is not null and expires_at>now());
$$;
create function public.erp_edo_incoming_push_sync(p_owner uuid,p_keys text[]) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare initial boolean; n integer;
begin
 if not public.erp_edo_incoming_push_owner_valid(p_owner) then raise exception 'EDO owner unavailable'; end if;
 if p_keys is null or cardinality(p_keys)>2000 or exists(select 1 from unnest(p_keys) k where k is null or k!~'^[0-9a-f]{64}$') or (select count(distinct k) from unnest(p_keys) k)<>cardinality(p_keys) then raise exception 'Invalid archive snapshot'; end if;
 perform pg_advisory_xact_lock(hashtextextended('erp-edo-incoming-push:'||p_owner::text,0));
 initial:=not exists(select 1 from public.erp_edo_incoming_push_baseline where owner_id=p_owner);
 insert into public.erp_edo_incoming_push_events(owner_id,document_key,pending,baseline)
 select p_owner,k,true,initial from unnest(p_keys) k
 on conflict(owner_id,document_key) do update set pending=true,last_seen_at=now();
 update public.erp_edo_incoming_push_events set pending=false,last_seen_at=now() where owner_id=p_owner and pending and not(document_key=any(p_keys));
 insert into public.erp_edo_incoming_push_baseline(owner_id,last_success_at) values(p_owner,now())
 on conflict(owner_id) do update set last_success_at=excluded.last_success_at;
 return jsonb_build_object('baseline',initial,'pending',cardinality(p_keys));
end $$;
create function public.erp_edo_incoming_push_claim(p_owner uuid,p_subscription uuid,p_daily boolean)
returns table(claim_key text,document_count integer) language plpgsql security definer set search_path=pg_catalog,public as $$
declare n integer; key text; current_day text;
begin
 if not public.erp_edo_incoming_push_owner_valid(p_owner) or not exists(select 1 from public.erp_push_subscriptions where id=p_subscription and user_id=p_owner and enabled=true) then raise exception 'Subscription unavailable'; end if;
 perform pg_advisory_xact_lock(hashtextextended('erp-edo-incoming-push:'||p_owner::text,0));
 if not exists(select 1 from public.erp_edo_incoming_push_baseline where owner_id=p_owner and last_success_at>now()-interval '5 minutes') then return; end if;
 if p_daily then
   if extract(hour from now() at time zone 'Europe/Moscow')<>17 then return; end if;
   select count(*) into n from public.erp_edo_incoming_push_events e where e.owner_id=p_owner and e.pending;
   if n=0 then return; end if;
   current_day:=(now() at time zone 'Europe/Moscow')::date::text;
   key:='daily:'||current_day;
   return query insert into public.erp_edo_incoming_push_claims as c(owner_id,subscription_id,claim_key) values(p_owner,p_subscription,key)
     on conflict do nothing returning c.claim_key,n;
 else
   return query with new_events as (
    select e.document_key from public.erp_edo_incoming_push_events e where e.owner_id=p_owner and e.pending and not e.baseline
    and not exists(select 1 from public.erp_edo_incoming_push_claims c where c.owner_id=p_owner and c.subscription_id=p_subscription and c.claim_key=e.document_key)
    order by e.first_seen_at,e.document_key limit 100)
   insert into public.erp_edo_incoming_push_claims as c(owner_id,subscription_id,claim_key)
     select p_owner,p_subscription,document_key from new_events
     on conflict do nothing returning c.claim_key,1;
 end if;
end $$;
revoke all on function public.erp_edo_incoming_push_owner_valid(uuid),public.erp_edo_incoming_push_sync(uuid,text[]),public.erp_edo_incoming_push_claim(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.erp_edo_incoming_push_owner_valid(uuid),public.erp_edo_incoming_push_sync(uuid,text[]),public.erp_edo_incoming_push_claim(uuid,uuid,boolean) to service_role;
commit;
