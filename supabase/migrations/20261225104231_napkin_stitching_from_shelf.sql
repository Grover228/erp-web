ALTER TABLE public.production_container_transfers ALTER COLUMN source_container_id DROP NOT NULL;
CREATE OR REPLACE FUNCTION public.complete_stitching_container_transfer(p_batch_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare tr public.production_container_transfers%rowtype;
begin
 if auth.uid() is null then raise exception 'Необходим вход'; end if;
 select * into tr from public.production_container_transfers where batch_id=p_batch_id for update;
 if not found then raise exception 'Перемещение корзин не найдено'; end if;
 if tr.status='completed' then return true; end if;
 perform 1 from public.production_batches b where b.id=p_batch_id and exists (select 1 from public.production_order_operations o where o.production_order_id=b.production_order_id and o.sort_order<b.current_operation_order and o.operation_name='Стачивание') for update;
 if not found then raise exception 'Стачивание ещё не завершено'; end if;
 update public.production_containers set batch_id=null,updated_at=now() where id=tr.source_container_id and batch_id=p_batch_id;
 update public.production_containers set batch_id=p_batch_id,updated_at=now() where id=tr.destination_container_id and batch_id is null;
 if not found then raise exception 'Новая корзина уже занята'; end if;
 update public.production_container_transfers set status='completed',completed_at=now() where batch_id=p_batch_id;
 if tr.source_container_id is null then
  insert into public.production_container_movements(container_id,batch_id,event,performed_by) values(tr.destination_container_id,p_batch_id,'assigned',auth.uid());
 else
  insert into public.production_container_movements(container_id,batch_id,event,performed_by) values(tr.source_container_id,p_batch_id,'released',auth.uid()),(tr.destination_container_id,p_batch_id,'transferred',auth.uid());
 end if;
 return true;
end $function$
;
CREATE OR REPLACE FUNCTION public.reserve_stitching_container(p_batch_id uuid, p_code text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare src public.production_containers%rowtype; dst public.production_containers%rowtype; old_transfer public.production_container_transfers%rowtype;
begin
 if auth.uid() is null then raise exception 'Необходим вход'; end if;
 perform 1 from public.production_batches b where b.id=p_batch_id and b.status in ('waiting','pending','partial') and exists (select 1 from public.production_order_operations o where o.production_order_id=b.production_order_id and o.sort_order=b.current_operation_order and o.operation_name='Стачивание') for update;
 if not found then raise exception 'Пачка недоступна для стачивания'; end if;
 select * into src from public.production_containers where batch_id=p_batch_id for update;
 if not found and not exists (select 1 from public.production_batches b where b.id=p_batch_id and lower(b.product_article) in ('sal-001','sal-005')) then raise exception 'Исходная корзина пачки не найдена'; end if;
 select * into dst from public.production_containers where code=p_code for update;
 if not found then raise exception 'Корзина не зарегистрирована'; end if;
 if dst.id=src.id then raise exception 'Нужна другая корзина'; end if;
 if dst.batch_id is not null then raise exception 'Корзина занята'; end if;
 if exists(select 1 from public.production_container_transfers where destination_container_id=dst.id and batch_id<>p_batch_id and status='reserved') then raise exception 'Корзина зарезервирована'; end if;
 select * into old_transfer from public.production_container_transfers where batch_id=p_batch_id for update;
 if found and old_transfer.status='completed' then raise exception 'Перемещение уже завершено'; end if;
 insert into public.production_container_transfers(batch_id,source_container_id,destination_container_id,reserved_by)
 values(p_batch_id,src.id,dst.id,auth.uid())
 on conflict(batch_id) do update set destination_container_id=excluded.destination_container_id,source_container_id=excluded.source_container_id,reserved_by=excluded.reserved_by,reserved_at=now(),status='reserved';
 return p_code;
end $function$
;