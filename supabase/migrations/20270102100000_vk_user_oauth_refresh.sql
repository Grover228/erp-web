-- Candidate: one-way claims for rotating VK ID refresh tokens. No publication.
-- Apply this migration before deploying the matching existing edge route.
begin;
create table public.vk_user_oauth_refresh_claims(
  key_id uuid primary key references public.vk_user_oauth_key_versions(id),
  attempt_id uuid not null unique default gen_random_uuid(),
  owner_id uuid not null,
  group_version uuid not null,
  session_hash text not null check(session_hash ~ '^[a-f0-9]{64}$'),
  claimed_at timestamptz not null default now(),
  state text not null default 'claimed' check(state in ('claimed','failed','completed')),
  finished_at timestamptz,
  new_key_id uuid references public.vk_user_oauth_key_versions(id),
  check((state='claimed' and finished_at is null and new_key_id is null)
     or (state='failed' and finished_at is not null and new_key_id is null)
     or (state='completed' and finished_at is not null and new_key_id is not null))
);
alter table public.vk_user_oauth_refresh_claims enable row level security;
revoke all on public.vk_user_oauth_refresh_claims from public,anon,authenticated,service_role;

-- Metadata only; never decrypt or return credentials on status.
create or replace function public.vk_user_oauth_status(p_owner uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',v.id,'group_id',v.group_id,'app_id',v.app_id,'vk_user_id',v.vk_user_id,
 'scopes',v.scopes,'expires_at',v.expires_at,'verified_at',v.verified_at,'settings_read',v.settings_read,
 'refresh_state',case when c.key_id is null then 'available'
   when c.state='claimed' and c.claimed_at>now()-interval '2 minutes' then 'pending' else 'reauth_required' end)
 from public.vk_user_oauth_key_versions v
 join public.vk_community_key_versions g on g.id=v.group_version
 left join public.vk_user_oauth_refresh_claims c on c.key_id=v.id
 where v.owner_id=p_owner and v.state='verified' and g.state='verified' and g.group_id=235899081;
$$;

