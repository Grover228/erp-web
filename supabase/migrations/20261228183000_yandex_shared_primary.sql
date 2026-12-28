-- DORMANT CANDIDATE: existing Yandex worker, shared PRIMARY mode, no live activation/schedule.
begin;
-- Scope-specific activation migration: refuse if prior channel execution or history exists.
do $$ begin
 if not exists(select 1 from public.yandex_badge_fbs_control where campaign_id=143647382 and not enabled and not publish_enabled and sync_lease_id is null)
 or exists(select 1 from public.yandex_badge_fbs_allocations)
 or exists(select 1 from public.yandex_badge_fbs_orders)
 or exists(select 1 from public.yandex_badge_fbs_attempts)
 then raise exception 'migration_refused_existing_yandex_execution';end if;
end $$;
alter table public.yandex_badge_fbs_control add column exchange_mode text not null default 'exclusive_pool' check(exchange_mode in ('exclusive_pool','shared_primary'));
alter table public.yandex_badge_fbs_allocations add column shared_last_agreed_free integer check(shared_last_agreed_free>=0), add column shared_review_reason text, add column shared_review_at timestamptz, add column shared_scope_state text check(shared_scope_state in ('active','awaiting_card')), add column shared_ozon_sku text;
alter table public.yandex_badge_fbs_attempts add column remote_before integer check(remote_before>=0), add column evidence_observed_at timestamptz, add column order_delta integer not null default 0, add column dispatch_at timestamptz;
create or replace function public.yandex_badge_shared_free(p_item uuid) returns integer language plpgsql stable security invoker set search_path='' as $$
declare n numeric; hand numeric; reserved numeric;
begin
 select coalesce(sum(s.quantity_on_hand),0), coalesce(sum(s.quantity_reserved),0), coalesce(sum(s.quantity_available),0) into hand,reserved,n
 from public.stock_available_by_warehouse s join public.warehouses w on w.id=s.warehouse_id where w.code='PRIMARY' and w.is_active and s.item_type='resale_product' and s.item_id=p_item;
 if n<>trunc(n) or n<>hand-reserved or hand<0 or reserved<0 or hand<>trunc(hand) or reserved<>trunc(reserved) or abs(n)>100000 then raise exception 'invalid_primary_ledger';end if;
 return n::integer;
end $$;
create or replace function public.yandex_badge_shared_ozon_fresh() returns boolean language sql stable security invoker set search_path='' as $$
select exists (
 select 1 from public.ozon_order_sync_state m
 cross join lateral (select r.finished_at,r.status,r.summary from public.ozon_stock_worker_runs r where r.seller_client_id=m.seller_client_id and r.mode='live' and r.summary->>'scope'='new_fbs' order by r.started_at desc limit 1) w
 where m.seller_client_id='2755428' and m.scheme='FBS' and m.status='completed' and m.refreshed_at between now()-interval '12 minutes' and now() and m.lease_until is null
 and w.status='completed' and w.summary->>'errors'='0' and w.finished_at between greatest(m.refreshed_at,now()-interval '7 minutes') and now()
);
$$;
create or replace function public.yandex_badge_shared_exact(p_item uuid,p_article text,p_ozon_sku text) returns boolean language sql stable security invoker set search_path='' as $$
select exists(select 1 from public.items i where i.id=p_item and i.article=p_article and i.is_active and i.item_type='resale_product' and i.article ilike 'led-%' and lower(i.name)~'ш[им]льдик')
 and (select count(*) from public.items i where i.article=p_article and i.is_active)=1
 and (p_ozon_sku is null or ((select count(*) from public.ozon_sku_mappings m where m.article=p_article)=1 and exists(select 1 from public.ozon_sku_mappings m where m.article=p_article and m.sku=p_ozon_sku)));
$$;
create or replace function public.yandex_badge_shared_ozon_ready(p_item uuid,p_article text,p_ozon_sku text) returns boolean language sql stable security invoker set search_path='' as $$
select p_ozon_sku is not null and public.yandex_badge_shared_exact(p_item,p_article,p_ozon_sku)
 and exists(select 1 from public.shared_fbs_catalog sc where sc.seller='2755428' and sc.item_id=p_item and sc.article=p_article and sc.sku=p_ozon_sku and sc.kind='resale_product' and sc.enabled);
