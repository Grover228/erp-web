-- Additive: no business tables or legacy environment credentials are changed.
create table public.ozon_api_connection_versions (
  id uuid primary key default gen_random_uuid(),
  provider text not null check(provider in ('seller','performance')),
  secret_id uuid not null unique,
  expiry date,
  status text not null default 'staged' check(status in ('staged','active','retired')),
  verified_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table public.ozon_api_connection_versions enable row level security;
revoke all on public.ozon_api_connection_versions from public, anon, authenticated;
grant select on public.ozon_api_connection_versions to service_role;
create unique index ozon_api_active_provider_idx on public.ozon_api_connection_versions(provider) where status='active';

create function public.ozon_api_stage(p_provider text, p_client_id text, p_secret text, p_expiry date)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_secret_id uuid;
begin
 if p_provider not in ('seller','performance') or p_client_id is null or p_secret is null or length(p_secret) not between 1 and 1024 then raise exception 'invalid credential'; end if;
 v_id := gen_random_uuid();
 v_secret_id := vault.create_secret(jsonb_build_object('clientId',p_client_id,'secret',p_secret)::text,'ozon_erp_'||v_id::text,'ERP verified connection',null);
 insert into public.ozon_api_connection_versions(id,provider,secret_id,expiry) values(v_id,p_provider,v_secret_id,p_expiry);
 return v_id;
end; $$;
revoke all on function public.ozon_api_stage(text,text,text,date) from public,anon,authenticated;
grant execute on function public.ozon_api_stage(text,text,text,date) to service_role;

-- Resolver is deliberately service-role only; never return these fields in any client API.
create function public.ozon_api_resolve(p_provider text)
returns jsonb language sql stable security definer set search_path='' as $$
 select d.decrypted_secret::jsonb from public.ozon_api_connection_versions v
 join vault.decrypted_secrets d on d.id=v.secret_id
 where v.provider=p_provider and v.status='active' and (v.expiry is null or v.expiry>=current_date);
$$;
revoke all on function public.ozon_api_resolve(text) from public,anon,authenticated;
grant execute on function public.ozon_api_resolve(text) to service_role;

-- Only the new Performance integration may be activated in this first release.
-- Seller rotation is gated until every current consumer uses the common resolver.
create function public.ozon_api_activate_performance(p_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(197344881);
 if not exists(select 1 from public.ozon_api_connection_versions where id=p_id and provider='performance' and status='staged' and (expiry is null or expiry>=current_date)) then raise exception 'candidate invalid'; end if;
 update public.ozon_api_connection_versions set status='retired' where provider='performance' and status='active';
 update public.ozon_api_connection_versions set status='active' where id=p_id and provider='performance';
end; $$;
revoke all on function public.ozon_api_activate_performance(uuid) from public,anon,authenticated;
grant execute on function public.ozon_api_activate_performance(uuid) to service_role;
