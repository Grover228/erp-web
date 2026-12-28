-- Service-only reconciliation: an earlier accepted stock send may be confirmed by fresh exact readback, never sent again.
create function public.shared_fbs_reconcile_delayed_readback(p_seller text,p_id uuid,p_fresh jsonb)
returns boolean language plpgsql set search_path=pg_catalog,public as $$
declare a public.shared_fbs_attempts%rowtype; p public.shared_fbs_plans%rowtype; c public.shared_fbs_catalog%rowtype; w uuid; f numeric; r numeric; ceiling numeric;
begin
 perform pg_advisory_xact_lock(hashtext('ozon_fbs_publish'),hashtext(p_seller));
 select * into a from public.shared_fbs_attempts where id=p_id and seller=p_seller and state='uncertain' and detail='readback_mismatch' for update;
 if not found then return false;end if;
 select * into p from public.shared_fbs_plans where id=a.plan_id and seller=p_seller and article=a.article;
 if not found or p.target<0 or p.warehouse<>'1020005000144499' then return false;end if;
 select * into c from public.shared_fbs_catalog where seller=p_seller and article=p.article and sku=p.sku and enabled for update;
 if not found or c.last_agreed_free is distinct from p.previous then return false;end if;
 if not exists(select 1 from public.shared_fbs_mode where seller=p_seller and mode='shared' and enabled)
 or not exists(select 1 from public.ozon_order_sync_state where seller_client_id=p_seller and scheme='FBS' and status='completed' and refreshed_at between now()-interval '180 seconds' and now())
 or exists(select 1 from public.shared_fbs_attempts where seller=p_seller and id<>a.id and state='sending')
 or (select count(*) from public.ozon_sku_mappings where sku::text=c.sku)<>1
 or not exists(select 1 from public.ozon_sku_mappings where sku::text=c.sku and article=c.article) then return false;end if;
 if p_fresh->>'source' is distinct from 'delayed_confirmed_three_reads'
 or p_fresh->>'article' is distinct from p.article or p_fresh->>'sku' is distinct from p.sku or p_fresh->>'warehouseId' is distinct from p.warehouse
 or p_fresh->>'present' is distinct from p.target::text or p_fresh->>'free' is distinct from p.target::text or p_fresh->>'reserved' is distinct from '0'
 or not coalesce((p_fresh->>'warehouseFetchedAt')::timestamptz between now()-interval '30 seconds' and now()+interval '5 seconds',false)
 or not coalesce((p_fresh->>'aggregateFetchedAt')::timestamptz between now()-interval '30 seconds' and now()+interval '5 seconds',false)
 or not coalesce((p_fresh->>'targetedFetchedAt')::timestamptz between now()-interval '30 seconds' and now()+interval '5 seconds',false)
 or (select count(*) from public.ozon_products where offer_id=p.article and ozon_product_id::text=p_fresh->>'productId')<>1 then return false;end if;
 -- Do not relabel an accepted send if a newer actual order made its original target obsolete.
 if exists(select 1 from public.ozon_order_mirror o cross join lateral jsonb_array_elements(o.products) x where o.seller_client_id=p_seller and scheme='FBS' and o.order_at>=a.started_at and (x->>'sku'=p.sku or x->>'offer_id'=p.article)) then return false;end if;
 lock table public.stock_movements,public.stock_reservations in share mode;
 select id into strict w from public.warehouses where code='PRIMARY' and is_active;
 select coalesce(sum(quantity_available),0),coalesce(sum(quantity_reserved),0) into f,r from public.stock_available_by_warehouse where warehouse_id=w and item_type=c.kind and product_id is not distinct from c.product_id and item_id is not distinct from c.item_id;
 if exists(select 1 from public.primary_marked_fbs_scope s where s.seller=p_seller and s.article=c.article) then
  ceiling:=public.primary_marked_fbs_cap(p_seller,c.article,w);if ceiling is null then return false;end if;f:=least(f,ceiling);
 end if;
 if f is distinct from p.target or r is distinct from p.reserved then return false;end if;
 update public.shared_fbs_attempts set state='verified',detail='delayed_readback_matches',finished_at=now() where id=a.id and state='uncertain';
 if not found then return false;end if;
 update public.shared_fbs_catalog set last_agreed_free=p.target where seller=p_seller and article=p.article;
 return true;
end $$;
revoke all on function public.shared_fbs_reconcile_delayed_readback(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.shared_fbs_reconcile_delayed_readback(text,uuid,jsonb) to service_role;
