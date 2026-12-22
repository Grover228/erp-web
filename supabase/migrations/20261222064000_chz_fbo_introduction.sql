-- Independent journal. Existing warehouse, production, FBS and CHZ tables are unchanged.
create table public.chz_fbo_intro_documents (
 id uuid primary key default gen_random_uuid(),
 created_by uuid not null,
 route text not null check(route in ('warehouse','pvz_direct','pvz_crossdock')),
 boxes jsonb not null,
 summary jsonb not null,
 document_text text not null,
 status text not null default 'draft' check(status in ('draft','submitting','submitted','confirmed','rejected','uncertain','already_introduced')),
 external_id text unique,
 upstream_status text,
 detail text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table public.chz_fbo_intro_batch_claims (
 batch_id uuid primary key references public.production_batches(id),
 document_id uuid not null references public.chz_fbo_intro_documents(id),
 created_at timestamptz not null default now()
);
alter table public.chz_fbo_intro_documents enable row level security;
alter table public.chz_fbo_intro_batch_claims enable row level security;
revoke all on public.chz_fbo_intro_documents,public.chz_fbo_intro_batch_claims from public,anon,authenticated;
grant select,insert,update on public.chz_fbo_intro_documents to service_role;
grant select,insert on public.chz_fbo_intro_batch_claims to service_role;
create index chz_fbo_intro_documents_created_by_idx on public.chz_fbo_intro_documents(created_by,created_at desc);
