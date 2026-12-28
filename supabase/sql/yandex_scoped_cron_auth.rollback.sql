-- Revoke scheduler credential path without deleting histories or credentials.
begin;
do $$
begin
 if exists(select 1 from cron.job where jobname='yandex-badge-fbs-shared-5min' and active) then
  raise exception 'pause_exact_scheduler_first';
 end if;
end $$;
create or replace function public.yandex_badge_cron_authorized(candidate text)
returns boolean language sql stable security invoker set search_path='' as $$select false$$;
revoke all on function public.yandex_badge_cron_authorized(text) from public,anon,authenticated;
grant execute on function public.yandex_badge_cron_authorized(text) to service_role;
commit;
-- Retain the inaccessible Vault credential; never return it. Rotate/revoke separately if necessary.
