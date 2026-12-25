-- TatNet ONLY; review separately. No access to body, token or session identifiers.
begin;
create function public.erp_support_event_snapshot() returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 with latest as (
   select distinct on (session_id) id,sender from public.support_messages order by session_id,id desc
 ), events as (
   select m.id::text as id, m.created_at, exists(select 1 from latest l where l.id=m.id and l.sender='visitor') waiting
   from public.support_messages m where m.sender='visitor'
 )
 select case when (select count(*) from public.support_messages)>4000 then null else
  jsonb_build_object('observedAt',statement_timestamp(),'events',coalesce((select jsonb_agg(jsonb_build_object('id',id,'at',created_at,'waiting',waiting) order by id::bigint) from events),'[]'::jsonb))
 end;
$$;
revoke all on function public.erp_support_event_snapshot() from public,anon,authenticated;
grant execute on function public.erp_support_event_snapshot() to service_role;
commit;
