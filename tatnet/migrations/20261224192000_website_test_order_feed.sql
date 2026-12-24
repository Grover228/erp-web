-- Candidate only: TatNet project. No existing table writes or broad SELECT grants.
create function public.read_website_test_orders(p_timestamp bigint,p_nonce uuid,p_signature text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare k text; u text; expected bytea; actual bytea; diff int:=0; current_seconds bigint:=extract(epoch from clock_timestamp())::bigint; result jsonb;
begin
 if p_timestamp is null or p_nonce is null or p_signature is null or p_signature !~ '^[a-f0-9]{64}$' or (p_timestamp<current_seconds-30 or p_timestamp>current_seconds+30) then raise exception 'feed access denied'; end if;
 select decrypted_secret into k from vault.decrypted_secrets where name='streetstream_website_test_feed_hmac';
 select decrypted_secret into u from vault.decrypted_secrets where name='streetstream_draft_test_user_id';
 if k is null or k!~'^[a-f0-9]{64}$' or u is null or u!~'^[0-9a-fA-F-]{36}$' then raise exception 'feed access denied'; end if;
 expected:=extensions.hmac(convert_to('website-test-feed:v1:'||p_timestamp::text||':'||p_nonce::text,'UTF8'),decode(k,'hex'),'sha256');actual:=decode(p_signature,'hex');
 for i in 0..31 loop diff:=diff | (get_byte(expected,i) # get_byte(actual,i)); end loop;
 if diff<>0 then raise exception 'feed access denied'; end if;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) into result from (
  select d.id as external_id,'website'::text as source,true as test,d.status,d.items,d.goods_kopecks,d.delivery_kopecks,d.total_kopecks,d.pickup_address,d.deliveries,d.created_at
  from public.customer_order_drafts d where d.user_id=u::uuid and d.recipient_phone_source='owner_authorized_pilot' order by d.created_at desc limit 30
 ) x;
 return jsonb_build_object('ok',true,'orders',result);
end;$$;
revoke all on function public.read_website_test_orders(bigint,uuid,text) from public,anon,authenticated,service_role;
-- Anon may invoke this single function ONLY with the server-signed short-lived request.
-- It never returns auth UUID, name, phone, or arbitrary customer's orders.
grant execute on function public.read_website_test_orders(bigint,uuid,text) to anon;
