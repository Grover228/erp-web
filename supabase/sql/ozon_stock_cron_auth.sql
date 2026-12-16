-- Dedicated random token created inside Vault; never return the value.
do $$
begin
  if not exists(select 1 from vault.secrets where name='ozon_stock_history_cron_token') then
    perform vault.create_secret(replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),
      'ozon_stock_history_cron_token','Dedicated daily FBO snapshot scheduler token');
  end if;
end $$;
create or replace function public.ozon_stock_cron_authorized(candidate text)
returns boolean language sql stable security invoker set search_path = pg_catalog, vault, pg_temp
as $$
  select coalesce(candidate ~ '^[a-f0-9]{64}$' and exists(
    select 1 from vault.decrypted_secrets
    where name='ozon_stock_history_cron_token'
      and sha256(convert_to(decrypted_secret,'UTF8'))=sha256(convert_to(candidate,'UTF8'))
  ),false);
$$;
revoke all on function public.ozon_stock_cron_authorized(text) from public,anon,authenticated;
grant execute on function public.ozon_stock_cron_authorized(text) to service_role;
