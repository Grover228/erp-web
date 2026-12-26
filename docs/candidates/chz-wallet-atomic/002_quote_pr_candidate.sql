-- NON-PRODUCTION, after 001. No old data / grants / enabled flags changed.
begin;
create function public.chz_wallet_quote_v1(p_product uuid,p_tech_card uuid,p_quantity numeric)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cfg public.chz_wallet_settings%rowtype; pol public.chz_marking_product_policy%rowtype;
  rate public.chz_marking_rate_evidence%rowtype; item jsonb; lines jsonb:='[]'; count_codes bigint:=0;
  k bigint; this_gtin text; n bigint; rate_cents int:=61; quote_status text:='planned_unverified'; rate_id uuid;
  check_count integer; seen_gtin text[]:='{}';
begin
 if auth.uid() is null or not public.erp_is_admin() then raise exception 'owner_admin_required'; end if;
 select * into cfg from public.chz_wallet_settings where group_id=1 and enabled and cutover_at<=now();
 if not found then raise exception 'wallet_disabled'; end if;
 if p_quantity is null or p_quantity<=0 or p_quantity<>trunc(p_quantity) or p_quantity>1000000 then raise exception 'invalid_quantity'; end if;
 if not exists(select 1 from public.tech_cards t join public.products p on p.id=t.product_id where t.id=p_tech_card and t.product_id=p_product and t.is_active and p.is_active) then raise exception 'tech_card_changed'; end if;
 select * into pol from public.chz_marking_product_policy where product_id=p_product and tech_card_id=p_tech_card and effective_at<=now() and verified_at<=now() order by revision desc limit 1;
 if not found then return jsonb_build_object('kind','outside_pilot','productId',p_product,'techCardId',p_tech_card,'quantity',p_quantity); end if;
 if not pol.marked then
   if jsonb_array_length(pol.verified_gtin_lines)<>0 or pol.consumable_id is not null then raise exception 'unmarked_policy_conflict'; end if;
   return jsonb_build_object('kind','unmarked','productId',p_product,'techCardId',p_tech_card,'quantity',p_quantity,'policyId',pol.id,'rateEvidenceId',null,'status','planned_unverified','unitKopecks',61,'qty',0,'plannedKopecks',0,'consumableId',null,'lines','[]'::jsonb);
 end if;
 select * into rate from public.chz_marking_rate_evidence where group_id=1 and currency='RUB' and effective_at<=now() and verified_at<=now() and verified_at>=now()-interval '30 days' and (valid_until is null or valid_until>now()) order by effective_at desc,verified_at desc,id desc limit 1;
 if found then
  if exists(select 1 from public.chz_marking_rate_evidence x where x.group_id=1 and x.effective_at=rate.effective_at and x.verified_at=rate.verified_at and x.unit_kopecks<>rate.unit_kopecks and (x.valid_until is null or x.valid_until>now())) then raise exception 'conflicting_tariff'; end if;
  rate_cents:=rate.unit_kopecks;quote_status:='confirmed';rate_id:=rate.id;
 end if;
 if jsonb_array_length(pol.verified_gtin_lines)=0 or jsonb_array_length(pol.verified_gtin_lines)>30 then raise exception 'unconfirmed_marking_count'; end if;
 for item in select value from jsonb_array_elements(pol.verified_gtin_lines) loop
  this_gtin:=item->>'gtin';
  if this_gtin is null or this_gtin!~'^[0-9]{14}$' or this_gtin=any(seen_gtin) or coalesce(item->>'codesPerUnit','')!~'^[1-9][0-9]{0,3}$' or coalesce(item->>'kind','') not in ('UNIT','KIT') or nullif(item->>'evidenceRef','') is null then raise exception 'invalid_marking_policy'; end if;
  -- For future sets explicit verified policy lines still require confirmed published mapping for each GTIN;
  -- no synthetic kit mapping and no guess based on a product name.
  if not exists(select 1 from public.chz_product_mappings m where m.gtin=this_gtin and m.good_mark_flag and m.good_status='published') then raise exception 'gtin_not_confirmed'; end if;
  if jsonb_array_length(pol.verified_gtin_lines)=1 and (item->>'kind')='UNIT' and not exists(select 1 from public.chz_product_mappings m where m.gtin=this_gtin and m.product_id=p_product and m.good_mark_flag and m.good_status='published') then raise exception 'product_gtin_mismatch'; end if;
  k:=(item->>'codesPerUnit')::bigint;
  n:=p_quantity::bigint*k;
  seen_gtin:=array_append(seen_gtin,this_gtin);
  count_codes:=count_codes+n;
  if count_codes>1000000 then raise exception 'too_many_codes'; end if;
  lines:=lines||jsonb_build_array(jsonb_build_object('gtin',this_gtin,'kind',item->>'kind','qty',n,'unitCents',rate_cents,'plannedCents',n*rate_cents));
 end loop;
 if pol.consumable_id is not null then
  select count(*) into check_count from public.tech_card_consumables where tech_card_id=p_tech_card and consumable_id=pol.consumable_id and quantity*p_quantity=count_codes;
  if check_count<>1 or (select count(*) from public.tech_card_consumables where tech_card_id=p_tech_card and consumable_id=pol.consumable_id)<>1 then raise exception 'marking_consumable_mismatch'; end if;
 end if;
 return jsonb_build_object('kind','marked','productId',p_product,'techCardId',p_tech_card,'quantity',p_quantity,'policyId',pol.id,'rateEvidenceId',rate_id,'status',quote_status,'unitKopecks',rate_cents,'qty',count_codes,'plannedKopecks',count_codes*rate_cents,'consumableId',pol.consumable_id,'lines',lines);
