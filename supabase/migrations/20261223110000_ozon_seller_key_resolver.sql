-- Deploy before migrating consumers, but never activate until all consumers have been tested.
create function public.ozon_api_resolve_seller()
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(d.decrypted_secret::jsonb,jsonb_build_object('invalid',true)) || jsonb_build_object('expiry',v.expiry)
 from public.ozon_api_connection_versions v left join vault.decrypted_secrets d on d.id=v.secret_id
 where v.provider='seller' and v.status='active';
$$;
revoke all on function public.ozon_api_resolve_seller() from public,anon,authenticated;
grant execute on function public.ozon_api_resolve_seller() to service_role;
