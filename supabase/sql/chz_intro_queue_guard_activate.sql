-- Explicit separate review/approval required. Do not run as an automatic migration.
begin;
select pg_advisory_xact_lock(hashtextextended('chz-intro-guard-activation',0));
lock table public.chz_fbo_intro_batch_claims in share row exclusive mode;
do $$
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'READ COMMITTED required';end if;
 if not public.chz_intro_queue_guard_ready() then
  if exists(select 1 from pg_trigger t where t.tgrelid='public.chz_fbo_intro_batch_claims'::regclass and t.tgname='chz_intro_queue_fbo_conflict') then raise exception 'Unexpected existing guard, inspect first';end if;
  create trigger chz_intro_queue_fbo_conflict before insert on public.chz_fbo_intro_batch_claims for each row execute function public.chz_intro_guard_fbo_claim();
 end if;
 if not public.chz_intro_queue_guard_ready() then raise exception 'Guard not ready';end if;
end $$;
commit;
