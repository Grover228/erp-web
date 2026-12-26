-- Additive to live metadata bridge, no modification of source messages or keys.
begin;
create table public.erp_support_dialog_gate(singleton boolean primary key default true check(singleton),enabled boolean not null default false);
insert into public.erp_support_dialog_gate values(true,false);
create table public.erp_support_dialog_nonces(nonce uuid primary key,used_at timestamptz not null default now());
alter table public.erp_support_dialog_gate enable row level security;
alter table public.erp_support_dialog_nonces enable row level security;
revoke all on public.erp_support_dialog_gate,public.erp_support_dialog_nonces from public,anon,authenticated;
grant select,update on public.erp_support_dialog_gate to service_role;
grant select,insert,delete on public.erp_support_dialog_nonces to service_role;
create function public.read_website_support_dialog(p_event text,p_timestamp bigint,p_nonce uuid,p_signature text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare k text; derived bytea; expected bytea; observed bytea; mismatch integer:=0; i integer; inserted_count integer; selected_id bigint; selected_session uuid; result jsonb;
begin
 if not exists(select 1 from public.erp_support_dialog_gate where singleton and enabled) then raise exception 'dialog_forbidden' using errcode='42501'; end if;
 if p_event is null or p_event !~ '^[1-9][0-9]{0,18}$' then raise exception 'dialog_forbidden' using errcode='42501'; end if;
 if p_event::numeric>9223372036854775807 then raise exception 'dialog_forbidden' using errcode='42501'; end if;
 if p_timestamp is null or p_nonce is null or p_signature is null or p_signature !~ '^[0-9a-f]{64}$'
 or abs(extract(epoch from clock_timestamp())-p_timestamp)>30 then raise exception 'dialog_forbidden' using errcode='42501'; end if;
 select decrypted_secret into k from vault.decrypted_secrets where name='streetstream_website_test_feed_hmac';
 if k is null or k !~ '^[0-9a-f]{64}$' then raise exception 'dialog_forbidden' using errcode='42501'; end if;
 derived:=extensions.hmac(convert_to('website-support-dialog-v1','UTF8'),decode(k,'hex'),'sha256');
 expected:=extensions.hmac(convert_to('website-support-dialog-request:v1:'||p_event||':'||p_timestamp::text||':'||p_nonce::text,'UTF8'),derived,'sha256');
 observed:=decode(p_signature,'hex');
 for i in 0..31 loop mismatch:=mismatch | (get_byte(expected,i) # get_byte(observed,i)); end loop;
 if mismatch<>0 then raise exception 'dialog_forbidden' using errcode='42501'; end if;
 insert into public.erp_support_dialog_nonces(nonce) values(p_nonce) on conflict do nothing;
 get diagnostics inserted_count=row_count;
 if inserted_count<>1 then raise exception 'dialog_forbidden' using errcode='42501'; end if;
 delete from public.erp_support_dialog_nonces where used_at<now()-interval '1 day';
 selected_id:=p_event::bigint;
 -- Only a real visitor event is a valid target; never accept a session ID.
 select session_id into selected_session from public.support_messages where id=selected_id and sender='visitor';
 if selected_session is null then return jsonb_build_object('ok',false,'code','event_not_found'); end if;
 with earlier as materialized (
  select id,sender,body,created_at from public.support_messages where session_id=selected_session and id<selected_id order by id desc limit 20
 ), later as materialized (
  select id,sender,body,created_at from public.support_messages where session_id=selected_session and id>selected_id order by id limit 20
 ), chosen as (
  select * from earlier union all select id,sender,body,created_at from public.support_messages where session_id=selected_session and id=selected_id union all select * from later
 )
 select jsonb_build_object('ok',true,'eventId',p_event,
 'hasEarlier',exists(select 1 from public.support_messages where session_id=selected_session and id<(select min(id) from chosen)),
 'hasLater',exists(select 1 from public.support_messages where session_id=selected_session and id>(select max(id) from chosen)),
 'messages',(select jsonb_agg(jsonb_build_object('id',id::text,'sender',sender,'body',body,'at',created_at) order by id) from chosen)) into result;
 return result;
end $$;
revoke all on function public.read_website_support_dialog(text,bigint,uuid,text) from public,anon,authenticated;
grant execute on function public.read_website_support_dialog(text,bigint,uuid,text) to anon;
commit;
