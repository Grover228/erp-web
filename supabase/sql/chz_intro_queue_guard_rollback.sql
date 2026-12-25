-- Only after operator disables CHZ_FBS_PHYSICAL_QUEUE_ENABLED and drains requests.
-- Never remove a guard while an unresolved/unsigned queue row remains.
begin;
select pg_advisory_xact_lock(hashtextextended('chz-intro-guard-activation',0));
lock table public.chz_fbo_intro_batch_claims in share row exclusive mode;
do $$
begin
 if exists(select 1 from public.chz_intro_queue where status in ('queued','prepared','submitting','submitted','rejected','uncertain')) then raise exception 'Active queue: preserve guard and reconcile first';end if;
 if exists(select 1 from public.chz_intro_queue_documents where status in ('prepared','submitting','submitted','rejected','uncertain')) then raise exception 'Active documents: preserve guard';end if;
 drop trigger if exists chz_intro_queue_fbo_conflict on public.chz_fbo_intro_batch_claims;
end $$;
commit;
