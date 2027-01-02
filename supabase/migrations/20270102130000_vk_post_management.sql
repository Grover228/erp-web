-- Extend the existing audited publication queue; the accepted pilot row is preserved.
begin;
alter table public.vk_text_post_pilot
 add column operation_kind text not null default 'legacy_text' check(operation_kind in ('legacy_text','create','edit')),
 add column manifest_text text,
 add column manifest_hash text,
 add column saved_photo_refs jsonb not null default '[]'::jsonb;
alter table public.vk_text_post_pilot drop constraint vk_text_post_pilot_group_id_message_hash_key;
alter table public.vk_text_post_pilot drop constraint vk_text_post_pilot_message_check;
alter table public.vk_text_post_pilot add constraint vk_post_message_length check(char_length(message) between 0 and 2000 and octet_length(message)<=8000 and (operation_kind<>'legacy_text' or char_length(message)>=1));
alter table public.vk_text_post_pilot add constraint vk_post_manifest_binding check(
 (operation_kind='legacy_text' and manifest_text is null and manifest_hash is null and saved_photo_refs='[]'::jsonb)
 or (operation_kind in ('create','edit') and manifest_text is not null and octet_length(manifest_text)<=24000 and manifest_hash ~ '^[a-f0-9]{64}$' and manifest_hash=encode(sha256(convert_to(manifest_text,'UTF8')),'hex') and jsonb_typeof(saved_photo_refs)='array' and jsonb_array_length(saved_photo_refs)<=3));
create unique index vk_legacy_text_dedup on public.vk_text_post_pilot(group_id,message_hash) where operation_kind='legacy_text';
create unique index vk_managed_manifest_dedup on public.vk_text_post_pilot(group_id,manifest_hash) where operation_kind in ('create','edit');

