-- PROPOSED ONLY. Review and apply separately; does not schedule HTTP or send anything.
begin;
create table public.erp_signature_push_events (
 event_key text primary key,
 kind text not null check(kind in ('chz_code','fbo_upd')),
 source_id uuid not null,
 active boolean not null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(kind,source_id)
);
create index erp_signature_push_events_active on public.erp_signature_push_events(created_at,event_key) where active;
create table public.erp_signature_push_claims (
 claim_key text not null,
 subscription_id uuid not null,
 user_id uuid not null,
 state text not null default 'claimed' check(state in ('claimed','accepted','failed','skipped')),
 claimed_at timestamptz not null default now(),
 finished_at timestamptz,
 primary key(claim_key,subscription_id)
);
alter table public.erp_signature_push_events enable row level security;
alter table public.erp_signature_push_claims enable row level security;
revoke all on public.erp_signature_push_events,public.erp_signature_push_claims from public,anon,authenticated;
grant select,insert,update on public.erp_signature_push_events,public.erp_signature_push_claims to service_role;

-- Transactional outbox records only identity + eligibility, not KIZ/XML.
-- Existing writes are performed by service role / authorised definer functions.
create function public.erp_signature_event_chz() returns trigger language plpgsql
set search_path=pg_catalog,public as $$
declare v_id uuid; v_active boolean;
begin
 if tg_op='DELETE' then v_id:=old.code_id;v_active:=false;
 else v_id:=new.code_id;v_active:=new.status in ('queued','prepared') and new.physically_confirmed_at is not null; end if;
 insert into public.erp_signature_push_events(event_key,kind,source_id,active)
 values('chz:'||v_id,'chz_code',v_id,v_active)
 on conflict(event_key) do update set active=excluded.active,updated_at=now()
 where erp_signature_push_events.active is distinct from excluded.active;
 return null;
end $$;
create function public.erp_signature_event_upd() returns trigger language plpgsql
set search_path=pg_catalog,public as $$
declare v_id uuid; v_active boolean;
begin
 if tg_op='DELETE' then v_id:=old.id;v_active:=false;
 else v_id:=new.id;v_active:=new.status='ready_to_sign' and new.edo_id is not null
    and new.upstream_status is not distinct from 0 and coalesce(new.last_error,'')=''
    and coalesce(new.returned_hash,'') ~ '^[0-9a-f]{64}$' and coalesce(new.returned_xml_base64,'')<>''
    and new.signing_actor is null and new.signing_requested_at is null; end if;
 insert into public.erp_signature_push_events(event_key,kind,source_id,active)
 values('upd:'||v_id,'fbo_upd',v_id,v_active)
 on conflict(event_key) do update set active=excluded.active,updated_at=now()
 where erp_signature_push_events.active is distinct from excluded.active;
 return null;
end $$;
revoke all on function public.erp_signature_event_chz(),public.erp_signature_event_upd() from public,anon,authenticated;
grant execute on function public.erp_signature_event_chz(),public.erp_signature_event_upd() to service_role;
create trigger erp_signature_outbox_chz after insert or update or delete on public.chz_intro_queue for each row execute function public.erp_signature_event_chz();
create trigger erp_signature_outbox_upd after insert or update or delete on public.edo_lite_supply_upd for each row execute function public.erp_signature_event_upd();

-- Snapshot current eligible items; no historical completed records are queued.
-- The Edge literal release flag remains OFF and cron is not installed in this migration.
insert into public.erp_signature_push_events(event_key,kind,source_id,active)
select 'chz:'||code_id,'chz_code',code_id,true from public.chz_intro_queue
where status in ('queued','prepared') and physically_confirmed_at is not null on conflict do nothing;
insert into public.erp_signature_push_events(event_key,kind,source_id,active)
select 'upd:'||id,'fbo_upd',id,true from public.edo_lite_supply_upd
where status='ready_to_sign' and edo_id is not null and upstream_status=0 and coalesce(last_error,'')=''
 and coalesce(returned_hash,'') ~ '^[0-9a-f]{64}$' and coalesce(returned_xml_base64,'')<>''
 and signing_actor is null and signing_requested_at is null on conflict do nothing;

