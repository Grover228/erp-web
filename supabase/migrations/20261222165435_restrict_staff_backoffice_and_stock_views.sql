alter policy "Allow all for authenticated users" on public.assets to authenticated using ((select public.erp_production_staff_manager())) with check ((select public.erp_production_staff_manager()));
alter policy "Allow delete counterparties" on public.counterparties to authenticated using ((select public.erp_production_staff_manager()));
alter policy "Allow insert counterparties" on public.counterparties to authenticated with check ((select public.erp_production_staff_manager()));
alter policy "Allow select counterparties" on public.counterparties to authenticated using ((select public.erp_production_staff_manager()));
alter policy "Allow update counterparties" on public.counterparties to authenticated using ((select public.erp_production_staff_manager())) with check ((select public.erp_production_staff_manager()));
alter policy "Allow all customer_invoices" on public.customer_invoices to authenticated using ((select public.erp_is_admin())) with check ((select public.erp_is_admin()));
alter policy "Allow all customer_order_items" on public.customer_order_items to authenticated using ((select public.erp_is_admin())) with check ((select public.erp_is_admin()));
alter policy "Allow all customer_orders" on public.customer_orders to authenticated using ((select public.erp_is_admin())) with check ((select public.erp_is_admin()));
alter policy "Allow all customer_payments" on public.customer_payments to authenticated using ((select public.erp_is_admin())) with check ((select public.erp_is_admin()));
alter policy "Allow authenticated delete customer payments" on public.customer_payments to authenticated using ((select public.erp_is_admin()));
alter policy "Allow authenticated insert customer payments" on public.customer_payments to authenticated with check ((select public.erp_is_admin()));
alter policy "Allow authenticated read customer payments" on public.customer_payments to authenticated using ((select public.erp_is_admin()));
alter policy "Allow authenticated update customer payments" on public.customer_payments to authenticated using ((select public.erp_is_admin())) with check ((select public.erp_is_admin()));
alter policy "Allow all customer_shipment_items" on public.customer_shipment_items to authenticated using ((select public.erp_is_admin())) with check ((select public.erp_is_admin()));
alter policy "Allow all customer_shipments" on public.customer_shipments to authenticated using ((select public.erp_is_admin())) with check ((select public.erp_is_admin()));
alter policy "Authenticated users can insert salary payments" on public.employee_salary_payments to authenticated with check ((select public.erp_is_admin()));
alter policy "Authenticated users can read salary payments" on public.employee_salary_payments to authenticated using ((select public.erp_is_admin()));
alter policy "Authenticated users can update salary payments" on public.employee_salary_payments to authenticated using ((select public.erp_is_admin())) with check ((select public.erp_is_admin()));
alter policy "Allow all for authenticated users" on public.finance_categories to authenticated using ((select public.erp_is_admin())) with check ((select public.erp_is_admin()));
alter policy "Allow authenticated delete operations" on public.operations to authenticated using ((select public.erp_production_staff_manager()));
alter policy "Allow authenticated insert operations" on public.operations to authenticated with check ((select public.erp_production_staff_manager()));
alter policy "Allow authenticated read operations" on public.operations to authenticated using ((select public.erp_production_staff_manager()));
alter policy "Allow authenticated update operations" on public.operations to authenticated using ((select public.erp_production_staff_manager())) with check ((select public.erp_production_staff_manager()));
alter policy "ozon_fbo_drafts_read_authenticated" on public.ozon_fbo_drafts to authenticated using ((select public.erp_is_admin()));
alter policy "Allow delete statuses" on public.statuses to authenticated using ((select public.erp_production_staff_manager()));
alter policy "Allow insert statuses" on public.statuses to authenticated with check ((select public.erp_production_staff_manager()));
alter policy "Allow select statuses" on public.statuses to authenticated using ((select public.erp_production_staff_manager()));
alter policy "Allow update statuses" on public.statuses to authenticated using ((select public.erp_production_staff_manager())) with check ((select public.erp_production_staff_manager()));
alter policy "Allow all stock_movements" on public.stock_movements to authenticated using ((select public.erp_production_staff_manager())) with check ((select public.erp_production_staff_manager()));
alter policy "Allow all stock_reservations" on public.stock_reservations to authenticated using ((select public.erp_production_staff_manager())) with check ((select public.erp_production_staff_manager()));
alter policy "stock_transfer_items_read_authenticated" on public.stock_transfer_items to authenticated using ((select public.erp_production_staff_manager()));
alter policy "stock_transfers_read_authenticated" on public.stock_transfers to authenticated using ((select public.erp_production_staff_manager()));
alter policy "Allow authenticated users to delete supplier order items" on public.supplier_order_items to authenticated using ((select public.erp_is_admin()));
alter policy "Allow authenticated users to insert supplier order items" on public.supplier_order_items to authenticated with check ((select public.erp_is_admin()));
alter policy "Allow authenticated users to read supplier order items" on public.supplier_order_items to authenticated using ((select public.erp_is_admin()));
alter policy "Allow authenticated users to update supplier order items" on public.supplier_order_items to authenticated using ((select public.erp_is_admin())) with check ((select public.erp_is_admin()));
alter policy "Allow authenticated users to delete supplier orders" on public.supplier_orders to authenticated using ((select public.erp_is_admin()));
alter policy "Allow authenticated users to insert supplier orders" on public.supplier_orders to authenticated with check ((select public.erp_is_admin()));
alter policy "Allow authenticated users to read supplier orders" on public.supplier_orders to authenticated using ((select public.erp_is_admin()));
alter policy "Allow authenticated users to update supplier orders" on public.supplier_orders to authenticated using ((select public.erp_is_admin())) with check ((select public.erp_is_admin()));
alter policy "Allow authenticated delete supplier payments" on public.supplier_payments to authenticated using ((select public.erp_is_admin()));
alter policy "Allow authenticated insert supplier payments" on public.supplier_payments to authenticated with check ((select public.erp_is_admin()));
alter policy "Allow authenticated read supplier payments" on public.supplier_payments to authenticated using ((select public.erp_is_admin()));
alter policy "Allow authenticated update supplier payments" on public.supplier_payments to authenticated using ((select public.erp_is_admin())) with check ((select public.erp_is_admin()));
alter policy "erp_tech_card_consumables_read" on public.tech_card_consumables to authenticated using ((select public.erp_production_staff_manager()));
alter policy "erp_tech_card_materials_read" on public.tech_card_materials to authenticated using ((select public.erp_production_staff_manager()));
alter policy "erp_tech_card_operations_read" on public.tech_card_operations to authenticated using ((select public.erp_production_staff_manager()));
alter policy "erp_tech_cards_read" on public.tech_cards to authenticated using ((select public.erp_production_staff_manager()));
alter policy "warehouses_read_authenticated" on public.warehouses to authenticated using ((select public.erp_production_staff_manager()));

