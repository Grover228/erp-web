-- Apply ONLY to the isolated TatNet StreetStream Customers project after explicit approval.
create table public.customer_order_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  quote_id uuid not null unique,
  status text not null default 'test_awaiting_payment' check(status='test_awaiting_payment'),
  items jsonb not null check(jsonb_typeof(items)='array'),
  pickup_id text not null check(pickup_id ~ '^[0-9]{1,24}$'),
  pickup_address text not null check(length(pickup_address) between 1 and 512),
  recipient_name text not null check(length(recipient_name) between 1 and 120),
  recipient_phone text not null check(recipient_phone ~ '^7[0-9]{10}$'),
  recipient_phone_source text not null check(recipient_phone_source in ('auth_verified','owner_authorized_pilot')),
  goods_kopecks bigint not null check(goods_kopecks>0),
  delivery_kopecks bigint not null check(delivery_kopecks>=0),
  total_kopecks bigint generated always as (goods_kopecks+delivery_kopecks) stored,
  deliveries jsonb not null check(jsonb_typeof(deliveries)='array'),
  created_at timestamptz not null default now()
);
create index customer_order_drafts_owner_created_idx on public.customer_order_drafts(user_id,created_at desc);
alter table public.customer_order_drafts enable row level security;
revoke all on public.customer_order_drafts from public,anon,authenticated,service_role;
grant select on public.customer_order_drafts to authenticated;
grant select,insert on public.customer_order_drafts to service_role;
create policy customer_own_draft_read on public.customer_order_drafts for select to authenticated using ((select auth.uid())=user_id);

