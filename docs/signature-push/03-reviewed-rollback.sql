-- First redeploy the previous Edge version (or literal SIGNATURE_PUSH_RELEASE_ENABLED=false); stop ONLY these jobs.
select cron.unschedule(jobid) from cron.job
where jobname in ('erp-signature-events-2min','erp-signature-daily-1700-msk');
begin;
drop trigger if exists erp_signature_outbox_chz on public.chz_intro_queue;
drop trigger if exists erp_signature_outbox_upd on public.edo_lite_supply_upd;
drop function if exists public.erp_signature_event_chz();
drop function if exists public.erp_signature_event_upd();
drop function if exists public.erp_signature_claim_events(uuid,integer);
drop function if exists public.erp_signature_claim_daily(uuid);
-- Preserve claims and outbox for audit/idempotence on a future restart.
-- Tables are private to service_role. Removing them is a separate destructive decision.
commit;
-- Redeploy previously verified erp-push v13 if necessary; existing shift/FBS jobs untouched.