alter policy erp_employee_batch_read on public.production_batches using (
 (select public.erp_production_staff_employee()) and
 (assigned_user_id=(select auth.uid()) or (assigned_user_id is null and status in ('waiting','pending','partial'))));
alter policy erp_employee_batch_work on public.production_batches using (
 (select public.erp_production_staff_employee()) and
 (assigned_user_id=(select auth.uid()) or (assigned_user_id is null and status in ('waiting','pending','partial'))))
 with check ((select public.erp_production_staff_employee()) and
 ((assigned_user_id=(select auth.uid()) and status='in_progress') or
  (assigned_user_id is null and status in ('waiting','partial','done'))));
alter policy "Authenticated users can insert shifts" on public.employee_shifts
 with check ((select public.erp_is_admin()) or (user_id=(select auth.uid()) and status='open' and closed_at is null
    and not coalesce(is_paid,false) and paid_at is null and paid_by is null and coalesce(total_quantity,0)=0 and coalesce(total_earned,0)=0));
create or replace function public.erp_guard_employee_shift_admin_fields()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if current_user='authenticated' and not (select public.erp_is_admin()) then
  if new.is_paid is distinct from old.is_paid or new.paid_at is distinct from old.paid_at
    or new.paid_by is distinct from old.paid_by or new.opened_at is distinct from old.opened_at
    or new.user_id is distinct from old.user_id or (old.status='closed' and new.status is distinct from old.status)
  then raise exception 'shift_admin_fields_read_only' using errcode='42501'; end if;
 end if;
 return new;
end; $$;
revoke all on function public.erp_guard_employee_shift_admin_fields() from public,anon,authenticated;
create trigger erp_employee_shift_guard before update on public.employee_shifts for each row execute function public.erp_guard_employee_shift_admin_fields();

