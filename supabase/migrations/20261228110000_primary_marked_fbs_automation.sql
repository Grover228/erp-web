-- Additive generalized PRIMARY proof/automatic Ozon FBS eligibility.
-- Disabled by default. No stock movement, introduction, or external publication performed here.
create table public.primary_marked_fbs_control (
 seller text primary key check(seller='2755428'),
 enabled boolean not null default false
);
insert into public.primary_marked_fbs_control(seller) values('2755428');
create table public.primary_marked_fbs_exclusions (
 seller text not null, article text not null, reason text not null,
 primary key(seller,article)
);
insert into public.primary_marked_fbs_exclusions values('2755428','bini-pink-36-40','owner_excluded');
create table public.primary_marked_transfer_manifest(
 id uuid primary key default gen_random_uuid(),
 transfer_id uuid not null references public.stock_transfers(id),
 batch_id uuid not null unique references public.production_batches(id),
 product_id uuid not null references public.products(id),
 quantity integer not null check(quantity between 1 and 1000),
 gtin text not null check(gtin ~ '^[0-9]{14}$'),
 attested_by uuid not null,
 attestation_source text not null check(attestation_source in ('transfer_pack_scan','owner_existing_transfer')),
 state text not null default 'pending' check(state in ('pending','verified','review')),
 reason text,
 created_at timestamptz not null default now(),
 verified_at timestamptz,
 next_check_at timestamptz not null default now(),
 attempts integer not null default 0 check(attempts>=0)
);
create index primary_marked_manifest_pending_idx on public.primary_marked_transfer_manifest(next_check_at) where state in ('pending','review');
create table public.primary_marked_manifest_codes(
 manifest_id uuid not null references public.primary_marked_transfer_manifest(id),
 code_id uuid primary key references public.chz_marking_codes(id),
 gis_status text not null check(gis_status in ('APPLIED','INTRODUCED')),
 verified_at timestamptz not null default now()
);
create table public.primary_marked_fbs_scope(
 seller text not null check(seller='2755428'),
 article text not null, sku text not null,
 product_id uuid not null references public.products(id),
 warehouse_id bigint not null check(warehouse_id=1020005000144499),
 enabled boolean not null default true,
 created_at timestamptz not null default now(),
 primary key(seller,article), unique(seller,sku), unique(seller,product_id)
);
create table public.primary_marked_fbs_binding(
 code_id uuid primary key references public.chz_intro_fbs_admissions(code_id),
 seller text not null check(seller='2755428'), posting_number text not null check(posting_number ~ '^[0-9]+-[0-9]+-[0-9]+$' and length(posting_number)<=80),
 sku text not null, warehouse_id bigint not null check(warehouse_id=1020005000144499),
 claimed_by uuid not null, claimed_at timestamptz not null default now(),
 status text not null default 'binding' check(status in ('binding','bound','uncertain')),
 confirmed_at timestamptz, check((status='bound')=(confirmed_at is not null)),
 unique(seller,posting_number)
);
alter table public.primary_marked_fbs_control enable row level security;
alter table public.primary_marked_fbs_exclusions enable row level security;
alter table public.primary_marked_transfer_manifest enable row level security;
alter table public.primary_marked_manifest_codes enable row level security;
alter table public.primary_marked_fbs_scope enable row level security;
alter table public.primary_marked_fbs_binding enable row level security;
revoke all on public.primary_marked_fbs_control,public.primary_marked_fbs_exclusions,public.primary_marked_transfer_manifest,public.primary_marked_manifest_codes,public.primary_marked_fbs_scope,public.primary_marked_fbs_binding from public,anon,authenticated,service_role;
grant select on public.primary_marked_fbs_control,public.primary_marked_fbs_exclusions,public.primary_marked_transfer_manifest,public.primary_marked_manifest_codes,public.primary_marked_fbs_scope,public.primary_marked_fbs_binding to service_role;

