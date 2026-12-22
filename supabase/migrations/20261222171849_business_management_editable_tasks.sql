create table public.business_tasks(
 id text primary key default gen_random_uuid()::text, parent_id text references public.business_tasks(id) on delete restrict,
 title text not null check(length(trim(title)) between 1 and 200),
 branch text not null check(length(trim(branch)) between 1 and 100),
 description text not null default '', next_step text not null default '',
 status text not null default 'planned' check(status in ('planned','active','risk','done')),
 due_on date, remind_on date, completed_at timestamptz,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check(parent_id is distinct from id)
);
create index business_tasks_parent_idx on public.business_tasks(parent_id);
create table public.business_task_comments(
 id uuid primary key default gen_random_uuid(), task_id text not null references public.business_tasks(id) on delete restrict,
 author_id uuid not null default auth.uid(), body text not null check(length(trim(body)) between 1 and 10000),
 created_at timestamptz not null default now()
);
create index business_task_comments_task_idx on public.business_task_comments(task_id,created_at);
alter table public.business_tasks enable row level security;
alter table public.business_task_comments enable row level security;
revoke all on public.business_tasks,public.business_task_comments from anon, authenticated;
grant select,insert on public.business_tasks,public.business_task_comments to authenticated;
grant update(title,branch,description,next_step,status,due_on,remind_on) on public.business_tasks to authenticated;
grant select,insert,update on public.business_tasks,public.business_task_comments to service_role;
create policy business_tasks_admin_read on public.business_tasks for select to authenticated using (public.erp_is_admin() and exists(select 1 from public.employees e where e.auth_user_id=(select auth.uid()) and e.is_active and coalesce(e.app_role,e.role)='admin'));
create policy business_tasks_admin_insert on public.business_tasks for insert to authenticated with check (public.erp_is_admin() and exists(select 1 from public.employees e where e.auth_user_id=(select auth.uid()) and e.is_active and coalesce(e.app_role,e.role)='admin'));
create policy business_tasks_admin_update on public.business_tasks for update to authenticated using (public.erp_is_admin() and exists(select 1 from public.employees e where e.auth_user_id=(select auth.uid()) and e.is_active and coalesce(e.app_role,e.role)='admin')) with check(public.erp_is_admin() and exists(select 1 from public.employees e where e.auth_user_id=(select auth.uid()) and e.is_active and coalesce(e.app_role,e.role)='admin'));
create policy business_comments_admin_read on public.business_task_comments for select to authenticated using (public.erp_is_admin() and exists(select 1 from public.employees e where e.auth_user_id=(select auth.uid()) and e.is_active and coalesce(e.app_role,e.role)='admin'));
create policy business_comments_admin_insert on public.business_task_comments for insert to authenticated with check (author_id=(select auth.uid()) and public.erp_is_admin() and exists(select 1 from public.employees e where e.auth_user_id=(select auth.uid()) and e.is_active and coalesce(e.app_role,e.role)='admin'));
create function public.business_task_record_status() returns trigger language plpgsql set search_path='' as $$ begin new.updated_at=now(); if new.status='done' then if tg_op='INSERT' then new.completed_at=coalesce(new.completed_at,now()); elsif old.status<>'done' then new.completed_at=now(); end if; else new.completed_at=null; end if; return new; end $$;
create trigger business_task_status before insert or update on public.business_tasks for each row execute function public.business_task_record_status();
insert into public.business_tasks(id,title,branch,description,next_step,status,due_on)
select t->>'id',t->>'title',t->>'branch',coalesce(t->>'description',''),coalesce(t->>'next',''),t->>'status',nullif(t->>'date','')::date from public.business_management_plan p cross join lateral jsonb_array_elements(p.content->'tasks') t where p.id='streetstream' on conflict(id) do nothing;