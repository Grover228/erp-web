-- Only before any managed draft. Thereafter disable management flag and roll back Edge/UI, retain ledger.
begin;
do $$begin if exists(select 1 from public.vk_text_post_pilot where operation_kind<>'legacy_text') then raise exception 'managed rows exist: preserve ledger';end if;end;$$;
drop function public.vk_post_mgmt_status(uuid,uuid),public.vk_post_mgmt_prepare(uuid,text,uuid,text,text),public.vk_post_mgmt_claim(uuid,text,uuid,uuid,uuid,text),public.vk_post_mgmt_record_photo(uuid,text,uuid,uuid,uuid,integer,text,text),public.vk_post_mgmt_finish(uuid,text,uuid,uuid,uuid,text,bigint,integer),public.vk_post_mgmt_verified(uuid,text,uuid,uuid,uuid,bigint);
drop index public.vk_legacy_text_dedup,public.vk_managed_manifest_dedup;
alter table public.vk_text_post_pilot drop constraint vk_post_message_length, drop constraint vk_post_manifest_binding;
create or replace function public.vk_text_post_status(p_owner uuid,p_intent_id uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('intentId',p.intent_id,'message',p.message,'messageHash',p.message_hash,
 'state',case when p.state='claimed' and p.claimed_at<=now()-interval '2 minutes' then 'unknown' else p.state end,
 'expiresAt',p.expires_at,'postId',p.post_id,'providerCode',p.provider_code,'verified',p.verified_at is not null)
 from public.vk_text_post_pilot p where p.owner_id=p_owner and (p_intent_id is null or p.intent_id=p_intent_id) order by created_at desc,intent_id limit 1;
$$;

create or replace function public.vk_text_post_prepare(p_owner uuid,p_session_hash text,p_group_version uuid,p_message text,p_message_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.vk_text_post_pilot%rowtype; preview_id uuid;
begin
 if p_owner is null or p_session_hash is null or p_session_hash !~ '^[a-f0-9]{64}$' or p_group_version is null
 or p_message is null or p_message<>btrim(p_message,E' \n\r\t') or char_length(p_message) not between 1 and 2000 or octet_length(p_message)>8000
 or replace(p_message,E'\n','') ~ '[[:cntrl:]]' or p_message_hash is null or p_message_hash<>encode(sha256(convert_to(p_message,'UTF8')),'hex') then raise exception 'invalid draft' using errcode='22023';end if;
 perform pg_advisory_xact_lock(712034922);
 perform pg_advisory_xact_lock(712034923);
 if not exists(select 1 from public.employees where auth_user_id=p_owner and app_role='admin' and is_active=true) then raise exception 'not authorized' using errcode='42501';end if;
 if not exists(select 1 from public.vk_community_key_versions where id=p_group_version and state='verified' and group_id=235899081) or
 not exists(select 1 from public.vk_user_oauth_key_versions where owner_id=p_owner and group_version=p_group_version and state='verified' and group_id=235899081 and app_id=55009197 and scopes='wall photos groups' and (permissions_mask&270340)=270340) then raise exception 'connection changed' using errcode='40001';end if;
 select * into p from public.vk_text_post_pilot where group_id=235899081 and message_hash=p_message_hash for update;
 if found then
  if p.owner_id<>p_owner then raise exception 'not authorized' using errcode='42501';end if;
  if p.state<>'draft' then return public.vk_text_post_status(p_owner,p.intent_id);end if;
  -- A new preview invalidates the previous confirmation and is never a publication.
  update public.vk_text_post_pilot set intent_id=gen_random_uuid(),group_version=p_group_version,session_hash=p_session_hash,message=p_message,message_hash=p_message_hash,created_at=now(),expires_at=now()+interval '10 minutes' where intent_id=p.intent_id returning intent_id into preview_id;
 else
  insert into public.vk_text_post_pilot(owner_id,group_version,session_hash,message,message_hash,expires_at) values(p_owner,p_group_version,p_session_hash,p_message,p_message_hash,now()+interval '10 minutes') returning intent_id into preview_id;
 end if;
 return public.vk_text_post_status(p_owner,preview_id);
end;$$;

create or replace function public.vk_text_post_claim(p_owner uuid,p_session_hash text,p_group_version uuid,p_key_id uuid,p_intent_id uuid,p_message_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.vk_text_post_pilot%rowtype;
begin
 perform pg_advisory_xact_lock(712034922);
 perform pg_advisory_xact_lock(712034923);
 if not exists(select 1 from public.employees where auth_user_id=p_owner and app_role='admin' and is_active=true) then raise exception 'not authorized' using errcode='42501';end if;
 select * into p from public.vk_text_post_pilot where owner_id=p_owner and group_version=p_group_version and session_hash=p_session_hash and intent_id=p_intent_id and message_hash=p_message_hash for update;
 if not found then raise exception 'connection changed' using errcode='40001';end if;
 if p.state<>'draft' then return jsonb_build_object('claimed',false,'post',public.vk_text_post_status(p_owner,p_intent_id));end if;
 if p.expires_at<=now() then raise exception 'connection changed' using errcode='40001';end if;
 -- An unresolved write blocks additional posts even with tweaked text until separately reconciled.
 if exists(select 1 from public.vk_text_post_pilot where group_id=235899081 and intent_id<>p_intent_id and state in ('claimed','unknown')) then raise exception 'connection changed' using errcode='40001';end if;
 if not exists(select 1 from public.vk_community_key_versions where id=p_group_version and state='verified' and group_id=235899081) or
 not exists(select 1 from public.vk_user_oauth_key_versions v where v.id=p_key_id and v.owner_id=p_owner and v.group_version=p_group_version and v.state='verified' and v.group_id=235899081 and v.app_id=55009197 and v.scopes='wall photos groups' and (v.permissions_mask&270340)=270340 and v.expires_at>now()+interval '3 minutes'
 and not exists(select 1 from public.vk_user_oauth_refresh_claims c where c.key_id=v.id)) then raise exception 'connection changed' using errcode='40001';end if;
 if exists(select 1 from public.vk_user_oauth_attempts where owner_id=p_owner and group_version=p_group_version and expires_at>now() and (consumed_at is null or (claimed_at is not null and staged_at is null and claimed_at>now()-interval '2 minutes'))) then raise exception 'connection changed' using errcode='40001';end if;
 -- Durable burn before the only possible wall.post request.
 update public.vk_text_post_pilot set state='claimed',claimed_at=now(),key_id=p_key_id where intent_id=p.intent_id;
 return jsonb_build_object('claimed',true,'post',public.vk_text_post_status(p_owner,p_intent_id));
end;$$;

alter table public.vk_text_post_pilot drop column operation_kind,drop column manifest_text,drop column manifest_hash,drop column saved_photo_refs;
alter table public.vk_text_post_pilot add constraint vk_text_post_pilot_group_id_message_hash_key unique(group_id,message_hash),add constraint vk_text_post_pilot_message_check check(char_length(message) between 1 and 2000 and octet_length(message)<=8000);
commit;
