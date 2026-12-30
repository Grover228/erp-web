-- CANDIDATE ONLY until VK confirms scopes. No existing credential or financial tables modified.
begin;
create table public.vk_user_oauth_key_versions(
 id uuid primary key default gen_random_uuid(),owner_id uuid not null,group_version uuid not null,
 group_id bigint not null check(group_id=235899081),app_id bigint not null check(app_id=55009197),
 vk_user_id bigint not null check(vk_user_id>0),secret_id uuid not null unique,
 scopes text not null check(scopes='wall photos groups'),permissions_mask bigint not null check(permissions_mask>=0),
 expires_at timestamptz not null,verified_at timestamptz not null default now(),
 state text not null check(state in ('verified','retired'))
);
alter table public.vk_user_oauth_key_versions enable row level security;
revoke all on public.vk_user_oauth_key_versions from public,anon,authenticated,service_role;
create unique index vk_user_oauth_one_current_owner on public.vk_user_oauth_key_versions(owner_id) where state='verified';
create table public.vk_user_oauth_attempts(
 state_hash text primary key check(state_hash ~ '^[a-f0-9]{64}$'),owner_id uuid not null,
 session_hash text not null check(session_hash ~ '^[a-f0-9]{64}$'),group_version uuid not null,
 prior_key_id uuid,verifier text check(verifier is null or verifier ~ '^[A-Za-z0-9_-]{43}$'),
 created_at timestamptz not null default now(),expires_at timestamptz not null,
 consumed_at timestamptz,claimed_at timestamptz,staged_at timestamptz,
 check((consumed_at is null and verifier is not null) or (consumed_at is not null and verifier is null))
);
alter table public.vk_user_oauth_attempts enable row level security;
revoke all on public.vk_user_oauth_attempts from public,anon,authenticated,service_role;
create function public.vk_user_oauth_status(p_owner uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',v.id,'group_id',v.group_id,'app_id',v.app_id,'vk_user_id',v.vk_user_id,'scopes',v.scopes,'expires_at',v.expires_at,'verified_at',v.verified_at)
 from public.vk_user_oauth_key_versions v join public.vk_community_key_versions g on g.id=v.group_version
 where v.owner_id=p_owner and v.state='verified' and g.state='verified' and g.group_id=235899081;
$$;
create function public.vk_user_oauth_begin(p_owner uuid,p_session_hash text,p_group_version uuid,p_state_hash text,p_verifier text)
returns void language plpgsql security definer set search_path='' as $$
declare prior uuid;
begin
 if p_owner is null or p_group_version is null or p_session_hash is null or p_session_hash !~ '^[a-f0-9]{64}$' or p_state_hash is null or p_state_hash !~ '^[a-f0-9]{64}$' or p_verifier is null or p_verifier !~ '^[A-Za-z0-9_-]{43}$' then raise exception 'invalid state' using errcode='22023';end if;
 perform pg_advisory_xact_lock(712034923);
 if not exists(select 1 from public.vk_community_key_versions where id=p_group_version and state='verified' and group_id=235899081) then raise exception 'group changed' using errcode='40001';end if;
 select id into prior from public.vk_user_oauth_key_versions where owner_id=p_owner and state='verified';
 -- Expired verifiers cleared; superseded owner attempts cannot be replayed.
 update public.vk_user_oauth_attempts set consumed_at=now(),verifier=null where consumed_at is null and (expires_at<=now() or owner_id=p_owner);
 insert into public.vk_user_oauth_attempts(state_hash,owner_id,session_hash,group_version,prior_key_id,verifier,expires_at) values(p_state_hash,p_owner,p_session_hash,p_group_version,prior,p_verifier,now()+interval '10 minutes');
end;$$;
create function public.vk_user_oauth_cancel(p_owner uuid,p_session_hash text,p_group_version uuid,p_state_hash text)
returns void language sql security definer set search_path='' as $$
 update public.vk_user_oauth_attempts set consumed_at=now(),verifier=null where owner_id=p_owner and session_hash=p_session_hash and group_version=p_group_version and state_hash=p_state_hash and consumed_at is null;
$$;
create function public.vk_user_oauth_claim(p_owner uuid,p_session_hash text,p_group_version uuid,p_state_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v text;
begin
 perform pg_advisory_xact_lock(712034923);
 if not exists(select 1 from public.vk_community_key_versions where id=p_group_version and state='verified' and group_id=235899081) then raise exception 'group changed' using errcode='40001';end if;
 select verifier into v from public.vk_user_oauth_attempts where owner_id=p_owner and session_hash=p_session_hash and group_version=p_group_version and state_hash=p_state_hash and consumed_at is null and expires_at>now() for update;
 if v is null then raise exception 'invalid state' using errcode='22023';end if;
 update public.vk_user_oauth_attempts set consumed_at=now(),claimed_at=now(),verifier=null where state_hash=p_state_hash;
 return jsonb_build_object('verifier',v);
end;$$;
create function public.vk_user_oauth_stage(p_owner uuid,p_session_hash text,p_group_version uuid,p_state_hash text,p_token jsonb,p_permissions_mask bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.vk_user_oauth_attempts%rowtype; prior uuid; new_id uuid:=gen_random_uuid(); sid uuid; expiry timestamptz; stamp timestamptz:=now(); vk_id bigint;
begin
 if jsonb_typeof(p_token) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_token))<>6 or length(coalesce(p_token->>'accessToken','')) not between 20 and 4096 or length(coalesce(p_token->>'refreshToken','')) not between 20 and 4096 or length(coalesce(p_token->>'deviceId','')) not between 1 and 512 or coalesce(p_token->>'userId','') !~ '^[1-9][0-9]{0,14}$' or p_token->>'scope' is distinct from 'wall photos groups' or p_permissions_mask is null or (p_permissions_mask&4)<>4 or (p_permissions_mask&8192)<>8192 or (p_permissions_mask&262144)<>262144 then raise exception 'invalid credential';end if;
 expiry:=(p_token->>'expiresAt')::timestamptz;vk_id:=(p_token->>'userId')::bigint;
 if expiry is null or expiry<=stamp or expiry>stamp+interval '365 days' then raise exception 'invalid credential';end if;
 perform pg_advisory_xact_lock(712034923);
 if not exists(select 1 from public.vk_community_key_versions where id=p_group_version and state='verified' and group_id=235899081) then raise exception 'group changed' using errcode='40001';end if;
 select * into a from public.vk_user_oauth_attempts where owner_id=p_owner and session_hash=p_session_hash and group_version=p_group_version and state_hash=p_state_hash and claimed_at is not null and consumed_at is not null and staged_at is null and consumed_at>now()-interval '2 minutes' and expires_at>now() for update;
 if not found then raise exception 'invalid state' using errcode='22023';end if;
 select id into prior from public.vk_user_oauth_key_versions where owner_id=p_owner and state='verified';
 if prior is distinct from a.prior_key_id then raise exception 'connection changed' using errcode='40001';end if;
 sid:=vault.create_secret(p_token::text,'vk_user_oauth_'||new_id::text,'ERP verified VK user authorization, no publishing enabled');
 update public.vk_user_oauth_key_versions set state='retired' where owner_id=p_owner and state='verified';
 insert into public.vk_user_oauth_key_versions(id,owner_id,group_version,group_id,app_id,vk_user_id,secret_id,scopes,permissions_mask,expires_at,verified_at,state) values(new_id,p_owner,p_group_version,235899081,55009197,vk_id,sid,'wall photos groups',p_permissions_mask,expiry,stamp,'verified');
 update public.vk_user_oauth_attempts set staged_at=stamp where state_hash=p_state_hash;
 return jsonb_build_object('id',new_id,'group_id',235899081,'app_id',55009197,'vk_user_id',vk_id,'scopes','wall photos groups','expires_at',expiry,'verified_at',stamp);
end;$$;
revoke all on function public.vk_user_oauth_status(uuid),public.vk_user_oauth_begin(uuid,text,uuid,text,text),public.vk_user_oauth_cancel(uuid,text,uuid,text),public.vk_user_oauth_claim(uuid,text,uuid,text), public.vk_user_oauth_stage(uuid,text,uuid,text,jsonb,bigint) from public,anon,authenticated;
grant execute on function public.vk_user_oauth_status(uuid),public.vk_user_oauth_begin(uuid,text,uuid,text,text),public.vk_user_oauth_cancel(uuid,text,uuid,text),public.vk_user_oauth_claim(uuid,text,uuid,text),public.vk_user_oauth_stage(uuid,text,uuid,text,jsonb,bigint) to service_role;
-- No user-token read resolver, refresh, or posting RPC is added at this stage.
commit;
