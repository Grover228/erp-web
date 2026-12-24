-- ERP Supabase only. Isolated read-only config getter, not customer data.
create function public.ozon_delivery_owner_pilot_config()
returns jsonb language plpgsql security definer set search_path='' as $$
declare flag text; k text; u text; h text;
begin
  select decrypted_secret into flag from vault.decrypted_secrets where name='streetstream_draft_owner_pilot_enabled';
  if flag is distinct from 'true' then return jsonb_build_object('enabled',false); end if;
  select decrypted_secret into k from vault.decrypted_secrets where name='streetstream_order_quote_hmac';
  select decrypted_secret into u from vault.decrypted_secrets where name='streetstream_draft_test_user_id';
  select decrypted_secret into h from vault.decrypted_secrets where name='streetstream_draft_test_phone_hmac';
  if k is null or k !~ '^[a-f0-9]{64}$' or h is null or h !~ '^[a-f0-9]{64}$' or u is null or u !~ '^[0-9a-fA-F-]{36}$' then return jsonb_build_object('enabled',false); end if;
  return jsonb_build_object('enabled',true,'key',k,'user_id',u,'contact_hmac',h);
end;$$;
revoke all on function public.ozon_delivery_owner_pilot_config() from public,anon,authenticated,service_role;
grant execute on function public.ozon_delivery_owner_pilot_config() to service_role;
