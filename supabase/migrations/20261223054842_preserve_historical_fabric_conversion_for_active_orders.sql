set lock_timeout='2s';
alter table public.production_order_materials add column if not exists conversion_baseline_metres numeric not null default 0, add column if not exists conversion_baseline_kg numeric not null default 0;
alter table public.production_order_materials add constraint production_order_material_conversion_baseline_check check(conversion_baseline_metres>=0 and conversion_baseline_kg>=0 and conversion_baseline_metres<=total_quantity);
CREATE OR REPLACE FUNCTION public.calculate_production_material_cost()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_factor numeric;
begin
  select coalesce(nullif(m.production_units_per_purchase_unit, 0), 1)
    into v_factor
  from public.materials m
  where m.id = new.material_id;

  new.planned_total := (new.conversion_baseline_kg + (coalesce(new.total_quantity, 0)-new.conversion_baseline_metres)
    / coalesce(v_factor, 1)) * coalesce(new.planned_price, 0);

  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.finalize_production_order_stock_safe(p_order_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_order record; v_receipt numeric; v_done numeric; v_active integer; v_expected numeric; v_existing numeric; v_row record;
BEGIN
 SELECT * INTO v_order FROM production_orders WHERE id=p_order_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Production order not found'; END IF;
 SELECT coalesce(sum(quantity),0) INTO v_receipt FROM stock_movements WHERE production_order_id=p_order_id AND movement_type='production_receipt' AND item_type='product';
 SELECT coalesce(sum(quantity),0) INTO v_done FROM production_batches WHERE production_order_id=p_order_id AND status='done';
 SELECT count(*) INTO v_active FROM production_batches WHERE production_order_id=p_order_id AND status IS DISTINCT FROM 'done';
 IF v_active>0 OR v_done<>v_order.quantity THEN RAISE EXCEPTION 'Not all batches completed for order %',p_order_id; END IF;
 IF v_receipt<>v_order.quantity THEN RAISE EXCEPTION 'Receipt mismatch for order %: % vs %',p_order_id,v_receipt,v_order.quantity; END IF;
 FOR v_row IN SELECT pom.material_id,pom.total_quantity,pom.conversion_baseline_metres,pom.conversion_baseline_kg,m.production_units_per_purchase_unit FROM production_order_materials pom JOIN materials m ON m.id=pom.material_id WHERE pom.production_order_id=p_order_id LOOP
  v_expected:=v_row.conversion_baseline_kg+(v_row.total_quantity-v_row.conversion_baseline_metres)/nullif(v_row.production_units_per_purchase_unit,0);
  IF v_expected IS NULL THEN RAISE EXCEPTION 'Missing material conversion'; END IF;
  SELECT coalesce(-sum(quantity),0) INTO v_existing FROM stock_movements WHERE production_order_id=p_order_id AND movement_type='production_write_off' AND item_type='material' AND material_id=v_row.material_id;
  IF v_existing>v_expected+0.00001 THEN RAISE EXCEPTION 'Excess material writeoff'; END IF;
  IF v_expected-v_existing>0.00001 THEN
   INSERT INTO stock_movements(movement_type,source_document_type,source_document_id,production_order_id,item_type,material_id,quantity)
   VALUES('production_write_off','production_order',p_order_id,p_order_id,'material',v_row.material_id,-(v_expected-v_existing));
  END IF;
 END LOOP;
 FOR v_row IN SELECT consumable_id,total_quantity FROM production_order_consumables WHERE production_order_id=p_order_id LOOP
  SELECT coalesce(-sum(quantity),0) INTO v_existing FROM stock_movements WHERE production_order_id=p_order_id AND movement_type='production_write_off' AND item_type='consumable' AND consumable_id=v_row.consumable_id;
  IF v_existing>v_row.total_quantity+0.00001 THEN RAISE EXCEPTION 'Excess consumable writeoff'; END IF;
  IF v_row.total_quantity-v_existing>0.00001 THEN
   INSERT INTO stock_movements(movement_type,source_document_type,source_document_id,production_order_id,item_type,consumable_id,quantity)
   VALUES('production_write_off','production_order',p_order_id,p_order_id,'consumable',v_row.consumable_id,-(v_row.total_quantity-v_existing));
  END IF;
 END LOOP;
 UPDATE stock_reservations SET status='released',updated_at=now() WHERE production_order_id=p_order_id AND status='active';
 UPDATE production_orders SET status='done',materials_written_off_at=coalesce(materials_written_off_at,now()),finished_goods_received_at=coalesce(finished_goods_received_at,now()) WHERE id=p_order_id;
END $function$
;
CREATE OR REPLACE FUNCTION public.set_cut_fabric_source(p_order_id uuid, p_source text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  v_actor uuid := auth.uid();
  v_order record;
  v_cut record;
  v_sleeve record;
  v_roll record;
  v_target uuid;
  v_previous uuid;
  v_rate numeric;
  v_cut_qty numeric;
  v_remaining_qty numeric;
  v_remaining_metres numeric;
  v_used_sleeve_metres numeric;
  v_used_roll_metres numeric;
  v_other_materials numeric;
  v_reserved_kg numeric;
  v_available_kg numeric;
  v_required_kg numeric;
  v_expected_reservation numeric;
  v_old_factor numeric;
  v_fabric record;
  v_target_metres numeric;
  v_existing_price numeric;
  v_is_existing boolean;
begin
  if v_actor is null then raise exception 'Необходим вход в ERP'; end if;
  if not exists (
    select 1 from public.employee_shifts sh
    where sh.user_id=v_actor and sh.status='open' and not coalesce(sh.is_paused,false)
  ) then
    raise exception 'Для смены ткани открой рабочую смену';
  end if;
  if p_source not in ('sleeve','roll') or p_source is null then
    raise exception 'Нужно выбрать рукав или рулон';
  end if;

  select * into v_order from public.production_orders
  where id=p_order_id for update;
  if not found or v_order.status not in ('draft','ordered','in_progress') then
    raise exception 'Производственный заказ недоступен для переключения ткани';
  end if;
  if not exists (
    select 1 from public.products
    where id=v_order.product_id and article ~* '^bini-black(-|$)'
  ) then
    raise exception 'Переключение доступно только для чёрных шапок бини';
  end if;

  select * into v_cut from public.production_order_operations
   where production_order_id=p_order_id and operation_name ilike '%раскро%'
   order by sort_order limit 1 for update;
  if not found then raise exception 'Операция раскроя в заказе не найдена'; end if;
  if v_cut.status='in_progress' then
    raise exception 'Раскрой уже начат. Сначала сохрани текущую пачку, затем переключи ткань';
  end if;
  v_cut_qty := coalesce(v_cut.completed_quantity,0);
  v_remaining_qty := v_order.quantity-v_cut_qty;
  if v_remaining_qty <= 0 or v_cut_qty < 0 then
    raise exception 'Весь заказ уже раскроен или количество некорректно';
  end if;

  select id,article,default_price,production_units_per_purchase_unit into v_sleeve
  from public.materials where article='кулирка-черный' and is_active=true;
  select id,article,default_price,production_units_per_purchase_unit into v_roll
  from public.materials where article='кулирка-черный-рулон-185-190' and is_active=true;
  if v_sleeve.id is null or v_roll.id is null or
     coalesce(v_sleeve.production_units_per_purchase_unit,0)<=0 or
     coalesce(v_roll.production_units_per_purchase_unit,0)<=0 then
    raise exception 'Не найдены действующие материалы рукав/рулон или коэффициенты единиц';
  end if;

  select tcm.quantity into v_rate
  from public.tech_card_materials tcm
  where tcm.tech_card_id=v_order.tech_card_id and tcm.material_id=v_sleeve.id;
  if v_rate is null or v_rate<=0 then
    raise exception 'В техкарте не найден исходный расход чёрного рукава';
  end if;
  if (select count(*) from public.tech_card_materials
      where tech_card_id=v_order.tech_card_id and material_id=v_sleeve.id) <> 1 then
    raise exception 'В техкарте несколько строк чёрной ткани';
  end if;
  if exists (
    select 1 from public.production_order_materials
    where production_order_id=p_order_id
      and material_id not in (v_sleeve.id,v_roll.id)
  ) then
    raise exception 'У заказа дополнительные материалы; требуется отдельная проверка';
  end if;

  select coalesce(sum(-sm.quantity * m.production_units_per_purchase_unit),0)
    into v_used_sleeve_metres
    from public.stock_movements sm
    join public.materials m on m.id=sm.material_id
    where sm.production_order_id=p_order_id and sm.movement_type='production_write_off'
      and sm.item_type='material' and sm.source_document_type='production_cut'
      and sm.material_id=v_sleeve.id;
  select coalesce(sum(-sm.quantity * m.production_units_per_purchase_unit),0)
    into v_used_roll_metres
    from public.stock_movements sm
    join public.materials m on m.id=sm.material_id
    where sm.production_order_id=p_order_id and sm.movement_type='production_write_off'
      and sm.item_type='material' and sm.source_document_type='production_cut'
      and sm.material_id=v_roll.id;
  -- Earlier cuts retain the conversion that applied when they were posted.
  select v_used_sleeve_metres + coalesce(sum(pom.conversion_baseline_metres-pom.conversion_baseline_kg*v_sleeve.production_units_per_purchase_unit),0) into v_used_sleeve_metres
  from public.production_order_materials pom where pom.production_order_id=p_order_id and pom.material_id=v_sleeve.id;
  select v_used_roll_metres + coalesce(sum(pom.conversion_baseline_metres-pom.conversion_baseline_kg*v_roll.production_units_per_purchase_unit),0) into v_used_roll_metres
  from public.production_order_materials pom where pom.production_order_id=p_order_id and pom.material_id=v_roll.id;
  select coalesce(sum(abs(sm.quantity)),0) into v_other_materials
    from public.stock_movements sm
    where sm.production_order_id=p_order_id and sm.movement_type='production_write_off'
      and sm.item_type='material'
      and (sm.source_document_type is distinct from 'production_cut'
           or sm.material_id not in (v_sleeve.id,v_roll.id));
  if v_other_materials>0.0000001 or abs(v_used_sleeve_metres+v_used_roll_metres-v_cut_qty*v_rate)>0.001 then
    raise exception 'Списания ткани не сходятся с раскроем; переключение остановлено';
  end if;

  v_target := case when p_source='roll' then v_roll.id else v_sleeve.id end;
  select material_id into v_previous from public.production_order_fabric_settings
    where production_order_id=p_order_id;
  if v_previous is null then
    select r.material_id into v_previous
      from public.stock_reservations r
      where r.production_order_id=p_order_id and r.item_type='material'
        and r.status='active' and r.material_id in (v_sleeve.id,v_roll.id)
      order by r.created_at limit 1;
  end if;
  if v_previous is null then
    select pm.material_id into v_previous
      from public.production_order_materials pm
      where pm.production_order_id=p_order_id
        and pm.material_id in (v_sleeve.id,v_roll.id)
      order by pm.total_quantity desc limit 1;
  end if;
  if v_previous is null then raise exception 'Не найден текущий источник ткани заказа'; end if;
  if v_previous=v_target then
    return jsonb_build_object('changed',false,'source',p_source,'cut_quantity',v_cut_qty,
      'remaining_quantity',v_remaining_qty,'message','Материал уже выбран');
  end if;

  v_remaining_metres := v_remaining_qty*v_rate;
  v_old_factor := case when v_previous=v_roll.id
    then v_roll.production_units_per_purchase_unit else v_sleeve.production_units_per_purchase_unit end;
  v_expected_reservation := v_remaining_metres/v_old_factor;
  select coalesce(sum(quantity),0) into v_reserved_kg from public.stock_reservations
    where production_order_id=p_order_id and item_type='material'
    and status='active' and material_id in (v_sleeve.id,v_roll.id);
  if abs(v_reserved_kg-v_expected_reservation)>0.005 then
    raise exception 'Резерв старой ткани не соответствует остатку заказа: % / % кг',
      round(v_reserved_kg,4),round(v_expected_reservation,4);
  end if;

  v_required_kg := v_remaining_metres /
    (case when v_target=v_roll.id then v_roll.production_units_per_purchase_unit else v_sleeve.production_units_per_purchase_unit end);
  select coalesce(sum(quantity_available),0) into v_available_kg
    from public.stock_available
    where item_type='material' and material_id=v_target;
  if v_available_kg + 0.0000001 < v_required_kg then
    raise exception 'Недостаточно выбранной ткани: нужно % кг, свободно % кг',
      round(v_required_kg,3),round(v_available_kg,3);
  end if;

  -- Existing material movements are never edited. Only future allocation,
  -- existing order-level cost plan and still-active reservations are changed.
  for v_fabric in
    select id,default_price from public.materials where id in (v_sleeve.id,v_roll.id)
  loop
    v_target_metres := (case when v_fabric.id=v_sleeve.id
      then v_used_sleeve_metres else v_used_roll_metres end)
      + (case when v_fabric.id=v_target then v_remaining_metres else 0 end);
    select exists(select 1 from public.production_order_materials
      where production_order_id=p_order_id and material_id=v_fabric.id) into v_is_existing;
    if v_is_existing then
      update public.production_order_materials
        set quantity_per_unit=v_rate,total_quantity=v_target_metres
        where production_order_id=p_order_id and material_id=v_fabric.id;
    elsif v_target_metres>0 then
      insert into public.production_order_materials
        (production_order_id,material_id,quantity_per_unit,total_quantity,planned_price,comment)
        values(p_order_id,v_fabric.id,v_rate,v_target_metres,
          coalesce(v_fabric.default_price,0),'Ткань для раскроя: выбранный источник');
    end if;
  end loop;

  update public.stock_reservations
     set status='released',quantity=0,updated_at=now()
   where production_order_id=p_order_id and item_type='material'
     and material_id in (v_sleeve.id,v_roll.id) and status='active';
  insert into public.stock_reservations
    (source_document_type,source_document_id,production_order_id,
     item_type,material_id,product_id,consumable_id,quantity,status,created_at)
    values('production_order',p_order_id,p_order_id,'material',
      v_target,null,null,v_required_kg,'active',now());

  insert into public.production_order_fabric_settings
    (production_order_id,material_id,source,selected_by,cut_quantity_at_switch,selected_at)
  values(p_order_id,v_target,p_source,v_actor,v_cut_qty,now())
  on conflict (production_order_id) do update
    set material_id=excluded.material_id,source=excluded.source,
        selected_by=excluded.selected_by,
        cut_quantity_at_switch=excluded.cut_quantity_at_switch,
        selected_at=excluded.selected_at;

  insert into public.production_order_fabric_switches
    (production_order_id,previous_material_id,selected_material_id,
     completed_cut_quantity,remaining_cut_quantity,changed_by)
  values(p_order_id,v_previous,v_target,v_cut_qty,v_remaining_qty,v_actor);
  return jsonb_build_object('changed',true,'source',p_source,
    'cut_quantity',v_cut_qty,'remaining_quantity',v_remaining_qty,
    'reserved_kg',round(v_required_kg,3));
end
$function$
;
