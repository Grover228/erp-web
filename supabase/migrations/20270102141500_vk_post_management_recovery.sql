-- Preserve terminal attempt evidence; a replacement can only recover a proven pre-wall failure.
begin;
alter table public.vk_text_post_pilot add column superseded_at timestamptz,
 add column retry_of uuid references public.vk_text_post_pilot(intent_id);
alter table public.vk_text_post_pilot add constraint vk_post_recovery_record check(
 (superseded_at is null or (operation_kind in ('create','edit') and state='unknown' and finished_at is not null and superseded_at>=finished_at and jsonb_array_length(saved_photo_refs)<jsonb_array_length(manifest_text::jsonb->'photos')))
 and (retry_of is null or (operation_kind in ('create','edit') and retry_of<>intent_id)));
drop index public.vk_managed_manifest_dedup;
create unique index vk_managed_manifest_dedup on public.vk_text_post_pilot(group_id,manifest_hash) where operation_kind in ('create','edit') and superseded_at is null;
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
 if exists(select 1 from public.vk_text_post_pilot where group_id=235899081 and intent_id<>p_intent_id and state in ('claimed','unknown') and superseded_at is null) then raise exception 'connection changed' using errcode='40001';end if;
 if not exists(select 1 from public.vk_community_key_versions where id=p_group_version and state='verified' and group_id=235899081) or
 not exists(select 1 from public.vk_user_oauth_key_versions v where v.id=p_key_id and v.owner_id=p_owner and v.group_version=p_group_version and v.state='verified' and v.group_id=235899081 and v.app_id=55009197 and v.scopes='wall photos groups' and (v.permissions_mask&270340)=270340 and v.expires_at>now()+interval '3 minutes'
 and not exists(select 1 from public.vk_user_oauth_refresh_claims c where c.key_id=v.id)) then raise exception 'connection changed' using errcode='40001';end if;
 if exists(select 1 from public.vk_user_oauth_attempts where owner_id=p_owner and group_version=p_group_version and expires_at>now() and (consumed_at is null or (claimed_at is not null and staged_at is null and claimed_at>now()-interval '2 minutes'))) then raise exception 'connection changed' using errcode='40001';end if;
 -- Durable burn before the only possible wall.post request.
 update public.vk_text_post_pilot set state='claimed',claimed_at=now(),key_id=p_key_id where intent_id=p.intent_id;
 return jsonb_build_object('claimed',true,'post',public.vk_text_post_status(p_owner,p_intent_id));
end;$$;

