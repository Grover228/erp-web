
-- Production scanner self-claims free batches; employees may only change workflow fields
-- of a batch they own, not administrative quantities, prices, recipes or other employees.
create or replace function public.erp_production_staff_manager()
returns boolean language sql stable security invoker set search_path='' as $$
 select (select public.erp_is_admin()) or exists(select 1 from public.user_profiles p
   where p.id=(select auth.uid()) and p.is_active and p.role_code='manager');
$$;
create or replace function public.erp_production_staff_employee()
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.user_profiles p where p.id=(select auth.uid())
  and p.is_active and p.role_code='employee')
 and exists(select 1 from public.employees e where e.auth_user_id=(select auth.uid())
  and e.is_active and e.can_use_scanner is distinct from false);
$$;
revoke all on function public.erp_production_staff_manager(),public.erp_production_staff_employee() from public,anon;
grant execute on function public.erp_production_staff_manager(),public.erp_production_staff_employee() to authenticated,service_role;

alter table public.production_orders enable row level security;
create policy erp_manager_production_orders on public.production_orders for all to authenticated using ((select public.erp_production_staff_manager())) with check ((select public.erp_production_staff_manager()));
alter table public.production_order_materials enable row level security;
create policy erp_manager_production_order_materials on public.production_order_materials for all to authenticated using ((select public.erp_production_staff_manager())) with check ((select public.erp_production_staff_manager()));
alter table public.production_order_consumables enable row level security;
create policy erp_manager_production_order_consumables on public.production_order_consumables for all to authenticated using ((select public.erp_production_staff_manager())) with check ((select public.erp_production_staff_manager()));
alter table public.production_order_operations enable row level security;
create policy erp_manager_production_order_operations on public.production_order_operations for all to authenticated using ((select public.erp_production_staff_manager())) with check ((select public.erp_production_staff_manager()));
alter table public.production_batches enable row level security;
create policy erp_manager_production_batches on public.production_batches for all to authenticated using ((select public.erp_production_staff_manager())) with check ((select public.erp_production_staff_manager()));
alter table public.production_batch_operations enable row level security;
create policy erp_manager_production_batch_operations on public.production_batch_operations for all to authenticated using ((select public.erp_production_staff_manager())) with check ((select public.erp_production_staff_manager()));
alter table public.production_stacks enable row level security;
create policy erp_manager_production_stacks on public.production_stacks for all to authenticated using ((select public.erp_production_staff_manager())) with check ((select public.erp_production_staff_manager()));
alter table public.production_defects enable row level security;
create policy erp_manager_production_defects on public.production_defects for all to authenticated using ((select public.erp_production_staff_manager())) with check ((select public.erp_production_staff_manager()));
alter table public.production_qr_print_logs enable row level security;
create policy erp_manager_production_qr_print_logs on public.production_qr_print_logs for all to authenticated using ((select public.erp_production_staff_manager())) with check ((select public.erp_production_staff_manager()));

create policy erp_employee_batch_read on public.production_batches for select to authenticated using (
 (select public.erp_production_staff_employee()) and
 (assigned_user_id=(select auth.uid()) or (assigned_user_id is null and status in ('waiting','partial'))));
create policy erp_employee_batch_work on public.production_batches for update to authenticated using (
 (select public.erp_production_staff_employee()) and
 (assigned_user_id=(select auth.uid()) or (assigned_user_id is null and status in ('waiting','partial'))))
 with check ((select public.erp_production_staff_employee()) and
 ((assigned_user_id=(select auth.uid()) and status='in_progress') or
  (assigned_user_id is null and status in ('waiting','partial','done'))));

create policy erp_employee_order_read on public.production_orders for select to authenticated using (
 (select public.erp_production_staff_employee()) and exists(select 1 from public.production_batches b
  where b.production_order_id=production_orders.id));
create policy erp_employee_order_start on public.production_orders for update to authenticated using (
 (select public.erp_production_staff_employee()) and status='draft' and exists(
  select 1 from public.production_batches b where b.production_order_id=production_orders.id and b.assigned_user_id=(select auth.uid())))
 with check ((select public.erp_production_staff_employee()) and status='in_progress' and exists(
  select 1 from public.production_batches b where b.production_order_id=production_orders.id and b.assigned_user_id=(select auth.uid())));

create policy erp_employee_order_ops_read on public.production_order_operations for select to authenticated using (
 (select public.erp_production_staff_employee()) and exists(
  select 1 from public.production_batches b where b.production_order_id=production_order_operations.production_order_id));
create policy erp_employee_order_ops_work on public.production_order_operations for update to authenticated using (
 (select public.erp_production_staff_employee()) and exists(
  select 1 from public.production_batches b where b.production_order_id=production_order_operations.production_order_id
    and b.current_operation_order=production_order_operations.sort_order and b.assigned_user_id=(select auth.uid()) and b.status='in_progress'))
 with check ((select public.erp_production_staff_employee()) and exists(
  select 1 from public.production_batches b where b.production_order_id=production_order_operations.production_order_id
    and b.current_operation_order=production_order_operations.sort_order and b.assigned_user_id=(select auth.uid()) and b.status='in_progress'));

create policy erp_employee_batch_ops_read on public.production_batch_operations for select to authenticated using (
 (select public.erp_production_staff_employee()) and exists(select 1 from public.production_batches b where b.id=production_batch_operations.batch_id));
