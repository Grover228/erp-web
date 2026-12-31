-- Read-only pickup queue for both fulfilment schemes. Legacy FBS RPC and
-- barcode/push routes remain unchanged for already-open older clients.
create function public.erp_ozon_pickup_ready() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare result jsonb;
begin
 if auth.uid() is null or (select count(*) from public.employees e where e.auth_user_id=auth.uid())<>1
 or not exists(select 1 from public.employees e where e.auth_user_id=auth.uid() and e.is_active is true and e.app_role='admin') then
  raise exception 'admin_required' using errcode='42501';
 end if;
 with eligible as (
  select m.seller_client_id,m.return_id::text as return_id,m.scheme,m.article,m.product_name,
   m.quantity,m.visual_status_code,m.status_changed_at,m.observed_at
  from public.ozon_returns_mirror m
  where m.scheme in ('FBS','FBO') and m.visual_status_code='ArrivedAtReturnPlace'
  and not exists(select 1 from public.ozon_stock_return_receipts r
   where r.seller_client_id=m.seller_client_id and r.return_id=m.return_id::text and r.scheme=m.scheme)
 ), displayed as (
  select * from eligible order by observed_at desc,status_changed_at desc nulls last,return_id limit 200
 ), freshness as (
  select max(observed_at) filter(where scheme='FBS') as fbs,
         max(observed_at) filter(where scheme='FBO') as fbo
  from public.ozon_returns_mirror where scheme in ('FBS','FBO')
 )
 select jsonb_build_object('total',(select count(*) from eligible),
  'latest_seen',(select case when fbs is not null and fbo is not null then least(fbs,fbo) end from freshness),
  'rows',coalesce((select jsonb_agg(to_jsonb(d) order by d.observed_at desc,d.status_changed_at desc nulls last,d.return_id) from displayed d),'[]'::jsonb))
 into result;
 return result;
end $$;
revoke all on function public.erp_ozon_pickup_ready() from public,anon,authenticated;
grant execute on function public.erp_ozon_pickup_ready() to authenticated;
