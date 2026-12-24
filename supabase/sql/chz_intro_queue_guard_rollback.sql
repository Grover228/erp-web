-- REVIEW ONLY. First disable queue write/submit and reminder flags, drain in-flight requests.
-- Keep journal and all documents for audit. Reject removal while any active claim exists.
begin;
select pg_advisory_xact_lock(hashtextextended('chz-intro-guard-activation',0));
do $$ begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Use READ COMMITTED'; end if;
 if exists(select 1 from public.chz_intro_queue where status in ('queued','prepared','submitting','submitted','rejected','uncertain')) then raise exception 'Active queue exists; reconcile before disabling FBO protection'; end if;
end $$;
drop trigger if exists chz_intro_queue_fbo_conflict on public.chz_fbo_intro_batch_claims;
commit;