-- Whole finished batch evidence. Attestation identifies a physical pack, not a legal introduction.
create or replace function public.primary_marked_manifest_attach(p_transfer uuid,p_batch uuid,p_actor uuid,p_source text)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare b record; t record; prod uuid; pw uuid; sw uuid; qty numeric; total numeric; existing uuid; result uuid;
begin
 if p_actor is null or p_source not in ('transfer_pack_scan','owner_existing_transfer') then raise exception 'Нет подтверждения пачки';end if;
 perform public.chz_intro_queue_require_guard();
 perform public.chz_intro_lock_batch(p_batch);
 select id into strict pw from public.warehouses where code='PRIMARY' and is_active;
 select id into strict sw from public.warehouses where code='PRODUCTION' and is_active;
 select * into strict t from public.stock_transfers where id=p_transfer and status='posted' and from_warehouse_id=sw and to_warehouse_id=pw for update;
 select pb.*,o.product_id as exact_product into strict b from public.production_batches pb join public.production_orders o on o.id=pb.production_order_id where pb.id=p_batch;
 prod:=b.exact_product;
 if p_source='owner_existing_transfer' and not exists(select 1 from public.employees where auth_user_id=p_actor and app_role='admin' and is_active) then raise exception 'Подтверждение прежнего перемещения доступно владельцу';end if;
 if p_source='transfer_pack_scan' and t.created_by is distinct from p_actor then raise exception 'Перемещение другого оператора';end if;
 if b.status<>'done' or b.quantity<>b.completed_quantity or b.quantity<1 or b.quantity>1000 or b.quantity<>trunc(b.quantity) or b.chz_codes_allocated<>b.completed_quantity
 or not exists(select 1 from public.products p join public.chz_product_mappings m on m.product_id=p.id where p.id=prod and p.is_active and m.good_mark_flag and m.good_turn_flag and lpad(m.gtin::text,14,'0')=lpad(b.chz_gtin::text,14,'0'))
 or b.current_operation_order is distinct from (select max(op.sort_order) from public.production_order_operations op where op.production_order_id=b.production_order_id)
 or (select count(*) from public.chz_marking_codes where production_batch_id=p_batch)<>b.completed_quantity
 or (select count(*) from public.chz_marking_codes where production_batch_id=p_batch and printed_at is not null and status in ('printed','applied'))<>b.completed_quantity
 or exists(select 1 from public.chz_fbo_intro_batch_claims where batch_id=p_batch)
 or exists(select 1 from public.chz_intro_queue where batch_id=p_batch) then raise exception 'Готовая маркированная пачка не подтверждена';end if;
 select quantity into strict qty from public.stock_transfer_items where transfer_id=t.id and item_type='product' and product_id=prod;
 if qty<>trunc(qty) or qty<1 or (select count(*) from public.stock_movements where source_document_type='warehouse_transfer' and source_document_id=t.id and product_id=prod and item_type='product')<>2
 or (select count(*) from public.stock_movements where source_document_type='warehouse_transfer' and source_document_id=t.id and product_id=prod and item_type='product' and warehouse_id=pw and movement_type='warehouse_transfer_in' and quantity=qty)<>1
 or (select count(*) from public.stock_movements where source_document_type='warehouse_transfer' and source_document_id=t.id and product_id=prod and item_type='product' and warehouse_id=sw and movement_type='warehouse_transfer_out' and quantity=-qty)<>1 then raise exception 'Движение пачки не подтверждено';end if;
 select id into existing from public.primary_marked_transfer_manifest where batch_id=p_batch and transfer_id=t.id and product_id=prod;
 if found then return existing;end if;
 if exists(select 1 from public.primary_marked_transfer_manifest where batch_id=p_batch) then raise exception 'Пачка уже привязана к другому перемещению';end if;
 select coalesce(sum(quantity),0) into total from public.primary_marked_transfer_manifest where transfer_id=t.id and product_id=prod;
 if total+b.completed_quantity>qty then raise exception 'Количество пачек больше количества перемещения';end if;
 insert into public.primary_marked_transfer_manifest(transfer_id,batch_id,product_id,quantity,gtin,attested_by,attestation_source)
 values(t.id,p_batch,prod,b.completed_quantity,lpad(b.chz_gtin::text,14,'0'),p_actor,p_source) returning id into result;
 return result;
