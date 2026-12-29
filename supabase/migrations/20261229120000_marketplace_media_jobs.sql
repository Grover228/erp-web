-- Independent manual media-only queue. No scheduled writes, no changes to stock/price/card metadata.
begin;
create table public.marketplace_media_assets (
 id uuid primary key,
 content_b64 text not null check(length(content_b64) between 100 and 1800000),
 sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
 created_at timestamptz not null default now()
);
create table public.marketplace_media_jobs (
 id uuid primary key default gen_random_uuid(),
 batch_id uuid not null,
 market text not null check(market in ('ozon','yandex')),
 offer text not null check(offer ~ '^[A-Za-z0-9._-]{1,200}$'),
 local_id uuid not null,
 expected_ozon_id bigint,
 reference_offer text not null check(reference_offer ~ '^[A-Za-z0-9._-]{1,200}$'),
 reference_ozon_id bigint,
 common_positions int[] not null check(cardinality(common_positions) between 1 and 15),
 asset_ids uuid[] not null check(cardinality(asset_ids) between 1 and 15),
 state text not null default 'draft' check(state in ('draft','previewing','previewed','blocked','sending','accepted','rejected','uncertain','verified','review')),
 plan jsonb,
 receipt jsonb,
 readback jsonb,
 issue text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(batch_id,market,offer),
 check(market <> 'ozon' or (expected_ozon_id>0 and reference_ozon_id>0)),
 check(offer<>reference_offer)
);
create unique index marketplace_media_one_pending on public.marketplace_media_jobs(market,offer)
 where state in ('draft','previewing','previewed','sending','accepted','uncertain','review');
alter table public.marketplace_media_assets enable row level security;
alter table public.marketplace_media_jobs enable row level security;
revoke all on public.marketplace_media_assets,public.marketplace_media_jobs from public,anon,authenticated;
grant select,insert,update on public.marketplace_media_assets,public.marketplace_media_jobs to service_role;
-- The worker uses a separate, purpose-restricted Vault credential, never an ERP user's JWT.
do $$ begin
 if exists(select 1 from vault.secrets where name='marketplace_media_worker_token') then
   raise exception 'existing_media_token_requires_review';
 end if;
 perform vault.create_secret(replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),'marketplace_media_worker_token','Media-only manual queue worker');
end $$;
create function public.marketplace_media_worker_authorized(candidate text)
returns boolean language sql stable security invoker set search_path=pg_catalog,vault,pg_temp
as $$
 select coalesce(candidate ~ '^[a-f0-9]{64}$' and exists(
   select 1 from vault.decrypted_secrets where name='marketplace_media_worker_token'
   and sha256(convert_to(decrypted_secret,'UTF8'))=sha256(convert_to(candidate,'UTF8'))
 ),false)
$$;
revoke all on function public.marketplace_media_worker_authorized(text) from public,anon,authenticated;
grant execute on function public.marketplace_media_worker_authorized(text) to service_role;
-- Deliberate privileged dispatch. Nothing calls this on a timer. The worker atomically claims the job.
create function public.marketplace_media_dispatch(p_id uuid,p_phase text)
returns bigint language plpgsql security definer set search_path=pg_catalog,public,vault,net,pg_temp
as $$
declare request_id bigint;
begin
 if not exists(select 1 from public.marketplace_media_jobs where id=p_id and
   ((p_phase='preview' and state='draft') or (p_phase='publish' and state='previewed') or
    (p_phase='verify' and state in ('accepted','uncertain','review'))))
 then raise exception 'media_job_not_ready'; end if;
 select net.http_post(
  url:='https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/marketplace-media-worker',
  body:=jsonb_build_object('id',p_id,'phase',p_phase),
  headers:=jsonb_build_object('Content-Type','application/json','X-Media-Worker-Token',decrypted_secret),
  timeout_milliseconds:=120000)
 into request_id from vault.decrypted_secrets where name='marketplace_media_worker_token';
 if request_id is null then raise exception 'media_dispatch_unavailable'; end if;
 return request_id;
end $$;
revoke all on function public.marketplace_media_dispatch(uuid,text) from public,anon,authenticated;
grant execute on function public.marketplace_media_dispatch(uuid,text) to service_role;
commit;
