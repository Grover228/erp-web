-- Separate candidate, not executed. No new table, credential rotation, bank payment,
-- fiscalization or existing row change; one server-only function for existing active merchant.
begin;
create function public.tochka_acquiring_cashbox_context(p_expected_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('token',v.decrypted_secret::jsonb->'token','customerCode',v.decrypted_secret::jsonb->'customerCode','merchantIds',v.decrypted_secret::jsonb->'merchantIds')
 from public.tochka_acquiring_key_versions k join vault.decrypted_secrets v on v.id=k.secret_id
 where k.id=p_expected_id and k.state='verified' and k.merchant_count=1
$$;
revoke all on function public.tochka_acquiring_cashbox_context(uuid) from public,anon,authenticated,service_role;
grant execute on function public.tochka_acquiring_cashbox_context(uuid) to service_role;
commit;