create policy erp_employee_batch_ops_work on public.production_batch_operations for update to authenticated using (
 (select public.erp_production_staff_employee()) and exists(select 1 from public.production_batches b where b.id=production_batch_operations.batch_id and b.assigned_user_id=(select auth.uid())))
 with check ((select public.erp_production_staff_employee()) and exists(select 1 from public.production_batches b where b.id=production_batch_operations.batch_id and b.assigned_user_id=(select auth.uid())));
create policy erp_employee_defects_read on public.production_defects for select to authenticated using (
 (select public.erp_production_staff_employee()) and exists(select 1 from public.production_batches b where b.production_order_id=production_defects.production_order_id));
create policy erp_employee_defects_insert on public.production_defects for insert to authenticated with check (
 (select public.erp_production_staff_employee()) and created_by=(select auth.uid()) and quantity>0 and exists(
 select 1 from public.production_batches b join public.production_order_operations o on o.production_order_id=b.production_order_id and o.sort_order=b.current_operation_order
 where b.id=production_defects.batch_id and b.production_order_id=production_defects.production_order_id
 and o.id=production_defects.production_order_operation_id and b.assigned_user_id=(select auth.uid()) and b.status='in_progress'
 and production_defects.quantity<=b.quantity));

-- Invoker guard only applies to direct employee writes; admin and established
-- security-definer workflow triggers may continue their validated bookkeeping.
create or replace function public.erp_guard_employee_workflow_fields()
returns trigger language plpgsql security invoker set search_path='' as $$
declare allowed text[]; next_pos integer; order_qty numeric;
begin
 if current_user<>'authenticated' or (select public.erp_production_staff_manager()) then return new; end if;
 if not (select public.erp_production_staff_employee()) then raise exception 'staff_required' using errcode='42501'; end if;
 if tg_table_name='production_batches' then
   allowed:=array['status','assigned_user_id','assigned_at','started_at','completed_at','completed_quantity','current_operation_order'];
   if old.assigned_user_id is null and old.status in ('waiting','partial') then
     if new.status<>'in_progress' or new.assigned_user_id is distinct from auth.uid()
       or new.current_operation_order is distinct from old.current_operation_order
       or new.completed_quantity is distinct from old.completed_quantity then raise exception 'invalid_batch_claim' using errcode='42501'; end if;
   elsif old.assigned_user_id is distinct from auth.uid() then raise exception 'batch_not_owned' using errcode='42501';
   else
     if new.current_operation_order is distinct from old.current_operation_order then
       select min(sort_order) into next_pos from public.production_order_operations where production_order_id=old.production_order_id and sort_order>old.current_operation_order;
       if new.current_operation_order is distinct from next_pos or new.status not in ('waiting','in_progress') then raise exception 'invalid_batch_transition' using errcode='42501'; end if;
     end if;
     if coalesce(new.completed_quantity,0)<0 or coalesce(new.completed_quantity,0)>new.quantity then raise exception 'invalid_batch_quantity' using errcode='42501'; end if;
   end if;
 elsif tg_table_name='production_orders' then
   allowed:=array['status'];
   if old.status<>'draft' or new.status<>'in_progress' then raise exception 'invalid_order_transition' using errcode='42501'; end if;
 elsif tg_table_name='production_order_operations' then
   allowed:=array['status','assigned_user_id','assigned_at','started_at','completed_quantity','completed_at'];
   select quantity into order_qty from public.production_orders where id=new.production_order_id;
   if new.status not in ('pending','in_progress','done') or coalesce(new.completed_quantity,0)<coalesce(old.completed_quantity,0)
     or coalesce(new.completed_quantity,0)>order_qty then raise exception 'invalid_operation_transition' using errcode='42501'; end if;
   if new.assigned_user_id is distinct from old.assigned_user_id and new.assigned_user_id is distinct from auth.uid() and new.assigned_user_id is not null then raise exception 'invalid_assignee' using errcode='42501'; end if;
 elsif tg_table_name='production_batch_operations' then
   allowed:=array['status','assigned_user_id','assigned_at','started_at','completed_quantity','completed_at','comment'];
   if new.assigned_user_id is distinct from old.assigned_user_id and new.assigned_user_id is distinct from auth.uid() and new.assigned_user_id is not null then raise exception 'invalid_assignee' using errcode='42501'; end if;
 else raise exception 'unknown_staff_workflow_table' using errcode='42501'; end if;
 if (to_jsonb(new)-allowed) is distinct from (to_jsonb(old)-allowed) then raise exception 'administrative_fields_read_only' using errcode='42501'; end if;
 return new;
end; $$;
revoke all on function public.erp_guard_employee_workflow_fields() from public,anon,authenticated;
create trigger erp_employee_workflow_guard before update on public.production_batches for each row execute function public.erp_guard_employee_workflow_fields();
create trigger erp_employee_workflow_guard before update on public.production_orders for each row execute function public.erp_guard_employee_workflow_fields();
create trigger erp_employee_workflow_guard before update on public.production_order_operations for each row execute function public.erp_guard_employee_workflow_fields();
create trigger erp_employee_workflow_guard before update on public.production_batch_operations for each row execute function public.erp_guard_employee_workflow_fields();
