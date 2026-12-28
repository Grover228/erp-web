-- Review candidate only: durable one-shot binding journal for the exact FBS pilot.
-- The existing central introduction admission and queue remain authoritative.
create table public.chz_fbs_hat_pilot_binding (
 code_id uuid primary key references public.chz_intro_fbs_admissions(code_id),
 seller_client_id text not null check(seller_client_id='2755428'),
 posting_number text not null check(posting_number ~ '^[0-9]+-[0-9]+-[0-9]+$' and length(posting_number)<=80),
 sku text not null check(sku='2686526088'),
 warehouse_id bigint not null check(warehouse_id=1020005000144499),
 claimed_by uuid not null, claimed_at timestamptz not null default now(),
 status text not null default 'binding' check(status in ('binding','bound','uncertain')),
 confirmed_at timestamptz, check((status='bound')=(confirmed_at is not null)),
 unique(seller_client_id,posting_number)
);
alter table public.chz_fbs_hat_pilot_binding enable row level security;
revoke all on public.chz_fbs_hat_pilot_binding from public,anon,authenticated;
grant select on public.chz_fbs_hat_pilot_binding to service_role;
create or replace function public.chz_fbs_hat_pilot_claim(p_code uuid,p_seller text,p_posting text,p_actor uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 perform public.chz_intro_queue_require_guard();
 if p_actor is null then raise exception 'Неизвестный оператор';end if;
 if not exists(select 1 from public.chz_intro_fbs_admissions a join public.chz_intro_queue q on q.code_id=a.code_id
     left join public.chz_intro_queue_documents d on d.id=q.document_id
     where a.code_id=p_code and a.seller_client_id=p_seller and a.posting_number=p_posting
       and a.sku='2686526088' and a.warehouse_id=1020005000144499 and q.article='bini-black-54'
       and ((q.status='confirmed' and d.status='confirmed' and d.code_count=1) or q.status='already_introduced'))
 then raise exception 'Ввод одного точного КИЗ не подтверждён';end if;
 insert into public.chz_fbs_hat_pilot_binding(code_id,seller_client_id,posting_number,sku,warehouse_id,claimed_by)
 values(p_code,p_seller,p_posting,'2686526088',1020005000144499,p_actor);
end $$;
create or replace function public.chz_fbs_hat_pilot_finish(p_code uuid,p_next text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if p_next not in ('bound','uncertain') then raise exception 'Некорректное состояние';end if;
 update public.chz_fbs_hat_pilot_binding set status=p_next,confirmed_at=case when p_next='bound' then now() end
 where code_id=p_code and status='binding';
 if not found then raise exception 'Состояние изменилось';end if;
end $$;
revoke all on function public.chz_fbs_hat_pilot_claim(uuid,text,text,uuid),public.chz_fbs_hat_pilot_finish(uuid,text) from public,anon,authenticated;
grant execute on function public.chz_fbs_hat_pilot_claim(uuid,text,text,uuid),public.chz_fbs_hat_pilot_finish(uuid,text) to service_role;
