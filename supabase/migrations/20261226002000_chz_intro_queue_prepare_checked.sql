-- Preparation-only wrapper. No external document/signature is submitted.
create or replace function public.chz_intro_queue_prepare_checked_ready() returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select public.chz_intro_queue_guard_ready() and public.chz_intro_fbs_admission_ready() and
 to_regprocedure('public.chz_intro_queue_prepare_checked(uuid,uuid[],uuid[],text)') is not null;
$$;
create or replace function public.chz_intro_queue_prepare_checked(p_actor uuid,p_needs uuid[],p_already uuid[],p_payload text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare ids uuid[]; n integer; doc uuid; b uuid; f uuid; fbo_codes text[];
begin
 perform public.chz_intro_queue_require_guard();
 if p_actor is null or p_needs is null or p_already is null then raise exception 'Некорректная подготовка';end if;
 ids:=p_needs||p_already;n:=cardinality(ids);
 if n<1 or n>100 or (select count(distinct x) from unnest(ids) x)<>n then raise exception 'Некорректный состав очереди';end if;
 if (cardinality(p_needs)=0 and p_payload is not null) or (cardinality(p_needs)>0 and p_payload is null) then raise exception 'Некорректный документ';end if;
 -- Same lock ordering as ordinary preparation. Atomic: all transitions succeed or none do.
 perform 1 from public.chz_intro_queue q where q.code_id=any(ids) order by q.code_id for update;
 if (select count(*) from public.chz_intro_queue q where q.code_id=any(ids) and q.status='queued' and q.document_id is null)<>n then raise exception 'Очередь изменилась';end if;
 for b in select distinct q.batch_id from public.chz_intro_queue q where q.code_id=any(ids) order by q.batch_id loop
   perform public.chz_intro_lock_batch(b);
   for f in select claim.document_id from public.chz_fbo_intro_batch_claims claim where claim.batch_id=b loop
     fbo_codes:=public.chz_intro_fbo_document_codes(f);
     if exists(select 1 from public.chz_intro_queue q where q.batch_id=b and q.code_id=any(p_needs) and q.cis=any(fbo_codes)) then raise exception 'Этот КИЗ уже входит в документ FBO';end if;
   end loop;
 end loop;
 if (select count(*) from public.chz_intro_queue q
  join public.chz_marking_codes c on c.id=q.code_id and c.production_batch_id=q.batch_id
  join public.production_batches pb on pb.id=q.batch_id
  join public.production_orders o on o.id=pb.production_order_id
  join public.products p on p.id=o.product_id
  join public.chz_product_mappings m on m.product_id=p.id
  where q.code_id=any(ids) and c.printed_at is not null and c.status in ('printed','applied')
    and q.physically_confirmed_at is not null and pb.status='done' and pb.completed_quantity>0
    and pb.current_operation_order=(select max(sort_order) from public.production_order_operations where production_order_id=o.id)
    and p.article=q.article and lpad(m.gtin::text,14,'0')=q.gtin and lpad(pb.chz_gtin::text,14,'0')=q.gtin
    and q.cis=split_part(case when left(c.code,3)=']d2' then substring(c.code from 4) else c.code end,chr(29),1)
    and (q.source<>'fbs_scan' or exists(select 1 from public.chz_intro_fbs_admissions a join public.ozon_sku_mappings s on s.sku::text=a.sku where a.code_id=q.code_id and s.article=q.article)))<>n
 then raise exception 'ERP не подтвердила состав готовых КИЗ и GTIN';end if;
 if cardinality(p_already)>0 then perform public.chz_intro_queue_already(p_already);end if;
 if cardinality(p_needs)>0 then doc:=public.chz_intro_queue_prepare(p_actor,p_needs,p_payload);end if;
 return jsonb_build_object('documentId',doc,'prepared',cardinality(p_needs),'alreadyIntroduced',cardinality(p_already));
end $$;
revoke all on function public.chz_intro_queue_prepare_checked(uuid,uuid[],uuid[],text),public.chz_intro_queue_prepare_checked_ready() from public,anon,authenticated;
grant execute on function public.chz_intro_queue_prepare_checked(uuid,uuid[],uuid[],text),public.chz_intro_queue_prepare_checked_ready() to service_role;
