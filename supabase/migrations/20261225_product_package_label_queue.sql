-- Candidate only: deploy new queue allow-list BEFORE adding a new type.
-- No automatic backfill, no prints on migration.
begin;
alter table public.print_jobs drop constraint print_jobs_job_type_check;
alter table public.print_jobs add constraint print_jobs_job_type_check
  check (job_type in ('qr','test','chz_labels','product_labels'));
create unique index print_jobs_one_product_label_batch
  on public.print_jobs ((payload->>'batchId')) where job_type = 'product_labels';
-- Ordinary authenticated clients can still insert QR/CHZ as before; package labels must use validated RPC.
create policy product_labels_rpc_only on public.print_jobs as restrictive for insert to authenticated
  with check (job_type <> 'product_labels');

create table public.product_label_profiles (
  product_id uuid primary key references public.products(id),
  label_consumable_id uuid not null references public.consumables(id),
  enabled boolean not null default false,
  title text not null,
  subtitle text not null,
  extra_detail text not null,
  usage text not null,
  manufacturer text not null,
  address text not null,
  -- An enabled profile is explicit approval of non-marked status and this layout.
  layout_version integer not null default 1 check (layout_version=1),
  check(length(title) between 1 and 36),
  check(length(subtitle) between 1 and 36),
  check(length(manufacturer) between 1 and 54),
  check(length(address) between 1 and 54)
);
alter table public.product_label_profiles enable row level security;
create policy product_label_profiles_admin on public.product_label_profiles
  for all to authenticated using ((select public.erp_is_admin())) with check ((select public.erp_is_admin()));
grant select,insert,update,delete on public.product_label_profiles to authenticated;
-- Reviewed drafts: not activated until manufacturer details & printer protocol are confirmed.
insert into public.product_label_profiles
(product_id,label_consumable_id,enabled,title,subtitle,extra_detail,usage,manufacturer,address)
select p.id,c.id,false,'САЛФЕТКИ МАРЛЕВЫЕ',
case lower(p.article) when 'sal-001' then 'для кухни и уборки  •  3 шт.' else 'для кухни и уборки  •  5 шт.' end,
'4 слоя','Не для медицинского применения','Изготовитель: ИП Плодухин Алексей Алексеевич',
'Россия, 430003, г. Саранск, ул. Рабочая, 111'
from public.products p cross join public.consumables c
where lower(p.article) in ('sal-001','sal-005') and c.id='9538f17d-f2fd-48e2-81cb-a5fbba027cb0';

