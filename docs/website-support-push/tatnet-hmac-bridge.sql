-- TatNet additive, no existing order RPC/key mutation. Endpoint reachable by
-- anon role but data PRIVATE: independent derived key, timestamp, one-use nonce.
begin;
create table public.erp_support_bridge_gate(singleton bool primary key default true check(singleton),enabled bool not null default false);
insert into public.erp_support_bridge_gate values(true,false);
create table public.erp_support_bridge_nonces(nonce uuid primary key,used_at timestamptz not null default now());
alter table public.erp_support_bridge_gate enable row level security;
alter table public.erp_support_bridge_nonces enable row level security;
revoke all on public.erp_support_bridge_gate,public.erp_support_bridge_nonces from public,anon,authenticated;
grant select,update on public.erp_support_bridge_gate to service_role;
grant select,insert,delete on public.erp_support_bridge_nonces to service_role;
create function public.read_website_support_events(p_timestamp bigint,p_nonce uuid,p_signature text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare k text; derived bytea; expected bytea; observed bytea; mismatch integer:=0; i integer; inserted_count integer;
begin
 if not exists(select 1 from public.erp_support_bridge_gate where singleton and enabled) then raise exception 'feed_forbidden' using errcode='42501'; end if;
 if p_timestamp is null or p_nonce is null or p_signature is null or p_signature !~ '^[0-9a-f]{64}$'
 or abs(extract(epoch from clock_timestamp())-p_timestamp)>30 then raise exception 'feed_forbidden' using errcode='42501'; end if;
 select decrypted_secret into k from vault.decrypted_secrets where name='streetstream_website_test_feed_hmac';
 if k is null or k !~ '^[0-9a-f]{64}$' then raise exception 'feed_forbidden' using errcode='42501'; end if;
 derived:=extensions.hmac(convert_to('website-support-events-v1','UTF8'),decode(k,'hex'),'sha256');
 expected:=extensions.hmac(convert_to('website-support-events-request:v1:'||p_timestamp::text||':'||p_nonce::text,'UTF8'),derived,'sha256');
 observed:=decode(p_signature,'hex');
 for i in 0..31 loop mismatch:=mismatch | (get_byte(expected,i) # get_byte(observed,i)); end loop;
 if mismatch<>0 then raise exception 'feed_forbidden' using errcode='42501'; end if;
 -- No writes by malformed/bad-signature/untrusted callers; no retry replay.
 insert into public.erp_support_bridge_nonces(nonce) values(p_nonce) on conflict do nothing;
 get diagnostics inserted_count=row_count;
 if inserted_count<>1 then raise exception 'feed_forbidden' using errcode='42501'; end if;
 delete from public.erp_support_bridge_nonces where used_at<now()-interval '1 day';
 return public.erp_support_event_snapshot();
end $$;
revoke all on function public.read_website_support_events(bigint,uuid,text) from public,anon,authenticated;
grant execute on function public.read_website_support_events(bigint,uuid,text) to anon;
commit;
