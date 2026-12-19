ALTER TABLE public.ozon_order_mirror ADD COLUMN ozon_order_number text, ADD COLUMN ozon_order_id text;
CREATE TABLE public.ozon_shipment_status_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  seller_client_id text NOT NULL,
  scheme text NOT NULL CHECK (scheme IN ('FBS','FBO')),
  posting_number text NOT NULL,
  status text NOT NULL,
  substatus text,
  observed_at timestamptz NOT NULL
);
CREATE INDEX ozon_shipment_history_posting_idx ON public.ozon_shipment_status_history(seller_client_id,scheme,posting_number,observed_at DESC,id DESC);
CREATE INDEX ozon_return_receipts_posting_idx ON public.ozon_stock_return_receipts(seller_client_id,scheme,posting_number);
ALTER TABLE public.ozon_shipment_status_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ozon_shipment_status_history FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.ozon_shipment_status_history TO service_role;
CREATE FUNCTION public.ozon_log_observed_shipment_status() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $trigger$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.status,NEW.substatus) IS NOT DISTINCT FROM ROW(OLD.status,OLD.substatus) THEN RETURN NEW; END IF;
 END IF;
 INSERT INTO public.ozon_shipment_status_history(seller_client_id,scheme,posting_number,status,substatus,observed_at)
 VALUES(NEW.seller_client_id,NEW.scheme,NEW.posting_number,NEW.status,NEW.substatus,NEW.last_seen_at);
 RETURN NEW;
END $trigger$;
REVOKE ALL ON FUNCTION public.ozon_log_observed_shipment_status() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_log_observed_shipment_status() TO service_role;
-- Earlier intermediate statuses are not reconstructed from the current state.
INSERT INTO public.ozon_shipment_status_history(seller_client_id,scheme,posting_number,status,substatus,observed_at)
SELECT seller_client_id,scheme,posting_number,status,substatus,last_seen_at FROM public.ozon_order_mirror;
CREATE TRIGGER ozon_log_observed_shipment_status AFTER INSERT OR UPDATE OF status,substatus ON public.ozon_order_mirror
FOR EACH ROW EXECUTE FUNCTION public.ozon_log_observed_shipment_status();

