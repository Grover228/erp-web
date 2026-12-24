-- OPTIONAL activation only after the new queue, PWA action, exact count and recipient
-- are reviewed and tested. DO NOT run as part of a generic migration.
-- 13:35 UTC = 16:35 Europe/Moscow. Existing shift reminder job untouched.
select cron.schedule(
 'erp-push-chz-signature-1635-msk',
 '35 13 * * *',
 $job$
 select net.http_post(
   url:='https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/erp-push',
   headers:=jsonb_build_object('Content-Type','application/json','x-erp-cron',(select cron_secret from public.erp_push_read_secrets() limit 1)),
   body:=jsonb_build_object('action','run-chz-signature-check')
 );
 $job$
);
-- Rollback this schedule only (do not touch shift reminder):
-- select cron.unschedule('erp-push-chz-signature-1635-msk');