-- No credential can be reused while its rotation may have occurred.
create or replace function public.vk_user_oauth_access_for_probe(p_owner uuid,p_group_version uuid,p_key_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('accessToken',(s.decrypted_secret::jsonb)->>'accessToken','userId',v.vk_user_id)
 from public.vk_user_oauth_key_versions v
 join public.vk_community_key_versions g on g.id=v.group_version
 join vault.decrypted_secrets s on s.id=v.secret_id
 where v.owner_id=p_owner and v.group_version=p_group_version and v.id=p_key_id and v.state='verified'
 and v.group_id=235899081 and v.app_id=55009197 and v.scopes='wall photos groups'
 and (v.permissions_mask&4)=4 and (v.permissions_mask&8192)=8192 and (v.permissions_mask&262144)=262144
 and v.expires_at>now()+interval '45 seconds' and g.state='verified' and g.group_id=235899081
 and (s.decrypted_secret::jsonb)->>'userId'=v.vk_user_id::text
 and (s.decrypted_secret::jsonb)->>'scope'=v.scopes
 and not exists(select 1 from public.vk_user_oauth_refresh_claims c where c.key_id=v.id);
$$;

-- Avoid starting a competing manual OAuth attempt while an exchange is in flight.
-- After two minutes the user may reconnect, but the old refresh token can NEVER be reclaimed.
create or replace function public.vk_user_oauth_begin(p_owner uuid,p_session_hash text,p_group_version uuid,p_state_hash text,p_verifier text)
returns void language plpgsql security definer set search_path='' as $$
declare prior uuid;
begin
 if p_owner is null or p_group_version is null or p_session_hash is null or p_session_hash !~ '^[a-f0-9]{64}$' or p_state_hash is null or p_state_hash !~ '^[a-f0-9]{64}$' or p_verifier is null or p_verifier !~ '^[A-Za-z0-9_-]{43}$' then raise exception 'invalid state' using errcode='22023';end if;
 perform pg_advisory_xact_lock(712034922);
 perform pg_advisory_xact_lock(712034923);
 if not exists(select 1 from public.vk_community_key_versions where id=p_group_version and state='verified' and group_id=235899081) then raise exception 'group changed' using errcode='40001';end if;
 select id into prior from public.vk_user_oauth_key_versions where owner_id=p_owner and state='verified';
 if exists(select 1 from public.vk_user_oauth_refresh_claims where key_id=prior and group_version=p_group_version and state='claimed' and claimed_at>now()-interval '2 minutes') then
  raise exception 'connection changed' using errcode='40001';
 end if;
 update public.vk_user_oauth_attempts set consumed_at=now(),verifier=null where consumed_at is null and (expires_at<=now() or owner_id=p_owner);
 insert into public.vk_user_oauth_attempts(state_hash,owner_id,session_hash,group_version,prior_key_id,verifier,expires_at) values(p_state_hash,p_owner,p_session_hash,p_group_version,prior,p_verifier,now()+interval '10 minutes');
end;$$;

create function public.vk_user_oauth_refresh_claim(p_owner uuid,p_session_hash text,p_group_version uuid,p_key_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v public.vk_user_oauth_key_versions%rowtype; c public.vk_user_oauth_refresh_claims%rowtype; s jsonb; aid uuid;
begin
 if p_owner is null or p_session_hash is null or p_session_hash !~ '^[a-f0-9]{64}$' or p_group_version is null or p_key_id is null then raise exception 'invalid state' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(712034922);
 perform pg_advisory_xact_lock(712034923);
 if not exists(select 1 from public.employees where auth_user_id=p_owner and app_role='admin' and is_active=true) then raise exception 'not authorized' using errcode='42501'; end if;
 if not exists(select 1 from public.vk_community_key_versions where id=p_group_version and state='verified' and group_id=235899081) then raise exception 'connection changed' using errcode='40001';end if;
 select * into v from public.vk_user_oauth_key_versions where id=p_key_id and owner_id=p_owner and group_version=p_group_version and state='verified' and group_id=235899081 and app_id=55009197 and scopes='wall photos groups' and (permissions_mask&270340)=270340 for update;
 if not found then raise exception 'connection changed' using errcode='40001';end if;
 select * into c from public.vk_user_oauth_refresh_claims where key_id=v.id;
 if found then
  return jsonb_build_object('state',case when c.state='claimed' and c.claimed_at>now()-interval '2 minutes' then 'pending' else 'reauth_required' end);
 end if;
 if v.expires_at>now()+interval '2 minutes' then return jsonb_build_object('state','not_due');end if;
 if exists(select 1 from public.vk_user_oauth_attempts where owner_id=p_owner and group_version=p_group_version and expires_at>now() and (consumed_at is null or (claimed_at is not null and staged_at is null and claimed_at>now()-interval '2 minutes'))) then return jsonb_build_object('state','pending');end if;
 select decrypted_secret::jsonb into s from vault.decrypted_secrets where id=v.secret_id;
 if s is null or s->>'userId' is distinct from v.vk_user_id::text or s->>'scope' is distinct from v.scopes
 or (length(coalesce(s->>'refreshToken','')) not between 20 and 4096 or coalesce(s->>'refreshToken','') !~ '^[A-Za-z0-9._~-]+$')
 or (length(coalesce(s->>'deviceId','')) not between 1 and 512 or coalesce(s->>'deviceId','') !~ '^[A-Za-z0-9._~-]+$') then return jsonb_build_object('state','reauth_required');end if;
 insert into public.vk_user_oauth_refresh_claims(key_id,owner_id,group_version,session_hash) values(v.id,p_owner,p_group_version,p_session_hash) returning attempt_id into aid;
 return jsonb_build_object('state','claimed','attemptId',aid,'refreshToken',s->>'refreshToken','deviceId',s->>'deviceId','userId',v.vk_user_id);
end;$$;

create function public.vk_user_oauth_refresh_stage(p_owner uuid,p_session_hash text,p_group_version uuid,p_key_id uuid,p_attempt_id uuid,p_token jsonb,p_permissions_mask bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.vk_user_oauth_refresh_claims%rowtype;v public.vk_user_oauth_key_versions%rowtype;s jsonb;new_id uuid:=gen_random_uuid();sid uuid;expiry timestamptz;stamp timestamptz:=now();
begin
 if jsonb_typeof(p_token) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_token))<>7
 or (length(coalesce(p_token->>'accessToken','')) not between 20 and 4096 or coalesce(p_token->>'accessToken','') !~ '^[A-Za-z0-9._~-]+$')
 or (length(coalesce(p_token->>'refreshToken','')) not between 20 and 4096 or coalesce(p_token->>'refreshToken','') !~ '^[A-Za-z0-9._~-]+$')
 or (length(coalesce(p_token->>'deviceId','')) not between 1 and 512 or coalesce(p_token->>'deviceId','') !~ '^[A-Za-z0-9._~-]+$')
 or coalesce(p_token->>'userId','') !~ '^[1-9][0-9]{0,14}$'
 or p_token->>'scope' is distinct from 'wall photos groups' or coalesce(p_token->>'settingsRead','') not in ('supported','unsupported')
 or p_permissions_mask is null or (p_permissions_mask&270340)<>270340 then raise exception 'invalid credential' using errcode='22023';end if;
 expiry:=(p_token->>'expiresAt')::timestamptz;
 if expiry is null or expiry<=stamp+interval '45 seconds' or expiry>stamp+interval '365 days' then raise exception 'invalid credential' using errcode='22023';end if;
 perform pg_advisory_xact_lock(712034922);
 perform pg_advisory_xact_lock(712034923);
 if not exists(select 1 from public.employees where auth_user_id=p_owner and app_role='admin' and is_active=true) then raise exception 'not authorized' using errcode='42501';end if;
 if not exists(select 1 from public.vk_community_key_versions where id=p_group_version and state='verified' and group_id=235899081) then raise exception 'connection changed' using errcode='40001';end if;
 select * into c from public.vk_user_oauth_refresh_claims where key_id=p_key_id and owner_id=p_owner and group_version=p_group_version and session_hash=p_session_hash and attempt_id=p_attempt_id and state='claimed' and claimed_at>now()-interval '2 minutes' for update;
 if not found then raise exception 'connection changed' using errcode='40001';end if;
 select * into v from public.vk_user_oauth_key_versions where id=c.key_id and owner_id=p_owner and group_version=p_group_version and state='verified' and group_id=235899081 and app_id=55009197 and scopes='wall photos groups' and (permissions_mask&270340)=270340 for update;
 if not found or v.vk_user_id::text is distinct from p_token->>'userId' then raise exception 'connection changed' using errcode='40001';end if;
 select decrypted_secret::jsonb into s from vault.decrypted_secrets where id=v.secret_id;
 if s is null or s->>'deviceId' is distinct from p_token->>'deviceId' or s->>'refreshToken' is null or s->>'refreshToken'=p_token->>'refreshToken' or s->>'accessToken' is null or s->>'accessToken'=p_token->>'accessToken' then raise exception 'invalid credential' using errcode='22023';end if;
 -- Single transaction: only a newly verified pair replaces the old version.
 sid:=vault.create_secret((p_token-'settingsRead')::text,'vk_user_oauth_'||new_id::text,'ERP VK OAuth refreshed credential');
 update public.vk_user_oauth_key_versions set state='retired' where id=v.id;
 insert into public.vk_user_oauth_key_versions(id,owner_id,group_version,group_id,app_id,vk_user_id,secret_id,scopes,permissions_mask,expires_at,verified_at,state,settings_read)
 values(new_id,p_owner,p_group_version,235899081,55009197,v.vk_user_id,sid,v.scopes,p_permissions_mask,expiry,stamp,'verified',p_token->>'settingsRead');
 update public.vk_user_oauth_refresh_claims set state='completed',finished_at=stamp,new_key_id=new_id where key_id=v.id;
 return public.vk_user_oauth_status(p_owner);
end;$$;

create function public.vk_user_oauth_refresh_fail(p_owner uuid,p_session_hash text,p_group_version uuid,p_key_id uuid,p_attempt_id uuid)
returns void language sql security definer set search_path='' as $$
 update public.vk_user_oauth_refresh_claims set state='failed',finished_at=now()
 where key_id=p_key_id and owner_id=p_owner and group_version=p_group_version and session_hash=p_session_hash and attempt_id=p_attempt_id and state='claimed';
$$;
revoke all on function public.vk_user_oauth_refresh_claim(uuid,text,uuid,uuid),public.vk_user_oauth_refresh_stage(uuid,text,uuid,uuid,uuid,jsonb,bigint),public.vk_user_oauth_refresh_fail(uuid,text,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.vk_user_oauth_refresh_claim(uuid,text,uuid,uuid),public.vk_user_oauth_refresh_stage(uuid,text,uuid,uuid,uuid,jsonb,bigint),public.vk_user_oauth_refresh_fail(uuid,text,uuid,uuid,uuid) to service_role;
commit;
