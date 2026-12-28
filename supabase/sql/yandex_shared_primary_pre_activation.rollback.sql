-- CANDIDATE ROLLBACK ONLY BEFORE ANY SHARED MODE ADOPTION OR LIVE ACTIVITY.
-- Explicitly refuses if shared scope/history, enablement, or dispatch exists.
begin;
do $$ begin
 if not exists(select 1 from public.yandex_badge_fbs_control where campaign_id=143647382 and exchange_mode='exclusive_pool' and not enabled and not publish_enabled and sync_lease_id is null)
 or exists(select 1 from public.yandex_badge_fbs_allocations where shared_scope_state is not null or shared_ozon_sku is not null or shared_last_agreed_free is not null)
 or exists(select 1 from public.yandex_badge_fbs_attempts where remote_before is not null or dispatch_at is not null)
 then raise exception 'rollback_refused_shared_history_or_activation';end if;
end $$;
create or replace function public.yandex_badge_fbs_allocate(p_item uuid,p_article text,p_pool_quantity integer) returns jsonb
language plpgsql security invoker set search_path=''
as $$
declare c public.yandex_badge_fbs_control%rowtype;a public.yandex_badge_fbs_allocations%rowtype;e public.yandex_badge_fbs_evidence%rowtype;w uuid;old_qty integer:=0;r uuid;
begin
 perform public.yandex_badge_fbs_lock();
 select * into strict c from public.yandex_badge_fbs_control where campaign_id=143647382 for update;
 if not c.enabled or c.orders_review or c.sync_lease_id is not null or c.last_orders_sync_at is null or c.last_orders_sync_at<now()-interval '3 minutes' then raise exception 'activation_or_order_sync_missing';end if;
 if p_pool_quantity is null or p_pool_quantity<0 or p_pool_quantity>100000 then raise exception 'invalid_pool_quantity';end if;
 select * into strict e from public.yandex_badge_fbs_evidence where item_id=p_item and article=p_article and eligible and observed_at between now()-interval '2 minutes' and now();
 select id into strict w from public.warehouses where code='PRIMARY' and is_active;
 select * into a from public.yandex_badge_fbs_allocations where item_id=p_item for update;
 if found then
  if a.article is distinct from p_article then raise exception 'mapping_changed';end if;
  select quantity::integer into strict old_qty from public.stock_reservations where id=a.pool_reservation_id and warehouse_id=w and item_id=p_item and source_document_type='yandex_badge_fbs_pool' and source_document_id=a.id and status in ('active','released') for update;
  if p_pool_quantity<old_qty then raise exception 'reduce_only_after_remote_zero_reconciliation';end if;
 else
  if e.remote_free<>0 then raise exception 'unbacked_existing_market_stock';end if;
  insert into public.yandex_badge_fbs_allocations(item_id,article) values(p_item,p_article) returning * into a;
 end if;
 if e.remote_free>old_qty or exists(select 1 from public.yandex_badge_fbs_attempts where allocation_id=a.id and state in ('sending','accepted','uncertain','rejected')) then raise exception 'unreconciled_exposure';end if;
 if p_pool_quantity-old_qty>public.yandex_badge_fbs_surplus(p_item,p_article) then raise exception 'shared_stock_not_available';end if;
 if a.pool_reservation_id is null then
  insert into public.stock_reservations(source_document_type,source_document_id,item_type,item_id,warehouse_id,quantity,status)
  values('yandex_badge_fbs_pool',a.id,'resale_product',p_item,w,p_pool_quantity,case when p_pool_quantity=0 then 'released' else 'active' end) returning id into r;
  update public.yandex_badge_fbs_allocations set pool_reservation_id=r where id=a.id;
 else
  update public.stock_reservations set quantity=p_pool_quantity,status=case when p_pool_quantity=0 then 'released' else 'active' end,updated_at=now() where id=a.pool_reservation_id;
 end if;
 return jsonb_build_object('allocationId',a.id,'reservedPool',p_pool_quantity,'published',false);
