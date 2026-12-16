-- 15/45 minutes hourly, staggered from 06:00/20/40 MSK history.
select cron.schedule('ozon-fbo-current-30min','15,45 * * * *',$job$
  select net.http_post(
    url := 'https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/ozon-stock-scheduled',
    body := '{"action":"refresh"}'::jsonb,
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||decrypted_secret),
    timeout_milliseconds := 120000
  )
  from vault.decrypted_secrets where name='ozon_stock_history_cron_token';
$job$);
-- Rollback: disable this job with cron.alter_job; retain cache and history.
