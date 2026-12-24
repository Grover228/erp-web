-- Isolated from Seller/Performance credentials, inventory, orders and finances.
-- Apply only after review. No secret is embedded here.
create table public.ozon_delivery_oauth_state (
  state_hash text primary key check (length(state_hash)=64),
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp()
);
create table public.ozon_delivery_oauth_token (
  id boolean primary key default true check(id),
  secret_id uuid not null unique,
  access_expires timestamptz not null,
  lease uuid,
  lease_until timestamptz,
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.ozon_delivery_oauth_state enable row level security;
alter table public.ozon_delivery_oauth_token enable row level security;
revoke all on public.ozon_delivery_oauth_state, public.ozon_delivery_oauth_token from public,anon,authenticated,service_role;

create function public.ozon_delivery_begin_state(p_hash text)
returns void language plpgsql security definer set search_path='' as $$
begin
  delete from public.ozon_delivery_oauth_state where expires_at<=clock_timestamp();
  insert into public.ozon_delivery_oauth_state(state_hash,expires_at) values(p_hash,clock_timestamp()+interval '5 minutes');
end; $$;
create function public.ozon_delivery_consume_state(p_hash text)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_count integer;
begin
  delete from public.ozon_delivery_oauth_state where state_hash=p_hash and expires_at>clock_timestamp();
  get diagnostics v_count = row_count;
  return v_count=1;
end; $$;
-- Atomically acquire token-refresh lease. OAuth refresh rotates the refresh token.
create function public.ozon_delivery_acquire_token(p_lease uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v public.ozon_delivery_oauth_token%rowtype; v_payload jsonb;
begin
  perform pg_advisory_xact_lock(197344883);
  select * into v from public.ozon_delivery_oauth_token where id;
  if not found then return jsonb_build_object('status','missing'); end if;
  select decrypted_secret::jsonb into v_payload from vault.decrypted_secrets where id=v.secret_id;
  if v.access_expires>clock_timestamp()+interval '2 minutes' then return jsonb_build_object('status','valid','access_token',v_payload->>'access_token'); end if;
  if v.lease_until>clock_timestamp() then return jsonb_build_object('status','busy'); end if;
  update public.ozon_delivery_oauth_token set lease=p_lease,lease_until=clock_timestamp()+interval '45 seconds' where id;
  return jsonb_build_object('status','refresh','refresh_token',v_payload->>'refresh_token');
end; $$;
-- Initial grant can only create a fresh record. Do not overwrite a valid grant.
create function public.ozon_delivery_store_initial(p_payload jsonb,p_expiry timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_secret uuid;
begin
  perform pg_advisory_xact_lock(197344883);
  if exists(select 1 from public.ozon_delivery_oauth_token where id) then return false; end if;
  if length(coalesce(p_payload->>'refresh_token',''))<10 or length(coalesce(p_payload->>'access_token',''))<10 or p_expiry<=clock_timestamp() then raise exception 'invalid grant'; end if;
  v_secret:=vault.create_secret(p_payload::text,'streetstream_ozon_delivery_oauth_v1','Ozon logistics private app token',null);
  insert into public.ozon_delivery_oauth_token(secret_id,access_expires) values(v_secret,p_expiry);
  return true;
end; $$;
create function public.ozon_delivery_finish_refresh(p_lease uuid,p_payload jsonb,p_expiry timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare v public.ozon_delivery_oauth_token%rowtype;
begin
  perform pg_advisory_xact_lock(197344883);
  select * into v from public.ozon_delivery_oauth_token where id and lease=p_lease and lease_until>clock_timestamp();
  if not found then return false; end if;
  if length(coalesce(p_payload->>'refresh_token',''))<10 or length(coalesce(p_payload->>'access_token',''))<10 or p_expiry<=clock_timestamp() then raise exception 'invalid grant'; end if;
  perform vault.update_secret(v.secret_id,p_payload::text,null,null,null);
  update public.ozon_delivery_oauth_token set access_expires=p_expiry,lease=null,lease_until=null,updated_at=clock_timestamp() where id;
  return true;
end; $$;
revoke all on function public.ozon_delivery_begin_state(text), public.ozon_delivery_consume_state(text), public.ozon_delivery_acquire_token(uuid), public.ozon_delivery_store_initial(jsonb,timestamptz), public.ozon_delivery_finish_refresh(uuid,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.ozon_delivery_begin_state(text), public.ozon_delivery_consume_state(text), public.ozon_delivery_acquire_token(uuid), public.ozon_delivery_store_initial(jsonb,timestamptz), public.ozon_delivery_finish_refresh(uuid,jsonb,timestamptz) to service_role;

create function public.ozon_delivery_has_token() returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.ozon_delivery_oauth_token where id); $$;
revoke all on function public.ozon_delivery_has_token() from public,anon,authenticated;
grant execute on function public.ozon_delivery_has_token() to service_role;