-- Only the signed, short-lived quote and authenticated owner's contact are accepted.
-- Operator configures these two named Vault entries separately before the pilot:
-- streetstream_order_quote_hmac (64 hex chars), streetstream_draft_test_user_id (UUID).
create function public.save_customer_order_draft(p_proof text,p_recipient_name text,p_contact_phone text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=auth.uid(); owner_cfg text; key_hex text; msg text; sig text;
  expected bytea; actual bytea; diff int:=0; q jsonb; item jsonb; period jsonb;
  stamp bigint:=extract(epoch from clock_timestamp())::bigint;
  recipient text; recipient_phone text; confirmed timestamptz; email_confirmed timestamptz; source text; allowed_contact text; shown_hash text; draft public.customer_order_drafts%rowtype;
  goods bigint; delivery bigint; quote_uuid uuid; item_count int:=0; distinct_count int;
begin
  if uid is null then raise exception 'authentication required'; end if;
  select decrypted_secret into owner_cfg from vault.decrypted_secrets where name='streetstream_draft_test_user_id';
  if owner_cfg is null or owner_cfg<>uid::text then raise exception 'draft pilot unavailable'; end if;
  select decrypted_secret into key_hex from vault.decrypted_secrets where name='streetstream_order_quote_hmac';
  if key_hex is null or key_hex !~ '^[a-f0-9]{64}$' then raise exception 'draft pilot unavailable'; end if;
  if p_proof is null or length(p_proof)>10000 or p_proof !~ '^[A-Za-z0-9_-]+\.[a-f0-9]{64}$' then raise exception 'invalid quote'; end if;
  msg:=split_part(p_proof,'.',1);sig:=split_part(p_proof,'.',2);
  expected:=extensions.hmac(convert_to(msg,'UTF8'),decode(key_hex,'hex'),'sha256');actual:=decode(sig,'hex');
  for i in 0..31 loop diff:=diff | (get_byte(expected,i) # get_byte(actual,i)); end loop;
  if diff<>0 then raise exception 'invalid quote'; end if;
  q:=convert_from(decode(translate(msg,'-_','+/')||repeat('=',(4-length(msg)%4)%4),'base64'),'UTF8')::jsonb;
  if q->>'v' is distinct from '1' or q->>'aud' is distinct from 'streetstream-order-draft' or q->>'sub' is distinct from uid::text
    or coalesce(q->>'exp','')!~'^[0-9]{1,12}$' or coalesce(q->>'iat','')!~'^[0-9]{1,12}$'
    or (q->>'exp')::bigint<=stamp or (q->>'iat')::bigint>stamp+30 or (q->>'exp')::bigint-(q->>'iat')::bigint not between 1 and 600
    or coalesce(q->>'pickupId','')!~'^[0-9]{1,24}$' or length(coalesce(q->>'pickupAddress','')) not between 1 and 512
    or coalesce(q->>'jti','')!~'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    then raise exception 'invalid or expired quote'; end if;
  quote_uuid:=(q->>'jti')::uuid;
  if jsonb_typeof(q->'items') is distinct from 'array' or jsonb_array_length(q->'items') not between 1 and 10
    or jsonb_typeof(q->'deliveries') is distinct from 'array' or jsonb_array_length(q->'deliveries') not between 1 and 10 then raise exception 'invalid quote'; end if;
  for item in select value from jsonb_array_elements(q->'items') loop
    if coalesce(item->>'id','') not in ('hat-58','wipes-3','wipes-5','shorts') or coalesce(item->>'quantity','') !~ '^[0-9]{1,2}$' or (item->>'quantity')::int not between 1 and 20 then raise exception 'invalid items'; end if;
    item_count:=item_count+1;
  end loop;
  select count(distinct v->>'id') into distinct_count from jsonb_array_elements(q->'items') v;
  if item_count<>distinct_count then raise exception 'duplicate items'; end if;
  for period in select value from jsonb_array_elements(q->'deliveries') loop
    if period->>'schema' is distinct from 'FBS' or period->>'from' is null or period->>'to' is null or (period->>'from')::timestamptz>(period->>'to')::timestamptz then raise exception 'invalid dates'; end if;
  end loop;
  if coalesce(q->>'goodsKopecks','')!~'^[0-9]{1,9}$' or coalesce(q->>'deliveryKopecks','')!~'^[0-9]{1,9}$' or coalesce(q->>'totalKopecks','')!~'^[0-9]{1,9}$' then raise exception 'invalid price'; end if;
  goods:=(q->>'goodsKopecks')::bigint;delivery:=(q->>'deliveryKopecks')::bigint;
  if goods<=0 or goods+delivery<>(q->>'totalKopecks')::bigint or goods+delivery>100000000 then raise exception 'invalid price'; end if;
  recipient:=btrim(regexp_replace(coalesce(p_recipient_name,''),'[[:space:]]+',' ','g'));
  if length(recipient) not between 1 and 120 or recipient~'[[:cntrl:]]' then raise exception 'invalid contact'; end if;
  source:=coalesce(q->>'recipientSource','auth_verified');
  if source='owner_authorized_pilot' then
    select u.email_confirmed_at into email_confirmed from auth.users u where u.id=uid;
    if email_confirmed is null then raise exception 'confirmed account required'; end if;
    recipient_phone:=regexp_replace(coalesce(p_contact_phone,''),'[^0-9]','','g');
    if length(recipient_phone)=11 and left(recipient_phone,1)='8' then recipient_phone:='7'||substr(recipient_phone,2); end if;
    if recipient_phone!~'^7[0-9]{10}$' then raise exception 'pilot contact invalid'; end if;
    select decrypted_secret into allowed_contact from vault.decrypted_secrets where name='streetstream_draft_test_phone_hmac';
    shown_hash:=encode(extensions.hmac(convert_to('owner-contact:v1:'||recipient_phone,'UTF8'),decode(key_hex,'hex'),'sha256'),'hex');
    if allowed_contact is null or shown_hash<>allowed_contact or q->>'contactHmac' is distinct from shown_hash then raise exception 'pilot contact not allowed'; end if;
  elsif source='auth_verified' then
    select regexp_replace(u.phone,'^\+',''), u.phone_confirmed_at into recipient_phone,confirmed from auth.users u where u.id=uid;
    if confirmed is null or recipient_phone is null or recipient_phone!~'^7[0-9]{10}$' then raise exception 'confirmed phone required'; end if;
  else raise exception 'invalid contact source'; end if;
  insert into public.customer_order_drafts(user_id,quote_id,items,pickup_id,pickup_address,recipient_name,recipient_phone,recipient_phone_source,goods_kopecks,delivery_kopecks,deliveries)
    values(uid,quote_uuid,q->'items',q->>'pickupId',q->>'pickupAddress',recipient,recipient_phone,source,goods,delivery,q->'deliveries') on conflict(quote_id) do nothing;
  select * into draft from public.customer_order_drafts where quote_id=quote_uuid and user_id=uid;
  if draft.id is null then raise exception 'draft unavailable'; end if;
  return jsonb_build_object('ok',true,'draft',jsonb_build_object('id',draft.id,'status',draft.status,'total_kopecks',draft.total_kopecks,'created_at',draft.created_at));
end;$$;
revoke all on function public.save_customer_order_draft(text,text,text) from public,anon,service_role,authenticated;
grant execute on function public.save_customer_order_draft(text,text,text) to authenticated;
