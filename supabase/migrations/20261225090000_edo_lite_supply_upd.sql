-- Candidate only; apply after owner approves migration. No live document creation.
create table if not exists public.edo_lite_supply_upd (
  id uuid primary key default gen_random_uuid(),
  selection_id uuid not null unique references public.chz_fbo_intro_documents(id),
  original_filename text not null,
  filename text not null,
  xml_base64 text not null,
  file_hash text not null unique check (file_hash ~ '^[0-9a-f]{64}$'),
  order_number text not null unique,
  document_number text not null,
  document_date text not null,
  quantity integer not null check (quantity > 0),
  codes_hash text not null,
  seller_inn text not null,
  recipient_inn text not null,
  edo_id uuid unique,
  returned_xml_base64 text,
  returned_hash text,
  status text not null default 'imported' check (status in ('imported','uploading','draft_received','ready_to_sign','sending','sent','delivered_no_signature','delivered_awaiting_recipient','recipient_signed','needs_review','uncertain')),
  upstream_status integer,
  last_error text,
  created_at timestamptz not null default now(),
  checked_at timestamptz not null default now(),
  signing_actor uuid,
  signing_requested_at timestamptz
);
alter table public.edo_lite_supply_upd enable row level security;
revoke all on public.edo_lite_supply_upd from anon, authenticated;
grant select, insert, update on public.edo_lite_supply_upd to service_role;

-- Separate unified True API credential, never returned to browsers.
create table if not exists public.edo_lite_auth_state (
  user_id uuid primary key,
  unified_token uuid,
  expires_at timestamptz,
  challenge_id uuid,
  challenge_expires_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.edo_lite_auth_state enable row level security;
revoke all on public.edo_lite_auth_state from anon, authenticated;
grant select, insert, update on public.edo_lite_auth_state to service_role;
