-- Candidate only. Records exact source posting for a physically confirmed FBS mono unit.
-- No trigger activation, no existing records backfilled, no Ozon or GIS MT mutation.
create table public.chz_intro_fbs_admissions(
 code_id uuid primary key references public.chz_intro_queue(code_id),
 seller_client_id text not null check(seller_client_id ~ '^[1-9][0-9]{0,19}$'),
 posting_number text not null check(posting_number ~ '^[0-9]+-[0-9]+-[0-9]+$' and length(posting_number)<=80),
 sku text not null check(sku ~ '^[1-9][0-9]{0,19}$'),
 warehouse_id bigint not null check(warehouse_id>0),
 admitted_by uuid not null,
 admitted_at timestamptz not null default now(),
 unique(seller_client_id,posting_number)
);
alter table public.chz_intro_fbs_admissions enable row level security;
revoke all on public.chz_intro_fbs_admissions from public,anon,authenticated;
grant select on public.chz_intro_fbs_admissions to service_role;

create or replace function public.chz_intro_fbs_admission_ready() returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select public.chz_intro_queue_guard_ready() and
   to_regclass('public.chz_intro_fbs_admissions') is not null and
   to_regprocedure('public.chz_intro_fbs_admit(uuid,text,text,text,bigint,jsonb)') is not null;
$$;

create or replace function public.chz_intro_fbs_admit(p_actor uuid,p_seller text,p_posting text,p_sku text,p_warehouse bigint,p_entry jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare e record; old_record record; result jsonb; q_status text;
begin
 perform public.chz_intro_queue_require_guard();
 if p_actor is null or p_seller is null or p_seller !~ '^[1-9][0-9]{0,19}$'
 or p_posting is null or p_posting !~ '^[0-9]+-[0-9]+-[0-9]+$' or length(p_posting)>80
 or p_sku is null or p_sku !~ '^[1-9][0-9]{0,19}$' or p_warehouse is null or p_warehouse<=0
 or jsonb_typeof(p_entry) is distinct from 'object' then raise exception 'Некорректное отправление FBS'; end if;
 select * into e from jsonb_to_record(p_entry) as x(code_id uuid,cis text,batch_id uuid,article text,gtin text,source text);
 if e.code_id is null or e.batch_id is null or e.source is distinct from 'fbs_scan' then raise exception 'Некорректный КИЗ FBS';end if;
 -- Same transaction is serialized with FBO, other FBS admissions and queue mutations.
 perform public.chz_intro_lock_batch(e.batch_id);
 if (select count(*) from public.ozon_sku_mappings where sku::text=p_sku)<>1
 or not exists(select 1 from public.ozon_sku_mappings where sku::text=p_sku and article=e.article)
 or (select count(*) from public.chz_marking_codes c
     join public.production_batches b on b.id=c.production_batch_id
     join public.production_orders o on o.id=b.production_order_id
     join public.products p on p.id=o.product_id
     join public.chz_product_mappings m on m.product_id=p.id
     where c.id=e.code_id and b.id=e.batch_id and b.status='done'
       and b.completed_quantity>0 and b.current_operation_order=(select max(op.sort_order) from public.production_order_operations op where op.production_order_id=o.id)
       and c.printed_at is not null and c.status in ('printed','applied')
       and p.article=e.article and lpad(m.gtin::text,14,'0')=e.gtin and lpad(b.chz_gtin::text,14,'0')=e.gtin)<>1
 then raise exception 'ERP не подтвердила связь КИЗ, SKU, GTIN и готовой пачки';end if;
 -- Existing durable source must match exactly. No reassignment; ambiguous previous result can be safely retried.
 select * into old_record from public.chz_intro_fbs_admissions where code_id=e.code_id;
 if found and (old_record.seller_client_id<>p_seller or old_record.posting_number<>p_posting or old_record.sku<>p_sku or old_record.warehouse_id<>p_warehouse) then raise exception 'КИЗ уже относится к другому отправлению FBS';end if;
 if exists(select 1 from public.chz_intro_fbs_admissions a where a.seller_client_id=p_seller and a.posting_number=p_posting and a.code_id<>e.code_id) then raise exception 'Для этого отправления уже подтверждён другой КИЗ';end if;
 -- The existing central queue enforces exact CIS, code_id and active FBO document conflict.
 result:=public.chz_intro_queue_enqueue(p_actor,jsonb_build_array(p_entry));
 select status into q_status from public.chz_intro_queue where code_id=e.code_id and cis=e.cis and batch_id=e.batch_id and article=e.article and gtin=e.gtin;
 if q_status is null or q_status not in ('queued','prepared','submitting','submitted') then raise exception 'Статус очереди требует сверки';end if;
 insert into public.chz_intro_fbs_admissions(code_id,seller_client_id,posting_number,sku,warehouse_id,admitted_by)
 values(e.code_id,p_seller,p_posting,p_sku,p_warehouse,p_actor)
 on conflict(code_id) do nothing;
 return result;
end $$;
revoke all on function public.chz_intro_fbs_admit(uuid,text,text,text,bigint,jsonb),public.chz_intro_fbs_admission_ready() from public,anon,authenticated;
grant execute on function public.chz_intro_fbs_admit(uuid,text,text,text,bigint,jsonb),public.chz_intro_fbs_admission_ready() to service_role;
