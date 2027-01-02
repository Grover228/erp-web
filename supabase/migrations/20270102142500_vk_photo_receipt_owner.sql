begin;
create or replace function public.vk_post_mgmt_record_photo(p_owner uuid,p_session_hash text,p_group_version uuid,p_key_id uuid,p_intent_id uuid,p_index integer,p_sha256 text,p_ref text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.vk_text_post_pilot%rowtype;m jsonb;v_user bigint;ref_owner bigint;
begin
 select * into p from public.vk_text_post_pilot where operation_kind in ('create','edit') and owner_id=p_owner and group_version=p_group_version and session_hash=p_session_hash and key_id=p_key_id and intent_id=p_intent_id and state='claimed' for update;
 if not found then raise exception 'connection changed' using errcode='40001';end if;
 m:=p.manifest_text::jsonb;
 select v.vk_user_id into v_user from public.vk_user_oauth_key_versions v where v.id=p_key_id and v.owner_id=p_owner and v.group_version=p_group_version and v.group_id=235899081 and v.app_id=55009197 and v.scopes='wall photos groups';
 if not found then raise exception 'connection changed' using errcode='40001';end if;
 if p_ref is null or p_ref !~ '^photo(-235899081|[1-9][0-9]{0,15})_[1-9][0-9]{0,15}(_[A-Za-z0-9_-]{1,128})?$' then raise exception 'invalid photo receipt' using errcode='22023';end if;
 ref_owner:=(substring(p_ref from '^photo(-?[0-9]+)_'))::bigint;
 if ref_owner<>-235899081 and ref_owner<>v_user then raise exception 'invalid photo receipt' using errcode='22023';end if;
 if p_index is null or p_index<>jsonb_array_length(p.saved_photo_refs) or p_index>=jsonb_array_length(m->'photos') or p_sha256 is null or p_sha256 is distinct from (m->'photos'->p_index->>'sha256') or exists(select 1 from jsonb_array_elements(p.saved_photo_refs) x where x->>'ref'=p_ref) then raise exception 'invalid photo receipt' using errcode='22023';end if;
 update public.vk_text_post_pilot set saved_photo_refs=saved_photo_refs||jsonb_build_array(jsonb_build_object('index',p_index,'sha256',p_sha256,'ref',p_ref)) where intent_id=p.intent_id;
 return public.vk_post_mgmt_status(p_owner,p_intent_id);
end;$$;
commit;
