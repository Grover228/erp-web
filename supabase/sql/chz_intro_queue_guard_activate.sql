-- REVIEW ONLY. Apply after additive migration, staging concurrency & explicit FBO approval.
begin;
select pg_advisory_xact_lock(hashtextextended('chz-intro-guard-activation',0));
do $$ begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Use READ COMMITTED'; end if;
 if public.chz_intro_queue_guard_ready() then raise exception 'Guard already enabled; inspect instead of reapplying'; end if;
 if exists(select 1 from public.chz_intro_queue q join public.chz_fbo_intro_batch_claims f on f.batch_id=q.batch_id where q.status in ('queued','prepared','submitting','submitted','rejected','uncertain') and q.cis=any(public.chz_intro_fbo_document_codes(f.document_id))) then raise exception 'Resolve overlapping claims before activation'; end if;
end $$;
create trigger chz_intro_queue_fbo_conflict before insert or update of batch_id on public.chz_fbo_intro_batch_claims
for each row execute function public.chz_intro_guard_fbo_claim();
commit;
