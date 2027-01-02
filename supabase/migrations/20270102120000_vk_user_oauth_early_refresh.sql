-- Reversible timing admission only; exact signed-in owner, group/key/scope and one-shot claim remain mandatory.
begin;
create or replace function public.vk_user_oauth_refresh_claim(p_owner uuid,p_session_hash text,p_group_version uuid,p_key_id uuid)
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
 -- Timing is enforced by the trusted owner-scoped Edge route: due window OR all three fixed VK read methods reject the same current key with VK 5.
 -- This service_role-only RPC still permits at most one irreversible claim per key. No client can invoke it.
 if exists(select 1 from public.vk_user_oauth_attempts where owner_id=p_owner and group_version=p_group_version and expires_at>now() and (consumed_at is null or (claimed_at is not null and staged_at is null and claimed_at>now()-interval '2 minutes'))) then return jsonb_build_object('state','pending');end if;
 select decrypted_secret::jsonb into s from vault.decrypted_secrets where id=v.secret_id;
 if s is null or s->>'userId' is distinct from v.vk_user_id::text or s->>'scope' is distinct from v.scopes
 or (length(coalesce(s->>'refreshToken','')) not between 20 and 4096 or coalesce(s->>'refreshToken','') !~ '^[A-Za-z0-9._~-]+$')
 or (length(coalesce(s->>'deviceId','')) not between 1 and 512 or coalesce(s->>'deviceId','') !~ '^[A-Za-z0-9._~-]+$') then return jsonb_build_object('state','reauth_required');end if;
 insert into public.vk_user_oauth_refresh_claims(key_id,owner_id,group_version,session_hash) values(v.id,p_owner,p_group_version,p_session_hash) returning attempt_id into aid;
 return jsonb_build_object('state','claimed','attemptId',aid,'refreshToken',s->>'refreshToken','deviceId',s->>'deviceId','userId',v.vk_user_id);
end;$$;

commit;
