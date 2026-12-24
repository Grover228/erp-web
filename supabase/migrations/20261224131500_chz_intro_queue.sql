-- Review-only migration: separate "На подпись" journal. No historical backfill.
-- Existing FBO documents/claims stay intact. Guard is defined, not installed; review-only activation SQL is separate.
create table public.chz_intro_queue_documents (
 id uuid primary key default gen_random_uuid(),
 created_by uuid not null,
 status text not null default 'prepared' check(status in ('prepared','submitting','submitted','confirmed','rejected','uncertain','cancelled')),
 document_text text not null,
 code_count integer not null check(code_count between 1 and 1000),
 external_id text unique,
 upstream_status text,
 detail text,
 signed_by uuid,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table public.chz_intro_queue (
 code_id uuid primary key references public.chz_marking_codes(id),
 cis text not null unique,
 batch_id uuid not null references public.production_batches(id),
 article text not null,
 gtin text not null check(gtin ~ '^[0-9]{14}$'),
 source text not null check(source in ('single_scan','batch_scan','fbs_scan')),
 status text not null default 'queued' check(status in ('queued','prepared','submitting','submitted','confirmed','rejected','uncertain','already_introduced','cancelled')),
 document_id uuid references public.chz_intro_queue_documents(id),
 queued_by uuid not null,
 physically_confirmed_at timestamptz not null default now(),
 last_checked_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check((status in ('queued','already_introduced','cancelled') and document_id is null)
    or (status in ('prepared','submitting','submitted','confirmed','rejected','uncertain') and document_id is not null))
);
create index chz_intro_queue_status_idx on public.chz_intro_queue(status,physically_confirmed_at);
create index chz_intro_queue_batch_idx on public.chz_intro_queue(batch_id,status);
create index chz_intro_queue_doc_idx on public.chz_intro_queue(document_id);
alter table public.chz_intro_queue enable row level security;
alter table public.chz_intro_queue_documents enable row level security;
revoke all on table public.chz_intro_queue,public.chz_intro_queue_documents from public,anon,authenticated;
grant select on table public.chz_intro_queue,public.chz_intro_queue_documents to service_role;

-- Same transaction lock for FBS queue admission and a whole-batch FBO claim.
-- FBO is unchanged unless it attempts to claim an already active queue batch.
create or replace function public.chz_intro_lock_batch(p_batch uuid) returns void
language sql security definer set search_path=pg_catalog,public as $$
 select pg_advisory_xact_lock(hashtextextended('chz-intro-batch:'||p_batch::text,0));
$$;
-- Existing FBO claim names a batch; the verified FBO document names the actual CIS subset.
-- Never reserve a whole batch when the two flows contain different codes.
create or replace function public.chz_intro_fbo_document_codes(p_doc uuid) returns text[]
language plpgsql security definer set search_path=pg_catalog,public as $$
declare raw text; body jsonb; codes text[];
begin
 select document_text into raw from public.chz_fbo_intro_documents where id=p_doc;
 if not found or coalesce(raw,'')='' then raise exception 'Состав пересекающегося документа FBO не подтверждён' using errcode='P0001'; end if;
 begin body:=raw::jsonb; exception when invalid_text_representation then raise exception 'Состав пересекающегося документа FBO не подтверждён' using errcode='P0001'; end;
 if body->>'production_type' is distinct from 'OWN_PRODUCTION' or jsonb_typeof(body->'products') is distinct from 'array' then raise exception 'Состав пересекающегося документа FBO не подтверждён' using errcode='P0001'; end if;
 select array_agg(j->>'uit_code') into codes from jsonb_array_elements(body->'products') j;
 if coalesce(cardinality(codes),0)=0 or exists(select 1 from unnest(codes) c where c is null or length(c)<>31) then raise exception 'Состав пересекающегося документа FBO не подтверждён' using errcode='P0001'; end if;
 return codes;
end $$;
create or replace function public.chz_intro_guard_fbo_claim() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare fbo_codes text[];
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Для согласования маркировки FBO требуется READ COMMITTED' using errcode='P0001'; end if;
 perform public.chz_intro_lock_batch(new.batch_id);
 if exists(select 1 from public.chz_intro_queue q where q.batch_id=new.batch_id and q.status in ('queued','prepared','submitting','submitted','rejected','uncertain')) then
   fbo_codes:=public.chz_intro_fbo_document_codes(new.document_id);
   if exists(select 1 from public.chz_intro_queue q where q.batch_id=new.batch_id and q.status in ('queued','prepared','submitting','submitted','rejected','uncertain') and q.cis=any(fbo_codes)) then
     raise exception 'Этот КИЗ уже в очереди На подпись; сначала подтвердите его ввод' using errcode='P0001';
   end if;
 end if;
 return new;
end $$;
-- Read-only readiness and transaction gate. Global lock coordinates admin activation/rollback with queue writers.
create or replace function public.chz_intro_queue_guard_ready() returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select 1 from pg_trigger t where t.tgrelid='public.chz_fbo_intro_batch_claims'::regclass
 and t.tgname='chz_intro_queue_fbo_conflict' and not t.tgisinternal and t.tgenabled in ('O','A')
 and t.tgfoid='public.chz_intro_guard_fbo_claim()'::regprocedure);
