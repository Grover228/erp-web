-- ERP additive; only service-role can get a one-use signature for the
-- metadata-specific request. Neither underlying nor derived key returned.
begin;
create table public.erp_support_bridge_gate(singleton bool primary key default true check(singleton),enabled bool not null default false);
insert into public.erp_support_bridge_gate values(true,false);
alter table public.erp_support_bridge_gate enable row level security;
revoke all on public.erp_support_bridge_gate from public,anon,authenticated;
grant select,update on public.erp_support_bridge_gate to service_role;
create function public.erp_support_signed_request() returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare k text; derived bytea; stamp bigint:=floor(extract(epoch from clock_timestamp())); nonce uuid:=gen_random_uuid();
begin
 if not exists(select 1 from public.erp_support_bridge_gate where singleton and enabled) then raise exception 'feed_forbidden' using errcode='42501'; end if;
 select decrypted_secret into k from vault.decrypted_secrets where name='streetstream_website_test_feed_hmac';
 if k is null or k !~ '^[0-9a-f]{64}$' then raise exception 'feed_forbidden' using errcode='42501'; end if;
 derived:=extensions.hmac(convert_to('website-support-events-v1','UTF8'),decode(k,'hex'),'sha256');
 return jsonb_build_object('p_timestamp',stamp,'p_nonce',nonce,'p_signature',encode(extensions.hmac(convert_to('website-support-events-request:v1:'||stamp::text||':'||nonce::text,'UTF8'),derived,'sha256'),'hex'));
end $$;
revoke all on function public.erp_support_signed_request() from public,anon,authenticated;
grant execute on function public.erp_support_signed_request() to service_role;
commit;
