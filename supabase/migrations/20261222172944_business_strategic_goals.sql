alter table public.business_tasks add column is_goal boolean not null default false, add column goal_quantity numeric check(goal_quantity is null or goal_quantity>0), add column goal_unit text not null default 'шт.', add column goal_budget text not null default '';
grant update(is_goal,goal_quantity,goal_unit,goal_budget) on public.business_tasks to authenticated;
update public.business_tasks set is_goal=true,goal_quantity=240,goal_unit='комплектов',goal_budget='Ориентир запуска: 150 тыс. ₽',title='Детская одежда: футболка + шорты' where id='kids';
update public.business_tasks set is_goal=true,goal_quantity=1000,goal_unit='зимних шапок',goal_budget='Ориентир: 150–170 тыс. ₽',title='Зимние шапки из Китая' where id='winter1000';
update public.business_tasks set is_goal=true,goal_quantity=8000,goal_unit='бини к осени',goal_budget='Объём и бюджет утвердить после весны',title='Осенний сезон 2027' where id='fall';
update public.business_tasks set parent_id='winter1000' where id='winter' and parent_id is null;
update public.business_tasks set parent_id='fall' where id='may' and parent_id is null;