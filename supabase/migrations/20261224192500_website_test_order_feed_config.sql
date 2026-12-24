-- Candidate only: ERP Supabase project. No customer/stock tables changed.
create function public.website_test_order_feed_config()
returns jsonb language plpgsql security definer set search_path='' as $$
declare k text; flag text;
begin
 select decrypted_secret into flag from vault.decrypted_secrets where name='streetstream_website_test_feed_enabled';
 if flag is distinct from 'true' then return jsonb_build_object('enabled',false); end if;
 select decrypted_secret into k from vault.decrypted_secrets where name='streetstream_website_test_feed_hmac';
 if k is null or k!~'^[a-f0-9]{64}$' then return jsonb_build_object('enabled',false); end if;
 return jsonb_build_object('enabled',true,'key',k);
end;$$;
revoke all on function public.website_test_order_feed_config() from public,anon,authenticated,service_role;
grant execute on function public.website_test_order_feed_config() to service_role;
