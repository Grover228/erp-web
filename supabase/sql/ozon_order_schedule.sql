-- Every ten minutes, offset from the stock polling and daily snapshots.
select cron.schedule('ozon-orders-10min','2,12,22,32,42,52 * * * *',$job$
 select net.http_post(url:='https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/ozon-order-scheduled',
 body:='{"action":"sync"}'::jsonb,
 headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||decrypted_secret),timeout_milliseconds:=120000)
 from vault.decrypted_secrets where name='ozon_order_cron_token';
$job$);
