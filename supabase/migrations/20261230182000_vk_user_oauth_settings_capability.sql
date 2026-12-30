begin;
alter table public.vk_user_oauth_key_versions add column settings_read text not null default 'unverified' check(settings_read in ('unverified','supported','unsupported'));
create or replace function public.vk_user_oauth_status(p_owner uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',v.id,'group_id',v.group_id,'app_id',v.app_id,'vk_user_id',v.vk_user_id,'scopes',v.scopes,'expires_at',v.expires_at,'verified_at',v.verified_at,'settings_read',v.settings_read)
 from public.vk_user_oauth_key_versions v join public.vk_community_key_versions g on g.id=v.group_version
 where v.owner_id=p_owner and v.state='verified' and g.state='verified' and g.group_id=235899081;
$$;
create or replace function public.vk_user_oauth_stage(p_owner uuid,p_session_hash text,p_group_version uuid,p_state_hash text,p_token jsonb,p_permissions_mask bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.vk_user_oauth_attempts%rowtype; prior uuid; new_id uuid:=gen_random_uuid(); sid uuid; expiry timestamptz; stamp timestamptz:=now(); vk_id bigint;
begin
 if jsonb_typeof(p_token) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_token))<>7 or coalesce(p_token->>'settingsRead','') not in ('supported','unsupported') or length(coalesce(p_token->>'accessToken','')) not between 20 and 4096 or length(coalesce(p_token->>'refreshToken','')) not between 20 and 4096 or length(coalesce(p_token->>'deviceId','')) not between 1 and 512 or coalesce(p_token->>'userId','') !~ '^[1-9][0-9]{0,14}$' or p_token->>'scope' is distinct from 'wall photos groups' or p_permissions_mask is null or (p_permissions_mask&4)<>4 or (p_permissions_mask&8192)<>8192 or (p_permissions_mask&262144)<>262144 then raise exception 'invalid credential';end if;
 expiry:=(p_token->>'expiresAt')::timestamptz;vk_id:=(p_token->>'userId')::bigint;
 if expiry is null or expiry<=stamp or expiry>stamp+interval '365 days' then raise exception 'invalid credential';end if;
 perform pg_advisory_xact_lock(712034923);
 if not exists(select 1 from public.vk_community_key_versions where id=p_group_version and state='verified' and group_id=235899081) then raise exception 'group changed' using errcode='40001';end if;
 select * into a from public.vk_user_oauth_attempts where owner_id=p_owner and session_hash=p_session_hash and group_version=p_group_version and state_hash=p_state_hash and claimed_at is not null and consumed_at is not null and staged_at is null and consumed_at>now()-interval '2 minutes' and expires_at>now() for update;
 if not found then raise exception 'invalid state' using errcode='22023';end if;
 select id into prior from public.vk_user_oauth_key_versions where owner_id=p_owner and state='verified';
 if prior is distinct from a.prior_key_id then raise exception 'connection changed' using errcode='40001';end if;
 sid:=vault.create_secret((p_token-'settingsRead')::text,'vk_user_oauth_'||new_id::text,'ERP verified VK user authorization, no publishing enabled');
 update public.vk_user_oauth_key_versions set state='retired' where owner_id=p_owner and state='verified';
 insert into public.vk_user_oauth_key_versions(id,owner_id,group_version,group_id,app_id,vk_user_id,secret_id,scopes,permissions_mask,expires_at,verified_at,state,settings_read) values(new_id,p_owner,p_group_version,235899081,55009197,vk_id,sid,'wall photos groups',p_permissions_mask,expiry,stamp,'verified',p_token->>'settingsRead');
 update public.vk_user_oauth_attempts set staged_at=stamp where state_hash=p_state_hash;
 return jsonb_build_object('id',new_id,'group_id',235899081,'app_id',55009197,'vk_user_id',vk_id,'scopes','wall photos groups','expires_at',expiry,'verified_at',stamp,'settings_read',p_token->>'settingsRead');
end;$$;

revoke all on function public.vk_user_oauth_status(uuid),public.vk_user_oauth_stage(uuid,text,uuid,text,jsonb,bigint) from public,anon,authenticated;
grant execute on function public.vk_user_oauth_status(uuid),public.vk_user_oauth_stage(uuid,text,uuid,text,jsonb,bigint) to service_role;
commit;