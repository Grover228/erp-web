-- One active operator on a batch, including administrators using the scanner.
-- A supervisor may explicitly release a batch, but cannot reassign it while active.
create or replace function public.erp_guard_active_batch_owner()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if old.status='in_progress' and old.assigned_user_id is not null
   and new.status='in_progress' and new.assigned_user_id is distinct from old.assigned_user_id then
  raise exception 'Пачка уже в работе у другого сотрудника. Сначала завершите или освободите текущую операцию.'
    using errcode='42501';
 end if;
 return new;
end; $$;
revoke all on function public.erp_guard_active_batch_owner() from public,anon,authenticated;
create trigger erp_active_batch_owner_guard before update of assigned_user_id,status on public.production_batches
 for each row execute function public.erp_guard_active_batch_owner();