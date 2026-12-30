-- Additive, isolated, service role only; no existing tables are changed.
begin;
create table public.vk_community_key_versions(
 id uuid primary key default gen_random_uuid(),secret_id uuid not null unique,
 state text not null check(state in ('verified','retired')),group_id bigint not null check(group_id between 1 and 999999999999999),
 screen_name text not null check(screen_name ~ '^[a-zA-Z0-9_.]{2,80}$'),
 group_name text not null check(length(group_name) between 1 and 160),
 permissions_mask bigint not null check(permissions_mask>=0),
 verified_at timestamptz not null default now()
);
alter table public.vk_community_key_versions enable row level security;
revoke all on public.vk_community_key_versions from public,anon,authenticated,service_role;
create unique index vk_community_one_verified on public.vk_community_key_versions(state) where state='verified';
create function public.vk_community_status() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',id,'group_id',group_id,'screen_name',screen_name,'group_name',group_name,'permissions_mask',permissions_mask,'verified_at',verified_at)
 from public.vk_community_key_versions where state='verified';
$$;
create function public.vk_community_read(p_expected_id uuid) returns text language sql stable security definer set search_path='' as $$
 select s.decrypted_secret from public.vk_community_key_versions v join vault.decrypted_secrets s on s.id=v.secret_id where v.state='verified' and v.id=p_expected_id;
$$;
create function public.vk_community_stage(p_token text,p_group_id bigint,p_screen_name text,p_group_name text,p_permissions_mask bigint,p_expected_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare current_id uuid; new_id uuid:=gen_random_uuid(); sid uuid; stamp timestamptz:=now();
begin
 if p_token is null or length(p_token) not between 32 and 512 or p_token !~ '^[A-Za-z0-9_.-]+$' or p_group_id is null or p_group_id not between 1 and 999999999999999 or p_screen_name is null or p_screen_name !~ '^[a-zA-Z0-9_.]{2,80}$' or p_group_name is null or length(p_group_name) not between 1 and 160 or position(p_token in p_group_name)>0 or position(p_token in p_screen_name)>0 or p_permissions_mask is null or p_permissions_mask<0 then raise exception 'invalid credential';end if;
 perform pg_advisory_xact_lock(712034922);
 select id into current_id from public.vk_community_key_versions where state='verified';
 if current_id is distinct from p_expected_id then raise exception 'connection changed' using errcode='40001';end if;
 sid:=vault.create_secret(p_token,'vk_community_'||new_id::text,'ERP verified VK community credential');
 update public.vk_community_key_versions set state='retired' where state='verified';
 insert into public.vk_community_key_versions(id,secret_id,state,group_id,screen_name,group_name,permissions_mask,verified_at) values(new_id,sid,'verified',p_group_id,p_screen_name,p_group_name,p_permissions_mask,stamp);
 return jsonb_build_object('id',new_id,'group_id',p_group_id,'screen_name',p_screen_name,'group_name',p_group_name,'permissions_mask',p_permissions_mask,'verified_at',stamp);
end;$$;
revoke all on function public.vk_community_status() from public,anon,authenticated;
revoke all on function public.vk_community_read(uuid) from public,anon,authenticated;
revoke all on function public.vk_community_stage(text,bigint,text,text,bigint,uuid) from public,anon,authenticated;
grant execute on function public.vk_community_status(),public.vk_community_read(uuid),public.vk_community_stage(text,bigint,text,text,bigint,uuid) to service_role;
commit;