create or replace function public.erp_guard_employee_workflow_fields()
returns trigger language plpgsql security invoker set search_path='' as $$
declare allowed text[]; next_pos integer; order_qty numeric;
begin
 if current_user<>'authenticated' or (select public.erp_production_staff_manager()) then return new; end if;
 if not (select public.erp_production_staff_employee()) then raise exception 'staff_required' using errcode='42501'; end if;
 if tg_table_name='production_batches' then
   allowed:=array['status','assigned_user_id','assigned_at','started_at','completed_at','completed_quantity','current_operation_order'];
   if old.assigned_user_id is null and old.status in ('waiting','pending','partial') then
     if new.status<>'in_progress' or new.assigned_user_id is distinct from auth.uid()
       or new.current_operation_order is distinct from old.current_operation_order
       or new.completed_quantity is distinct from old.completed_quantity then raise exception 'invalid_batch_claim' using errcode='42501'; end if;
   elsif old.assigned_user_id is distinct from auth.uid() then raise exception 'batch_not_owned' using errcode='42501';
   else
     select min(sort_order) into next_pos from public.production_order_operations where production_order_id=old.production_order_id and sort_order>old.current_operation_order;
     if new.status='done' and next_pos is not null then raise exception 'batch_has_more_operations' using errcode='42501'; end if;
     if new.status='waiting' and new.current_operation_order is not distinct from old.current_operation_order then raise exception 'waiting_requires_next_operation' using errcode='42501'; end if;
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

create or replace view public.incoming_stock as select guarded.* from (WITH ordered AS (
         SELECT soi.item_type,
            soi.product_id,
            soi.material_id,
            soi.consumable_id,
            soi.item_id,
            sum(soi.quantity) AS ordered_quantity
           FROM supplier_order_items soi
             JOIN supplier_orders so ON so.id = soi.supplier_order_id
          WHERE so.status = 'ordered'::text
          GROUP BY soi.item_type, soi.product_id, soi.material_id, soi.consumable_id, soi.item_id
        ), received AS (
         SELECT sri.item_type,
            sri.product_id,
            sri.material_id,
            sri.consumable_id,
            sri.item_id,
            sum(sri.quantity) AS received_quantity
           FROM supplier_receipt_items sri
             JOIN supplier_receipts sr ON sr.id = sri.supplier_receipt_id
             JOIN supplier_orders so ON so.id = sr.supplier_order_id
          WHERE so.status = 'ordered'::text AND sr.status = 'posted'::text
          GROUP BY sri.item_type, sri.product_id, sri.material_id, sri.consumable_id, sri.item_id
        )
 SELECT o.item_type,
    o.product_id,
    o.material_id,
    o.consumable_id,
    o.item_id,
    GREATEST(o.ordered_quantity - COALESCE(r.received_quantity, 0::numeric), 0::numeric) AS quantity_in_transit
   FROM ordered o
     LEFT JOIN received r ON r.item_type = o.item_type AND NOT r.product_id IS DISTINCT FROM o.product_id AND NOT r.material_id IS DISTINCT FROM o.material_id AND NOT r.consumable_id IS DISTINCT FROM o.consumable_id AND NOT r.item_id IS DISTINCT FROM o.item_id
  WHERE GREATEST(o.ordered_quantity - COALESCE(r.received_quantity, 0::numeric), 0::numeric) > 0::numeric) guarded where current_user <> 'authenticated' or (select public.erp_production_staff_manager());
create or replace view public.material_stock as select guarded.* from (SELECT material_id,
    sum(quantity) AS balance
   FROM material_movements
  GROUP BY material_id) guarded where current_user <> 'authenticated' or (select public.erp_production_staff_manager());
create or replace view public.production_season_reconciliation as select guarded.* from (SELECT ps.code AS season_code,
    po.id AS production_order_id,
    po.order_number,
    po.product_id,
    po.quantity AS planned_quantity,
    COALESCE(( SELECT sum(GREATEST(0::numeric, COALESCE(b.completed_quantity::numeric, b.quantity) - COALESCE(( SELECT sum(d.quantity) AS sum
                   FROM production_defects d
                  WHERE d.batch_id = b.id), 0::bigint)::numeric)) AS sum
           FROM production_batches b
          WHERE b.production_order_id = po.id AND b.status = 'done'::text), 0::numeric) AS finished_quantity,
    COALESCE(( SELECT sum(m.quantity) AS sum
           FROM stock_movements m
          WHERE m.production_order_id = po.id AND m.item_type = 'product'::text AND m.movement_type = 'production_receipt'::text), 0::numeric) AS posted_quantity,
    COALESCE(( SELECT sum(r.quantity) AS sum
           FROM stock_reservations r
          WHERE r.production_order_id = po.id AND r.item_type = 'material'::text AND r.status = 'active'::text), 0::numeric) AS material_reserved
   FROM production_orders po
     JOIN production_seasons ps ON po.created_at >= (ps.start_date::timestamp without time zone AT TIME ZONE 'Europe/Moscow'::text) AND (ps.end_date IS NULL OR po.created_at < ((ps.end_date + 1)::timestamp without time zone AT TIME ZONE 'Europe/Moscow'::text))) guarded where current_user <> 'authenticated' or (select public.erp_production_staff_manager());
