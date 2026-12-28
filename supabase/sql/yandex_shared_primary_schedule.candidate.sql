-- CANDIDATE ONLY; not part of migration. Requires separate approval for live installation.
-- Vault name must reference verified service credential; never print decrypted secret.
-- One existing publisher, on the shared PRIMARY mode only. Turning publication off keeps
-- order sync running while remote listings/orders still require reconciliation.
begin;
do $$
begin
 if not exists(select 1 from public.yandex_badge_fbs_control where campaign_id=143647382 and exchange_mode='shared_primary' and enabled and tax_regime in ('USN','AUSN') and tax_confirmed_at is not null and cutover_at is not null and warehouse_id=1745795) then
  raise exception 'shared_activation_not_verified';
 end if;
 if (select count(*) from vault.decrypted_secrets where name='yandex_badge_fbs_cron_service_token' and coalesce(length(decrypted_secret),0)>20)<>1 then
  raise exception 'verified_cron_service_credential_missing';
 end if;
 if exists(select 1 from cron.job where jobname='yandex-badge-fbs-shared-5min') then
  raise exception 'existing_job_requires_review';
 end if;
end $$;
-- UTC; starts ~1 minute after common Ozon new-order worker ticks. Actual freshness gate
-- determines readiness, not the nominal offset. Existing Ozon schedules unchanged.
select cron.schedule('yandex-badge-fbs-shared-5min','1-56/5 * * * *',$job$
select net.http_post(
 url := 'https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/yandex-badge-fbs',
 body := jsonb_build_object('action',case when c.publish_enabled then 'publish' else 'sync' end),
 headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v.decrypted_secret),
 timeout_milliseconds := 180000
)
from vault.decrypted_secrets v cross join public.yandex_badge_fbs_control c
where v.name='yandex_badge_fbs_cron_service_token' and c.campaign_id=143647382 and c.exchange_mode='shared_primary' and c.enabled;
$job$);
commit;
-- Verification: cron enqueue is NOT actual execution success. Verify Edge result + order sync
-- control.last_orders_sync_at, per-SKU attempt states and remote readback.
-- Disable publication via operator_toggle('disable_publish'); leave this job syncing orders.
-- After verified zero exposure/open orders reconciled, toggle disable_sync and then disable
-- exactly this job via cron.alter_job using observed jobid. Do not drop history.
