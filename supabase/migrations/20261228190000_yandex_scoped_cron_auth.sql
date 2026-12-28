-- Candidate only, no schedule or execution gate. Generate a dedicated credential inside Vault.
begin;
do $$
begin
 if exists(select 1 from vault.secrets where name='yandex_badge_fbs_cron_service_token') then
  raise exception 'existing_yandex_cron_token_requires_review';
 end if;
 perform vault.create_secret(replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),
 'yandex_badge_fbs_cron_service_token','Dedicated shared PRIMARY Yandex badge scheduler token');
end $$;
create or replace function public.yandex_badge_cron_authorized(candidate text)
returns boolean language sql stable security invoker set search_path=pg_catalog,vault,public,pg_temp
as $$
 select coalesce(candidate ~ '^[a-f0-9]{64}$' and exists (
   select 1 from vault.decrypted_secrets
   where name='yandex_badge_fbs_cron_service_token'
     and sha256(convert_to(decrypted_secret,'UTF8'))=sha256(convert_to(candidate,'UTF8'))
 ) and exists(select 1 from public.yandex_badge_fbs_control where campaign_id=143647382 and exchange_mode='shared_primary' and enabled),false);
$$;
revoke all on function public.yandex_badge_cron_authorized(text) from public,anon,authenticated;
grant execute on function public.yandex_badge_cron_authorized(text) to service_role;
commit;
