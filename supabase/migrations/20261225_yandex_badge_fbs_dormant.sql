-- Candidate only. No automatic activation, stock change, schedule or remote request.
begin;
create table public.yandex_badge_fbs_control(
 campaign_id bigint primary key check(campaign_id=143647382),
 enabled boolean not null default false,
 publish_enabled boolean not null default false,
 tax_regime text check(tax_regime in ('USN','AUSN')),
 tax_confirmed_at timestamptz,
 cutover_at timestamptz,
 warehouse_id bigint check(warehouse_id=1745795),
 last_orders_sync_at timestamptz,
 orders_review boolean not null default true,
 sync_lease_id uuid,
 sync_lease_until timestamptz,
 check(not enabled or (tax_regime is not null and tax_confirmed_at is not null and cutover_at is not null and warehouse_id=1745795)),
 check(not publish_enabled or enabled)
);
insert into public.yandex_badge_fbs_control(campaign_id) values(143647382);
create table public.yandex_badge_fbs_evidence(
 item_id uuid primary key references public.items(id),
 article text not null unique,
 warehouse_id bigint not null check(warehouse_id=1745795),
 remote_free integer not null check(remote_free>=0),
 remote_status text not null,
 observed_at timestamptz not null,
 eligible boolean not null
);
create table public.yandex_badge_fbs_allocations(
 id uuid primary key default gen_random_uuid(),
 item_id uuid not null unique references public.items(id),
 article text not null unique,
 pool_reservation_id uuid unique references public.stock_reservations(id),
 exposure_remaining integer not null default 0 check(exposure_remaining>=0),
 created_at timestamptz not null default now()
);
create table public.yandex_badge_fbs_orders(
 id uuid primary key default gen_random_uuid(),
 order_number text not null unique,
 creation_at timestamptz not null,
 last_update timestamptz not null,
 state text not null check(state in ('observed','reserved','shipped','cancelled','review')),
 lines jsonb not null,
 remote_status text not null,
 review_reason text
);
create table public.yandex_badge_fbs_order_lines(
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null references public.yandex_badge_fbs_orders(id),
 remote_line_id text not null,
 item_id uuid not null references public.items(id),
 article text not null,
 quantity integer not null check(quantity>0),
 reservation_id uuid unique references public.stock_reservations(id),
 state text not null check(state in ('reserved','shipped','cancelled')),
 unique(order_id,remote_line_id)
);
create table public.yandex_badge_fbs_reviews(order_number text primary key,reason text not null,observed_at timestamptz not null,resolved_at timestamptz);
create table public.yandex_badge_fbs_attempts(
 id uuid primary key default gen_random_uuid(),
 allocation_id uuid not null references public.yandex_badge_fbs_allocations(id),
 target integer not null check(target>=0),
 state text not null check(state in ('sending','accepted','verified','rejected','uncertain','reconciled')),
 created_at timestamptz not null default now(),
 finished_at timestamptz
);
create unique index yandex_badge_debit_once on public.stock_movements(source_document_id,item_id)
 where source_document_type='yandex_badge_fbs_order' and movement_type='outgoing';
create unique index yandex_badge_reserve_once on public.stock_reservations(source_document_type,source_document_id,item_id)
 where source_document_type in ('yandex_badge_fbs_pool','yandex_badge_fbs_order');
