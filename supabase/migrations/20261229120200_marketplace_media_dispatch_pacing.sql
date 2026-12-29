-- Limit burst traffic on the approved media only worker. No persistent cron or autonomous writes.
begin;
create table public.marketplace_media_dispatch_log (
 id bigint generated always as identity primary key,
 job_id uuid not null references public.marketplace_media_jobs(id),
 market text not null check(market in ('ozon','yandex')),
 phase text not null check(phase in ('preview','publish','verify')),
 request_id bigint not null unique,
 dispatched_at timestamptz not null default clock_timestamp()
);
create index marketplace_media_dispatch_log_market_at on public.marketplace_media_dispatch_log(market,dispatched_at desc);
alter table public.marketplace_media_dispatch_log enable row level security;
revoke all on public.marketplace_media_dispatch_log from public,anon,authenticated;
grant select on public.marketplace_media_dispatch_log to service_role;
create or replace function public.marketplace_media_dispatch(p_id uuid,p_phase text)
returns bigint language plpgsql security definer set search_path=pg_catalog,public,vault,net,pg_temp
as $$
declare request_id bigint; platform text; cooldown interval;
begin
 select market into platform from public.marketplace_media_jobs where id=p_id and
   ((p_phase='preview' and state='draft') or (p_phase='publish' and state='previewed') or
    (p_phase='verify' and state in ('accepted','uncertain','review')));
 if platform is null then raise exception 'media_job_not_ready'; end if;
 -- A returned NULL means nothing was sent. Operator may retry after the interval.
 if not pg_try_advisory_xact_lock(hashtext('erp_marketplace_media_dispatch_'||platform)) then return null; end if;
 cooldown:=case when platform='ozon' then interval '15 seconds' else interval '10 seconds' end;
 if exists(select 1 from public.marketplace_media_dispatch_log where market=platform and dispatched_at>clock_timestamp()-cooldown) then return null; end if;
 select net.http_post(
  url:='https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/yandex-remaining-inactive-media-once',
  body:=jsonb_build_object('id',p_id,'phase',p_phase),
  headers:=jsonb_build_object('Content-Type','application/json','X-Media-Worker-Token',decrypted_secret),
  timeout_milliseconds:=120000)
 into request_id from vault.decrypted_secrets where name='marketplace_media_worker_token';
 if request_id is null then raise exception 'media_dispatch_unavailable'; end if;
 insert into public.marketplace_media_dispatch_log(job_id,market,phase,request_id) values(p_id,platform,p_phase,request_id);
 return request_id;
end $$;
revoke all on function public.marketplace_media_dispatch(uuid,text) from public,anon,authenticated;
grant execute on function public.marketplace_media_dispatch(uuid,text) to service_role;
commit;
