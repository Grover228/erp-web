-- Service-only candidate lookup and atomic rotation.
create function public.ozon_api_read_seller_candidate(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select d.decrypted_secret::jsonb
 from public.ozon_api_connection_versions v join vault.decrypted_secrets d on d.id=v.secret_id
 where v.id=p_id and v.provider='seller' and v.status='staged' and v.expiry>=current_date;
$$;
revoke all on function public.ozon_api_read_seller_candidate(uuid) from public,anon,authenticated;
grant execute on function public.ozon_api_read_seller_candidate(uuid) to service_role;

create function public.ozon_api_activate_seller(p_id uuid,p_expected_active uuid,p_expiry date)
returns void language plpgsql security definer set search_path='' as $$
declare v_active uuid;
begin
 perform pg_advisory_xact_lock(197344882);
 select id into v_active from public.ozon_api_connection_versions where provider='seller' and status='active';
 if v_active is distinct from p_expected_active then raise exception 'active key changed'; end if;
 if p_expiry is null or p_expiry <= current_date or not exists(select 1 from public.ozon_api_connection_versions where id=p_id and provider='seller' and status='staged') then raise exception 'candidate invalid'; end if;
 update public.ozon_api_connection_versions set status='retired' where provider='seller' and status='active';
 update public.ozon_api_connection_versions set status='active', expiry=p_expiry, verified_at=clock_timestamp() where id=p_id;
end; $$;
revoke all on function public.ozon_api_activate_seller(uuid,uuid,date) from public,anon,authenticated;
grant execute on function public.ozon_api_activate_seller(uuid,uuid,date) to service_role;

-- Revert a failed first activation to the existing legacy connection (or restore the prior managed version).
create function public.ozon_api_rollback_seller(p_failed uuid,p_previous uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(197344882);
 if not exists(select 1 from public.ozon_api_connection_versions where id=p_failed and provider='seller' and status='active') then raise exception 'active key changed'; end if;
 if p_previous is not null and not exists(select 1 from public.ozon_api_connection_versions where id=p_previous and provider='seller' and status='retired' and expiry>=current_date) then raise exception 'previous key unavailable'; end if;
 update public.ozon_api_connection_versions set status='staged' where id=p_failed and provider='seller';
 if p_previous is not null then update public.ozon_api_connection_versions set status='active' where id=p_previous and provider='seller'; end if;
end; $$;
revoke all on function public.ozon_api_rollback_seller(uuid,uuid) from public,anon,authenticated;
grant execute on function public.ozon_api_rollback_seller(uuid,uuid) to service_role;
