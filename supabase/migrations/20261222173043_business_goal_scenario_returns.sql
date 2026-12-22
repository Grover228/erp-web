alter table public.business_tasks add column goal_return text not null default '';
grant update(goal_return) on public.business_tasks to authenticated;
update public.business_tasks set goal_return='Продажа 70%: 168 комплектов, ≈79,5 тыс. ₽ поступлений после Ozon. Бюджет 150 тыс. относится ко всей переработке 5 тюков, не только к 240 комплектам.' where id='kids';
update public.business_tasks set goal_return='Продажа 70%: 700 шапок, ≈254 тыс. ₽ поступлений после Ozon; до общих расходов и налогов.' where id='winter1000';
update public.business_tasks set goal_return='Продажа 70%: 5600 шапок, оборот ≈4,76 млн ₽ при цене 850 ₽. Поступления после Ozon и прибыль уточнить по тарифам и спросу.' where id='fall';