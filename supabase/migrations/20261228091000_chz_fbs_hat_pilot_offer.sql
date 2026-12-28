-- Candidate only. One explicitly selected physical APPLIED unit may be listed
-- without introducing its code. No publication or stock movement in this migration.
create table public.chz_fbs_hat_pilot_offer(
 seller_client_id text primary key check(seller_client_id='2755428'),
 code_id uuid not null unique references public.chz_marking_codes(id),
 article text not null check(article='bini-black-54'),
 sku text not null check(sku='2686526088'),
 warehouse_id bigint not null check(warehouse_id=1020005000144499),
 status text not null default 'publishing' check(status in ('publishing','listed','uncertain')),
 claimed_by uuid not null, claimed_at timestamptz not null default now(), confirmed_at timestamptz,
 check((status='listed')=(confirmed_at is not null))
);
alter table public.chz_fbs_hat_pilot_offer enable row level security;
revoke all on public.chz_fbs_hat_pilot_offer from public,anon,authenticated;
grant select on public.chz_fbs_hat_pilot_offer to service_role;
create or replace function public.chz_fbs_hat_pilot_offer_claim(p_actor uuid,p_code uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare p uuid; b uuid; cis text; f uuid; w uuid; oldw uuid; q numeric; reserved numeric;
begin
 if p_actor is null then raise exception 'Неизвестный оператор';end if;
 perform public.chz_intro_queue_require_guard();
 perform pg_advisory_xact_lock(hashtext('ozon_fbs_publish'),hashtext('2755428'));
 select id into strict p from public.products where article='bini-black-54' and is_active;
 select id into strict w from public.warehouses where code='PRIMARY' and is_active;
 select id into strict oldw from public.warehouses where code='OZON_FBS' and is_active;
 lock table public.stock_movements,public.stock_reservations in share mode;
 if exists(select 1 from public.stock_available_by_warehouse where warehouse_id=oldw and item_type='product' and product_id=p and (quantity_on_hand<>0 or quantity_reserved<>0)) then raise exception 'Остаток прежнего склада FBS требует сверки';end if;
 select quantity_available,quantity_reserved into strict q,reserved
 from public.stock_available_by_warehouse where warehouse_id=w and item_type='product' and product_id=p;
 if q<1 or reserved<>0 or q<>trunc(q) then raise exception 'Нет подтверждённого остатка PRIMARY';end if;
 if (select count(*) from public.ozon_sku_mappings where sku::text='2686526088')<>1 or not exists(select 1 from public.ozon_sku_mappings where sku::text='2686526088' and article='bini-black-54') then raise exception 'Связь SKU изменилась';end if;
 if exists(select 1 from public.shared_fbs_catalog where seller='2755428' and article='bini-black-54')
   or exists(select 1 from public.ozon_fbs_explicit_stock where seller='2755428' and article='bini-black-54')
   or exists(select 1 from public.ozon_fbs_publish_attempts where seller_client_id='2755428' and article='bini-black-54' and state in ('sending','uncertain'))
   or exists(select 1 from public.shared_fbs_attempts where seller='2755428' and article='bini-black-54' and state in ('sending','uncertain'))
 then raise exception 'Для артикула уже есть другой контур публикации';end if;
 if exists(select 1 from public.ozon_order_mirror o cross join lateral jsonb_array_elements(o.products) j
   where o.seller_client_id='2755428' and o.scheme='FBS' and o.status in ('awaiting_packaging','awaiting_deliver')
   and j->>'offer_id'='bini-black-54') then raise exception 'Уже есть заказ этой шапки FBS';end if;
 select pb.id,split_part(case when left(c.code,3)=']d2' then substring(c.code from 4) else c.code end,chr(29),1) into strict b,cis
 from public.chz_marking_codes c join public.production_batches pb on pb.id=c.production_batch_id
 join public.production_orders po on po.id=pb.production_order_id join public.chz_product_mappings m on m.product_id=po.product_id
 where c.id=p_code and c.status in ('printed','applied') and c.printed_at is not null and pb.status='done'
 and pb.completed_quantity>0 and po.product_id=p
 and pb.current_operation_order=(select max(op.sort_order) from public.production_order_operations op where op.production_order_id=po.id)
 and m.good_mark_flag and m.good_turn_flag and lpad(m.gtin::text,14,'0')=lpad(pb.chz_gtin::text,14,'0');
 perform public.chz_intro_lock_batch(b);
 if length(cis)<>31 or exists(select 1 from public.chz_intro_queue where code_id=p_code) then raise exception 'КИЗ уже входит в очередь или не подтверждён';end if;
 for f in select document_id from public.chz_fbo_intro_batch_claims where batch_id=b loop
  if cis=any(public.chz_intro_fbo_document_codes(f)) then raise exception 'КИЗ уже входит в документ FBO';end if;
 end loop;
 insert into public.chz_fbs_hat_pilot_offer(seller_client_id,code_id,article,sku,warehouse_id,claimed_by)
 values('2755428',p_code,'bini-black-54','2686526088',1020005000144499,p_actor);
end $$;
create or replace function public.chz_fbs_hat_pilot_offer_finish(p_next text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if p_next not in ('listed','uncertain') then raise exception 'Некорректный статус';end if;
 update public.chz_fbs_hat_pilot_offer set status=p_next,confirmed_at=case when p_next='listed' then now() end
 where seller_client_id='2755428' and status='publishing';
 if not found then raise exception 'Состояние публикации изменилось';end if;
end $$;
revoke all on function public.chz_fbs_hat_pilot_offer_claim(uuid,uuid),public.chz_fbs_hat_pilot_offer_finish(text) from public,anon,authenticated;
grant execute on function public.chz_fbs_hat_pilot_offer_claim(uuid,uuid),public.chz_fbs_hat_pilot_offer_finish(text) to service_role;