-- Claims are inserted atomically before the network call; terminal/uncertain
-- claims are never retried automatically, even if the worker crashes.
create function public.erp_signature_claim_events(p_subscription uuid,p_limit integer default 100)
returns table(claim_key text,kind text) language sql
set search_path=pg_catalog,public as $$
 with authorized as (
   select s.id,s.user_id from public.erp_push_subscriptions s
   where s.id=p_subscription and s.enabled
   and (select count(*) from public.employees e where e.auth_user_id=s.user_id)=1
   and exists(select 1 from public.employees e where e.auth_user_id=s.user_id
     and e.is_active is distinct from false and coalesce(nullif(e.app_role,''),e.role)='admin')
 ), candidates as (
   select e.event_key,e.kind,a.id,a.user_id from public.erp_signature_push_events e cross join authorized a
   where e.active and (
      (e.kind='chz_code' and exists(select 1 from public.chz_intro_queue q where q.code_id=e.source_id and q.physically_confirmed_at is not null and q.status in ('queued','prepared')))
      or (e.kind='fbo_upd' and exists(select 1 from public.edo_lite_supply_upd u where u.id=e.source_id and u.status='ready_to_sign'
        and u.edo_id is not null and u.upstream_status=0 and coalesce(u.last_error,'')=''
        and coalesce(u.returned_hash,'') ~ '^[0-9a-f]{64}$' and coalesce(u.returned_xml_base64,'')<>''
        and u.signing_actor is null and u.signing_requested_at is null))
    ) and not exists(select 1 from public.erp_signature_push_claims c
       where c.claim_key=e.event_key and c.subscription_id=a.id)
   order by e.created_at,e.event_key limit greatest(1,least(coalesce(p_limit,100),200))
 ), inserted as (
   insert into public.erp_signature_push_claims(claim_key,subscription_id,user_id)
   select c.event_key,c.id,c.user_id from candidates c
   on conflict on constraint erp_signature_push_claims_pkey do nothing returning erp_signature_push_claims.claim_key
 )
 select i.claim_key,c.kind from inserted i join candidates c on c.event_key=i.claim_key;
$$;

-- 17:00 MSK daily reminder, separately idempotent per enabled subscription and date.
create function public.erp_signature_claim_daily(p_subscription uuid)
returns table(claim_key text,chz_count integer,upd_count integer) language sql
set search_path=pg_catalog,public as $$
 with authorized as (
   select s.id,s.user_id from public.erp_push_subscriptions s
   where s.id=p_subscription and s.enabled
   and extract(hour from now() at time zone 'Europe/Moscow')=17
   and (select count(*) from public.employees e where e.auth_user_id=s.user_id)=1
   and exists(select 1 from public.employees e where e.auth_user_id=s.user_id
     and e.is_active is distinct from false and coalesce(nullif(e.app_role,''),e.role)='admin')
 ), counts as (
   select count(*) filter(where kind='chz_code')::integer as chz,
          count(*) filter(where kind='fbo_upd')::integer as upd
   from public.erp_signature_push_events e where e.active and (
      (e.kind='chz_code' and exists(select 1 from public.chz_intro_queue q where q.code_id=e.source_id and q.physically_confirmed_at is not null and q.status in ('queued','prepared')))
      or (e.kind='fbo_upd' and exists(select 1 from public.edo_lite_supply_upd u where u.id=e.source_id and u.status='ready_to_sign'
        and u.edo_id is not null and u.upstream_status=0 and coalesce(u.last_error,'')=''
        and coalesce(u.returned_hash,'') ~ '^[0-9a-f]{64}$' and coalesce(u.returned_xml_base64,'')<>''
        and u.signing_actor is null and u.signing_requested_at is null))
    )
 ), inserted as (
   insert into public.erp_signature_push_claims(claim_key,subscription_id,user_id)
   select 'daily:'||(now() at time zone 'Europe/Moscow')::date,a.id,a.user_id
   from authorized a cross join counts c where c.chz>0 or c.upd>0
   on conflict on constraint erp_signature_push_claims_pkey do nothing returning erp_signature_push_claims.claim_key
 )
 select i.claim_key,c.chz,c.upd from inserted i cross join counts c;
$$;
revoke all on function public.erp_signature_claim_events(uuid,integer),public.erp_signature_claim_daily(uuid) from public,anon,authenticated;
grant execute on function public.erp_signature_claim_events(uuid,integer),public.erp_signature_claim_daily(uuid) to service_role;
commit;
