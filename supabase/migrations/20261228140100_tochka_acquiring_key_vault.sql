-- Candidate only. No live business tables, payments or webhooks are modified.
begin;
create table public.tochka_acquiring_key_versions(
 id uuid primary key default gen_random_uuid(),
 secret_id uuid not null unique,
 state text not null check(state in ('verified','retired')),
 merchant_count integer not null check(merchant_count between 1 and 500),
 verified_at timestamptz not null default now()
);
alter table public.tochka_acquiring_key_versions enable row level security;
revoke all on public.tochka_acquiring_key_versions from public, anon, authenticated, service_role;
grant select(id,state,merchant_count,verified_at) on public.tochka_acquiring_key_versions to service_role;
create unique index tochka_acquiring_one_verified on public.tochka_acquiring_key_versions(state) where state='verified';

-- The service calls this only after authenticated owner and live read-only bank checks.
-- Data values pass as RPC parameters, never dynamically interpolated SQL.
create function public.tochka_acquiring_stage(p_secret jsonb,p_expected_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare current_id uuid; new_id uuid:=gen_random_uuid(); sid uuid; cnt integer; at_time timestamptz:=now();
begin
 if jsonb_typeof(p_secret) is distinct from 'object'
  or length(coalesce(p_secret->>'token','')) not between 32 and 16384
  or coalesce(p_secret->>'clientId','') !~ '^[A-Za-z0-9_.:-]{1,128}$'
  or coalesce(p_secret->>'customerCode','') !~ '^[A-Za-z0-9]{9}$'
  or jsonb_typeof(p_secret->'merchantIds') is distinct from 'array'
  then raise exception 'invalid credential'; end if;
 cnt:=jsonb_array_length(p_secret->'merchantIds');
 if cnt not between 1 and 500 or exists(select 1 from jsonb_array_elements_text(p_secret->'merchantIds') as m where m !~ '^\d{15}$')
  or (select count(distinct m) from jsonb_array_elements_text(p_secret->'merchantIds') as m)<>cnt
  then raise exception 'invalid merchant list';end if;
 perform pg_advisory_xact_lock(712034921);
 select id into current_id from public.tochka_acquiring_key_versions where state='verified';
 if current_id is distinct from p_expected_id then raise exception 'connection changed' using errcode='40001';end if;
 sid:=vault.create_secret(p_secret::text,'tochka_acquiring_'||new_id::text,'ERP verified acquiring credential (not enabled for payments)');
 update public.tochka_acquiring_key_versions set state='retired' where state='verified';
 insert into public.tochka_acquiring_key_versions(id,secret_id,state,merchant_count,verified_at)
 values(new_id,sid,'verified',cnt,at_time);
 return jsonb_build_object('verified_at',at_time,'merchant_count',cnt);
end; $$;
revoke all on function public.tochka_acquiring_stage(jsonb,uuid) from public,anon,authenticated;
grant execute on function public.tochka_acquiring_stage(jsonb,uuid) to service_role;
-- Explicitly no secret resolver yet. Add one only when payment flow is approved and tested.
commit;
