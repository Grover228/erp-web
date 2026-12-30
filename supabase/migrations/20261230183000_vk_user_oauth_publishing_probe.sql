begin;
create function public.vk_user_oauth_access_for_probe(p_owner uuid,p_group_version uuid,p_key_id uuid)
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
 and (s.decrypted_secret::jsonb)->>'scope'=v.scopes;
$$;
revoke all on function public.vk_user_oauth_access_for_probe(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.vk_user_oauth_access_for_probe(uuid,uuid,uuid) to service_role;
commit;