$$;
create or replace function public.chz_intro_queue_require_guard() returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Для очереди маркировки требуется READ COMMITTED' using errcode='P0001'; end if;
 perform pg_advisory_xact_lock_shared(hashtextextended('chz-intro-guard-activation',0));
 if not public.chz_intro_queue_guard_ready() then raise exception 'Защита очереди маркировки пока не включена' using errcode='P0001'; end if;
end $$;

-- Only server after explicit physical confirmation and read-only GIS APPLIED check.
-- Re-scanning an existing code is idempotent; never silently replace a claimed code.
create or replace function public.chz_intro_queue_enqueue(p_actor uuid,p_entries jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare b uuid; f uuid; fbo_codes text[]; n integer; inserted_count integer;
begin
 perform public.chz_intro_queue_require_guard();
 if p_actor is null or p_entries is null or jsonb_typeof(p_entries) is distinct from 'array' then raise exception 'Некорректная очередь'; end if;
 n:=jsonb_array_length(p_entries);
 if n<1 or n>1000 then raise exception 'Укажите от 1 до 1000 КИЗ'; end if;
 if (select count(distinct e.code_id) from jsonb_to_recordset(p_entries) e(code_id uuid))<>n then raise exception 'Повтор кода в запросе'; end if;
 for b in select distinct e.batch_id from jsonb_to_recordset(p_entries) e(batch_id uuid) order by e.batch_id loop
   perform public.chz_intro_lock_batch(b);
   for f in select claim.document_id from public.chz_fbo_intro_batch_claims claim where claim.batch_id=b loop
     fbo_codes:=public.chz_intro_fbo_document_codes(f);
     if exists(select 1 from jsonb_to_recordset(p_entries) e(batch_id uuid,cis text) where e.batch_id=b and e.cis=any(fbo_codes)) then raise exception 'Этот КИЗ уже входит в документ FBO'; end if;
   end loop;
 end loop;
 if exists(
   select 1 from jsonb_to_recordset(p_entries) e(code_id uuid,cis text,batch_id uuid,article text,gtin text,source text)
   left join public.chz_marking_codes c on c.id=e.code_id
   left join public.production_batches pb on pb.id=e.batch_id
   where c.id is null or c.production_batch_id is distinct from e.batch_id or c.printed_at is null
     or c.status not in ('printed','applied') or pb.status is distinct from 'done'
     or e.cis is distinct from split_part(case when left(c.code,3)=']d2' then substring(c.code from 4) else c.code end,chr(29),1)
     or length(e.cis)<>31 or e.gtin is null or e.gtin !~ '^[0-9]{14}$' or substring(e.cis from 3 for 14)<>e.gtin
     or coalesce(e.article,'')='' or e.source not in ('single_scan','batch_scan','fbs_scan')
 ) then raise exception 'ERP не подтвердила точный состав маркированной готовой продукции'; end if;
 if exists(select 1 from jsonb_to_recordset(p_entries) e(code_id uuid,cis text,batch_id uuid)
   join public.chz_intro_queue q on q.code_id=e.code_id or q.cis=e.cis
   where q.code_id<>e.code_id or q.cis<>e.cis or q.batch_id<>e.batch_id) then raise exception 'КИЗ уже зарегистрирован иначе'; end if;
 insert into public.chz_intro_queue(code_id,cis,batch_id,article,gtin,source,queued_by)
 select e.code_id,e.cis,e.batch_id,e.article,e.gtin,e.source,p_actor
 from jsonb_to_recordset(p_entries) e(code_id uuid,cis text,batch_id uuid,article text,gtin text,source text)
 on conflict(code_id) do nothing;
 get diagnostics inserted_count=row_count;
 return jsonb_build_object('inserted',inserted_count,'existing',n-inserted_count);
end $$;

-- Reconciliation from a fresh GIS read only. The queue item was never submitted.
create or replace function public.chz_intro_queue_already(p_ids uuid[])
returns integer language plpgsql security definer set search_path=pg_catalog,public as $$
declare n integer;
begin
 if p_ids is null or cardinality(p_ids)=0 then return 0; end if;
 update public.chz_intro_queue set status='already_introduced',last_checked_at=now(),updated_at=now()
 where code_id=any(p_ids) and status='queued' and document_id is null;
 get diagnostics n=row_count;
 if n<>cardinality(p_ids) then raise exception 'Очередь изменилась, обновите состояние'; end if;
 return n;
end $$;

-- Claim exact codes in one database transaction before a document can be signed.
create or replace function public.chz_intro_queue_prepare(p_actor uuid,p_ids uuid[],p_payload text)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare n integer; b uuid; f uuid; fbo_codes text[]; doc uuid; payload jsonb;
begin
 perform public.chz_intro_queue_require_guard();
 n:=cardinality(p_ids);
 if p_actor is null or coalesce(n,0)<1 or n>1000 or p_payload is null then raise exception 'Некорректный документ'; end if;
 if (select count(distinct x) from unnest(p_ids) x)<>n then raise exception 'Повтор КИЗ'; end if;
 payload:=p_payload::jsonb;
 if payload->>'production_type' is distinct from 'OWN_PRODUCTION' or jsonb_typeof(payload->'products') is distinct from 'array'
    or jsonb_array_length(payload->'products')<>n then raise exception 'Неверный состав документа'; end if;
 -- Lock queue rows first to make preparation idempotent across administrators.
 perform 1 from public.chz_intro_queue q where q.code_id=any(p_ids) order by q.code_id for update;
 if (select count(*) from public.chz_intro_queue q where q.code_id=any(p_ids) and q.status='queued' and q.document_id is null)<>n then raise exception 'Коды уже в другом документе или очередь изменилась'; end if;
 for b in select distinct q.batch_id from public.chz_intro_queue q where q.code_id=any(p_ids) order by q.batch_id loop
   perform public.chz_intro_lock_batch(b);
   for f in select claim.document_id from public.chz_fbo_intro_batch_claims claim where claim.batch_id=b loop
     fbo_codes:=public.chz_intro_fbo_document_codes(f);
     if exists(select 1 from public.chz_intro_queue q where q.batch_id=b and q.code_id=any(p_ids) and q.cis=any(fbo_codes)) then raise exception 'Этот КИЗ уже входит в документ FBO'; end if;
   end loop;
 end loop;
 if (select count(distinct p->>'uit_code') from jsonb_array_elements(payload->'products') p)<>n
   or exists(select 1 from jsonb_array_elements(payload->'products') p where not exists(select 1 from public.chz_intro_queue q where q.code_id=any(p_ids) and q.cis=p->>'uit_code')) then
   raise exception 'Документ содержит другой КИЗ';
 end if;
 insert into public.chz_intro_queue_documents(created_by,document_text,code_count) values(p_actor,p_payload,n) returning id into doc;
 update public.chz_intro_queue set document_id=doc,status='prepared',last_checked_at=now(),updated_at=now() where code_id=any(p_ids);
 return doc;
end $$;

-- Explicit cancellation is only for a never-sent prepared draft. Preserve the document audit record.
create or replace function public.chz_intro_queue_cancel_prepared(p_doc uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare n integer; changed integer;
begin
 select code_count into n from public.chz_intro_queue_documents where id=p_doc and status='prepared' for update;
 if not found then raise exception 'Отмена возможна только для неподписанного и неотправленного черновика'; end if;
 update public.chz_intro_queue_documents set status='cancelled',updated_at=now() where id=p_doc;
 update public.chz_intro_queue set status='queued',document_id=null,updated_at=now() where document_id=p_doc and status='prepared';
 get diagnostics changed=row_count;
 if changed<>n then raise exception 'Состав изменился'; end if;
end $$;

-- Exactly one submit claim, BEFORE the first network request. No automatic retry.
create or replace function public.chz_intro_queue_claim_submit(p_doc uuid,p_actor uuid,p_payload text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare n integer; changed integer;
begin
 perform public.chz_intro_queue_require_guard();
 if p_actor is null then raise exception 'Неизвестный подписант'; end if;
 select code_count into n from public.chz_intro_queue_documents where id=p_doc and status='prepared' and document_text=p_payload for update;
 if not found then raise exception 'Документ уже отправляется или состав изменился'; end if;
 update public.chz_intro_queue_documents set status='submitting',signed_by=p_actor,updated_at=now() where id=p_doc;
 update public.chz_intro_queue set status='submitting',updated_at=now() where document_id=p_doc and status='prepared';
 get diagnostics changed=row_count;
 if changed<>n then raise exception 'Состав изменился'; end if;
end $$;

-- Status transitions only using fresh upstream result; uncertain/rejected are not retried.
create or replace function public.chz_intro_queue_transition(p_doc uuid,p_expected text,p_next text,p_external text default null,p_upstream text default null,p_detail text default null)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare n integer; changed integer;
begin
 if not ((p_expected='submitting' and p_next in ('submitted','uncertain')) or (p_expected='submitted' and p_next in ('submitted','confirmed','rejected'))) then raise exception 'Недопустимый переход статуса'; end if;
 if p_next='submitted' and p_expected='submitting' and (p_external is null or p_external !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then raise exception 'Не подтверждён номер документа'; end if;
 select code_count into n from public.chz_intro_queue_documents where id=p_doc and status=p_expected for update;
 if not found then raise exception 'Состояние изменилось'; end if;
 update public.chz_intro_queue_documents set status=p_next,external_id=coalesce(external_id,p_external),upstream_status=coalesce(p_upstream,upstream_status),detail=p_detail,updated_at=now() where id=p_doc;
 update public.chz_intro_queue set status=p_next,last_checked_at=now(),updated_at=now() where document_id=p_doc and status=p_expected;
 get diagnostics changed=row_count;
 if changed<>n then raise exception 'Состав изменился'; end if;
end $$;

revoke all on function public.chz_intro_fbo_document_codes(uuid),public.chz_intro_queue_guard_ready(),public.chz_intro_queue_require_guard(),public.chz_intro_lock_batch(uuid),public.chz_intro_guard_fbo_claim(),public.chz_intro_queue_enqueue(uuid,jsonb),public.chz_intro_queue_already(uuid[]),public.chz_intro_queue_prepare(uuid,uuid[],text),public.chz_intro_queue_cancel_prepared(uuid),public.chz_intro_queue_claim_submit(uuid,uuid,text),public.chz_intro_queue_transition(uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.chz_intro_queue_guard_ready(),public.chz_intro_queue_enqueue(uuid,jsonb),public.chz_intro_queue_already(uuid[]),public.chz_intro_queue_prepare(uuid,uuid[],text),public.chz_intro_queue_cancel_prepared(uuid),public.chz_intro_queue_claim_submit(uuid,uuid,text),public.chz_intro_queue_transition(uuid,text,text,text,text,text) to service_role;

-- Daily, per-recipient durable claim made before push. Never send twice after uncertain outcome.
create table public.chz_intro_reminder_claims (
 user_id uuid not null,
 local_day date not null,
 code_count integer not null check(code_count>=0),
 claimed_at timestamptz not null default now(),
 accepted integer,
 failed integer,
 primary key(user_id,local_day)
);
alter table public.chz_intro_reminder_claims enable row level security;
revoke all on table public.chz_intro_reminder_claims from public,anon,authenticated;
grant select,insert,update on table public.chz_intro_reminder_claims to service_role;
