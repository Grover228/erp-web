-- Reviewed candidate only. Explicit single physical scan, never inferred from stock or batch QR.
create or replace function public.chz_intro_queue_presale_ready() returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select public.chz_intro_queue_guard_ready() and to_regprocedure('public.chz_intro_queue_presale_admit(uuid,jsonb)') is not null;
$$;
create or replace function public.chz_intro_queue_presale_admit(p_actor uuid,p_entry jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare e record; result jsonb; q_status text;
begin
 perform public.chz_intro_queue_require_guard();
 if p_actor is null or jsonb_typeof(p_entry) is distinct from 'object' then raise exception 'Некорректная маркировка';end if;
 select * into e from jsonb_to_record(p_entry) as x(code_id uuid,cis text,batch_id uuid,article text,gtin text,source text);
 if e.code_id is null or e.batch_id is null or e.source is distinct from 'single_scan' then raise exception 'Требуется один физически подтверждённый КИЗ';end if;
 perform public.chz_intro_lock_batch(e.batch_id);
 if (select count(*) from public.chz_marking_codes c join public.production_batches b on b.id=c.production_batch_id
 join public.production_orders o on o.id=b.production_order_id join public.products p on p.id=o.product_id
 join public.chz_product_mappings m on m.product_id=p.id
 where c.id=e.code_id and b.id=e.batch_id and b.status='done' and b.completed_quantity>0
 and b.current_operation_order=(select max(sort_order) from public.production_order_operations where production_order_id=o.id)
 and c.printed_at is not null and c.status in ('printed','applied')
 and p.article=e.article and lpad(m.gtin::text,14,'0')=e.gtin and lpad(b.chz_gtin::text,14,'0')=e.gtin)<>1
 then raise exception 'ERP не подтвердила КИЗ готовой продукции';end if;
 result:=public.chz_intro_queue_enqueue(p_actor,jsonb_build_array(p_entry));
 select status into q_status from public.chz_intro_queue where code_id=e.code_id and cis=e.cis and batch_id=e.batch_id and article=e.article and gtin=e.gtin;
 if q_status is null or q_status not in ('queued','prepared','submitting','submitted') then raise exception 'Статус очереди требует сверки';end if;
 return result;
end $$;
revoke all on function public.chz_intro_queue_presale_ready(),public.chz_intro_queue_presale_admit(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.chz_intro_queue_presale_ready(),public.chz_intro_queue_presale_admit(uuid,jsonb) to service_role;