create or replace function public.vk_post_mgmt_status(p_owner uuid,p_intent_id uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('intentId',p.intent_id,'operationKind',p.operation_kind,'manifestText',p.manifest_text,'manifestHash',p.manifest_hash,
 'message',p.message,'state',case when p.state='claimed' and p.claimed_at<=now()-interval '3 minutes' then 'unknown' else p.state end,
 'expiresAt',p.expires_at,'postId',p.post_id,'providerCode',p.provider_code,'verified',p.verified_at is not null,'savedPhotoRefs',p.saved_photo_refs,'superseded',p.superseded_at is not null,'retryOf',p.retry_of,'finished',p.finished_at is not null)
 from public.vk_text_post_pilot p where p.owner_id=p_owner and p.operation_kind in ('create','edit') and (p_intent_id is not null and p.intent_id=p_intent_id or p_intent_id is null and p.superseded_at is null)
 order by (p.state in ('claimed','unknown') and p.superseded_at is null) desc,p.created_at desc,p.intent_id limit 1;
$$;

create or replace function public.vk_post_mgmt_prepare(p_owner uuid,p_session_hash text,p_group_version uuid,p_manifest_text text,p_manifest_hash text)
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
 select * into p from public.vk_text_post_pilot where group_id=235899081 and manifest_hash=p_manifest_hash and operation_kind in ('create','edit') and superseded_at is null for update;
 if found then
  if p.owner_id<>p_owner then raise exception 'not authorized' using errcode='42501';end if;
  if p.state<>'draft' then return public.vk_post_mgmt_status(p_owner,p.intent_id);end if;
  update public.vk_text_post_pilot set intent_id=gen_random_uuid(),group_version=p_group_version,session_hash=p_session_hash,created_at=now(),expires_at=now()+interval '10 minutes' where intent_id=p.intent_id returning intent_id into preview_id;
 else
  insert into public.vk_text_post_pilot(owner_id,group_version,session_hash,message,message_hash,operation_kind,manifest_text,manifest_hash,expires_at) values(p_owner,p_group_version,p_session_hash,msg,msg_hash,kind,p_manifest_text,p_manifest_hash,now()+interval '10 minutes') returning intent_id into preview_id;
 end if;
 return public.vk_post_mgmt_status(p_owner,preview_id);
end;$$;

create or replace function public.vk_post_mgmt_claim(p_owner uuid,p_session_hash text,p_group_version uuid,p_key_id uuid,p_intent_id uuid,p_manifest_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.vk_text_post_pilot%rowtype;
begin
 perform pg_advisory_xact_lock(712034922);perform pg_advisory_xact_lock(712034923);
 if not exists(select 1 from public.employees where auth_user_id=p_owner and app_role='admin' and is_active=true) then raise exception 'not authorized' using errcode='42501';end if;
 select * into p from public.vk_text_post_pilot where operation_kind in ('create','edit') and owner_id=p_owner and group_version=p_group_version and session_hash=p_session_hash and intent_id=p_intent_id and manifest_hash=p_manifest_hash for update;
 if not found then raise exception 'connection changed' using errcode='40001';end if;
 if p.state<>'draft' then return jsonb_build_object('claimed',false,'post',public.vk_post_mgmt_status(p_owner,p_intent_id));end if;
 if p.expires_at<=now() or exists(select 1 from public.vk_text_post_pilot where group_id=235899081 and intent_id<>p_intent_id and state in ('claimed','unknown') and superseded_at is null) then raise exception 'connection changed' using errcode='40001';end if;
 if not exists(select 1 from public.vk_community_key_versions where id=p_group_version and state='verified' and group_id=235899081) or not exists(select 1 from public.vk_user_oauth_key_versions v where v.id=p_key_id and v.owner_id=p_owner and v.group_version=p_group_version and v.state='verified' and v.group_id=235899081 and v.app_id=55009197 and v.scopes='wall photos groups' and (v.permissions_mask&270340)=270340 and v.expires_at>now()+interval '4 minutes' and not exists(select 1 from public.vk_user_oauth_refresh_claims c where c.key_id=v.id)) then raise exception 'connection changed' using errcode='40001';end if;
 if exists(select 1 from public.vk_user_oauth_attempts where owner_id=p_owner and group_version=p_group_version and expires_at>now() and (consumed_at is null or (claimed_at is not null and staged_at is null and claimed_at>now()-interval '2 minutes'))) then raise exception 'connection changed' using errcode='40001';end if;
 update public.vk_text_post_pilot set state='claimed',claimed_at=now(),key_id=p_key_id where intent_id=p.intent_id;
 return jsonb_build_object('claimed',true,'post',public.vk_post_mgmt_status(p_owner,p_intent_id));
end;$$;

create function public.vk_post_mgmt_recover(p_owner uuid,p_session_hash text,p_group_version uuid,p_key_id uuid,p_intent_id uuid,p_manifest_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.vk_text_post_pilot%rowtype;next_id uuid;
begin
 if p_owner is null or p_session_hash is null or p_session_hash !~ '^[a-f0-9]{64}$' or p_group_version is null or p_key_id is null or p_intent_id is null or p_manifest_hash is null or p_manifest_hash !~ '^[a-f0-9]{64}$' then raise exception 'invalid recovery' using errcode='22023';end if;
 perform pg_advisory_xact_lock(712034922);perform pg_advisory_xact_lock(712034923);
 if not exists(select 1 from public.employees where auth_user_id=p_owner and app_role='admin' and is_active=true) then raise exception 'not authorized' using errcode='42501';end if;
 select * into p from public.vk_text_post_pilot where operation_kind in ('create','edit') and owner_id=p_owner and group_version=p_group_version and intent_id=p_intent_id and manifest_hash=p_manifest_hash for update;
 if not found then raise exception 'connection changed' using errcode='40001';end if;
 if p.superseded_at is not null then raise exception 'already recovered' using errcode='40001';end if;
 if p.state<>'unknown' or p.finished_at is null or p.post_id is not null or p.verified_at is not null or jsonb_array_length(p.saved_photo_refs)>=jsonb_array_length(p.manifest_text::jsonb->'photos') then raise exception 'wall call not excluded' using errcode='40001';end if;
 if exists(select 1 from public.vk_text_post_pilot where group_id=235899081 and intent_id<>p.intent_id and state in ('claimed','unknown') and superseded_at is null) then raise exception 'another unresolved attempt' using errcode='40001';end if;
 if not exists(select 1 from public.vk_community_key_versions where id=p_group_version and state='verified' and group_id=235899081) or not exists(select 1 from public.vk_user_oauth_key_versions v where v.id=p_key_id and v.owner_id=p_owner and v.group_version=p_group_version and v.state='verified' and v.group_id=235899081 and v.app_id=55009197 and v.scopes='wall photos groups' and (v.permissions_mask&270340)=270340 and v.expires_at>now()+interval '4 minutes' and not exists(select 1 from public.vk_user_oauth_refresh_claims c where c.key_id=v.id)) then raise exception 'connection changed' using errcode='40001';end if;
 if exists(select 1 from public.vk_user_oauth_attempts where owner_id=p_owner and group_version=p_group_version and expires_at>now() and (consumed_at is null or (claimed_at is not null and staged_at is null and claimed_at>now()-interval '2 minutes'))) then raise exception 'connection changed' using errcode='40001';end if;
 -- Old state, timestamps, hash, provider result and receipts never rewritten.
 update public.vk_text_post_pilot set superseded_at=now() where intent_id=p.intent_id;
 insert into public.vk_text_post_pilot(owner_id,group_version,session_hash,message,message_hash,operation_kind,manifest_text,manifest_hash,saved_photo_refs,retry_of,expires_at)
 values(p_owner,p_group_version,p_session_hash,p.message,p.message_hash,p.operation_kind,p.manifest_text,p.manifest_hash,p.saved_photo_refs,p.intent_id,now()+interval '10 minutes') returning intent_id into next_id;
 return public.vk_post_mgmt_status(p_owner,next_id);
end;$$;
revoke all on function public.vk_post_mgmt_recover(uuid,text,uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.vk_post_mgmt_recover(uuid,text,uuid,uuid,uuid,text) to service_role;
commit;