create or replace view public.production_season_stock as select guarded.* from (SELECT ps.id AS season_id,
    ps.code AS season_code,
    ps.name AS season_name,
    po.product_id,
    COALESCE(sum(
        CASE
            WHEN pb.status = 'done'::text THEN GREATEST(0::numeric, COALESCE(pb.completed_quantity::numeric, pb.quantity) - COALESCE(df.defect_qty, 0::bigint)::numeric)
            ELSE 0::numeric
        END), 0::numeric) AS finished_quantity,
    COALESCE(sum(
        CASE
            WHEN pb.status = 'done'::text THEN pb.quantity
            ELSE 0::numeric
        END), 0::numeric) AS completed_batch_quantity,
    COALESCE(sum(COALESCE(df.defect_qty, 0::bigint)), 0::numeric) AS defect_quantity
   FROM production_seasons ps
     JOIN production_orders po ON po.created_at >= (ps.start_date::timestamp without time zone AT TIME ZONE 'Europe/Moscow'::text) AND (ps.end_date IS NULL OR po.created_at < ((ps.end_date + 1)::timestamp without time zone AT TIME ZONE 'Europe/Moscow'::text))
     LEFT JOIN production_batches pb ON pb.production_order_id = po.id
     LEFT JOIN LATERAL ( SELECT sum(d.quantity) AS defect_qty
           FROM production_defects d
          WHERE d.batch_id = pb.id) df ON true
  GROUP BY ps.id, ps.code, ps.name, po.product_id) guarded where current_user <> 'authenticated' or (select public.erp_production_staff_manager());
create or replace view public.stock_available as select guarded.* from (WITH stock_ledger AS (
         SELECT stock_movements.item_type,
            stock_movements.product_id,
            stock_movements.material_id,
            stock_movements.consumable_id,
            stock_movements.item_id,
            stock_movements.quantity AS quantity_on_hand,
            0::numeric AS quantity_reserved
           FROM stock_movements
        UNION ALL
         SELECT stock_reservations.item_type,
            stock_reservations.product_id,
            stock_reservations.material_id,
            stock_reservations.consumable_id,
            stock_reservations.item_id,
            0::numeric AS quantity_on_hand,
            stock_reservations.quantity AS quantity_reserved
           FROM stock_reservations
          WHERE stock_reservations.status = 'active'::text
        )
 SELECT item_type,
    product_id,
    material_id,
    consumable_id,
    sum(quantity_on_hand) AS quantity_on_hand,
    sum(quantity_reserved) AS quantity_reserved,
    sum(quantity_on_hand) - sum(quantity_reserved) AS quantity_available,
    item_id
   FROM stock_ledger
  GROUP BY item_type, product_id, material_id, consumable_id, item_id) guarded where current_user <> 'authenticated' or (select public.erp_production_staff_manager());
create or replace view public.stock_available_by_warehouse as select guarded.* from (WITH primary_warehouse AS (
         SELECT warehouses.id
           FROM warehouses
          WHERE warehouses.code = 'PRIMARY'::text
         LIMIT 1
        ), stock_ledger AS (
         SELECT COALESCE(sm.warehouse_id, pw.id) AS warehouse_id,
            sm.item_type,
            sm.product_id,
            sm.material_id,
            sm.consumable_id,
            sm.item_id,
            sm.quantity AS quantity_on_hand,
            0::numeric AS quantity_reserved
           FROM stock_movements sm
             CROSS JOIN primary_warehouse pw
        UNION ALL
         SELECT COALESCE(sr.warehouse_id, pw.id) AS warehouse_id,
            sr.item_type,
            sr.product_id,
            sr.material_id,
            sr.consumable_id,
            sr.item_id,
            0::numeric AS quantity_on_hand,
            sr.quantity AS quantity_reserved
           FROM stock_reservations sr
             CROSS JOIN primary_warehouse pw
          WHERE sr.status = 'active'::text
        )
 SELECT warehouse_id,
    item_type,
    product_id,
    material_id,
    consumable_id,
    item_id,
    sum(quantity_on_hand) AS quantity_on_hand,
    sum(quantity_reserved) AS quantity_reserved,
    sum(quantity_on_hand) - sum(quantity_reserved) AS quantity_available
   FROM stock_ledger
  GROUP BY warehouse_id, item_type, product_id, material_id, consumable_id, item_id) guarded where current_user <> 'authenticated' or (select public.erp_production_staff_manager());