-- Owner control for the Yandex FBS exchange; never confirms a tax regime or changes stock.
create or replace function public.yandex_badge_fbs_operator_toggle(p_action text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare c public.yandex_badge_fbs_control%rowtype;
begin
 select * into strict c from public.yandex_badge_fbs_control where campaign_id=143647382 for update;
 if p_action='enable_sync' then
  if c.tax_regime is null or c.tax_regime not in ('USN','AUSN') or c.tax_confirmed_at is null or c.cutover_at is null or c.warehouse_id is distinct from 1745795 then return false; end if;
  update public.yandex_badge_fbs_control set enabled=true where campaign_id=143647382;
 elsif p_action='enable_publish' then
  if not c.enabled or c.orders_review or c.last_orders_sync_at is null or c.last_orders_sync_at not between now()-interval '3 minutes' and now() or not exists(select 1 from public.yandex_badge_fbs_allocations) or c.tax_confirmed_at is null or c.tax_regime is null or c.tax_regime not in ('USN','AUSN') then return false; end if;
  update public.yandex_badge_fbs_control set publish_enabled=true where campaign_id=143647382;
 elsif p_action='disable_publish' then
  update public.yandex_badge_fbs_control set publish_enabled=false where campaign_id=143647382;
 elsif p_action='disable_sync' then
  if c.publish_enabled or exists(select 1 from public.yandex_badge_fbs_allocations where exposure_remaining>0) or exists(select 1 from public.yandex_badge_fbs_orders where state in ('observed','reserved','review')) or (c.sync_lease_id is not null and c.sync_lease_until>=now()) then return false; end if;
  update public.yandex_badge_fbs_control set enabled=false where campaign_id=143647382;
 else return false;
 end if;
 return true;
end $$;
revoke all on function public.yandex_badge_fbs_operator_toggle(text) from public,anon,authenticated;
grant execute on function public.yandex_badge_fbs_operator_toggle(text) to service_role;
