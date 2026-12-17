-- 07:00 Moscow, fallback at 07:20; successful daily snapshot skips retry.
select cron.schedule('ozon-locality-daily','0,20 4 * * *',$job$
select net.http_post(url:='https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/ozon-locality-scheduled',body:='{"action":"sync"}'::jsonb,headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||decrypted_secret),timeout_milliseconds:=120000) from vault.decrypted_secrets where name='ozon_locality_cron_token';
$job$);
