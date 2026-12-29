-- Reuse the previously closed, dedicated media-only slot; quota prevents creating a new Edge Function.
begin;
create or replace function public.marketplace_media_dispatch(p_id uuid,p_phase text)
returns bigint language plpgsql security definer set search_path=pg_catalog,public,vault,net,pg_temp
as $$
declare request_id bigint;
begin
 if not exists(select 1 from public.marketplace_media_jobs where id=p_id and
   ((p_phase='preview' and state='draft') or (p_phase='publish' and state='previewed') or
    (p_phase='verify' and state in ('accepted','uncertain','review'))))
 then raise exception 'media_job_not_ready'; end if;
 select net.http_post(
  url:='https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/yandex-remaining-inactive-media-once',
  body:=jsonb_build_object('id',p_id,'phase',p_phase),
  headers:=jsonb_build_object('Content-Type','application/json','X-Media-Worker-Token',decrypted_secret),
  timeout_milliseconds:=120000)
 into request_id from vault.decrypted_secrets where name='marketplace_media_worker_token';
 if request_id is null then raise exception 'media_dispatch_unavailable'; end if;
 return request_id;
end $$;
commit;