end $$;
create function public.chz_wallet_create_order_v1(p_order jsonb,p_quote jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare calculated jsonb; prod uuid; card uuid; amount numeric; created public.production_orders%rowtype; expected_consumables numeric; marked_id uuid;
begin
 if auth.uid() is null or not public.erp_is_admin() then raise exception 'owner_admin_required'; end if;
 prod:=(p_order->>'product_id')::uuid;card:=(p_order->>'tech_card_id')::uuid;amount:=(p_order->>'quantity')::numeric;
 calculated:=public.chz_wallet_quote_v1(prod,card,amount);
 if calculated<>p_quote or calculated->>'kind'<>'marked' then raise exception 'marking_quote_changed'; end if;
 marked_id:=(calculated->>'consumableId')::uuid;
 select coalesce(sum(tc.quantity*amount*case when tc.consumable_id=marked_id then (calculated->>'unitKopecks')::numeric/100 else coalesce(c.default_price,0) end),0)
 into expected_consumables from public.tech_card_consumables tc join public.consumables c on c.id=tc.consumable_id where tc.tech_card_id=card;
 if marked_id is null then expected_consumables:=expected_consumables+(calculated->>'plannedKopecks')::numeric/100; end if;
 if abs(expected_consumables-(p_order->>'planned_consumables_cost')::numeric)>0.0001 then raise exception 'marking_cost_mismatch'; end if;
 if abs(((p_order->>'planned_materials_cost')::numeric+expected_consumables+(p_order->>'planned_operations_cost')::numeric)-(p_order->>'planned_total_cost')::numeric)>0.0001 then raise exception 'planned_total_mismatch'; end if;
 if coalesce(p_order->>'order_number','')!~'^PR-[0-9]{6}$' or p_order->>'status'<>'draft' then raise exception 'invalid_new_pr'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_order->>'order_number',0));
 if exists(select 1 from public.production_orders where order_number=p_order->>'order_number') then raise exception 'production_order_exists'; end if;
 -- Equivalent order insert only; same application afterwards writes existing child rows and reservations.
 insert into public.production_orders(product_id,tech_card_id,production_plan_item_id,order_number,quantity,status,comment,planned_materials_cost,planned_consumables_cost,planned_operations_cost,planned_total_cost,planned_time_min)
 values(prod,card,(p_order->>'production_plan_item_id')::uuid,p_order->>'order_number',amount,'draft',p_order->>'comment',(p_order->>'planned_materials_cost')::numeric,expected_consumables,(p_order->>'planned_operations_cost')::numeric,(p_order->>'planned_total_cost')::numeric,(p_order->>'planned_time_min')::numeric)
 returning * into created;
 insert into public.chz_pr_cost_snapshot(production_order_id,policy_id,rate_evidence_id,snapshot_at,tariff_status,unit_kopecks,qty,planned_kopecks,lines)
 values(created.id,(calculated->>'policyId')::uuid,(calculated->>'rateEvidenceId')::uuid,now(),calculated->>'status',(calculated->>'unitKopecks')::int,(calculated->>'qty')::int,(calculated->>'plannedKopecks')::bigint,calculated->'lines');
 return to_jsonb(created);
end $$;
-- Disabled, no default execute to client roles. Owner-only grant/review after testing and activation.
revoke all on function public.chz_wallet_quote_v1(uuid,uuid,numeric) from public,anon,authenticated,service_role;
revoke all on function public.chz_wallet_create_order_v1(jsonb,jsonb) from public,anon,authenticated,service_role;
commit;
