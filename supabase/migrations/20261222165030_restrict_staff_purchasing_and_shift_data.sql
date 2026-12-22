
-- Keep existing role split: admins manage purchasing, employees see their own shift.
-- Managers retain read access needed by the existing production dashboard.
alter table public.supplier_receipts enable row level security;
alter table public.supplier_receipt_items enable row level security;
create policy erp_supplier_receipts_admin_only on public.supplier_receipts for all to authenticated
 using ((select public.erp_is_admin())) with check ((select public.erp_is_admin()));
create policy erp_supplier_receipt_items_admin_only on public.supplier_receipt_items for all to authenticated
 using ((select public.erp_is_admin())) with check ((select public.erp_is_admin()));

alter policy "Authenticated users can insert shifts" on public.employee_shifts
 with check ((select public.erp_is_admin()) or user_id=(select auth.uid()));
alter policy "Authenticated users can read shifts" on public.employee_shifts
 using ((select public.erp_is_admin()) or user_id=(select auth.uid()) or exists(
 select 1 from public.user_profiles p where p.id=(select auth.uid()) and p.role_code='manager' and p.is_active));
alter policy "Authenticated users can update shifts" on public.employee_shifts
 using ((select public.erp_is_admin()) or user_id=(select auth.uid()))
 with check ((select public.erp_is_admin()) or user_id=(select auth.uid()));
alter policy production_operation_logs_select_authenticated on public.production_operation_logs
 using ((select public.erp_is_admin()) or user_id=(select auth.uid()) or exists(
 select 1 from public.user_profiles p where p.id=(select auth.uid()) and p.role_code='manager' and p.is_active));
alter policy "Authenticated users can read employees" on public.employees
 using ((select public.erp_is_admin()) or auth_user_id=(select auth.uid()) or exists(
 select 1 from public.user_profiles p where p.id=(select auth.uid()) and p.role_code='manager' and p.is_active));
