-- Store document descriptions once and link them to exact manufactured product IDs.
-- No product, stock, or Ozon data is changed and no old document is inferred.
begin;

create table public.erp_product_documents (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('declaration', 'certificate', 'other')),
  document_number text not null check (
    document_number = btrim(document_number) and char_length(document_number) between 1 and 140
  ),
  title text check (title is null or char_length(btrim(title)) between 1 and 160),
  issued_on date,
  valid_until date,
  source_url text check (
    source_url is null or (
      char_length(source_url) <= 2048 and position(chr(92) in source_url) = 0
      and source_url ~ '^https://[[:alnum:]][^/?#@[:space:]]*([/?#][^[:space:]]*)?$'
    )
  ),
  created_at timestamptz not null default now(),
  check (issued_on is null or valid_until is null or valid_until >= issued_on)
);

create unique index erp_product_documents_kind_number_key
  on public.erp_product_documents (kind, lower(document_number));

create table public.erp_product_document_links (
  product_id uuid references public.products (id) on delete cascade,
  document_id uuid references public.erp_product_documents (id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (product_id, document_id)
);

create index erp_product_document_links_document_idx on public.erp_product_document_links (document_id);

alter table public.erp_product_documents enable row level security;
alter table public.erp_product_document_links enable row level security;
revoke all on public.erp_product_documents, public.erp_product_document_links from public, anon, authenticated;

-- Read like the directories; modify like the existing products table.
grant select, insert on public.erp_product_documents to authenticated;
grant select, insert, delete on public.erp_product_document_links to authenticated;

create policy erp_product_documents_directory_read on public.erp_product_documents
  for select to authenticated using (
    exists (
      select 1 from public.employees e
      where e.auth_user_id = (select auth.uid())
        and (coalesce(nullif(e.app_role, ''), e.role) in ('admin', 'manager') or e.can_manage_directories is true)
    )
  );

create policy erp_product_document_links_directory_read on public.erp_product_document_links
  for select to authenticated using (
    exists (
      select 1 from public.employees e
      where e.auth_user_id = (select auth.uid())
        and (coalesce(nullif(e.app_role, ''), e.role) in ('admin', 'manager') or e.can_manage_directories is true)
    )
  );

create policy erp_product_documents_admin_insert on public.erp_product_documents
  for insert to authenticated with check ((select public.erp_is_admin()));

create policy erp_product_document_links_admin_insert on public.erp_product_document_links
  for insert to authenticated with check ((select public.erp_is_admin()));

create policy erp_product_document_links_admin_delete on public.erp_product_document_links
  for delete to authenticated using ((select public.erp_is_admin()));

-- The new document and its first product link are saved or rolled back together.
create function public.erp_add_product_document(
  p_product_id uuid, p_kind text, p_number text, p_title text,
  p_issued_on date, p_valid_until date, p_source_url text
)
returns uuid
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_document_id uuid;
begin
  if not coalesce(public.erp_is_admin(), false) then
    raise exception 'Недостаточно прав' using errcode = '42501';
  end if;
  insert into public.erp_product_documents (
    kind, document_number, title, issued_on, valid_until, source_url
  ) values (
    p_kind, btrim(p_number), nullif(btrim(p_title), ''), p_issued_on, p_valid_until,
    nullif(btrim(p_source_url), '')
  ) returning id into v_document_id;

  insert into public.erp_product_document_links (product_id, document_id)
  values (p_product_id, v_document_id);

  return v_document_id;
end
$$;

revoke all on function public.erp_add_product_document(uuid,text,text,text,date,date,text)
  from public, anon, authenticated;
grant execute on function public.erp_add_product_document(uuid,text,text,text,date,date,text)
  to authenticated;

commit;
