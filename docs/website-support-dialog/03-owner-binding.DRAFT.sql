-- ERP only, after owner confirms and verified current exact-owner record.
-- No UUID output, no arbitrary admin selection, no automatic activation.
-- Source: existing verified EDO/Rutoken auth state; parent separately
-- confirmed exact owner bootstrap succeeded for the same owner.
-- If unique condition is no longer true, STOP and reverify owner.
begin;
with candidates as (
 select s.user_id from public.edo_lite_auth_state s
 join public.user_profiles p on p.id=s.user_id
 where s.expires_at>now() and p.is_active and p.role_code='admin'
 and (select count(*) from public.employees e where e.auth_user_id=s.user_id)=1
 and exists(select 1 from public.employees e where e.auth_user_id=s.user_id and e.app_role='admin' and e.is_active)
), unique_candidate as (
 select c.user_id from candidates c where (select count(*) from candidates)=1
 and (select count(*) from public.edo_lite_auth_state s where s.expires_at>now())=1
)
insert into public.erp_support_dialog_owner(singleton,user_id,enabled)
select true,user_id,false from unique_candidate
on conflict(singleton) do nothing;
commit;
-- Read only verification, returning no UUID:
-- select count(*)=1 as owner_bound from public.erp_support_dialog_owner;
-- Enable the single confirmed binding only after separate review, test and explicit approval.
