
-- Fill zero/missing cost only from explicit management costs, completed production,
-- or dated posted receipts. Never overwrite known COGS or touch stock, banks or Ozon.
create table if not exists public.ozon_finance_cogs_evidence (
 operation_id text primary key, seller text not null, sale_day date not null,
 article text not null, sku text not null, quantity numeric not null check(quantity>0),
 cost numeric not null check(cost<>0), unit_cost numeric not null check(unit_cost>0),
 method text not null, reference text, created_at timestamptz not null default now()
);
alter table public.ozon_finance_cogs_evidence enable row level security;
revoke all on public.ozon_finance_cogs_evidence from public,anon,authenticated;
grant select,insert on public.ozon_finance_cogs_evidence to service_role;

create or replace function public.ozon_finance_cogs_candidate(p_seller text,p_day date,p_raw jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare x jsonb; g jsonb; v_article text; v_sku text; qty numeric; gross numeric;
 p_id uuid; i_id uuid; kind text; rate numeric; method text; ref text;
 n integer; orig record; prior_returns numeric;
begin
 if p_raw->>'accrued_category' is distinct from 'POSTING'
    or jsonb_typeof(p_raw#>'{posting,products}') is distinct from 'array' then return null; end if;
 if jsonb_array_length(p_raw#>'{posting,products}')<>1 then return null; end if;
 x:=p_raw#>'{posting,products,0}';
 v_sku:=x->>'sku';
 if nullif(v_sku,'') is null or coalesce(x->>'quantity','')!~'^[1-9][0-9]{0,8}$' then return null; end if;
 qty:=(x->>'quantity')::numeric;
 g:=coalesce(nullif(x#>'{commission,sale_amount}','null'),nullif(x#>'{commission,seller_price}','null'));
 if g->>'currency' is distinct from 'RUB' or coalesce(g->>'amount','')!~'^-?[0-9]+([.][0-9]+)?$' then return null; end if;
 gross:=(g->>'amount')::numeric;
 if gross=0 or nullif(p_raw->>'unit_number','') is null then return null; end if;
 select count(distinct lower(m.article)),min(lower(m.article)) into n,v_article from public.ozon_sku_mappings m where m.sku=v_sku;
 if n<>1 or v_article is null then return null; end if;
 -- Return uses the original positively costed posting, not today's rates.
 if gross<0 then
  select count(*) n,min(o.cost_of_goods) cost,min((o.raw_data#>>'{posting,products,0,quantity}')::numeric) qty,min(o.operation_id) aid
   into orig from public.ozon_operations o
   where o.posting_number=p_raw->>'unit_number' and o.accruals_for_sale>0
     and o.cost_of_goods>0 and o.operation_date<(p_day+1)::timestamp at time zone 'UTC'
     and case when jsonb_typeof(o.raw_data#>'{posting,products}')='array' then jsonb_array_length(o.raw_data#>'{posting,products}')=1 else false end
     and o.raw_data#>>'{posting,products,0,sku}'=v_sku
     and coalesce(o.raw_data#>>'{posting,products,0,quantity}','')~'^[1-9][0-9]{0,8}$';
  if orig.n<>1 or orig.qty<qty then return null; end if;
  select coalesce(sum((o.raw_data#>>'{posting,products,0,quantity}')::numeric),0) into prior_returns
   from public.ozon_operations o where o.posting_number=p_raw->>'unit_number' and o.accruals_for_sale<0 and o.cost_of_goods<0
   and o.raw_data#>>'{posting,products,0,sku}'=v_sku and coalesce(o.raw_data#>>'{posting,products,0,quantity}','')~'^[1-9][0-9]{0,8}$';
  if prior_returns+qty>orig.qty then return null; end if;
  rate:=orig.cost/orig.qty; method:='original_sale'; ref:=orig.aid;
 else
  select count(*),min(o.unit_cost) into n,rate from public.ozon_cost_overrides o where lower(o.article)=v_article and o.unit_cost>0;
  if n>1 then return null; end if;
  if n=1 then method:='owner_confirmed_override'; ref:=v_article;
  else
   select count(*),(array_agg(p.id))[1] into n,p_id from public.products p where lower(p.article)=v_article;
   if n>1 then return null; end if;
   if n=1 then
    select sum(p.planned_total_cost)/nullif(sum(p.quantity),0) into rate from public.production_orders p
     where p.product_id=p_id and p.status='done' and p.quantity>0 and p.planned_total_cost>0
      and p.finished_goods_received_at < p_day::timestamp at time zone 'Europe/Moscow';
    method:='completed_production_weighted'; ref:=p_id::text;
   else
    select count(*),(array_agg(i.id))[1],min(i.item_type) into n,i_id,kind from public.items i where lower(i.article)=v_article;
    if n<>1 or kind is distinct from 'resale_product' then return null; end if;
    -- Owner approved latest documented landed acquisition cost for untraced units.
    -- Date cutoff prevents using future purchase prices for earlier sales.
    with receipts as (
     select h.receipt_date,h.receipt_number,coalesce(r.landed_unit_cost,
       case when coalesce(r.allocated_delivery_cost,0)=0 and coalesce(h.delivery_cost,0)=0 then r.price end) cost
     from public.supplier_receipt_items r join public.supplier_receipts h on h.id=r.supplier_receipt_id
     where r.item_id=i_id and r.quantity>0 and h.status='posted' and h.receipt_date<p_day
    ), latest as (select * from receipts where receipt_date=(select max(receipt_date) from receipts))
    select case when count(*)=count(cost) and count(distinct cost)=1 then min(cost) end,
          string_agg(distinct receipt_number,',') into rate,ref from latest;
    method:='latest_posted_landed_management';
   end if;
  end if;
 end if;
 if coalesce(rate,0)<=0 then return null; end if;
 return jsonb_build_object('article',v_article,'sku',v_sku,'qty',qty,'unit_cost',round(rate,6),
    'cost',round(sign(gross)*qty*rate,2),'method',method,'reference',ref);
end; $$;
revoke all on function public.ozon_finance_cogs_candidate(text,date,jsonb) from public,anon,authenticated;
grant execute on function public.ozon_finance_cogs_candidate(text,date,jsonb) to service_role;

create or replace function public.ozon_finance_fill_costs(p_seller text,p_from date,p_to date)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r record; e jsonb; n integer:=0; skipped integer:=0;
begin
 if p_seller is null or p_from is null or p_to is null or p_to<p_from or p_to>p_from+13 or p_to>=(now() at time zone 'Europe/Moscow')::date then
  raise exception 'Нужен завершённый период не длиннее 14 дней.';
 end if;
 if exists(select 1 from public.ozon_finance_control_days where day between p_from and p_to and seller_client_id<>p_seller) then
  raise exception 'Журнал рассчитан на один кабинет Ozon.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('ozon-finance-ledger-autofill:'||p_seller,0));
 for r in select c.* from public.ozon_finance_ledger_candidates(p_seller,p_from,p_to) c
   join public.ozon_operations o on o.operation_id=c.operation_id and o.posting_number=c.posting_number
      and o.accruals_for_sale=c.accruals_for_sale and o.amount=c.amount and o.raw_data=c.raw_data
   where coalesce(o.cost_of_goods,0)=0 and c.accruals_for_sale<>0 and c.matched
   order by (c.accruals_for_sale<0),c.day,c.operation_id
 loop
  e:=public.ozon_finance_cogs_candidate(p_seller,r.day,r.raw_data);
  if e is null or coalesce((e->>'cost')::numeric,0)=0 then skipped:=skipped+1; continue; end if;
  -- Existing evidence is immutable; do not silently replace a cost on retry.
  if exists(select 1 from public.ozon_finance_cogs_evidence v where v.operation_id=r.operation_id) then
    skipped:=skipped+1; continue;
  end if;
  update public.ozon_operations o set cost_of_goods=(e->>'cost')::numeric,updated_at=now()
   where o.operation_id=r.operation_id and coalesce(o.cost_of_goods,0)=0
    and o.posting_number=r.posting_number and o.accruals_for_sale=r.accruals_for_sale and o.amount=r.amount and o.raw_data=r.raw_data;
  if found then
   insert into public.ozon_finance_cogs_evidence(operation_id,seller,sale_day,article,sku,quantity,cost,unit_cost,method,reference)
    values(r.operation_id,p_seller,r.day,e->>'article',e->>'sku',(e->>'qty')::numeric,(e->>'cost')::numeric,
      (e->>'unit_cost')::numeric,e->>'method',e->>'reference');
   n:=n+1;
  end if;
 end loop;
 return jsonb_build_object('costs_filled',n,'costs_need_review',skipped);
end; $$;
revoke all on function public.ozon_finance_fill_costs(text,date,date) from public,anon,authenticated;
grant execute on function public.ozon_finance_fill_costs(text,date,date) to service_role;

CREATE OR REPLACE FUNCTION public.ozon_finance_ledger_autofill(p_seller text, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE n integer; days_seen integer; costs jsonb; msk_today date := (now() AT TIME ZONE 'Europe/Moscow')::date;
BEGIN
 IF p_seller IS NULL OR p_from IS NULL OR p_to IS NULL
    OR p_to < p_from OR p_to > p_from+13 OR p_to >= msk_today THEN
  RAISE EXCEPTION 'Нужен завершённый период не длиннее 14 дней.';
 END IF;
 -- Legacy journal identities are global; do not silently mix seller feeds.
 IF EXISTS (SELECT 1 FROM public.ozon_finance_control_days
            WHERE day BETWEEN p_from AND p_to AND seller_client_id<>p_seller) THEN
  RAISE EXCEPTION 'Журнал операций рассчитан на один кабинет Ozon.';
 END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('ozon-finance-ledger-autofill:'||p_seller,0)) THEN
  RETURN jsonb_build_object('status','in_progress');
 END IF;
 SELECT count(*) INTO days_seen FROM public.ozon_finance_control_days
   WHERE seller_client_id=p_seller AND day BETWEEN p_from AND p_to;
 INSERT INTO public.ozon_operations(operation_id,operation_date,operation_type,operation_type_name,
       posting_number,amount,accruals_for_sale,sale_commission,services_total,matched,raw_data)
 SELECT c.operation_id,(c.day::timestamp + interval '12 hours') AT TIME ZONE 'UTC',c.operation_type,
   coalesce(prev.operation_type_name, CASE WHEN c.operation_type IS NOT NULL
        THEN 'Начисление Ozon #'||c.operation_type ELSE 'Начисление Ozon' END),
   c.posting_number,c.amount,c.accruals_for_sale,c.sale_commission,c.services_total,c.matched,c.raw_data
 FROM public.ozon_finance_ledger_candidates(p_seller,p_from,p_to) c
 LEFT JOIN LATERAL (SELECT o.operation_type_name FROM public.ozon_operations o
    WHERE o.operation_type=c.operation_type AND o.operation_type_name IS NOT NULL
    ORDER BY o.operation_date DESC LIMIT 1) prev ON true
 WHERE NOT EXISTS (SELECT 1 FROM public.ozon_operations existing WHERE existing.operation_id=c.operation_id)
 ON CONFLICT (operation_id) DO NOTHING;
 GET DIAGNOSTICS n = ROW_COUNT;
 costs := public.ozon_finance_fill_costs(p_seller,p_from,p_to);
 RETURN jsonb_build_object('status','completed','days_available',days_seen,
        'days_pending',p_to-p_from+1-days_seen,'operations_added',n)||costs;
END;
$function$
;
