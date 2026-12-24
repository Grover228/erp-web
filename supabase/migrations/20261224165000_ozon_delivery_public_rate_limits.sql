-- Candidate only: additive rate limiting; apply after review before public rollout.
create table public.ozon_delivery_public_limits (
  subject_hash text not null check(length(subject_hash) between 1 and 64),
  action text not null check(action in ('points','quote')),
  window_start timestamptz not null,
  hits int not null check(hits>0),
  primary key(subject_hash,action,window_start)
);
create index ozon_delivery_public_limits_window_idx on public.ozon_delivery_public_limits(window_start);
alter table public.ozon_delivery_public_limits enable row level security;
revoke all on public.ozon_delivery_public_limits from public,anon,authenticated,service_role;
create function public.ozon_delivery_public_allow(p_subject text,p_action text)
returns boolean language plpgsql security definer set search_path='' as $$
declare w timestamptz:=date_trunc('minute',clock_timestamp()); cap integer; hit integer; glob integer;
begin
 if p_subject is null or p_action is null or p_subject !~ '^[a-f0-9]{64}$' or p_action not in ('points','quote') then return false; end if;
 -- Serialize only this tiny limiter per action; prevent denied IPs creating rows after global cap.
 perform pg_advisory_xact_lock(830965,case p_action when 'points' then 1 else 2 end);
 select hits into glob from public.ozon_delivery_public_limits where subject_hash='global' and action=p_action and window_start=w;
 if coalesce(glob,0)>=(case p_action when 'points' then 120 else 30 end) then return false; end if;
 cap:=case p_action when 'points' then 20 else 4 end;
 delete from public.ozon_delivery_public_limits where window_start<w-interval '5 minutes';
 insert into public.ozon_delivery_public_limits values(p_subject,p_action,w,1)
 on conflict(subject_hash,action,window_start) do update set hits=ozon_delivery_public_limits.hits+1 where ozon_delivery_public_limits.hits<cap
 returning hits into hit;
 if hit is null then return false; end if;
 insert into public.ozon_delivery_public_limits values('global',p_action,w,1)
 on conflict(subject_hash,action,window_start) do update set hits=ozon_delivery_public_limits.hits+1 where ozon_delivery_public_limits.hits<(case p_action when 'points' then 120 else 30 end)
 returning hits into glob;
 return glob is not null;
end;$$;
revoke all on function public.ozon_delivery_public_allow(text,text) from public,anon,authenticated;
grant execute on function public.ozon_delivery_public_allow(text,text) to service_role;