$$;
-- Explicit, one-time adoption of exact existing shared catalog. Uses external observed counts 
-- supplied by the service operator after independent live audit; does not mutate PRIMARY.
create or replace function public.yandex_badge_shared_prepare(p_rows jsonb,p_observed_at timestamptz) returns boolean language plpgsql security invoker set search_path='' as $$
declare c public.yandex_badge_fbs_control%rowtype; r jsonb; v_item uuid; v_article text; qty integer; v_sku text; v_state text;
begin
 perform public.yandex_badge_fbs_lock();
 select * into strict c from public.yandex_badge_fbs_control where campaign_id=143647382 for update;
 if c.enabled or c.publish_enabled or c.sync_lease_id is not null or c.exchange_mode<>'exclusive_pool' or c.tax_confirmed_at is null or c.tax_regime is null or c.tax_regime not in ('USN','AUSN') or c.cutover_at is null or c.warehouse_id is distinct from 1745795 then raise exception 'activation_or_tax_not_confirmed';end if;
 if exists(select 1 from public.yandex_badge_fbs_allocations) or exists(select 1 from public.yandex_badge_fbs_orders) or exists(select 1 from public.yandex_badge_fbs_attempts) then raise exception 'existing_channel_history_requires_review';end if;
 if p_observed_at is null or p_observed_at not between now()-interval '2 minutes' and now() or not public.yandex_badge_shared_ozon_fresh() or jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows) not between 1 and 100 then raise exception 'scope_or_snapshot_missing';end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  v_item:=(r->>'itemId')::uuid;v_article:=r->>'article';qty:=(r->>'remoteFree')::integer;v_sku:=r->>'ozonSku';v_state:=r->>'scopeState';
  if v_state is null or v_state not in ('active','awaiting_card') or not public.yandex_badge_shared_exact(v_item,v_article,v_sku) then raise exception 'initial_scope_or_balance_mismatch';end if;
  if v_state='awaiting_card' then
   -- Known ERP-only badges; no invented remote card or stock. A later cycle can promote
   -- only after actual positive PRIMARY plus exact eligible remote card and Ozon enrollment.
   if r->>'marketOfferId' is not null or qty is not null or public.yandex_badge_shared_free(v_item)<>0 or exists(select 1 from public.stock_available_by_warehouse v join public.warehouses w on w.id=v.warehouse_id where w.code='PRIMARY' and v.item_id=v_item and (v.quantity_on_hand<>0 or v.quantity_reserved<>0)) then raise exception 'awaiting_requires_zero_and_no_card';end if;
   insert into public.yandex_badge_fbs_allocations(item_id,article,exposure_remaining,shared_scope_state,shared_ozon_sku) values(v_item,v_article,0,v_state,v_sku);
  else
   if v_sku is null or r->>'marketOfferId' is distinct from v_article or coalesce(r->>'marketStatus','') not in ('PUBLISHED','READY','NO_STOCKS') or (r->>'marketReserved')::integer is distinct from 0 or qty is null or qty<0 or qty is distinct from public.yandex_badge_shared_free(v_item) then raise exception 'initial_scope_or_balance_mismatch';end if;
   if exists(select 1 from public.shared_fbs_catalog sc where sc.seller='2755428' and sc.item_id=v_item and sc.article=v_article and sc.enabled) then
    if not public.yandex_badge_shared_ozon_ready(v_item,v_article,v_sku) or not exists(select 1 from public.shared_fbs_catalog sc where sc.seller='2755428' and sc.item_id=v_item and sc.article=v_article and sc.enabled and sc.last_agreed_free=qty) then raise exception 'shared_ozon_balance_mismatch';end if;
   elsif qty<>0 or (r->>'ozonFree')::integer is distinct from 0 then raise exception 'unbacked_ozon_scope';end if;
   insert into public.yandex_badge_fbs_allocations(item_id,article,exposure_remaining,shared_last_agreed_free,shared_scope_state,shared_ozon_sku) values(v_item,v_article,qty,qty,v_state,v_sku);
  end if;
 end loop;
 if not exists(select 1 from public.yandex_badge_fbs_allocations where shared_scope_state='active') then raise exception 'active_exact_scope_required';end if;
 update public.yandex_badge_fbs_control set exchange_mode='shared_primary' where campaign_id=143647382;
 return true;
end $$;

