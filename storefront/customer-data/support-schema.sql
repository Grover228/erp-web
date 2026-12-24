begin;
create table public.support_sessions(id uuid primary key default gen_random_uuid(),token_hash bytea not null unique,created_at timestamptz not null default now(),updated_at timestamptz not null default now());
create table public.support_messages(id bigint generated always as identity primary key,session_id uuid not null references public.support_sessions(id) on delete restrict, sender text not null check(sender in ('visitor','staff')),body text not null check(char_length(body) between 1 and 1000), created_at timestamptz not null default now());
create index support_messages_session_id on public.support_messages(session_id,id);
alter table public.support_sessions enable row level security;
alter table public.support_messages enable row level security;
revoke all on public.support_sessions,public.support_messages from anon,authenticated;
create function public.support_send(p_token text,p_body text) returns bigint language plpgsql security definer set search_path='' as $$
declare h bytea; sid uuid; mid bigint; body_clean text:=btrim(p_body); last_sent timestamptz;
begin
if p_token is null or p_token !~ '^[0-9a-f]{64}$' or body_clean is null or char_length(body_clean) not between 1 and 1000 then raise exception 'invalid_message'; end if;
h:=extensions.digest(p_token,'sha256');
select id into sid from public.support_sessions where token_hash=h;
if sid is null then
 perform pg_advisory_xact_lock(4521201);
 select id into sid from public.support_sessions where token_hash=h;
 if sid is null then
  if (select count(*) from public.support_sessions where created_at>=now()-interval '1 day')>=50 then raise exception 'support_busy'; end if;
  insert into public.support_sessions(token_hash) values(h) returning id into sid;
 end if;
end if;
perform 1 from public.support_sessions where id=sid for update;
select max(created_at) into last_sent from public.support_messages where session_id=sid and sender='visitor';
if last_sent is not null and last_sent>now()-interval '2 seconds' then raise exception 'wait_a_moment'; end if;
if (select count(*) from public.support_messages where session_id=sid and sender='visitor' and created_at>=now()-interval '1 day')>=30 then raise exception 'support_message_limit'; end if;
if (select count(*) from public.support_messages)>=4000 then raise exception 'support_busy'; end if;
insert into public.support_messages(session_id,sender,body) values(sid,'visitor',body_clean) returning id into mid;
update public.support_sessions set updated_at=now() where id=sid;
return mid;
end $$;
create function public.support_read(p_token text) returns table(id bigint,sender text,body text,created_at timestamptz) language sql stable security definer set search_path='' as $$
 select m.id,m.sender,m.body,m.created_at from public.support_messages m join public.support_sessions s on s.id=m.session_id where p_token ~ '^[0-9a-f]{64}$' and s.token_hash=extensions.digest(p_token,'sha256') order by m.id desc limit 100
$$;
revoke all on function public.support_send(text,text),public.support_read(text) from public;
grant execute on function public.support_send(text,text),public.support_read(text) to anon,authenticated;
commit;