end $$;
-- Atomically capture full pack allocation with the existing transfer. Existing create_stock_transfer is untouched.
create or replace function public.create_stock_transfer_with_mark_manifest(p_from_warehouse_id uuid,p_to_warehouse_id uuid,p_transfer_date date,p_comment text,p_lines jsonb,p_created_by uuid,p_packs jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare result jsonb; bid uuid; b record; t uuid; count_packs integer; mismatch boolean;
begin
 if p_created_by is null or jsonb_typeof(p_packs)<>'array' or jsonb_array_length(p_packs)<1 or jsonb_array_length(p_packs)>100 then raise exception 'Укажите маркированные пачки';end if;
 if not exists(select 1 from public.employees where auth_user_id=p_created_by and is_active and coalesce(app_role::text,role::text) in ('admin','manager')) then raise exception 'Нет права на перемещение';end if;
 if not exists(select 1 from public.warehouses where id=p_from_warehouse_id and code='PRODUCTION' and is_active)
 or not exists(select 1 from public.warehouses where id=p_to_warehouse_id and code='PRIMARY' and is_active) then raise exception 'Пачки привязываются при перемещении из производства на Основной';end if;
 if exists(select 1 from jsonb_array_elements(p_packs) j where jsonb_typeof(j)<>'string' or length(j#>>'{}')>80) then raise exception 'Некорректный номер пачки';end if;
 if (select count(distinct j#>>'{}') from jsonb_array_elements(p_packs) j)<>jsonb_array_length(p_packs) then raise exception 'Повтор пачки';end if;
 perform pg_advisory_xact_lock(hashtext('stock_transfer_posting'));
 select count(*) into count_packs from public.production_batches pb join jsonb_array_elements(p_packs) j on pb.batch_number=j#>>'{}';
 if count_packs<>jsonb_array_length(p_packs) then raise exception 'Не найдены все пачки';end if;
 for bid in select pb.id from public.production_batches pb join jsonb_array_elements(p_packs) j on pb.batch_number=j#>>'{}' order by pb.id loop perform public.chz_intro_lock_batch(bid);end loop;
 -- Every supplied physical pack must be part of the transfer, and the complete pack sum must equal that marked line.
 select exists(with packs as(select o.product_id,sum(pb.completed_quantity) qty from public.production_batches pb join jsonb_array_elements(p_packs) j on pb.batch_number=j#>>'{}' join public.production_orders o on o.id=pb.production_order_id group by o.product_id),
 lines as(select (j->>'product_id')::uuid product_id,sum((j->>'quantity')::numeric) qty from jsonb_array_elements(p_lines) j where j->>'item_type'='product' group by (j->>'product_id')::uuid)
 select 1 from packs p left join lines l using(product_id) where l.qty is distinct from p.qty) into mismatch;
 if mismatch then raise exception 'Количество отсканированных пачек не равно строке перемещения';end if;
 result:=public.create_stock_transfer(p_from_warehouse_id,p_to_warehouse_id,p_transfer_date,p_comment,p_lines,p_created_by);
 t:=(result->>'id')::uuid;
 for bid in select pb.id from public.production_batches pb join jsonb_array_elements(p_packs) j on pb.batch_number=j#>>'{}' order by pb.id loop perform public.primary_marked_manifest_attach(t,bid,p_created_by,'transfer_pack_scan');end loop;
 return result||jsonb_build_object('markedManifestCount',count_packs);
end $$;

-- No Ozon write; only a verified manifest may enable the normal shared stock worker.
create or replace function public.primary_marked_manifest_verify(p_manifest uuid,p_seller text,p_article text,p_sku text,p_warehouse bigint,p_codes jsonb,p_remote_zero boolean)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare m public.primary_marked_transfer_manifest%rowtype; scope public.primary_marked_fbs_scope%rowtype; pwh uuid; prodwh uuid; transfer_qty numeric; joined integer;
begin
 if p_seller<>'2755428' or p_warehouse<>1020005000144499 or jsonb_typeof(p_codes)<>'array' then raise exception 'Некорректная область FBS';end if;
 perform public.chz_intro_queue_require_guard();
 perform pg_advisory_xact_lock(hashtext('ozon_fbs_publish'),hashtext(p_seller));
 select * into strict m from public.primary_marked_transfer_manifest where id=p_manifest for update;
 if m.state='verified' then return m.id;end if;
 perform public.chz_intro_lock_batch(m.batch_id);
 lock table public.stock_movements,public.stock_reservations in share mode;
 if not exists(select 1 from public.primary_marked_fbs_control where seller=p_seller and enabled) then raise exception 'Автоматический обмен маркированного товара выключен';end if;
 if not exists(select 1 from public.shared_fbs_mode where seller=p_seller and mode='shared' and enabled) then raise exception 'Общий обмен выключен';end if;
 if exists(select 1 from public.primary_marked_fbs_exclusions where seller=p_seller and article=p_article)
 or exists(select 1 from public.ozon_fbs_explicit_stock x where x.seller=p_seller and x.article=p_article and x.id=(select y.id from public.ozon_fbs_explicit_stock y where y.seller=p_seller and y.article=p_article order by y.created_at desc limit 1) and (x.target=0 or x.state<>'verified')) then raise exception 'Артикул исключён или приостановлен';end if;
 if not exists(select 1 from public.products p join public.chz_product_mappings mp on mp.product_id=p.id where p.id=m.product_id and p.article=p_article and p.is_active and mp.good_mark_flag and mp.good_turn_flag and lpad(mp.gtin::text,14,'0')=m.gtin)
 or (select count(*) from public.ozon_sku_mappings where sku::text=p_sku)<>1 or not exists(select 1 from public.ozon_sku_mappings where sku::text=p_sku and article=p_article) then raise exception 'Связь SKU/GTIN не подтверждена';end if;
 select id into strict pwh from public.warehouses where code='PRIMARY' and is_active;
 if not exists(select 1 from public.stock_transfers t join public.warehouses w on w.id=t.from_warehouse_id where t.id=m.transfer_id and t.status='posted' and t.to_warehouse_id=pwh and w.code='PRODUCTION' and w.is_active) or not exists(select 1 from public.production_batches b join public.production_orders o on o.id=b.production_order_id where b.id=m.batch_id and b.status='done' and b.quantity=m.quantity and b.completed_quantity=m.quantity and b.chz_codes_allocated=m.quantity and o.product_id=m.product_id) then raise exception 'Перемещение или пачка изменились';end if;
 select id into strict prodwh from public.warehouses where code='PRODUCTION' and is_active;
 select quantity into strict transfer_qty from public.stock_transfer_items where transfer_id=m.transfer_id and item_type='product' and product_id=m.product_id;
 if transfer_qty<>trunc(transfer_qty) or transfer_qty<(select coalesce(sum(quantity),0) from public.primary_marked_transfer_manifest where transfer_id=m.transfer_id and product_id=m.product_id) or (select count(*) from public.stock_movements where source_document_type='warehouse_transfer' and source_document_id=m.transfer_id and product_id=m.product_id and item_type='product')<>2
 or not exists(select 1 from public.stock_movements where source_document_type='warehouse_transfer' and source_document_id=m.transfer_id and product_id=m.product_id and item_type='product' and warehouse_id=pwh and movement_type='warehouse_transfer_in' and quantity=transfer_qty)
 or not exists(select 1 from public.stock_movements where source_document_type='warehouse_transfer' and source_document_id=m.transfer_id and product_id=m.product_id and item_type='product' and warehouse_id=prodwh and movement_type='warehouse_transfer_out' and quantity=-transfer_qty) then raise exception 'Движение пачки изменилось';end if;
 if jsonb_array_length(p_codes)<>m.quantity or (select count(distinct e.code_id) from jsonb_to_recordset(p_codes) e(code_id uuid,gis_status text))<>m.quantity then raise exception 'Состав проверенных КИЗ изменился';end if;
 select count(*) into joined from jsonb_to_recordset(p_codes) e(code_id uuid,gis_status text) join public.chz_marking_codes c on c.id=e.code_id and c.production_batch_id=m.batch_id and c.printed_at is not null and c.status in ('printed','applied') where e.gis_status in ('APPLIED','INTRODUCED');
 if joined<>m.quantity or (select count(*) from public.chz_marking_codes where production_batch_id=m.batch_id)<>m.quantity
 or exists(select 1 from public.chz_fbo_intro_batch_claims where batch_id=m.batch_id)
 or exists(select 1 from public.chz_intro_queue where batch_id=m.batch_id) then raise exception 'Пачка или КИЗ изменились';end if;
 select * into scope from public.primary_marked_fbs_scope where seller=p_seller and article=p_article;
 if not found then
   if p_remote_zero is distinct from true or exists(select 1 from public.shared_fbs_catalog where seller=p_seller and article=p_article and (not enabled or sku<>p_sku or product_id is distinct from m.product_id or kind<>'product' or item_id is not null or last_agreed_free is distinct from 0))
   or exists(select 1 from public.ozon_fbs_publish_attempts where seller_client_id=p_seller and article=p_article and state in ('sending','uncertain'))
   or exists(select 1 from public.shared_fbs_attempts where seller=p_seller and article=p_article and state in ('sending','uncertain'))
   or (p_article='bini-black-54' and exists(select 1 from public.chz_fbs_hat_pilot_offer where seller_client_id=p_seller)) then raise exception 'Нужна сверка прежнего канала или нулевого остатка';end if;
   insert into public.primary_marked_fbs_scope(seller,article,sku,product_id,warehouse_id) values(p_seller,p_article,p_sku,m.product_id,p_warehouse);
   insert into public.shared_fbs_catalog(seller,article,sku,kind,product_id,item_id,enabled,last_agreed_free) values(p_seller,p_article,p_sku,'product',m.product_id,null,true,0) on conflict(seller,article) do nothing;
 elsif not scope.enabled or scope.sku<>p_sku or scope.product_id<>m.product_id or scope.warehouse_id<>p_warehouse
 or not exists(select 1 from public.shared_fbs_catalog where seller=p_seller and article=p_article and sku=p_sku and product_id=m.product_id and enabled) then raise exception 'Прежний автоматический контур изменился';end if;
 insert into public.primary_marked_manifest_codes(manifest_id,code_id,gis_status) select m.id,e.code_id,e.gis_status from jsonb_to_recordset(p_codes) e(code_id uuid,gis_status text);
 update public.primary_marked_transfer_manifest set state='verified',verified_at=now(),reason=null where id=m.id;
 return m.id;
end $$;
create or replace function public.primary_marked_manifest_retry(p_manifest uuid,p_reason text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if p_reason !~ '^[a-z0-9_]{1,64}$' then raise exception 'Некорректный код проверки';end if;
 update public.primary_marked_transfer_manifest set state='review',reason=p_reason,attempts=attempts+1,next_check_at=now()+interval '30 minutes' where id=p_manifest and state in ('pending','review');
end $$;

-- Multiple verified physical transfers increase the cap. Any unverified inflow does not.
create or replace function public.primary_marked_fbs_cap(p_seller text,p_article text,p_primary uuid)
returns numeric language plpgsql stable set search_path=pg_catalog,public as $$
declare scope public.primary_marked_fbs_scope%rowtype; verified_qty numeric; first_transfer timestamptz; outgoing numeric; reserved numeric; held numeric;
begin
 select * into scope from public.primary_marked_fbs_scope where seller=p_seller and article=p_article;
 if not found or not scope.enabled or not exists(select 1 from public.primary_marked_fbs_control where seller=p_seller and enabled)
 or exists(select 1 from public.primary_marked_fbs_exclusions where seller=p_seller and article=p_article) then return null;end if;
 select coalesce(sum(m.quantity),0),min(t.created_at) into verified_qty,first_transfer from public.primary_marked_transfer_manifest m join public.stock_transfers t on t.id=m.transfer_id where m.product_id=scope.product_id and m.state='verified';
 if verified_qty<1 or first_transfer is null or (select count(*) from public.primary_marked_manifest_codes cc join public.primary_marked_transfer_manifest m on m.id=cc.manifest_id where m.product_id=scope.product_id and m.state='verified')<>verified_qty then return null;end if;
 select coalesce(sum(-m.quantity),0) into outgoing from public.stock_movements m where m.warehouse_id=p_primary and m.product_id=scope.product_id and m.item_type='product' and m.quantity<0 and m.created_at>=first_transfer;
 select coalesce(sum(r.quantity),0) into reserved from public.stock_reservations r where r.warehouse_id=p_primary and r.product_id=scope.product_id and r.item_type='product' and r.status='active';
 select count(*) into held from public.primary_marked_manifest_codes cc join public.primary_marked_transfer_manifest m on m.id=cc.manifest_id join public.chz_intro_fbs_admissions a on a.code_id=cc.code_id
 where m.product_id=scope.product_id and m.state='verified'
 and not exists(select 1 from public.ozon_order_mirror o where o.seller_client_id=p_seller and o.scheme='FBS' and o.posting_number=a.posting_number and o.status in ('awaiting_packaging','awaiting_deliver','delivering','delivered'))
 and not exists(select 1 from public.ozon_stock_posted_operations op where op.seller_client_id=p_seller and op.scheme='FBS' and op.posting_number=a.posting_number and op.action='debit');
 if outgoing<0 or reserved<0 or outgoing<>trunc(outgoing) or reserved<>trunc(reserved) then return null;end if;
 return greatest(0,verified_qty-outgoing-reserved-held);
end $$;

-- A previously introduced physically scanned code needs no new legal document, but gets an exact posting claim.
create or replace function public.primary_marked_admit_introduced(p_actor uuid,p_seller text,p_posting text,p_sku text,p_warehouse bigint,p_entry jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare c uuid; result jsonb;
begin
 c:=nullif(p_entry->>'code_id','')::uuid;
 if not exists(select 1 from public.primary_marked_manifest_codes cc join public.primary_marked_transfer_manifest m on m.id=cc.manifest_id join public.primary_marked_fbs_scope s on s.product_id=m.product_id
 where cc.code_id=c and m.state='verified' and s.seller=p_seller and s.sku=p_sku and s.warehouse_id=p_warehouse and s.enabled) then raise exception 'КИЗ не принадлежит подтверждённому остатку';end if;
 result:=public.chz_intro_fbs_admit(p_actor,p_seller,p_posting,p_sku,p_warehouse,p_entry);
 perform public.chz_intro_queue_already(array[c]);
 return result;
end $$;
create or replace function public.primary_marked_fbs_claim(p_code uuid,p_seller text,p_posting text,p_actor uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare a record;
begin
 perform public.chz_intro_queue_require_guard();
 if p_actor is null then raise exception 'Неизвестный оператор';end if;
 select ad.* into strict a from public.chz_intro_fbs_admissions ad join public.chz_intro_queue q on q.code_id=ad.code_id left join public.chz_intro_queue_documents d on d.id=q.document_id
 join public.primary_marked_manifest_codes cc on cc.code_id=ad.code_id join public.primary_marked_transfer_manifest m on m.id=cc.manifest_id join public.primary_marked_fbs_scope s on s.product_id=m.product_id and s.seller=ad.seller_client_id
 where ad.code_id=p_code and ad.seller_client_id=p_seller and ad.posting_number=p_posting and ad.sku=s.sku and ad.warehouse_id=s.warehouse_id and s.enabled and m.state='verified'
 and ((q.status='confirmed' and d.status='confirmed' and d.code_count=1) or q.status='already_introduced');
 insert into public.primary_marked_fbs_binding(code_id,seller,posting_number,sku,warehouse_id,claimed_by) values(p_code,p_seller,p_posting,a.sku,a.warehouse_id,p_actor);
end $$;
create or replace function public.primary_marked_fbs_finish(p_code uuid,p_next text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if p_next not in ('bound','uncertain') then raise exception 'Некорректное состояние';end if;
 update public.primary_marked_fbs_binding set status=p_next,confirmed_at=case when p_next='bound' then now() end where code_id=p_code and status='binding';
 if not found then raise exception 'Состояние изменилось';end if;
end $$;
-- Existing admission entry point must also respect the verified stock membership.
create or replace function public.primary_marked_fbs_admission_guard() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare s public.primary_marked_fbs_scope%rowtype;
begin
 select * into s from public.primary_marked_fbs_scope where seller=new.seller_client_id and sku=new.sku;
 if not found then return new;end if;
 if not s.enabled or new.warehouse_id<>s.warehouse_id or not exists(select 1 from public.primary_marked_manifest_codes cc join public.primary_marked_transfer_manifest m on m.id=cc.manifest_id where cc.code_id=new.code_id and m.product_id=s.product_id and m.state='verified') then raise exception 'КИЗ не принадлежит подтверждённому остатку';end if;
 return new;
end $$;
create trigger primary_marked_fbs_admission_guard before insert on public.chz_intro_fbs_admissions for each row execute function public.primary_marked_fbs_admission_guard();
revoke all on function public.primary_marked_fbs_admission_guard() from public,anon,authenticated,service_role;
-- Prevent the same physical verified FBS code from silently entering a new FBO document.
create or replace function public.primary_marked_fbs_fbo_guard() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare exact_codes text[];
begin
 if not exists(select 1 from public.primary_marked_transfer_manifest m join public.primary_marked_fbs_scope s on s.product_id=m.product_id where m.batch_id=new.batch_id and m.state='verified' and s.enabled) then return new;end if;
 perform public.chz_intro_lock_batch(new.batch_id);
 exact_codes:=public.chz_intro_fbo_document_codes(new.document_id);
 if exists(select 1 from public.primary_marked_transfer_manifest m join public.primary_marked_manifest_codes cc on cc.manifest_id=m.id join public.chz_marking_codes c on c.id=cc.code_id join public.primary_marked_fbs_scope s on s.product_id=m.product_id
 where m.batch_id=new.batch_id and m.state='verified' and s.enabled and split_part(case when left(c.code,3)=']d2' then substring(c.code from 4) else c.code end,chr(29),1)=any(exact_codes)) then raise exception 'КИЗ входит в подтверждённый остаток FBS';end if;
 return new;
end $$;
create trigger primary_marked_fbs_fbo_guard before insert on public.chz_fbo_intro_batch_claims for each row execute function public.primary_marked_fbs_fbo_guard();
revoke all on function public.primary_marked_fbs_fbo_guard() from public,anon,authenticated,service_role;
revoke all on function public.primary_marked_manifest_attach(uuid,uuid,uuid,text),public.create_stock_transfer_with_mark_manifest(uuid,uuid,date,text,jsonb,uuid,jsonb),public.primary_marked_manifest_verify(uuid,text,text,text,bigint,jsonb,boolean),public.primary_marked_manifest_retry(uuid,text),public.primary_marked_fbs_cap(text,text,uuid),public.primary_marked_admit_introduced(uuid,text,text,text,bigint,jsonb),public.primary_marked_fbs_claim(uuid,text,text,uuid),public.primary_marked_fbs_finish(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.primary_marked_manifest_attach(uuid,uuid,uuid,text),public.create_stock_transfer_with_mark_manifest(uuid,uuid,date,text,jsonb,uuid,jsonb),public.primary_marked_manifest_verify(uuid,text,text,text,bigint,jsonb,boolean),public.primary_marked_manifest_retry(uuid,text),public.primary_marked_fbs_cap(text,text,uuid),public.primary_marked_admit_introduced(uuid,text,text,text,bigint,jsonb),public.primary_marked_fbs_claim(uuid,text,text,uuid),public.primary_marked_fbs_finish(uuid,text) to service_role;

-- Exact live shared publisher definitions, only scoped marked proof cap inserted.
CREATE OR REPLACE FUNCTION public.shared_fbs_preview(p_seller text, p_remote jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare c record; r record; w uuid; v_free numeric; v_reserved numeric; v_ceiling numeric; v_controlled boolean; v_waiting boolean; v_id uuid; out jsonb:='[]';
begin
 perform pg_advisory_xact_lock(hashtext('ozon_fbs_publish'),hashtext(p_seller));
 if p_remote->>'complete' is distinct from 'true' or p_remote->'warehouse'->>'id' is distinct from '1020005000144499' or p_remote->'warehouse'->>'isRfbs' is distinct from 'false' then raise exception 'warehouse_evidence_invalid'; end if;
 if not coalesce((p_remote->>'fetchedAt')::timestamptz between now()-interval '30 seconds' and now()+interval '5 seconds',false) or jsonb_typeof(p_remote->'stocks') is distinct from 'array' then raise exception 'warehouse_evidence_stale'; end if;
 if not exists(select 1 from public.ozon_order_sync_state where seller_client_id=p_seller and scheme='FBS' and status='completed' and refreshed_at between now()-interval '180 seconds' and now()) then raise exception 'orders_not_fresh'; end if;
 if not exists(select 1 from public.shared_fbs_mode where seller=p_seller and mode='shared' and enabled) then raise exception 'shared_mode_disabled';end if;
 select id into strict w from public.warehouses where code='PRIMARY' and is_active;
 for c in select * from public.shared_fbs_catalog where seller=p_seller and enabled order by article loop
  if exists(select 1 from public.shared_fbs_attempts where seller=p_seller and article=c.article and state in ('sending','uncertain')) then continue; end if;
  if exists(select 1 from public.ozon_fbs_explicit_stock x where x.seller=p_seller and x.article=c.article and x.id=(select y.id from public.ozon_fbs_explicit_stock y where y.seller=p_seller and y.article=c.article order by y.created_at desc limit 1) and (x.target=0 or x.state<>'verified')) then continue;end if;
  if (select count(*) from jsonb_array_elements(p_remote->'stocks') x where lower(trim(x->>'article'))=lower(trim(c.article)))<>1 then continue;end if;
  select x->>'sku' sku,(x->>'free')::numeric free,(x->>'reserved')::numeric reserved,(x->>'present')::numeric present into r from jsonb_array_elements(p_remote->'stocks') x where x->>'article'=c.article;
  if not found or r.sku is distinct from c.sku or r.reserved<>0 or r.present<>r.free or r.free<0 or r.free<>trunc(r.free) then continue;end if;
  if (select count(*) from public.ozon_sku_mappings where sku::text=c.sku)<>1 or not exists(select 1 from public.ozon_sku_mappings where sku::text=c.sku and article=c.article) then continue;end if;
  select coalesce(sum(quantity_available),0),coalesce(sum(quantity_reserved),0) into v_free,v_reserved from public.stock_available_by_warehouse where warehouse_id=w and item_type=c.kind and product_id is not distinct from c.product_id and item_id is not distinct from c.item_id;
  if v_free<0 or v_reserved<0 or v_free<>trunc(v_free) or v_reserved<>trunc(v_reserved) then continue; end if;
  select exists(select 1 from public.primary_marked_fbs_scope s where s.seller=p_seller and s.article=c.article) into v_controlled;
  select exists(select 1 from public.primary_marked_transfer_manifest m where m.product_id=c.product_id and m.state in ('pending','review')) into v_waiting;
  if v_controlled then
    v_ceiling:=public.primary_marked_fbs_cap(p_seller,c.article,w);
    if v_ceiling is null then continue;end if;
    v_free:=least(v_free,v_ceiling);
  elsif v_waiting and exists(select 1 from public.primary_marked_fbs_control where seller=p_seller and enabled) then
    -- Existing marked SKU, newly transferred pack awaiting attribution: do not expand its old listing.
    v_free:=least(v_free,coalesce(c.last_agreed_free,0));
  end if;
  if v_free=r.free then update public.shared_fbs_catalog set last_agreed_free=r.free where seller=p_seller and article=c.article;continue;end if;
  -- A changed remote quantity must first reconcile with imported Ozon orders.
  if c.last_agreed_free is distinct from r.free then
    if (v_controlled or v_waiting and exists(select 1 from public.primary_marked_fbs_control where seller=p_seller and enabled)) and v_free<r.free then update public.shared_fbs_catalog set last_agreed_free=r.free where seller=p_seller and article=c.article;
    else continue;end if;
  end if;
  insert into public.shared_fbs_plans(seller,article,sku,warehouse,previous,target,reserved) values(p_seller,c.article,c.sku,'1020005000144499',r.free,v_free,v_reserved) returning id into v_id;
  out:=out||jsonb_build_array(jsonb_build_object('id',v_id,'article',c.article,'sku',c.sku,'previous',r.free,'target',v_free));
 end loop;
 return jsonb_build_object('changes',out);
end $function$;
CREATE OR REPLACE FUNCTION public.shared_fbs_claim(p_seller text, p_id uuid, p_fresh jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare p public.shared_fbs_plans%rowtype; c public.shared_fbs_catalog%rowtype; w uuid; f numeric; r numeric; v_ceiling numeric; a uuid;
begin
 perform pg_advisory_xact_lock(hashtext('ozon_fbs_publish'),hashtext(p_seller));
 select * into strict p from public.shared_fbs_plans where id=p_id and seller=p_seller;
 select * into strict c from public.shared_fbs_catalog where seller=p_seller and article=p.article;
 if not c.enabled or c.sku<>p.sku or c.last_agreed_free is distinct from p.previous or p.created_at<now()-interval '60 seconds' then return '{"status":"blocked","reason":"plan_stale"}';end if;
 if exists(select 1 from public.shared_fbs_attempts where seller=p_seller and (state in ('sending','uncertain') or started_at>now()-interval '10 seconds')) then return '{"status":"blocked","reason":"publisher_busy"}';end if;
 if exists(select 1 from public.ozon_fbs_explicit_stock x where x.seller=p_seller and x.article=c.article and x.id=(select y.id from public.ozon_fbs_explicit_stock y where y.seller=p_seller and y.article=c.article order by y.created_at desc limit 1) and (x.target=0 or x.state<>'verified')) then return '{"status":"blocked","reason":"paused"}';end if;
 if p_fresh->>'article' is distinct from p.article or p_fresh->>'sku' is distinct from p.sku or p_fresh->>'warehouseId' is distinct from p.warehouse or (p_fresh->>'free')::numeric is distinct from p.previous or (p_fresh->>'reserved')::numeric is distinct from 0 or (p_fresh->>'present')::numeric is distinct from p.previous or not coalesce((p_fresh->>'fetchedAt')::timestamptz between now()-interval '30 seconds' and now()+interval '5 seconds',false) then return '{"status":"blocked","reason":"remote_changed"}';end if;
 if not exists(select 1 from public.ozon_order_sync_state where seller_client_id=p_seller and scheme='FBS' and status='completed' and refreshed_at between now()-interval '180 seconds' and now()) then return '{"status":"blocked","reason":"orders_not_fresh"}';end if;
 if (select count(*) from public.ozon_sku_mappings where sku::text=c.sku)<>1 or not exists(select 1 from public.ozon_sku_mappings where sku::text=c.sku and article=c.article) then return '{"status":"blocked","reason":"mapping_changed"}';end if;
 lock table public.stock_movements,public.stock_reservations in share mode;
 if not exists(select 1 from public.shared_fbs_mode where seller=p_seller and mode='shared' and enabled) then raise exception 'shared_mode_disabled';end if;
 select id into strict w from public.warehouses where code='PRIMARY' and is_active;
 select coalesce(sum(quantity_available),0),coalesce(sum(quantity_reserved),0) into f,r from public.stock_available_by_warehouse where warehouse_id=w and item_type=c.kind and product_id is not distinct from c.product_id and item_id is not distinct from c.item_id;

 if exists(select 1 from public.primary_marked_fbs_scope s where s.seller=p_seller and s.article=c.article) then
   v_ceiling:=public.primary_marked_fbs_cap(p_seller,c.article,w);
   if v_ceiling is null then return '{"status":"blocked","reason":"verified_marked_stock_unconfirmed"}';end if;
   f:=least(f,v_ceiling);
 elsif exists(select 1 from public.primary_marked_fbs_control where seller=p_seller and enabled) and exists(select 1 from public.primary_marked_transfer_manifest m where m.product_id=c.product_id and m.state in ('pending','review')) then
   f:=least(f,coalesce(c.last_agreed_free,0));
 end if;
 if f is distinct from p.target or r is distinct from p.reserved then return '{"status":"blocked","reason":"local_changed"}';end if;
 insert into public.shared_fbs_attempts(plan_id,seller,article,state) values(p.id,p_seller,p.article,'sending') returning id into a;
 return jsonb_build_object('id',a,'article',p.article,'sku',p.sku,'warehouseId',p.warehouse,'target',p.target);
end $function$;