create or replace function public.yandex_badge_fbs_allocate(p_item uuid,p_article text,p_pool_quantity integer) returns jsonb
language plpgsql security invoker set search_path=''
as $$
declare c public.yandex_badge_fbs_control%rowtype;a public.yandex_badge_fbs_allocations%rowtype;e public.yandex_badge_fbs_evidence%rowtype;w uuid;old_qty integer:=0;r uuid;
begin
 perform public.yandex_badge_fbs_lock();
 select * into strict c from public.yandex_badge_fbs_control where campaign_id=143647382 for update;
 if c.exchange_mode<>'exclusive_pool' then raise exception 'exclusive_pool_disabled';end if;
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
 if c.exchange_mode='shared_primary' then
  if c.publish_enabled or p_release is distinct from 0 or a.pool_reservation_id is not null or exists(select 1 from public.yandex_badge_fbs_orders where state in ('observed','reserved','review') or review_reason is not null) or exists(select 1 from public.yandex_badge_fbs_attempts where allocation_id=a.id and state='sending' and dispatch_at is not null and dispatch_at>=e.observed_at) then raise exception 'shared_pause_and_orders_reconciliation_required';end if;
  update public.yandex_badge_fbs_attempts set state='reconciled',finished_at=now() where allocation_id=a.id and state in ('sending','accepted','uncertain','rejected');
  update public.yandex_badge_fbs_allocations set exposure_remaining=0,shared_last_agreed_free=0,shared_review_reason=null,shared_review_at=null where id=a.id;
  return jsonb_build_object('released',0,'sharedExposure',0);
 end if;
 select quantity::integer into strict q from public.stock_reservations where id=a.pool_reservation_id and source_document_id=a.id and source_document_type='yandex_badge_fbs_pool' and item_id=p_item for update;
 if p_release is null or p_release<0 or p_release>q then raise exception 'invalid_release';end if;
 update public.yandex_badge_fbs_attempts set state='reconciled',finished_at=now() where allocation_id=a.id and state in ('sending','accepted','uncertain','rejected');
 update public.yandex_badge_fbs_allocations set exposure_remaining=0 where id=a.id;
 update public.stock_reservations set quantity=q-p_release,status=case when q=p_release then 'released' else 'active' end,updated_at=now() where id=a.pool_reservation_id;
 return jsonb_build_object('released',p_release,'pool',q-p_release);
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
  if c.exchange_mode='shared_primary' then
   if a.pool_reservation_id is not null then raise exception 'exclusive_pool_overlap';end if;
   if a.shared_scope_state is distinct from 'active' or a.shared_ozon_sku is null or not public.yandex_badge_shared_exact(a.item_id,a.article,a.shared_ozon_sku) then raise exception 'shared_scope_changed';end if;
  else
   select quantity::integer into strict pool from public.stock_reservations where id=a.pool_reservation_id and item_id=a.item_id and warehouse_id=w and source_document_id=a.id and source_document_type='yandex_badge_fbs_pool' and status in ('active','released') for update;
  end if;
  if action='reserve' then
   if c.exchange_mode='shared_primary' then
    if public.yandex_badge_shared_free(a.item_id)<q then raise exception 'shared_primary_insufficient';end if;
   elsif pool<q then raise exception 'channel_pool_insufficient';end if;
   insert into public.yandex_badge_fbs_order_lines(order_id,remote_line_id,item_id,article,quantity,state) values(o.id,ln->>'lineId',a.item_id,a.article,q,'reserved') returning * into li;
   if c.exchange_mode='exclusive_pool' then
    update public.stock_reservations set quantity=pool-q,status=case when pool=q then 'released' else 'active' end,updated_at=now() where id=a.pool_reservation_id;
   end if;
   insert into public.stock_reservations(source_document_type,source_document_id,source_document_item_id,item_type,item_id,warehouse_id,quantity,status) values('yandex_badge_fbs_order',li.id,li.id,'resale_product',a.item_id,w,q,'active') returning id into rid;
   update public.yandex_badge_fbs_order_lines set reservation_id=rid where id=li.id;
   update public.yandex_badge_fbs_allocations set exposure_remaining=greatest(0,exposure_remaining-q) where id=a.id;
   if c.exchange_mode='shared_primary' then
    update public.yandex_badge_fbs_attempts set order_delta=order_delta-q where allocation_id=a.id and state in ('sending','accepted','uncertain');
   end if;
  else
   select * into strict li from public.yandex_badge_fbs_order_lines where order_id=o.id and remote_line_id=ln->>'lineId' and item_id=a.item_id and quantity=q and state='reserved' for update;
   update public.stock_reservations set status='released',quantity=0,updated_at=now() where id=li.reservation_id and status='active' and quantity=q and item_id=a.item_id and warehouse_id=w;
   if not found then raise exception 'reservation_missing_or_changed';end if;
   if action='ship' then
    if (select coalesce(sum(quantity_available),0) from public.stock_available_by_warehouse where warehouse_id=w and item_id=a.item_id and item_type='resale_product')<q then raise exception 'physical_stock_insufficient';end if;
    insert into public.stock_movements(movement_type,source_document_type,source_document_id,item_type,item_id,warehouse_id,quantity) values('outgoing','yandex_badge_fbs_order',li.id,'resale_product',a.item_id,w,-q);
    update public.yandex_badge_fbs_order_lines set state='shipped' where id=li.id;
   else
    if c.exchange_mode='exclusive_pool' then
     update public.stock_reservations set quantity=pool+q,status='active',updated_at=now() where id=a.pool_reservation_id;
    else
     update public.yandex_badge_fbs_attempts set order_delta=order_delta+q where allocation_id=a.id and state in ('sending','accepted','uncertain');
    end if;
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
 prev public.yandex_badge_fbs_attempts%rowtype; pool integer; aid uuid;target integer;surplus integer; expected integer; v_sku text;