do $$
declare t text;
begin
 foreach t in array array['yandex_badge_fbs_control','yandex_badge_fbs_evidence','yandex_badge_fbs_allocations','yandex_badge_fbs_orders','yandex_badge_fbs_order_lines','yandex_badge_fbs_attempts','yandex_badge_fbs_reviews'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on table public.%I from public, anon, authenticated',t);
 execute format('grant select,insert,update,delete on table public.%I to service_role',t);
 end loop;
end $$;

-- Use the same advisory lock as create_stock_transfer, and the same table lock
-- as Ozon stock posting. Every free-stock calculation is AFTER these locks.
create function public.yandex_badge_fbs_lock() returns void language plpgsql security invoker set search_path=''
as $$ begin
 perform pg_advisory_xact_lock(hashtext('stock_transfer_posting'));
 lock table public.stock_movements, public.stock_reservations in share row exclusive mode;
end $$;

create function public.yandex_badge_fbs_surplus(p_item uuid,p_article text) returns integer
language plpgsql stable security invoker set search_path=''
as $$
declare r record; primary_free numeric; ozon_dedicated numeric; n integer;
begin
 select count(*) into n from public.items where article=p_article and is_active;
 if n<>1 or not exists(select 1 from public.items where id=p_item and item_type='resale_product' and is_active and article=p_article and article ilike 'led-%') then raise exception 'exact_badge_required';end if;
 -- Only the latest COMPLETE Ozon publication preview, exact identity, not stale/best guess.
 select pr.remote_free,pr.remote_reserved,run.fetched_at into r from public.ozon_fbs_publish_rows pr
 join public.ozon_fbs_publish_runs run on run.id=pr.run_id
 where run.id=(select id from public.ozon_fbs_publish_runs where seller_client_id='2755428' and warehouse_id='1020005000144499' order by created_at desc limit 1)
 and pr.item_id=p_item and pr.article=p_article and pr.kind='resale_product';
 if not found or r.fetched_at not between now()-interval '2 minutes' and now() or r.remote_free is null or r.remote_reserved is null or r.remote_free<0 or r.remote_reserved<0 or r.remote_free<>trunc(r.remote_free) or r.remote_reserved<>trunc(r.remote_reserved) then
  raise exception 'ozon_evidence_missing_or_stale';
 end if;
 select coalesce(sum(s.quantity_available),0) into primary_free from public.stock_available_by_warehouse s join public.warehouses w on w.id=s.warehouse_id where w.code='PRIMARY' and w.is_active and s.item_type='resale_product' and s.item_id=p_item;
 select coalesce(sum(s.quantity_available),0) into ozon_dedicated from public.stock_available_by_warehouse s join public.warehouses w on w.id=s.warehouse_id where w.code='OZON_FBS' and w.is_active and s.item_type='resale_product' and s.item_id=p_item;
 if primary_free<0 or primary_free<>trunc(primary_free) or ozon_dedicated<0 or ozon_dedicated<>trunc(ozon_dedicated) then raise exception 'invalid_ledger';end if;
 -- Ozon advertised stock not backed by the independent Ozon FBS ledger is NOT reusable on Yandex.
 return (primary_free-greatest(0,r.remote_free-ozon_dedicated)-r.remote_reserved)::integer;
end $$;

-- Explicit approval of a new/increased channel limit after legal transition.
-- Does not publish. Does not release stock on reductions.
create function public.yandex_badge_fbs_allocate(p_item uuid,p_article text,p_pool_quantity integer) returns jsonb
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

-- Atomic order event: converts existing channel reserve into a real order reserve.
-- No order may draw uncapped PRIMARY stock. One order is all-or-nothing.
create function public.yandex_badge_fbs_apply_order(p_lease uuid,p_order jsonb) returns jsonb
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

-- Scope-bound stock outbox; no unsafe increase of an already positive listing.
create function public.yandex_badge_fbs_claim(p_item uuid) returns jsonb language plpgsql security invoker set search_path=''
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
create function public.yandex_badge_fbs_finish(p_attempt uuid,p_state text) returns boolean language plpgsql security invoker set search_path=''
as $$ begin
 if p_state not in ('accepted','rejected','uncertain') or p_state is null then raise exception 'invalid_attempt_result';end if;
 update public.yandex_badge_fbs_attempts set state=p_state,finished_at=now() where id=p_attempt and state='sending';
 return found;
end $$;
-- Explicit service-role reconciliation only after verified remote zero and full orders audit.
-- No automatic release of exposure after a failed/unknown attempt.
create function public.yandex_badge_fbs_reconcile_zero(p_item uuid,p_release integer) returns jsonb language plpgsql security invoker set search_path=''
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
create function public.yandex_badge_fbs_begin_sync() returns uuid language plpgsql security invoker set search_path=''
as $$ declare lease uuid:=gen_random_uuid();begin
 update public.yandex_badge_fbs_control set sync_lease_id=lease,sync_lease_until=now()+interval '4 minutes',orders_review=true
 where campaign_id=143647382 and enabled and (sync_lease_id is null or sync_lease_until<now());
 if not found then raise exception 'sync_busy_or_disabled';end if;return lease;
end $$;
create function public.yandex_badge_fbs_store_evidence(p_lease uuid,p_rows jsonb) returns boolean language plpgsql security invoker set search_path=''
as $$ declare c public.yandex_badge_fbs_control%rowtype;v jsonb;ts timestamptz;begin
 select * into strict c from public.yandex_badge_fbs_control where campaign_id=143647382 for update;
 if not c.enabled or c.sync_lease_id is distinct from p_lease or c.sync_lease_until<now() then raise exception 'sync_lease_invalid';end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>500 then raise exception 'invalid_catalog_evidence';end if;
 update public.yandex_badge_fbs_evidence set eligible=false;
 for v in select value from jsonb_array_elements(p_rows) loop
  ts:=(v->>'observed_at')::timestamptz;
  if ts not between now()-interval '3 minutes' and now() or v->>'warehouse_id' is distinct from '1745795' or not exists(select 1 from public.items where id=(v->>'item_id')::uuid and article=v->>'article' and is_active and item_type='resale_product' and article ilike 'led-%') or (select count(*) from public.items where article=v->>'article' and is_active)<>1 then raise exception 'invalid_catalog_scope';end if;
  insert into public.yandex_badge_fbs_evidence(item_id,article,warehouse_id,remote_free,remote_status,observed_at,eligible)
  values((v->>'item_id')::uuid,v->>'article',1745795,(v->>'remote_free')::integer,v->>'remote_status',ts,(v->>'eligible')::boolean)
  on conflict(item_id) do update set article=excluded.article,warehouse_id=excluded.warehouse_id,remote_free=excluded.remote_free,remote_status=excluded.remote_status,observed_at=excluded.observed_at,eligible=excluded.eligible;
 end loop;return true;
end $$;
create function public.yandex_badge_fbs_end_sync(p_lease uuid,p_observed_at timestamptz,p_review boolean) returns boolean language plpgsql security invoker set search_path=''
as $$ begin
 if p_review is null or p_observed_at is null or p_observed_at not between now()-interval '4 minutes' and now() then raise exception 'invalid_sync_end';end if;
 update public.yandex_badge_fbs_control set sync_lease_id=null,sync_lease_until=null,last_orders_sync_at=p_observed_at,orders_review=p_review or exists(select 1 from public.yandex_badge_fbs_reviews where resolved_at is null) or exists(select 1 from public.yandex_badge_fbs_orders where review_reason is not null)
 where campaign_id=143647382 and enabled and sync_lease_id=p_lease and sync_lease_until>=now();
 return found;end $$;

do $$
declare p regprocedure;
begin
 foreach p in array array['public.yandex_badge_fbs_store_evidence(uuid,jsonb)'::regprocedure,'public.yandex_badge_fbs_begin_sync()'::regprocedure,'public.yandex_badge_fbs_end_sync(uuid,timestamptz,boolean)'::regprocedure,'public.yandex_badge_fbs_lock()'::regprocedure,'public.yandex_badge_fbs_surplus(uuid,text)'::regprocedure,'public.yandex_badge_fbs_allocate(uuid,text,integer)'::regprocedure,'public.yandex_badge_fbs_apply_order(uuid,jsonb)'::regprocedure,'public.yandex_badge_fbs_claim(uuid)'::regprocedure,'public.yandex_badge_fbs_finish(uuid,text)'::regprocedure,'public.yandex_badge_fbs_reconcile_zero(uuid,integer)'::regprocedure] loop
 execute format('revoke all on function %s from public,anon,authenticated',p);
 execute format('grant execute on function %s to service_role',p);
 end loop;
end $$;
commit;
