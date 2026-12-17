-- Every two hours, staggered from stock and order polling.
select cron.schedule('ozon-finance-control-2h','7 */2 * * *',$job$
 select net.http_post(url:='https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/ozon-finance-control-scheduled',
 body:='{"action":"sync"}'::jsonb,
 headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||decrypted_secret),timeout_milliseconds:=120000)
 from vault.decrypted_secrets where name='ozon_finance_control_cron_token';
$job$);