begin
 perform public.yandex_badge_fbs_lock();
 select * into strict c from public.yandex_badge_fbs_control where campaign_id=143647382 for update;
 if not c.enabled or not c.publish_enabled or c.orders_review or c.sync_lease_id is not null or c.last_orders_sync_at is null or c.last_orders_sync_at<now()-interval '3 minutes' then raise exception 'publication_disabled_or_stale';end if;
 select * into strict a from public.yandex_badge_fbs_allocations where item_id=p_item for update;
 if c.exchange_mode='shared_primary' then
  if a.pool_reservation_id is not null or a.shared_scope_state is null or not public.yandex_badge_shared_exact(a.item_id,a.article,a.shared_ozon_sku) then raise exception 'shared_scope_changed';end if;
  select * into e from public.yandex_badge_fbs_evidence where item_id=p_item and article=a.article and eligible and observed_at between now()-interval '2 minutes' and now();
  if not found then return jsonb_build_object('status',case when a.shared_scope_state='awaiting_card' then 'awaiting_exact_card' else 'market_card_unavailable' end);end if;
  if exists(select 1 from public.yandex_badge_fbs_orders where state='observed') then return jsonb_build_object('status','pending_order_observation');end if;
  if not public.yandex_badge_shared_ozon_fresh() then return jsonb_build_object('status','ozon_orders_stale');end if;
  target:=public.yandex_badge_shared_free(a.item_id);
  if target<0 then raise exception 'shared_primary_deficit';end if;
  if a.shared_scope_state='awaiting_card' then
   if target=0 then return jsonb_build_object('status','awaiting_physical_receipt');end if;
   if e.remote_free<>0 then return jsonb_build_object('status','awaiting_remote_zero_reconciliation');end if;
   select min(sku) into v_sku from public.ozon_sku_mappings where article=a.article having count(*)=1;
   if not found or not public.yandex_badge_shared_ozon_ready(a.item_id,a.article,v_sku) then return jsonb_build_object('status','awaiting_ozon_exact_enrollment');end if;
   update public.yandex_badge_fbs_allocations set shared_scope_state='active',shared_ozon_sku=v_sku,exposure_remaining=0,shared_last_agreed_free=0 where id=a.id returning * into a;
  end if;
  if target>0 and not public.yandex_badge_shared_ozon_ready(a.item_id,a.article,a.shared_ozon_sku) then return jsonb_build_object('status','awaiting_ozon_exact_enrollment');end if;
  select * into prev from public.yandex_badge_fbs_attempts where allocation_id=a.id and state in ('sending','accepted','uncertain','rejected') order by created_at desc limit 1 for update;
  if found then
   if prev.state='sending' and prev.dispatch_at is null and prev.created_at<now()-interval '4 minutes' then
    update public.yandex_badge_fbs_attempts set state='reconciled',finished_at=now() where id=prev.id;
    return jsonb_build_object('status','expired_unsent_reconciled');
   end if;
   if prev.state='sending' and prev.dispatch_at is not null and prev.dispatch_at<now()-interval '4 minutes' then
    update public.yandex_badge_fbs_attempts set state='uncertain',finished_at=now() where id=prev.id;
    prev.state:='uncertain';
   end if;
   expected:=greatest(0,prev.target+prev.order_delta);
   if prev.state in ('accepted','uncertain') and prev.dispatch_at is not null and e.observed_at>prev.dispatch_at and e.remote_free=expected then
    update public.yandex_badge_fbs_attempts set state='verified',finished_at=now() where id=prev.id;
    update public.yandex_badge_fbs_allocations set exposure_remaining=expected,shared_last_agreed_free=expected,shared_review_reason=null,shared_review_at=null where id=a.id;
   else
    return jsonb_build_object('status','previous_exposure_check');
   end if;
   -- Re-evaluate on next independent snapshot; never send immediately after uncertain readback.
   return jsonb_build_object('status','previous_exposure_verified');
  end if;
  if e.remote_free=target then
   update public.yandex_badge_fbs_allocations set exposure_remaining=target,shared_last_agreed_free=target,shared_review_reason=null,shared_review_at=null where id=a.id;
   return jsonb_build_object('status','balanced');
  end if;
  -- Never resurrect unexplained lower remote availability. A known cancellation or 
  -- actual receipt raises PRIMARY free without inventing a second stock.
  if target>e.remote_free and e.remote_free<>a.exposure_remaining then
   update public.yandex_badge_fbs_allocations set shared_review_reason='remote_free_unexplained',shared_review_at=now() where id=a.id;
   return jsonb_build_object('status','remote_divergence_review');
  end if;
  insert into public.yandex_badge_fbs_attempts(allocation_id,target,state,remote_before,evidence_observed_at) values(a.id,target,'sending',e.remote_free,e.observed_at) returning id into aid;
  return jsonb_build_object('status','claimed','id',aid,'warehouseId',1745795,'article',a.article,'target',target,'remoteBefore',e.remote_free,'updatedAt',now());
 end if;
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
-- Atomic preflight verifies ALL claims against fresh readback and current ledger, then marks
-- dispatch-at before the batch HTTP call. A concurrent external checkout is still possible.
create or replace function public.yandex_badge_shared_dispatch(p_rows jsonb,p_observed_at timestamptz) returns boolean language plpgsql security invoker set search_path='' as $$
declare c public.yandex_badge_fbs_control%rowtype; r jsonb; a public.yandex_badge_fbs_allocations%rowtype; p public.yandex_badge_fbs_attempts%rowtype;
begin
 perform public.yandex_badge_fbs_lock();
 select * into strict c from public.yandex_badge_fbs_control where campaign_id=143647382 for update;
 if c.exchange_mode<>'shared_primary' or not c.enabled or not c.publish_enabled or c.orders_review or c.sync_lease_id is not null or c.last_orders_sync_at is null or c.last_orders_sync_at not between now()-interval '2 minutes' and now() or p_observed_at is null or p_observed_at not between now()-interval '30 seconds' and now() or not public.yandex_badge_shared_ozon_fresh() then return false;end if;
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows) not between 1 and 100 or (select count(distinct value->>'id') from jsonb_array_elements(p_rows))<>jsonb_array_length(p_rows) then return false;end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  select * into strict p from public.yandex_badge_fbs_attempts where id=(r->>'id')::uuid for update;
  select * into strict a from public.yandex_badge_fbs_allocations where id=p.allocation_id for update;
  if p.state<>'sending' or p.dispatch_at is not null or p.remote_before is null or p.order_delta<>0 or p.created_at not between now()-interval '2 minutes' and now()
    or a.pool_reservation_id is not null or a.article is distinct from r->>'article' or p.remote_before is distinct from (r->>'remoteFree')::integer or p.target is distinct from public.yandex_badge_shared_free(a.item_id)
    or a.shared_scope_state is distinct from 'active' or a.shared_ozon_sku is null or not public.yandex_badge_shared_exact(a.item_id,a.article,a.shared_ozon_sku) or (p.target>0 and not public.yandex_badge_shared_ozon_ready(a.item_id,a.article,a.shared_ozon_sku)) then return false;end if;
 end loop;
 update public.yandex_badge_fbs_attempts set dispatch_at=now() where id in (select (value->>'id')::uuid from jsonb_array_elements(p_rows));
 return true;