CREATE OR REPLACE FUNCTION public.ozon_publish_orders(p_seller text, p_scheme text, p_lease uuid, p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare st public.ozon_order_sync_state%rowtype; n integer; t timestamptz:=now();
begin
 select * into st from public.ozon_order_sync_state where seller_client_id=p_seller and scheme=p_scheme for update;
 if not found or st.lease_token is distinct from p_lease or st.lease_until<=t then raise exception 'order lease lost'; end if;
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>5000 then raise exception 'invalid order batch'; end if;
 if p_scheme='FBS' and st.baseline_at is not null then
   insert into public.ozon_fbs_push_outbox(seller_client_id,posting_number,subscription_id)
   select p_seller,x.posting_number,s.id
   from jsonb_to_recordset(p_rows) as x(posting_number text,status text,order_at timestamptz)
   cross join public.erp_push_subscriptions s
   where x.status in ('awaiting_packaging','awaiting_deliver')
   and x.order_at >= st.baseline_at-interval '10 minutes'
   and not exists(select 1 from public.ozon_order_mirror o where o.seller_client_id=p_seller and o.scheme='FBS' and o.posting_number=x.posting_number)
   and s.enabled and exists(select 1 from public.employees e where e.auth_user_id=s.user_id and coalesce(e.app_role,e.role)='admin')
   on conflict do nothing;
 end if;
 insert into public.ozon_order_mirror(seller_client_id,scheme,posting_number,status,substatus,order_at,shipment_at,products,last_seen_at,ozon_order_number,ozon_order_id)
 select p_seller,p_scheme,x.posting_number,x.status,x.substatus,x.order_at,x.shipment_at,x.products,t,x.ozon_order_number,x.ozon_order_id
 from jsonb_to_recordset(p_rows) as x(posting_number text,status text,substatus text,order_at timestamptz,shipment_at timestamptz,products jsonb,ozon_order_number text,ozon_order_id text)
 on conflict(seller_client_id,scheme,posting_number) do update set status=excluded.status,substatus=excluded.substatus,order_at=excluded.order_at,shipment_at=excluded.shipment_at,products=excluded.products,last_seen_at=t,ozon_order_number=coalesce(excluded.ozon_order_number,ozon_order_mirror.ozon_order_number),ozon_order_id=coalesce(excluded.ozon_order_id,ozon_order_mirror.ozon_order_id);
 get diagnostics n=row_count;
 update public.ozon_order_sync_state set status='completed',refreshed_at=t,baseline_at=coalesce(baseline_at,attempt_at,t),order_count=n,error_summary=null,lease_token=null,lease_until=null
 where seller_client_id=p_seller and scheme=p_scheme and lease_token=p_lease;
 return n;
end $function$
;
REVOKE ALL ON FUNCTION public.ozon_publish_orders(text,text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_publish_orders(text,text,uuid,jsonb) TO service_role;

CREATE FUNCTION public.ozon_shipments_journal(p_seller text,p_scheme text,p_status text,p_query text,p_page int)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $journal$
WITH base AS MATERIALIZED (
 SELECT o.* FROM public.ozon_order_mirror o
 WHERE o.seller_client_id=p_seller AND (p_scheme IS NULL OR o.scheme=p_scheme)
 AND (p_status IS NULL OR o.status=p_status)
 AND (coalesce(p_query,'')='' OR
   strpos(lower(o.posting_number),lower(p_query))>0 OR strpos(lower(coalesce(o.ozon_order_number,'')),lower(p_query))>0 OR
   strpos(lower(coalesce(o.ozon_order_id,'')),lower(p_query))>0 OR
   EXISTS(SELECT 1 FROM jsonb_array_elements(o.products) x WHERE strpos(lower(coalesce(x->>'offer_id','')),lower(p_query))>0 OR strpos(lower(coalesce(x->>'name','')),lower(p_query))>0 OR x->>'sku'=p_query))
), page AS (
 SELECT * FROM base ORDER BY coalesce(order_at,first_seen_at) DESC,scheme,posting_number
 LIMIT 25 OFFSET least(10000,greatest(0,coalesce(p_page,0)))*25
)
SELECT jsonb_build_object(
 'total',(SELECT count(*) FROM base),
 'sync',coalesce((SELECT jsonb_agg(jsonb_build_object('scheme',s.scheme,'refreshedAt',s.refreshed_at,'status',s.status)) FROM public.ozon_order_sync_state s WHERE s.seller_client_id=p_seller),'[]'::jsonb),
 'rows',coalesce((SELECT jsonb_agg(jsonb_build_object(
  'scheme',o.scheme,'postingNumber',o.posting_number,'orderNumber',o.ozon_order_number,'orderId',o.ozon_order_id,'status',o.status,'substatus',o.substatus,
  'orderedAt',o.order_at,'shipmentDate',o.shipment_at,'seenAt',o.last_seen_at,'products',o.products,
  'operations',coalesce((SELECT jsonb_agg(jsonb_build_object('action',a.action,'at',a.posted_at,'warehouse',w.code,'products',a.products) ORDER BY a.posted_at)
   FROM public.ozon_stock_posted_operations a LEFT JOIN public.warehouses w ON w.id=a.warehouse_id
   WHERE a.seller_client_id=p_seller AND a.scheme=o.scheme AND a.posting_number=o.posting_number),'[]'::jsonb),
  'returns',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.return_id,'at',r.confirmed_at,'sku',r.sku,'article',r.article,'quantity',r.quantity,'warehouse',w.code) ORDER BY r.confirmed_at)
   FROM public.ozon_stock_return_receipts r LEFT JOIN public.warehouses w ON w.id=r.warehouse_id
   WHERE r.seller_client_id=p_seller AND r.scheme=o.scheme AND r.posting_number=o.posting_number),'[]'::jsonb),
  'history',coalesce((SELECT jsonb_agg(jsonb_build_object('status',h.status,'substatus',h.substatus,'observedAt',h.observed_at) ORDER BY h.observed_at,h.id)
   FROM (SELECT * FROM public.ozon_shipment_status_history h0 WHERE h0.seller_client_id=p_seller AND h0.scheme=o.scheme AND h0.posting_number=o.posting_number ORDER BY h0.observed_at DESC,h0.id DESC LIMIT 50) h),'[]'::jsonb)
 ) ORDER BY coalesce(o.order_at,o.first_seen_at) DESC,o.scheme,o.posting_number) FROM page o),'[]'::jsonb)
);
$journal$;
REVOKE ALL ON FUNCTION public.ozon_shipments_journal(text,text,text,text,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_shipments_journal(text,text,text,text,int) TO service_role;
CREATE FUNCTION public.ozon_shipment_status_dictionary(p_seller text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $dictionary$
 SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.scheme,d.status,d.substatus),'[]'::jsonb)
 FROM (SELECT scheme,status,substatus,count(*) AS live_count FROM public.ozon_order_mirror
 WHERE seller_client_id=p_seller GROUP BY scheme,status,substatus) d;
$dictionary$;
REVOKE ALL ON FUNCTION public.ozon_shipment_status_dictionary(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ozon_shipment_status_dictionary(text) TO service_role;