end $$;
create or replace function public.yandex_badge_fbs_apply_order(p_lease uuid,p_order jsonb) returns jsonb
language plpgsql security invoker set search_path=''
as $$
declare c public.yandex_badge_fbs_control%rowtype;o public.yandex_badge_fbs_orders%rowtype;a public.yandex_badge_fbs_allocations%rowtype;li public.yandex_badge_fbs_order_lines%rowtype;
 ln jsonb; oid text; ev text; fingerprint jsonb; w uuid; q integer; pool integer;rid uuid; action text;incoming_at timestamptz; created_at timestamptz;
begin
 perform public.yandex_badge_fbs_lock();
 select * into strict c from public.yandex_badge_fbs_control where campaign_id=143647382 for update;
 if not c.enabled or c.sync_lease_id is distinct from p_lease or c.sync_lease_until<now() then raise exception 'sync_disabled_or_lease_expired';end if;
 if p_order->>'campaignId' is distinct from '143647382' or p_order->>'programType' is distinct from 'FBS' or coalesce(p_order->>'orderId','')!~'^[1-9][0-9]{0,17}$' then raise exception 'invalid_order_scope';end if;
 oid:=p_order->>'orderId';ev:=p_order->>'state';incoming_at:=(p_order->>'updatedAt')::timestamptz;created_at:=(p_order->>'createdAt')::timestamptz;
 if incoming_at is null or created_at is null or incoming_at<created_at or incoming_at>now()+interval '1 minute' then raise exception 'invalid_order_time';end if;
 if created_at<c.cutover_at then
  return jsonb_build_object('status',case when p_order->>'remoteStatus' in ('DELIVERED','CANCELLED','RETURNED','PARTIALLY_RETURNED') then 'historical' else 'review' end);
 end if;
 if ev is null or ev not in ('reserve','ship','cancel','observe','review') or jsonb_typeof(p_order->'lines') is distinct from 'array' or jsonb_array_length(p_order->'lines') not between 1 and 500 then raise exception 'invalid_event';end if;
 select jsonb_agg(jsonb_build_object('lineId',v->>'lineId','offerId',v->>'offerId','itemId',v->>'itemId','quantity',(v->>'quantity')::integer) order by v->>'lineId')
 into fingerprint from jsonb_array_elements(p_order->'lines') v;
 if (select count(distinct v->>'lineId') from jsonb_array_elements(fingerprint) v)<>jsonb_array_length(fingerprint) or exists(select 1 from jsonb_array_elements(fingerprint) v where coalesce(v->>'lineId','')!~'^[1-9][0-9]{0,17}$' or (v->>'quantity')::integer not between 1 and 100000) then raise exception 'invalid_lines';end if;
 select * into o from public.yandex_badge_fbs_orders where order_number=oid for update;
 if found then
  if incoming_at<o.last_update then return jsonb_build_object('status','stale');end if;
  if o.lines<>fingerprint or (incoming_at=o.last_update and o.remote_status is distinct from p_order->>'remoteStatus') then
   update public.yandex_badge_fbs_orders set review_reason='order_changed_or_conflicting_snapshot' where id=o.id;
   update public.yandex_badge_fbs_control set orders_review=true where campaign_id=143647382;
   return jsonb_build_object('status','review');
  end if;
  if o.review_reason is not null then return jsonb_build_object('status','review');end if;
  if ev='observe' or (o.state='reserved' and ev='reserve') or (o.state='shipped' and ev='ship') or (o.state='cancelled' and ev='cancel') then
   update public.yandex_badge_fbs_orders set last_update=incoming_at,remote_status=p_order->>'remoteStatus' where id=o.id;
   return jsonb_build_object('status','noop');
  end if;
  action:=case when o.state='observed' and ev='reserve' then 'reserve' when o.state='observed' and ev='cancel' then 'cancel_no_reserve' when o.state='reserved' and ev in ('ship','cancel') then ev else 'review' end;
 else
  action:=case when ev='reserve' then 'reserve' when ev='cancel' then 'cancel_no_reserve' when ev='observe' then 'observe' else 'review' end;
  insert into public.yandex_badge_fbs_orders(order_number,creation_at,last_update,state,lines,remote_status)
   values(oid,created_at,incoming_at,'observed',fingerprint,p_order->>'remoteStatus') returning * into o;
 end if;
 if action='review' then
  update public.yandex_badge_fbs_orders set review_reason='unsupported_or_missing_prior_reservation',last_update=incoming_at,remote_status=p_order->>'remoteStatus' where id=o.id;
  update public.yandex_badge_fbs_control set orders_review=true where campaign_id=143647382;
  return jsonb_build_object('status','review');
 end if;
 if action in ('observe','cancel_no_reserve') then
  update public.yandex_badge_fbs_orders set state=case when action='observe' then 'observed' else 'cancelled' end,last_update=incoming_at,remote_status=p_order->>'remoteStatus' where id=o.id;
  return jsonb_build_object('status',action);
 end if;
 select id into strict w from public.warehouses where code='PRIMARY' and is_active;
 for ln in select value from jsonb_array_elements(fingerprint) loop
  q:=(ln->>'quantity')::integer;
  select * into strict a from public.yandex_badge_fbs_allocations where item_id=(ln->>'itemId')::uuid and article=ln->>'offerId' for update;
  if not exists(select 1 from public.items where id=a.item_id and article=a.article and item_type='resale_product' and is_active and article ilike 'led-%') or (select count(*) from public.items where article=a.article and is_active)<>1 then raise exception 'exact_mapping_changed';end if;
  select quantity::integer into strict pool from public.stock_reservations where id=a.pool_reservation_id and item_id=a.item_id and warehouse_id=w and source_document_id=a.id and source_document_type='yandex_badge_fbs_pool' and status in ('active','released') for update;
  if action='reserve' then
   if pool<q then raise exception 'channel_pool_insufficient';end if;
   insert into public.yandex_badge_fbs_order_lines(order_id,remote_line_id,item_id,article,quantity,state) values(o.id,ln->>'lineId',a.item_id,a.article,q,'reserved') returning * into li;
   update public.stock_reservations set quantity=pool-q,status=case when pool=q then 'released' else 'active' end,updated_at=now() where id=a.pool_reservation_id;
   insert into public.stock_reservations(source_document_type,source_document_id,source_document_item_id,item_type,item_id,warehouse_id,quantity,status) values('yandex_badge_fbs_order',li.id,li.id,'resale_product',a.item_id,w,q,'active') returning id into rid;
   update public.yandex_badge_fbs_order_lines set reservation_id=rid where id=li.id;
   update public.yandex_badge_fbs_allocations set exposure_remaining=greatest(0,exposure_remaining-q) where id=a.id;
  else
   select * into strict li from public.yandex_badge_fbs_order_lines where order_id=o.id and remote_line_id=ln->>'lineId' and item_id=a.item_id and quantity=q and state='reserved' for update;
   update public.stock_reservations set status='released',quantity=0,updated_at=now() where id=li.reservation_id and status='active' and quantity=q and item_id=a.item_id and warehouse_id=w;
   if not found then raise exception 'reservation_missing_or_changed';end if;
   if action='ship' then
    if (select coalesce(sum(quantity_available),0) from public.stock_available_by_warehouse where warehouse_id=w and item_id=a.item_id and item_type='resale_product')<q then raise exception 'physical_stock_insufficient';end if;
    insert into public.stock_movements(movement_type,source_document_type,source_document_id,item_type,item_id,warehouse_id,quantity) values('outgoing','yandex_badge_fbs_order',li.id,'resale_product',a.item_id,w,-q);
    update public.yandex_badge_fbs_order_lines set state='shipped' where id=li.id;
   else
    update public.stock_reservations set quantity=pool+q,status='active',updated_at=now() where id=a.pool_reservation_id;
    -- Market can relist a cancelled unit automatically; conservatively count it as exposure.
    update public.yandex_badge_fbs_allocations set exposure_remaining=exposure_remaining+q where id=a.id;
    update public.yandex_badge_fbs_order_lines set state='cancelled' where id=li.id;
   end if;
  end if;
 end loop;
 update public.yandex_badge_fbs_orders set state=case action when 'reserve' then 'reserved' when 'ship' then 'shipped' else 'cancelled' end,last_update=incoming_at,remote_status=p_order->>'remoteStatus' where id=o.id;
 return jsonb_build_object('status',action);
