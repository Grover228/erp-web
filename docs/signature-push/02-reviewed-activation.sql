-- PROPOSED ONLY. After schema, isolated mock tests, new Edge version, and explicit owner approval.
-- The existing Vault token is referenced, never copied; worker checks this token and an OFF-by-default literal release gate.
-- Existing shift/FBS jobs remain untouched. Daily job runs 14:00 UTC = 17:00 Moscow.
select cron.schedule('erp-signature-events-2min','*/2 * * * *',$job$
 select net.http_post(
   url:='https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/erp-push',
   headers:=jsonb_build_object('Content-Type','application/json','x-erp-cron',
      (select decrypted_secret from vault.decrypted_secrets where name='erp_push_cron_token')),
   body:='{"action":"run-signature-events"}'::jsonb);
$job$);
select cron.schedule('erp-signature-daily-1700-msk','0 14 * * *',$job$
 select net.http_post(
   url:='https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/erp-push',
   headers:=jsonb_build_object('Content-Type','application/json','x-erp-cron',
      (select decrypted_secret from vault.decrypted_secrets where name='erp_push_cron_token')),
   body:='{"action":"run-signature-daily"}'::jsonb);
$job$);
-- Separate reviewed Edge deployment: change SIGNATURE_PUSH_RELEASE_ENABLED=false to true only after schema verification and explicit approval. No Vault secret values or env setting changes.
