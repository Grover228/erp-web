-- Candidate only: isolated website status reference, no order/stock/delivery changes.
-- Preserve existing categories and existing editing rights; website codes are immutable.
insert into public.status_categories(code,name) values ('website_orders','Заказы с сайта') on conflict (code) do nothing;
lock table public.statuses,public.status_transitions in share row exclusive mode;
with category as (select id from public.status_categories where code='website_orders'), seed(code,name,color,sort_order,is_initial,is_final,is_cancelled,allow_edit) as (values
 ('new','Новый','#2563eb',10,true,false,false,true),
 ('in_assembly','В сборке','#d97706',20,false,false,false,true),
 ('assembled','Собран','#0d9488',30,false,false,false,false),
 ('handed_over','Передан в доставку','#7c3aed',40,false,false,false,false),
 ('in_transit','В пути','#2563eb',50,false,false,false,false),
 ('at_pickup','В пункте выдачи','#059669',60,false,false,false,false),
 ('received','Получен','#15803d',70,false,true,false,false),
 ('cancelled','Отменён','#b91c1c',80,false,true,true,false),
 ('returned','Возврат','#9a3412',90,false,true,false,false),
 ('test_stock_issued','Тестовое списание выполнено','#15803d',100,false,true,false,false)
)
insert into public.statuses(category_id,code,name,color,sort_order,is_initial,is_final,is_cancelled,allow_edit,is_active)
select category.id,seed.code,seed.name,seed.color,seed.sort_order,seed.is_initial,seed.is_final,seed.is_cancelled,seed.allow_edit,true from category cross join seed
where not exists(select 1 from public.statuses s where s.category_id=category.id and s.code=seed.code);
-- Authoritative possible transitions, not permission to manually perform a carrier event.
with category as (select id from public.status_categories where code='website_orders'), edges(from_code,to_code) as (values
 ('new','in_assembly'),('new','cancelled'),('in_assembly','assembled'),('in_assembly','cancelled'),('assembled','handed_over'),('assembled','cancelled'),('handed_over','in_transit'),('handed_over','cancelled'),('handed_over','returned'),('in_transit','at_pickup'),('in_transit','received'),('in_transit','cancelled'),('in_transit','returned'),('at_pickup','received'),('at_pickup','cancelled'),('at_pickup','returned'),('received','returned')
)
insert into public.status_transitions(from_status_id,to_status_id)
select f.id,t.id from category cross join edges join public.statuses f on f.code=edges.from_code join public.statuses t on t.code=edges.to_code where f.category_id=category.id and t.category_id=category.id and not exists(select 1 from public.status_transitions x where x.from_status_id=f.id and x.to_status_id=t.id);
-- Existing generic manager policies stay intact for every other category.
create policy website_statuses_no_direct_insert on public.statuses as restrictive for insert to authenticated with check (category_id not in (select id from public.status_categories where code='website_orders'));
create policy website_statuses_no_direct_update on public.statuses as restrictive for update to authenticated using (category_id not in (select id from public.status_categories where code='website_orders')) with check (category_id not in (select id from public.status_categories where code='website_orders'));
create policy website_statuses_no_direct_delete on public.statuses as restrictive for delete to authenticated using (category_id not in (select id from public.status_categories where code='website_orders'));
-- Only presentation fields can be edited, by an active ERP admin. Internal code, flags and transitions stay fixed.
create or replace function public.update_website_status_label(p_id uuid,p_name text,p_color text)
returns boolean language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare n integer;
begin
 if auth.uid() is null or not public.erp_is_admin() then raise exception 'admin_required';end if;
 if p_id is null or p_name is null or char_length(btrim(p_name)) not between 1 and 80 or p_name ~ '[[:cntrl:]]' or p_color is null or p_color !~ '^#[0-9a-fA-F]{6}$' then raise exception 'invalid_label';end if;
 update public.statuses s set name=btrim(p_name),color=lower(p_color) from public.status_categories c where s.id=p_id and s.category_id=c.id and c.code='website_orders' and s.is_active and s.code in ('new','in_assembly','assembled','handed_over','in_transit','at_pickup','received','cancelled','returned','test_stock_issued');
 get diagnostics n=row_count;if n<>1 then raise exception 'status_not_found';end if;return true;
end $$;
revoke all on function public.update_website_status_label(uuid,text,text) from public,anon,authenticated;
grant execute on function public.update_website_status_label(uuid,text,text) to authenticated;
