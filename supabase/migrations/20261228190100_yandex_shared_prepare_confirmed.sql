-- Candidate only. Owner explicitly confirmed USN and this exact shared badge rollout.
-- The confirmation and adoption are one transaction; failure leaves tax/cutover untouched.
begin;
create or replace function public.yandex_badge_shared_prepare_confirmed(p_rows jsonb,p_observed_at timestamptz)
returns boolean language plpgsql security invoker set search_path='' as $$
declare c public.yandex_badge_fbs_control%rowtype;
begin
 perform public.yandex_badge_fbs_lock();
 select * into strict c from public.yandex_badge_fbs_control where campaign_id=143647382 for update;
 if c.enabled or c.publish_enabled or c.exchange_mode<>'exclusive_pool' or c.sync_lease_id is not null or c.tax_regime is not null or c.tax_confirmed_at is not null or c.cutover_at is not null then raise exception 'prepare_requires_untouched_control';end if;
 if p_observed_at is null or p_observed_at not between now()-interval '2 minutes' and now() or jsonb_array_length(p_rows)<>38 then raise exception 'scope_stale_or_mismatch';end if;
 update public.yandex_badge_fbs_control set tax_regime='USN',tax_confirmed_at=now(),cutover_at=p_observed_at,warehouse_id=1745795 where campaign_id=143647382;
 if public.yandex_badge_shared_prepare(p_rows,p_observed_at) is distinct from true then raise exception 'prepare_rejected';end if;
 return true;
end $$;
revoke all on function public.yandex_badge_shared_prepare_confirmed(jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.yandex_badge_shared_prepare_confirmed(jsonb,timestamptz) to service_role;
commit;