end $$;
create or replace function public.yandex_badge_fbs_claim(p_item uuid) returns jsonb language plpgsql security invoker set search_path=''
as $$
declare c public.yandex_badge_fbs_control%rowtype;a public.yandex_badge_fbs_allocations%rowtype;e public.yandex_badge_fbs_evidence%rowtype;
 prev public.yandex_badge_fbs_attempts%rowtype; pool integer; aid uuid;target integer;surplus integer;
begin
 perform public.yandex_badge_fbs_lock();
 select * into strict c from public.yandex_badge_fbs_control where campaign_id=143647382 for update;
 if not c.enabled or not c.publish_enabled or c.orders_review or c.sync_lease_id is not null or c.last_orders_sync_at is null or c.last_orders_sync_at<now()-interval '3 minutes' then raise exception 'publication_disabled_or_stale';end if;
 select * into strict a from public.yandex_badge_fbs_allocations where item_id=p_item for update;
 select * into strict e from public.yandex_badge_fbs_evidence where item_id=p_item and article=a.article and eligible and observed_at between now()-interval '2 minutes' and now();
 select r.quantity::integer into strict pool from public.stock_reservations r join public.warehouses w on w.id=r.warehouse_id where r.id=a.pool_reservation_id and r.item_id=a.item_id and r.source_document_id=a.id and r.source_document_type='yandex_badge_fbs_pool' and w.code='PRIMARY' and w.is_active and r.status in ('active','released') for update of r;
 select * into prev from public.yandex_badge_fbs_attempts where allocation_id=a.id and state in ('sending','accepted','uncertain','rejected') order by created_at desc limit 1 for update;
 if found then
  if prev.state in ('accepted','uncertain') and e.observed_at>prev.created_at and e.remote_free=prev.target then update public.yandex_badge_fbs_attempts set state='verified',finished_at=now() where id=prev.id;end if;
  return jsonb_build_object('status','previous_exposure_check');
 end if;
 begin surplus:=public.yandex_badge_fbs_surplus(a.item_id,a.article); exception when others then surplus:=null;end;
 if e.remote_free>0 and (e.remote_free>pool or surplus is null or surplus<0) then target:=0;
 elsif e.remote_free=0 and a.exposure_remaining=0 and pool>0 then
  -- Fresh independent Ozon evidence: current pool is already held, ensure its backing
  -- remains intact. The surplus function reserves all uncovered Ozon exposures.
  if surplus is null or surplus<0 then raise exception 'ozon_overlap_or_stale';end if;
  target:=pool;
 else return jsonb_build_object('status','no_safe_update');end if;
 -- Sending a positive update only from verified zero; retained exposure prevents stale
 -- quantity resurrection until orders or explicit reconciliation account for all units.
 insert into public.yandex_badge_fbs_attempts(allocation_id,target,state) values(a.id,target,'sending') returning id into aid;
 if target>0 then update public.yandex_badge_fbs_allocations set exposure_remaining=target where id=a.id;end if;
 return jsonb_build_object('status','claimed','id',aid,'warehouseId',1745795,'article',a.article,'target',target,'updatedAt',now());
