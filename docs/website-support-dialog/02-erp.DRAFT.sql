-- Additive, initially no owner granted and no source content stored in ERP.
begin;
create table public.erp_support_dialog_owner(singleton boolean primary key default true check(singleton),user_id uuid not null,enabled boolean not null default false);
alter table public.erp_support_dialog_owner enable row level security;
revoke all on public.erp_support_dialog_owner from public,anon,authenticated;
grant select,insert,update on public.erp_support_dialog_owner to service_role;
create function public.erp_support_dialog_sign(p_actor uuid,p_event text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare k text; derived bytea; stamp bigint:=floor(extract(epoch from clock_timestamp())); nonce uuid:=gen_random_uuid();
begin
 -- Actor supplied exclusively by authenticated server proxy, never browser request.
 if p_actor is null or not exists(select 1 from public.erp_support_dialog_owner where singleton and enabled and user_id=p_actor)
 or (select count(*) from public.employees e where e.auth_user_id=p_actor)<>1
 or not exists(select 1 from public.employees e where e.auth_user_id=p_actor and e.is_active and e.app_role='admin')
 or not exists(select 1 from public.user_profiles p where p.id=p_actor and p.role_code='admin' and p.is_active)
 then raise exception 'dialog_forbidden' using errcode='42501'; end if;
 if p_event is null or p_event !~ '^[1-9][0-9]{0,18}$' then raise exception 'dialog_forbidden' using errcode='42501'; end if;
 if p_event::numeric>9223372036854775807 or not exists(select 1 from public.erp_support_events where id=p_event)
 then raise exception 'dialog_forbidden' using errcode='42501'; end if;
 select decrypted_secret into k from vault.decrypted_secrets where name='streetstream_website_test_feed_hmac';
 if k is null or k !~ '^[0-9a-f]{64}$' then raise exception 'dialog_forbidden' using errcode='42501'; end if;
 derived:=extensions.hmac(convert_to('website-support-dialog-v1','UTF8'),decode(k,'hex'),'sha256');
 return jsonb_build_object('p_event',p_event,'p_timestamp',stamp,'p_nonce',nonce,'p_signature',encode(extensions.hmac(convert_to('website-support-dialog-request:v1:'||p_event||':'||stamp::text||':'||nonce::text,'UTF8'),derived,'sha256'),'hex'));
end $$;
revoke all on function public.erp_support_dialog_sign(uuid,text) from public,anon,authenticated;
grant execute on function public.erp_support_dialog_sign(uuid,text) to service_role;
commit;
