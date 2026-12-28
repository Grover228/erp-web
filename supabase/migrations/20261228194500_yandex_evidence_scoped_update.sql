-- Scoped evidence invalidation; required by production safeupdate. No data is changed at migration time.
begin;
CREATE OR REPLACE FUNCTION public.yandex_badge_fbs_store_evidence(p_lease uuid, p_rows jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$ declare c public.yandex_badge_fbs_control%rowtype;v jsonb;ts timestamptz;begin
 select * into strict c from public.yandex_badge_fbs_control where campaign_id=143647382 for update;
 if not c.enabled or c.sync_lease_id is distinct from p_lease or c.sync_lease_until<now() then raise exception 'sync_lease_invalid';end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>500 then raise exception 'invalid_catalog_evidence';end if;
 update public.yandex_badge_fbs_evidence set eligible=false where eligible is true;
 for v in select value from jsonb_array_elements(p_rows) loop
  ts:=(v->>'observed_at')::timestamptz;
  if ts not between now()-interval '3 minutes' and now() or v->>'warehouse_id' is distinct from '1745795' or not exists(select 1 from public.items where id=(v->>'item_id')::uuid and article=v->>'article' and is_active and item_type='resale_product' and article ilike 'led-%') or (select count(*) from public.items where article=v->>'article' and is_active)<>1 then raise exception 'invalid_catalog_scope';end if;
  insert into public.yandex_badge_fbs_evidence(item_id,article,warehouse_id,remote_free,remote_status,observed_at,eligible)
  values((v->>'item_id')::uuid,v->>'article',1745795,(v->>'remote_free')::integer,v->>'remote_status',ts,(v->>'eligible')::boolean)
  on conflict(item_id) do update set article=excluded.article,warehouse_id=excluded.warehouse_id,remote_free=excluded.remote_free,remote_status=excluded.remote_status,observed_at=excluded.observed_at,eligible=excluded.eligible;
 end loop;return true;
end $function$;
commit;