create function public.enqueue_batch_product_labels(p_batch_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_batch public.production_batches%rowtype;
  v_order public.production_orders%rowtype;
  v_product public.products%rowtype;
  v_profile public.product_label_profiles%rowtype;
  v_job public.print_jobs%rowtype;
  v_count integer;
  v_norm numeric;
  v_details text;
  v_barcode text;
  v_checksum integer:=0;
  v_lines text[];
  v_line text;
  i integer;
begin
  if auth.uid() is null or not coalesce(public.erp_production_staff_manager(),false) then
    raise exception 'Not authorized' using errcode='42501';
  end if;
  -- Serialization of concurrent calls per batch, plus partial unique index.
  select * into v_batch from public.production_batches where id=p_batch_id for update;
  if not found then raise exception 'Batch not found'; end if;
  select * into v_order from public.production_orders where id=v_batch.production_order_id;
  select * into v_product from public.products where id=v_order.product_id;
  if v_product.id is null then raise exception 'Product not found'; end if;
  -- Never infer non-marked from absent code allocation. Explicit approved profile required,
  -- and any mapping, GTIN or actual marking code takes precedence and blocks this path.
  if nullif(btrim(v_product.gtin),'') is not null
      or nullif(btrim(v_batch.chz_gtin),'') is not null
      or coalesce(v_batch.chz_codes_allocated,0)>0
      or exists(select 1 from public.chz_product_mappings where product_id=v_product.id)
      or exists(select 1 from public.chz_marking_codes where production_batch_id=p_batch_id) then
    return jsonb_build_object('status','marked');
  end if;
  select * into v_job from public.print_jobs where job_type='product_labels'
    and payload->>'batchId'=p_batch_id::text;
  if found then
    return jsonb_build_object('status',v_job.status,'quantity',(v_job.payload->>'quantity')::integer,'jobId',v_job.id);
  end if;
  select * into v_profile from public.product_label_profiles where product_id=v_product.id and enabled;
  if not found then return jsonb_build_object('status','not_configured'); end if;
  -- Only a batch newly created at the cutting operation and still awaiting the next step.
  if v_batch.status <> 'waiting' or v_batch.current_operation_order<>2
    or not exists(select 1 from public.production_order_operations op
      where op.id=v_batch.source_operation_id and op.production_order_id=v_order.id and op.sort_order=1)
  then return jsonb_build_object('status','blocked'); end if;
  if v_batch.quantity is null or v_batch.quantity<>trunc(v_batch.quantity) or v_batch.quantity not between 1 and 5000
  then return jsonb_build_object('status','blocked'); end if;
  v_count:=v_batch.quantity::integer;
  -- One package label per finished sales unit: exact label consumable and norm of one in the actual order tech card.
  select sum(quantity) into v_norm from public.tech_card_consumables
  where tech_card_id=v_order.tech_card_id and consumable_id=v_profile.label_consumable_id;
  if v_norm is distinct from 1::numeric or not exists(select 1 from public.tech_card_operations
    where tech_card_id=v_order.tech_card_id and lower(btrim(operation_name))='упаковка')
  then return jsonb_build_object('status','blocked'); end if;
  v_barcode:=v_product.barcode;
  if v_barcode is null or v_barcode !~ '^[0-9]{13}$' then return jsonb_build_object('status','blocked'); end if;
  for i in 1..13 loop
    v_checksum:=v_checksum+substring(v_barcode from i for 1)::integer * case when i%2=0 then 3 else 1 end;
  end loop;
  if v_checksum%10<>0 then return jsonb_build_object('status','blocked'); end if;
  if nullif(btrim(v_product.brand),'') is null or nullif(btrim(v_product.size_name),'') is null
     or nullif(btrim(v_product.composition),'') is null or nullif(btrim(v_product.article),'') is null
  then return jsonb_build_object('status','blocked'); end if;
  v_details:=concat_ws('  •  ',v_product.size_name,nullif(v_profile.extra_detail,''),v_product.composition);
  v_lines:=array[v_product.brand,v_profile.title,v_profile.subtitle,v_details,v_profile.manufacturer,v_profile.address,
     upper(v_product.article)||' | '||v_profile.usage];
  foreach v_line in array v_lines loop
    if v_line is null or length(v_line)<1 or v_line ~ '[[:cntrl:]"~]' or strpos(v_line,chr(92))>0 then
      return jsonb_build_object('status','blocked');
    end if;
  end loop;
  if length(v_product.brand)>27 or length(v_details)>54 or length(v_lines[7])>54
    then return jsonb_build_object('status','blocked'); end if;
  insert into public.print_jobs (created_by,printer_code,job_type,payload)
  values(auth.uid(),'xprinter-main','product_labels',jsonb_build_object(
    'layoutVersion',1,'printerName','Xprinter XP-365B','batchId',p_batch_id,
    'productionOrderId',v_order.id,'batchNumber',v_batch.batch_number,'quantity',v_count,
    'label',jsonb_build_object('brand',v_product.brand,'title',v_profile.title,'subtitle',v_profile.subtitle,
      'details',v_details,'manufacturer',v_profile.manufacturer,'address',v_profile.address,
      'article',upper(v_product.article),'usage',v_profile.usage,'barcode',v_barcode)))
  returning * into v_job;
  return jsonb_build_object('status',v_job.status,'quantity',v_count,'jobId',v_job.id);
end;
$$;
revoke all on function public.enqueue_batch_product_labels(uuid) from public,anon;
grant execute on function public.enqueue_batch_product_labels(uuid) to authenticated;
commit;
