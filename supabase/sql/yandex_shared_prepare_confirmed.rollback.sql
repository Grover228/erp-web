-- Pre-activation only: new one-time prepare RPC cannot run after successful adoption.
-- Retain actual ledger or history if any exists.
begin;
do $$
begin
 if exists(select 1 from public.yandex_badge_fbs_control where campaign_id=143647382 and (enabled or publish_enabled or exchange_mode<>'exclusive_pool' or sync_lease_id is not null)) or exists(select 1 from public.yandex_badge_fbs_allocations) or exists(select 1 from public.yandex_badge_fbs_orders) or exists(select 1 from public.yandex_badge_fbs_attempts) then raise exception 'already_adopted_preserve_ledger';end if;
end $$;
drop function public.yandex_badge_shared_prepare_confirmed(jsonb,timestamptz);
commit;
