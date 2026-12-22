create table public.business_management_plan (id text primary key, content jsonb not null check(jsonb_typeof(content)='object'), updated_at timestamptz not null default now());
alter table public.business_management_plan enable row level security;
revoke all on public.business_management_plan from anon, authenticated;
grant select on public.business_management_plan to authenticated;
grant select, insert, update on public.business_management_plan to service_role;
create policy business_plan_admin_read on public.business_management_plan for select to authenticated using (public.erp_is_admin() and exists (select 1 from public.employees e where e.auth_user_id=(select auth.uid()) and e.is_active is true and coalesce(e.app_role,e.role)='admin'));