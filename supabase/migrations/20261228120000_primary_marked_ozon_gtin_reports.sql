-- Official Seller marking report evidence. No stock, order, or code mutation.
create table public.primary_marked_ozon_gtin_reports(
 id uuid primary key default gen_random_uuid(),
 seller text not null check(seller='2755428'),
 source text not null default 'ozon_marking_report_xlsx' check(source='ozon_marking_report_xlsx'),
 source_sha256 text not null check(source_sha256~'^[a-f0-9]{64}$'),
 report_rows jsonb not null check(jsonb_typeof(report_rows)='array' and jsonb_array_length(report_rows) between 1 and 1000),
 imported_by uuid not null,
 observed_at timestamptz not null default now(),
 valid_until timestamptz not null default now()+interval '7 days',
 check(valid_until=observed_at+interval '7 days'),
 unique(seller,source_sha256)
);
create index primary_marked_ozon_gtin_report_latest on public.primary_marked_ozon_gtin_reports(seller,observed_at desc);
alter table public.primary_marked_ozon_gtin_reports enable row level security;
revoke all on public.primary_marked_ozon_gtin_reports from public,anon,authenticated,service_role;
grant select on public.primary_marked_ozon_gtin_reports to service_role;
create or replace function public.primary_marked_ozon_gtin_report_import(p_seller text,p_actor uuid,p_sha text,p_rows jsonb)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare result uuid;
begin
 if p_seller<>'2755428' or p_sha !~ '^[a-f0-9]{64}$' or jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)<1 or jsonb_array_length(p_rows)>1000 or not exists(select 1 from public.employees where auth_user_id=p_actor and app_role='admin' and is_active) then raise exception 'Отчёт не подтверждён';end if;
 if exists(select 1 from jsonb_to_recordset(p_rows) r(article text,sku text,gtins jsonb,tnved text,eligible boolean)
 where r.article is null or length(r.article)<1 or length(r.article)>255 or r.sku is null or r.sku !~ '^[1-9][0-9]{0,19}$' or r.eligible is null or jsonb_typeof(r.gtins)<>'array' or jsonb_array_length(r.gtins)>30 or r.tnved is not null and r.tnved !~ '^[0-9]{10}$'
 or exists(select 1 from jsonb_array_elements_text(r.gtins) gtin where gtin !~ '^[0-9]{14}$')
 or r.eligible and (r.tnved is null or jsonb_array_length(r.gtins)<1))
 or (select count(distinct r.article) from jsonb_to_recordset(p_rows) r(article text))<>jsonb_array_length(p_rows)
 or (select count(distinct r.sku) from jsonb_to_recordset(p_rows) r(sku text))<>jsonb_array_length(p_rows) then raise exception 'Некорректные строки отчёта';end if;
 insert into public.primary_marked_ozon_gtin_reports(seller,source_sha256,report_rows,imported_by) values(p_seller,p_sha,p_rows,p_actor)
 on conflict(seller,source_sha256) do nothing returning id into result;
 if result is null then select id into strict result from public.primary_marked_ozon_gtin_reports where seller=p_seller and source_sha256=p_sha;end if;
 return result;
end $$;
revoke all on function public.primary_marked_ozon_gtin_report_import(text,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.primary_marked_ozon_gtin_report_import(text,uuid,text,jsonb) to service_role;
