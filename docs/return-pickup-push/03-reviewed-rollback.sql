-- First restore the last verified live erp-push V14 or deploy only the return
-- gate false (leave active signature gate/action and all VAPID settings intact).
select cron.unschedule(jobid) from cron.job where jobname='erp-fbs-return-pickup-push-2min';
begin;
drop function if exists public.erp_claim_fbs_pickup_push(uuid,integer);
drop function if exists public.erp_fbs_pickup_ready();
-- Keep service-only notification claims; deleting audit / dedupe data requires separate approval.
commit;
