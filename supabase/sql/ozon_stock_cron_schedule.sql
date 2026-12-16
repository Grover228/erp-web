-- Production project only; pg_cron timezone GMT. 06:00 MSK with two fallback attempts.
-- Existing per-seller/day lock ensures subsequent attempts do not call Ozon once completed.
select cron.schedule('ozon-fbo-history-daily-msk','0,20,40 3 * * *',$job$
  select net.http_post(
    url := 'https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/ozon-stock-scheduled',
    body := '{"action":"collect"}'::jsonb,
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||decrypted_secret),
    timeout_milliseconds := 120000
  )
  from vault.decrypted_secrets where name='ozon_stock_history_cron_token';
$job$);
-- Disable without removing history: select cron.alter_job(job_id := <jobid>,active := false);
