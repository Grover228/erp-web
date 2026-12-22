-- Fix double subtraction of defective units on future production batch receipts only.
CREATE OR REPLACE FUNCTION public.finalize_production_batch_stock_safe(p_batch_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE b record; o record; v_qty numeric; v_ratio numeric; v_season uuid; r record; v_used numeric;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(p_batch_id::text));
 SELECT * INTO b FROM production_batches WHERE id=p_batch_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Batch not found'; END IF;
 IF b.status <> 'done' THEN RETURN; END IF;
 SELECT * INTO o FROM production_orders WHERE id=b.production_order_id FOR UPDATE;
 SELECT id INTO v_season FROM production_seasons WHERE o.created_at >= (start_date::timestamp AT TIME ZONE 'Europe/Moscow') AND (end_date IS NULL OR o.created_at < ((end_date+1)::timestamp AT TIME ZONE 'Europe/Moscow')) ORDER BY start_date DESC LIMIT 1;
 IF EXISTS(SELECT 1 FROM stock_movements WHERE source_document_type='production_batch' AND source_document_id=p_batch_id AND movement_type='production_receipt' AND item_type='product') THEN RETURN; END IF;
 -- completed_quantity is the good output reported by the shift UI. Cap legacy gross quantities rather than subtracting defects twice.
 v_qty:=greatest(0,least(coalesce(b.completed_quantity,b.quantity)::numeric,greatest(0,b.quantity-coalesce((SELECT sum(quantity) FROM production_defects WHERE batch_id=p_batch_id),0))));
 IF v_qty=0 THEN RETURN; END IF;
 v_ratio:=v_qty/nullif(o.quantity,0);
 INSERT INTO stock_movements(movement_type,source_document_type,source_document_id,production_order_id,item_type,product_id,quantity,created_at,season_id)
 VALUES('production_receipt','production_batch',p_batch_id,o.id,'product',o.product_id,v_qty,now(),v_season);
 IF NOT EXISTS (SELECT 1 FROM stock_movements WHERE production_order_id=o.id AND source_document_type='production_cut' AND item_type='material') THEN
 FOR r IN SELECT pom.material_id,abs(sum(pom.total_quantity*v_ratio/coalesce(nullif(m.production_units_per_purchase_unit,0),1))) qty FROM production_order_materials pom LEFT JOIN materials m ON m.id=pom.material_id WHERE pom.production_order_id=o.id GROUP BY pom.material_id LOOP
  INSERT INTO stock_movements(movement_type,source_document_type,source_document_id,production_order_id,item_type,material_id,quantity,created_at,season_id)
  VALUES('production_write_off','production_batch',p_batch_id,o.id,'material',r.material_id,-r.qty,now(),v_season);
  UPDATE stock_reservations SET quantity=greatest(0,quantity-r.qty),status=CASE WHEN quantity<=r.qty THEN 'released' ELSE status END,updated_at=now() WHERE id=(SELECT id FROM stock_reservations WHERE production_order_id=o.id AND item_type='material' AND material_id=r.material_id AND status='active' ORDER BY created_at LIMIT 1 FOR UPDATE);
 END LOOP;
 END IF;
 FOR r IN SELECT consumable_id,abs(sum(total_quantity*v_ratio)) qty FROM production_order_consumables WHERE production_order_id=o.id GROUP BY consumable_id LOOP
  INSERT INTO stock_movements(movement_type,source_document_type,source_document_id,production_order_id,item_type,consumable_id,quantity,created_at,season_id)
  VALUES('production_write_off','production_batch',p_batch_id,o.id,'consumable',r.consumable_id,-r.qty,now(),v_season);
  UPDATE stock_reservations SET quantity=greatest(0,quantity-r.qty),status=CASE WHEN quantity<=r.qty THEN 'released' ELSE status END,updated_at=now() WHERE id=(SELECT id FROM stock_reservations WHERE production_order_id=o.id AND item_type='consumable' AND consumable_id=r.consumable_id AND status='active' ORDER BY created_at LIMIT 1 FOR UPDATE);
 END LOOP;
END $function$
;
