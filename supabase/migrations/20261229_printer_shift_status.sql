-- Only a high-entropy registered printer token can access this boolean wake signal.
create function public.printer_shift_status_v1()
returns jsonb language plpgsql security definer
set search_path = pg_catalog
as $$
declare
  v_headers jsonb := coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
  v_token text := coalesce(v_headers->>'x-printer-token','');
  v_agent uuid;
  v_shift boolean;
  v_pending boolean;
begin
  if length(v_token) < 32 or length(v_token) > 512 then
    raise sqlstate 'PT401' using message='Invalid printer credential';
  end if;
  select id into v_agent from public.printer_agents
    where token_hash=encode(extensions.digest(v_token,'sha256'),'hex')
      and code='xprinter-main' and is_active=true;
  if v_agent is null then raise sqlstate 'PT401' using message='Invalid printer credential'; end if;
  select exists(select 1 from public.employee_shifts where status='open' and closed_at is null) into v_shift;
  select exists(select 1 from public.print_jobs where printer_code='xprinter-main' and status='pending'
    and job_type in ('qr','test','chz_labels','product_labels')) into v_pending;
  update public.printer_agents set last_seen_at=now() where id=v_agent and (last_seen_at is null or last_seen_at < now()-interval '45 seconds');
  return jsonb_build_object('ok',true,'shiftOpen',v_shift,'pending',v_pending);
end $$;
revoke all on function public.printer_shift_status_v1() from public, authenticated;
grant execute on function public.printer_shift_status_v1() to anon;