-- Old pilot remains pinned, only sees legacy intents; no change to accepted history.
create or replace function public.vk_text_post_status(p_owner uuid,p_intent_id uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('intentId',p.intent_id,'message',p.message,'messageHash',p.message_hash,
 'state',case when p.state='claimed' and p.claimed_at<=now()-interval '2 minutes' then 'unknown' else p.state end,
 'expiresAt',p.expires_at,'postId',p.post_id,'providerCode',p.provider_code,'verified',p.verified_at is not null)
 from public.vk_text_post_pilot p where p.operation_kind='legacy_text' and p.owner_id=p_owner and (p_intent_id is null or p.intent_id=p_intent_id) order by created_at desc,intent_id limit 1;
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
 select * into p from public.vk_text_post_pilot where operation_kind='legacy_text' and group_id=235899081 and message_hash=p_message_hash for update;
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
 select * into p from public.vk_text_post_pilot where operation_kind='legacy_text' and owner_id=p_owner and group_version=p_group_version and session_hash=p_session_hash and intent_id=p_intent_id and message_hash=p_message_hash for update;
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


-- Owner-only service RPCs, never callable by browser roles.
create function public.vk_post_mgmt_status(p_owner uuid,p_intent_id uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('intentId',p.intent_id,'operationKind',p.operation_kind,'manifestText',p.manifest_text,'manifestHash',p.manifest_hash,
 'message',p.message,'state',case when p.state='claimed' and p.claimed_at<=now()-interval '3 minutes' then 'unknown' else p.state end,
 'expiresAt',p.expires_at,'postId',p.post_id,'providerCode',p.provider_code,'verified',p.verified_at is not null,'savedPhotoRefs',p.saved_photo_refs)
 from public.vk_text_post_pilot p where p.owner_id=p_owner and p.operation_kind in ('create','edit') and (p_intent_id is null or p.intent_id=p_intent_id)
 order by p.created_at desc,p.intent_id limit 1;
$$;

create function public.vk_post_mgmt_prepare(p_owner uuid,p_session_hash text,p_group_version uuid,p_manifest_text text,p_manifest_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.vk_text_post_pilot%rowtype;m jsonb;kind text;msg text;preview_id uuid;msg_hash text;
begin
 if p_owner is null or p_session_hash is null or p_session_hash !~ '^[a-f0-9]{64}$' or p_group_version is null or p_manifest_text is null or octet_length(p_manifest_text)>24000 or p_manifest_hash is null or p_manifest_hash<>encode(sha256(convert_to(p_manifest_text,'UTF8')),'hex') then raise exception 'invalid draft' using errcode='22023';end if;
 m:=p_manifest_text::jsonb;kind:=m->>'kind';msg:=m->>'text';
 if jsonb_typeof(m) is distinct from 'object' or (select count(*) from jsonb_object_keys(m))<>6 or not (m ?& array['kind','targetPostId','baselineHash','text','retained','photos']) or kind is null or kind not in ('create','edit') or msg is null or char_length(msg)>2000 or octet_length(msg)>8000 or replace(msg,E'\n','') ~ '[[:cntrl:]]'
 or jsonb_typeof(m->'retained') is distinct from 'array' or jsonb_array_length(m->'retained')>10 or jsonb_typeof(m->'photos') is distinct from 'array' or jsonb_array_length(m->'photos')>3
 or jsonb_array_length(m->'retained')+jsonb_array_length(m->'photos')>10 or (char_length(msg)=0 and jsonb_array_length(m->'retained')+jsonb_array_length(m->'photos')=0)
 or (kind='create' and (m->>'targetPostId' is not null or m->>'baselineHash' is not null or jsonb_array_length(m->'retained')<>0))
 or (kind='edit' and (coalesce(m->>'targetPostId','') !~ '^[1-9][0-9]{0,15}$' or coalesce(m->>'baselineHash','') !~ '^[a-f0-9]{64}$'))
 or exists(select 1 from jsonb_array_elements(m->'photos') x where jsonb_typeof(x) is distinct from 'object' or (select count(*) from jsonb_object_keys(x))<>3 or coalesce(x->>'sha256','') !~ '^[a-f0-9]{64}$' or coalesce(x->>'mime','') not in ('image/jpeg','image/png') or coalesce(x->>'bytes','') !~ '^[1-9][0-9]{0,6}$' or (x->>'bytes')::bigint>1048576)
 or exists(select 1 from jsonb_array_elements(m->'retained') x where jsonb_typeof(x) is distinct from 'string' or length(x#>>'{}') not between 1 and 2048 or (x#>>'{}') ~ '[,[:cntrl:]]') then raise exception 'invalid draft' using errcode='22023';end if;
 if (select count(distinct x->>'sha256') from jsonb_array_elements(m->'photos') x)<>jsonb_array_length(m->'photos') then raise exception 'invalid draft' using errcode='22023';end if;
 msg_hash:=encode(sha256(convert_to(msg,'UTF8')),'hex');
 perform pg_advisory_xact_lock(712034922);perform pg_advisory_xact_lock(712034923);
 if not exists(select 1 from public.employees where auth_user_id=p_owner and app_role='admin' and is_active=true) then raise exception 'not authorized' using errcode='42501';end if;
 if not exists(select 1 from public.vk_community_key_versions where id=p_group_version and state='verified' and group_id=235899081) or not exists(select 1 from public.vk_user_oauth_key_versions where owner_id=p_owner and group_version=p_group_version and state='verified' and group_id=235899081 and app_id=55009197 and scopes='wall photos groups' and (permissions_mask&270340)=270340) then raise exception 'connection changed' using errcode='40001';end if;
 if kind='create' and jsonb_array_length(m->'photos')=0 and exists(select 1 from public.vk_text_post_pilot where operation_kind='legacy_text' and group_id=235899081 and message_hash=msg_hash and state in ('claimed','accepted','unknown')) then raise exception 'duplicate publication' using errcode='40001';end if;
 select * into p from public.vk_text_post_pilot where group_id=235899081 and manifest_hash=p_manifest_hash and operation_kind in ('create','edit') for update;
 if found then
  if p.owner_id<>p_owner then raise exception 'not authorized' using errcode='42501';end if;
  if p.state<>'draft' then return public.vk_post_mgmt_status(p_owner,p.intent_id);end if;
  update public.vk_text_post_pilot set intent_id=gen_random_uuid(),group_version=p_group_version,session_hash=p_session_hash,created_at=now(),expires_at=now()+interval '10 minutes' where intent_id=p.intent_id returning intent_id into preview_id;
 else
  insert into public.vk_text_post_pilot(owner_id,group_version,session_hash,message,message_hash,operation_kind,manifest_text,manifest_hash,expires_at) values(p_owner,p_group_version,p_session_hash,msg,msg_hash,kind,p_manifest_text,p_manifest_hash,now()+interval '10 minutes') returning intent_id into preview_id;
 end if;
 return public.vk_post_mgmt_status(p_owner,preview_id);
end;$$;

create function public.vk_post_mgmt_claim(p_owner uuid,p_session_hash text,p_group_version uuid,p_key_id uuid,p_intent_id uuid,p_manifest_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.vk_text_post_pilot%rowtype;
begin
 perform pg_advisory_xact_lock(712034922);perform pg_advisory_xact_lock(712034923);
 if not exists(select 1 from public.employees where auth_user_id=p_owner and app_role='admin' and is_active=true) then raise exception 'not authorized' using errcode='42501';end if;
 select * into p from public.vk_text_post_pilot where operation_kind in ('create','edit') and owner_id=p_owner and group_version=p_group_version and session_hash=p_session_hash and intent_id=p_intent_id and manifest_hash=p_manifest_hash for update;
 if not found then raise exception 'connection changed' using errcode='40001';end if;
 if p.state<>'draft' then return jsonb_build_object('claimed',false,'post',public.vk_post_mgmt_status(p_owner,p_intent_id));end if;
 if p.expires_at<=now() or exists(select 1 from public.vk_text_post_pilot where group_id=235899081 and intent_id<>p_intent_id and state in ('claimed','unknown')) then raise exception 'connection changed' using errcode='40001';end if;
 if not exists(select 1 from public.vk_community_key_versions where id=p_group_version and state='verified' and group_id=235899081) or not exists(select 1 from public.vk_user_oauth_key_versions v where v.id=p_key_id and v.owner_id=p_owner and v.group_version=p_group_version and v.state='verified' and v.group_id=235899081 and v.app_id=55009197 and v.scopes='wall photos groups' and (v.permissions_mask&270340)=270340 and v.expires_at>now()+interval '4 minutes' and not exists(select 1 from public.vk_user_oauth_refresh_claims c where c.key_id=v.id)) then raise exception 'connection changed' using errcode='40001';end if;
 if exists(select 1 from public.vk_user_oauth_attempts where owner_id=p_owner and group_version=p_group_version and expires_at>now() and (consumed_at is null or (claimed_at is not null and staged_at is null and claimed_at>now()-interval '2 minutes'))) then raise exception 'connection changed' using errcode='40001';end if;
 update public.vk_text_post_pilot set state='claimed',claimed_at=now(),key_id=p_key_id where intent_id=p.intent_id;
 return jsonb_build_object('claimed',true,'post',public.vk_post_mgmt_status(p_owner,p_intent_id));
end;$$;

create function public.vk_post_mgmt_record_photo(p_owner uuid,p_session_hash text,p_group_version uuid,p_key_id uuid,p_intent_id uuid,p_index integer,p_sha256 text,p_ref text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.vk_text_post_pilot%rowtype;m jsonb;
begin
 select * into p from public.vk_text_post_pilot where operation_kind in ('create','edit') and owner_id=p_owner and group_version=p_group_version and session_hash=p_session_hash and key_id=p_key_id and intent_id=p_intent_id and state='claimed' for update;
 if not found then raise exception 'connection changed' using errcode='40001';end if;
 m:=p.manifest_text::jsonb;
 if p_index is null or p_index<>jsonb_array_length(p.saved_photo_refs) or p_index>=jsonb_array_length(m->'photos') or p_sha256 is null or p_sha256 is distinct from (m->'photos'->p_index->>'sha256') or p_ref is null or p_ref !~ '^photo-235899081_[1-9][0-9]{0,15}(_[A-Za-z0-9_-]{1,128})?$' or exists(select 1 from jsonb_array_elements(p.saved_photo_refs) x where x->>'ref'=p_ref) then raise exception 'invalid photo receipt' using errcode='22023';end if;
 update public.vk_text_post_pilot set saved_photo_refs=saved_photo_refs||jsonb_build_array(jsonb_build_object('index',p_index,'sha256',p_sha256,'ref',p_ref)) where intent_id=p.intent_id;
 return public.vk_post_mgmt_status(p_owner,p_intent_id);
end;$$;

create function public.vk_post_mgmt_finish(p_owner uuid,p_session_hash text,p_group_version uuid,p_key_id uuid,p_intent_id uuid,p_state text,p_post_id bigint,p_provider_code integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.vk_text_post_pilot%rowtype;m jsonb;
begin
 if p_state is null or p_state not in ('accepted','rejected','unknown') or (p_state='accepted' and (p_post_id is null or p_post_id not between 1 and 9007199254740991 or p_provider_code is not null)) or (p_state in ('rejected','unknown') and p_post_id is not null) or (p_provider_code is not null and p_provider_code not between 1 and 99999) then raise exception 'invalid result' using errcode='22023';end if;
 select * into p from public.vk_text_post_pilot where operation_kind in ('create','edit') and owner_id=p_owner and group_version=p_group_version and session_hash=p_session_hash and key_id=p_key_id and intent_id=p_intent_id and state='claimed' for update;
 if not found then raise exception 'connection changed' using errcode='40001';end if;
 m:=p.manifest_text::jsonb;
 if p_state='accepted' and (jsonb_array_length(p.saved_photo_refs)<>jsonb_array_length(m->'photos') or (p.operation_kind='edit' and p_post_id::text is distinct from m->>'targetPostId')) then raise exception 'invalid result' using errcode='22023';end if;
 update public.vk_text_post_pilot set state=p_state,post_id=p_post_id,provider_code=p_provider_code,finished_at=now() where intent_id=p.intent_id;
 return public.vk_post_mgmt_status(p_owner,p_intent_id);
end;$$;

create function public.vk_post_mgmt_verified(p_owner uuid,p_session_hash text,p_group_version uuid,p_key_id uuid,p_intent_id uuid,p_post_id bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 update public.vk_text_post_pilot set verified_at=coalesce(verified_at,now()) where operation_kind in ('create','edit') and owner_id=p_owner and group_version=p_group_version and session_hash=p_session_hash and key_id=p_key_id and intent_id=p_intent_id and state='accepted' and post_id=p_post_id;
 if not found then raise exception 'connection changed' using errcode='40001';end if;
 return public.vk_post_mgmt_status(p_owner,p_intent_id);
end;$$;
revoke all on function public.vk_post_mgmt_status(uuid,uuid),public.vk_post_mgmt_prepare(uuid,text,uuid,text,text),public.vk_post_mgmt_claim(uuid,text,uuid,uuid,uuid,text),public.vk_post_mgmt_record_photo(uuid,text,uuid,uuid,uuid,integer,text,text),public.vk_post_mgmt_finish(uuid,text,uuid,uuid,uuid,text,bigint,integer),public.vk_post_mgmt_verified(uuid,text,uuid,uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.vk_post_mgmt_status(uuid,uuid),public.vk_post_mgmt_prepare(uuid,text,uuid,text,text),public.vk_post_mgmt_claim(uuid,text,uuid,uuid,uuid,text),public.vk_post_mgmt_record_photo(uuid,text,uuid,uuid,uuid,integer,text,text),public.vk_post_mgmt_finish(uuid,text,uuid,uuid,uuid,text,bigint,integer),public.vk_post_mgmt_verified(uuid,text,uuid,uuid,uuid,bigint) to service_role;
commit;