end $$;
create or replace function public.yandex_badge_fbs_finish(p_attempt uuid,p_state text) returns boolean language plpgsql security invoker set search_path=''
as $$ begin
 if p_state not in ('accepted','rejected','uncertain') or p_state is null then raise exception 'invalid_attempt_result';end if;
 update public.yandex_badge_fbs_attempts set state=p_state,finished_at=now() where id=p_attempt and state='sending';
 return found;
end $$;
create or replace function public.yandex_badge_fbs_reconcile_zero(p_item uuid,p_release integer) returns jsonb language plpgsql security invoker set search_path=''
as $$
declare c public.yandex_badge_fbs_control%rowtype;a public.yandex_badge_fbs_allocations%rowtype;e public.yandex_badge_fbs_evidence%rowtype;q integer;
begin
 perform public.yandex_badge_fbs_lock();
 select * into strict c from public.yandex_badge_fbs_control where campaign_id=143647382 for update;
 if not c.enabled or c.orders_review or c.sync_lease_id is not null or c.last_orders_sync_at is null or c.last_orders_sync_at<now()-interval '2 minutes' then raise exception 'reconcile_requires_fresh_orders';end if;
 select * into strict a from public.yandex_badge_fbs_allocations where item_id=p_item for update;
 select * into strict e from public.yandex_badge_fbs_evidence where item_id=p_item and article=a.article and remote_free=0 and eligible and observed_at between now()-interval '2 minutes' and now();
 if c.last_orders_sync_at<e.observed_at or exists(select 1 from public.yandex_badge_fbs_attempts where allocation_id=a.id and state in ('sending','accepted','uncertain','rejected') and created_at>=e.observed_at) then raise exception 'zero_or_orders_unverified';end if;
 select quantity::integer into strict q from public.stock_reservations where id=a.pool_reservation_id and source_document_id=a.id and source_document_type='yandex_badge_fbs_pool' and item_id=p_item for update;
 if p_release is null or p_release<0 or p_release>q then raise exception 'invalid_release';end if;
 update public.yandex_badge_fbs_attempts set state='reconciled',finished_at=now() where allocation_id=a.id and state in ('sending','accepted','uncertain','rejected');
 update public.yandex_badge_fbs_allocations set exposure_remaining=0 where id=a.id;
 update public.stock_reservations set quantity=q-p_release,status=case when q=p_release then 'released' else 'active' end,updated_at=now() where id=a.pool_reservation_id;
 return jsonb_build_object('released',p_release,'pool',q-p_release);
