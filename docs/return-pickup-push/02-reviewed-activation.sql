-- PROPOSED ONLY. After schema verification and owner approval, deploy reviewed
-- erp-push with RETURN_PICKUP_RELEASE_ENABLED=true, preserving live signature
-- notifications V14 and all current routes, VAPID keys and existing cron jobs.
-- Mirror refresh currently hourly: detection up to 1 hour + 2 min worker.
-- Faster refresh requires separate approval; no change to the existing job here.
select cron.schedule('erp-fbs-return-pickup-push-2min','*/2 * * * *',$job$
 select net.http_post(
   url:='https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/erp-push',
   headers:=jsonb_build_object('Content-Type','application/json','x-erp-cron',
      (select decrypted_secret from vault.decrypted_secrets where name='erp_push_cron_token')),
   body:='{"action":"run-return-pickups"}'::jsonb);
$job$);
