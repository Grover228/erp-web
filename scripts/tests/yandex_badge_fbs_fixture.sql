-- ONLY a disposable, EMPTY PostgreSQL database. This script refuses existing ERP schema.
\set ON_ERROR_STOP on
do $$ begin if to_regclass('public.items') is not null then raise exception 'REFUSE_NONEMPTY_DATABASE';end if;end $$;
do $$ begin
 if not exists(select 1 from pg_roles where rolname='anon') then create role anon;end if;
 if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated;end if;
 if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role bypassrls;end if;
end $$;
create table public.items(id uuid primary key,article text,item_type text,is_active boolean);
create table public.warehouses(id uuid primary key,code text,is_active boolean);
create table public.stock_reservations(id uuid primary key default gen_random_uuid(),source_document_type text,source_document_id uuid,source_document_item_id uuid,item_type text,item_id uuid,warehouse_id uuid,quantity numeric,status text,updated_at timestamptz default now());
create table public.stock_movements(id uuid primary key default gen_random_uuid(),movement_type text,source_document_type text,source_document_id uuid,item_type text,item_id uuid,warehouse_id uuid,quantity numeric);
create table public.ozon_fbs_publish_runs(id uuid primary key,seller_client_id text,warehouse_id text,fetched_at timestamptz,created_at timestamptz);
create table public.ozon_fbs_publish_rows(run_id uuid,article text,item_id uuid,kind text,remote_free numeric,remote_reserved numeric);
create view public.stock_available_by_warehouse as
select warehouse_id,item_id,item_type,sum(hand) quantity_on_hand,sum(reserve) quantity_reserved,sum(hand)-sum(reserve) quantity_available from (
select warehouse_id,item_id,item_type,quantity hand,0::numeric reserve from public.stock_movements
union all select warehouse_id,item_id,item_type,0,quantity from public.stock_reservations where status='active') ledger group by warehouse_id,item_id,item_type;
grant all on public.items,public.warehouses,public.stock_movements,public.stock_reservations,public.ozon_fbs_publish_runs,public.ozon_fbs_publish_rows to service_role;
grant select on public.stock_available_by_warehouse to service_role;
\ir ../../supabase/migrations/20261225_yandex_badge_fbs_dormant.sql
insert into public.items values ('10000000-0000-0000-0000-000000000001','led-a','resale_product',true),('10000000-0000-0000-0000-000000000002','led-b','resale_product',true);
insert into public.warehouses values ('20000000-0000-0000-0000-000000000001','PRIMARY',true),('20000000-0000-0000-0000-000000000002','OZON_FBS',true);
insert into public.stock_movements(movement_type,item_type,item_id,warehouse_id,quantity) values
('receipt','resale_product','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',3),
('receipt','resale_product','10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001',1);
insert into public.ozon_fbs_publish_runs values ('30000000-0000-0000-0000-000000000001','2755428','1020005000144499',now(),now());
insert into public.ozon_fbs_publish_rows values
('30000000-0000-0000-0000-000000000001','led-a','10000000-0000-0000-0000-000000000001','resale_product',2,0),
('30000000-0000-0000-0000-000000000001','led-b','10000000-0000-0000-0000-000000000002','resale_product',0,0);
set role service_role;
do $$
declare lease uuid; claim jsonb; event jsonb; outcome jsonb; a uuid:='10000000-0000-0000-0000-000000000001';b uuid:='10000000-0000-0000-0000-000000000002'; w uuid:='20000000-0000-0000-0000-000000000001'; blocked boolean:=false;
begin
 if (select enabled or publish_enabled from public.yandex_badge_fbs_control) then raise exception 'default_not_dormant';end if;
 begin perform public.yandex_badge_fbs_begin_sync();exception when others then blocked:=true;end;
 if not blocked then raise exception 'disabled_sync_allowed';end if;
 -- Test activation INSIDE ONLY disposable fixture.
 update public.yandex_badge_fbs_control set enabled=true,publish_enabled=true,tax_regime='USN',tax_confirmed_at=now(),cutover_at=now()-interval '1 hour',warehouse_id=1745795;
 lease:=public.yandex_badge_fbs_begin_sync();
 perform public.yandex_badge_fbs_store_evidence(lease,jsonb_build_array(
 jsonb_build_object('item_id',a,'article','led-a','warehouse_id',1745795,'remote_free',0,'remote_status','NO_STOCKS','observed_at',now(),'eligible',true),
 jsonb_build_object('item_id',b,'article','led-b','warehouse_id',1745795,'remote_free',0,'remote_status','NO_STOCKS','observed_at',now(),'eligible',true)));
 if not public.yandex_badge_fbs_end_sync(lease,now(),false) then raise exception 'sync_end_failed';end if;
 if public.yandex_badge_fbs_surplus(a,'led-a')<>1 then raise exception 'ozon_exposure_not_removed';end if;
 perform public.yandex_badge_fbs_allocate(a,'led-a',1);
 blocked:=false;begin perform public.yandex_badge_fbs_allocate(a,'led-a',2);exception when others then blocked:=true;end;
 if not blocked then raise exception 'shared_stock_double_allocation';end if;
 perform public.yandex_badge_fbs_allocate(b,'led-b',1);
 if (select quantity_available from public.stock_available_by_warehouse where warehouse_id=w and item_id=a)<>2 then raise exception 'pool_not_reserved';end if;
 claim:=public.yandex_badge_fbs_claim(a);
 if claim->>'status'<>'claimed' or (claim->>'target')::integer<>1 then raise exception 'bad_claim';end if;
 perform public.yandex_badge_fbs_finish((claim->>'id')::uuid,'accepted');
 if public.yandex_badge_fbs_claim(a)->>'status'<>'previous_exposure_check' then raise exception 'blind_retry';end if;
 lease:=public.yandex_badge_fbs_begin_sync();
 event:=jsonb_build_object('orderId','101','campaignId',143647382,'programType','FBS','createdAt',now()-interval '10 minutes','updatedAt',now()-interval '5 minutes','remoteStatus','PROCESSING','state','reserve','lines',jsonb_build_array(jsonb_build_object('lineId','1','offerId','led-a','itemId',a,'quantity',1)));
 outcome:=public.yandex_badge_fbs_apply_order(lease,event);
 if outcome->>'status'<>'reserve' then raise exception 'reserve_failed';end if;
 if public.yandex_badge_fbs_apply_order(lease,event)->>'status'<>'noop' then raise exception 'duplicate_not_noop';end if;
 if (select quantity_reserved from public.stock_available_by_warehouse where warehouse_id=w and item_id=a)<>1 then raise exception 'double_reserve';end if;
 event:=jsonb_build_object('orderId','102','campaignId',143647382,'programType','FBS','createdAt',now()-interval '10 minutes','updatedAt',now()-interval '5 minutes','remoteStatus','PROCESSING','state','reserve','lines',jsonb_build_array(jsonb_build_object('lineId','1','offerId','led-b','itemId',b,'quantity',1)));
 if public.yandex_badge_fbs_apply_order(lease,event)->>'status'<>'reserve' then raise exception 'second_reserve';end if;
 event:=event||jsonb_build_object('updatedAt',now()-interval '4 minutes','remoteStatus','CANCELLED','state','cancel');
 if public.yandex_badge_fbs_apply_order(lease,event)->>'status'<>'cancel' then raise exception 'cancel_failed';end if;
 if (select quantity_reserved from public.stock_available_by_warehouse where warehouse_id=w and item_id=b)<>1 or (select quantity_on_hand from public.stock_available_by_warehouse where warehouse_id=w and item_id=b)<>1 then raise exception 'cancel_restock_or_release_unsafe';end if;
 event:=jsonb_build_object('orderId','101','campaignId',143647382,'programType','FBS','createdAt',now()-interval '10 minutes','updatedAt',now()-interval '3 minutes','remoteStatus','DELIVERY','state','ship','lines',jsonb_build_array(jsonb_build_object('lineId','1','offerId','led-a','itemId',a,'quantity',1)));
 if public.yandex_badge_fbs_apply_order(lease,event)->>'status'<>'ship' then raise exception 'ship_failed';end if;
 if public.yandex_badge_fbs_apply_order(lease,event)->>'status'<>'noop' then raise exception 'ship_duplicate_not_noop';end if;
 if (select count(*) from public.stock_movements where source_document_type='yandex_badge_fbs_order')<>1 then raise exception 'double_debit';end if;
 if (select quantity_on_hand from public.stock_available_by_warehouse where warehouse_id=w and item_id=a)<>2 then raise exception 'wrong_physical_balance';end if;
 event:=event||jsonb_build_object('updatedAt',now()-interval '2 minutes','remoteStatus','CANCELLED','state','cancel');
 if public.yandex_badge_fbs_apply_order(lease,event)->>'status'<>'review' then raise exception 'late_cancel_credited';end if;
 if (select quantity_on_hand from public.stock_available_by_warehouse where warehouse_id=w and item_id=a)<>2 then raise exception 'late_cancel_changed_stock';end if;
 if not public.yandex_badge_fbs_end_sync(lease,now(),true) then raise exception 'review_end';end if;
 blocked:=false;begin perform public.yandex_badge_fbs_claim(b);exception when others then blocked:=true;end;
 if not blocked then raise exception 'publication_allowed_with_review';end if;
 raise notice 'All disposable PostgreSQL fixture assertions passed';
end $$;
reset role;