end $$;
-- Owner control for the Yandex FBS exchange; never confirms a tax regime or changes stock.
create or replace function public.yandex_badge_fbs_operator_toggle(p_action text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare c public.yandex_badge_fbs_control%rowtype;
begin
 select * into strict c from public.yandex_badge_fbs_control where campaign_id=143647382 for update;
 if p_action='enable_sync' then
  if c.tax_regime is null or c.tax_regime not in ('USN','AUSN') or c.tax_confirmed_at is null or c.cutover_at is null or c.warehouse_id is distinct from 1745795 then return false; end if;
  update public.yandex_badge_fbs_control set enabled=true where campaign_id=143647382;
 elsif p_action='enable_publish' then
  if not c.enabled or c.orders_review or c.last_orders_sync_at is null or c.last_orders_sync_at not between now()-interval '3 minutes' and now() or not exists(select 1 from public.yandex_badge_fbs_allocations) or c.tax_confirmed_at is null or c.tax_regime is null or c.tax_regime not in ('USN','AUSN') then return false; end if;
  update public.yandex_badge_fbs_control set publish_enabled=true where campaign_id=143647382;
 elsif p_action='disable_publish' then
  update public.yandex_badge_fbs_control set publish_enabled=false where campaign_id=143647382;
 elsif p_action='disable_sync' then
  if c.publish_enabled or exists(select 1 from public.yandex_badge_fbs_allocations where exposure_remaining>0) or exists(select 1 from public.yandex_badge_fbs_orders where state in ('observed','reserved','review')) or (c.sync_lease_id is not null and c.sync_lease_until>=now()) then return false; end if;
  update public.yandex_badge_fbs_control set enabled=false where campaign_id=143647382;
 else return false;
 end if;
 return true;
end $$;

drop function public.yandex_badge_shared_cancel_unsent(uuid[]);
drop function public.yandex_badge_shared_dispatch(jsonb,timestamptz);
drop function public.yandex_badge_shared_prepare(jsonb,timestamptz);
drop function public.yandex_badge_shared_ozon_ready(uuid,text,text);
drop function public.yandex_badge_shared_exact(uuid,text,text);
drop function public.yandex_badge_shared_ozon_fresh();
drop function public.yandex_badge_shared_free(uuid);
alter table public.yandex_badge_fbs_attempts drop column dispatch_at,drop column order_delta,drop column evidence_observed_at,drop column remote_before;
alter table public.yandex_badge_fbs_allocations drop column shared_ozon_sku,drop column shared_scope_state,drop column shared_review_at,drop column shared_review_reason,drop column shared_last_agreed_free;
alter table public.yandex_badge_fbs_control drop column exchange_mode;
commit;