end $$;
-- Never reuse a claimed-but-unsent request; only release when NULL dispatch fence proves no write authorized.
create or replace function public.yandex_badge_shared_cancel_unsent(p_ids uuid[]) returns integer language plpgsql security invoker set search_path='' as $$
declare c integer;
begin
 perform public.yandex_badge_fbs_lock();
 if not exists(select 1 from public.yandex_badge_fbs_control where campaign_id=143647382 and exchange_mode='shared_primary') then raise exception 'mode_mismatch';end if;
 update public.yandex_badge_fbs_attempts set state='reconciled',finished_at=now() where id=any(p_ids) and state='sending' and dispatch_at is null and remote_before is not null;
 get diagnostics c=row_count;return c;
end $$;
create or replace function public.yandex_badge_fbs_finish(p_attempt uuid,p_state text) returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if p_state not in ('accepted','rejected','uncertain') or p_state is null then raise exception 'invalid_attempt_result';end if;
 update public.yandex_badge_fbs_attempts set state=p_state,finished_at=now() where id=p_attempt and state='sending' and (remote_before is null or dispatch_at is not null);
 return found;
end $$;
create or replace function public.yandex_badge_fbs_operator_toggle(p_action text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare c public.yandex_badge_fbs_control%rowtype;
begin
 select * into strict c from public.yandex_badge_fbs_control where campaign_id=143647382 for update;
 if p_action='enable_sync' then
  if c.tax_regime is null or c.tax_regime not in ('USN','AUSN') or c.tax_confirmed_at is null or c.cutover_at is null or c.warehouse_id is distinct from 1745795 then return false; end if;
  if c.exchange_mode='shared_primary' and (not exists(select 1 from public.yandex_badge_fbs_allocations where shared_scope_state='active') or exists(select 1 from public.yandex_badge_fbs_allocations where pool_reservation_id is not null)) then return false;end if;
  update public.yandex_badge_fbs_control set enabled=true where campaign_id=143647382;
 elsif p_action='enable_publish' then
  if not c.enabled or c.orders_review or c.last_orders_sync_at is null or c.last_orders_sync_at not between now()-interval '3 minutes' and now() or not exists(select 1 from public.yandex_badge_fbs_allocations) or c.tax_confirmed_at is null or c.tax_regime is null or c.tax_regime not in ('USN','AUSN') then return false; end if;
  if c.exchange_mode='shared_primary' and (not public.yandex_badge_shared_ozon_fresh() or exists(select 1 from public.yandex_badge_fbs_orders where state='observed') or exists(select 1 from public.yandex_badge_fbs_allocations where pool_reservation_id is not null)) then return false;end if;
  update public.yandex_badge_fbs_control set publish_enabled=true where campaign_id=143647382;
 elsif p_action='disable_publish' then
  update public.yandex_badge_fbs_control set publish_enabled=false where campaign_id=143647382;
 elsif p_action='disable_sync' then
  if c.publish_enabled or exists(select 1 from public.yandex_badge_fbs_allocations where exposure_remaining>0) or exists(select 1 from public.yandex_badge_fbs_orders where state in ('observed','reserved','review')) or (c.sync_lease_id is not null and c.sync_lease_until>=now()) then return false; end if;
  if c.exchange_mode='shared_primary' and exists(select 1 from public.yandex_badge_fbs_attempts where state in ('sending','accepted','uncertain','rejected')) then return false;end if;
  update public.yandex_badge_fbs_control set enabled=false where campaign_id=143647382;
 else return false;
 end if;
 return true;
end $$;
revoke all on function public.yandex_badge_shared_free(uuid),public.yandex_badge_shared_ozon_fresh(),public.yandex_badge_shared_exact(uuid,text,text),public.yandex_badge_shared_ozon_ready(uuid,text,text),public.yandex_badge_shared_prepare(jsonb,timestamptz),public.yandex_badge_shared_dispatch(jsonb,timestamptz),public.yandex_badge_shared_cancel_unsent(uuid[]) from public,anon,authenticated;
grant execute on function public.yandex_badge_shared_free(uuid),public.yandex_badge_shared_ozon_fresh(),public.yandex_badge_shared_exact(uuid,text,text),public.yandex_badge_shared_ozon_ready(uuid,text,text),public.yandex_badge_shared_prepare(jsonb,timestamptz),public.yandex_badge_shared_dispatch(jsonb,timestamptz),public.yandex_badge_shared_cancel_unsent(uuid[]) to service_role;
commit;
