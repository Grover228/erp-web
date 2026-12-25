export function returnPickupPayload(count){
 if(!Number.isSafeInteger(count)||count<1)throw Error("No confirmed pickup returns");
 return {title:"Стритстрим ERP · Возвраты ФБС",body:`Готово к получению: ${count}. Проверьте возвраты в Ozon.`,url:"/?erp_screen=ozon&ozon_tab=return-acceptance",tag:"erp-fbs-return-pickup",renotify:true};
}
function rows(result){if(result.error||!Array.isArray(result.data))throw Error("Pickup query unavailable");return result.data}
export async function runReturnPickupNotifications(db,pushTo,now=Date.now()){
 const employees=rows(await db.from("employees").select("auth_user_id,app_role,is_active").not("auth_user_id","is",null));
 const byUser=new Map();
 for(const e of employees){const group=byUser.get(e.auth_user_id)||[];group.push(e);byUser.set(e.auth_user_id,group)}
 const admins=[...byUser].filter(([,a])=>a.length===1&&a[0].is_active===true&&a[0].app_role==="admin").map(([id])=>id);
 if(!admins.length)return {claimed:0,accepted:0,failed:0};
 const devices=rows(await db.from("erp_push_subscriptions").select("id,user_id,endpoint,p256dh,auth").in("user_id",admins).eq("enabled",true));
 let claimed=0,accepted=0,failed=0;
 for(const sub of devices){
  const items=rows(await db.rpc("erp_claim_fbs_pickup_push",{p_subscription:sub.id,p_limit:100}));
  if(!items.length)continue;
  claimed+=items.length;
  const active=[],skipped=[];
  for(const item of items){
   try{
    const [m,r]=await Promise.all([
     db.from("ozon_returns_mirror").select("return_id").eq("seller_client_id",item.seller_client_id).eq("return_id",item.return_id).eq("scheme","FBS").eq("visual_status_code","ArrivedAtReturnPlace").eq("status_changed_at",item.status_changed_at).gte("observed_at",new Date(now-7200000).toISOString()).lte("observed_at",new Date(now).toISOString()).limit(1),
     db.from("ozon_stock_return_receipts").select("return_id").eq("seller_client_id",item.seller_client_id).eq("return_id",item.return_id).eq("scheme","FBS").limit(1)
    ]);
    if(rows(m).length===1&&rows(r).length===0)active.push(item.claim_key);else skipped.push(item.claim_key);
   }catch{/* uncertainty: preserve the durable claim, never blindly retry */failed++}
  }
  async function finish(keys,state){
   if(!keys.length)return;
   const d=await db.from("erp_return_pickup_push_claims").update({state,finished_at:new Date().toISOString()}).eq("subscription_id",sub.id).in("claim_key",keys).eq("state","claimed");
   if(d.error)console.error("Return pickup delivery outcome not persisted",{subscriptionId:sub.id});
  }
  await finish(skipped,"skipped");
  if(active.length){
   let state="failed";
   try{
    // Recheck the exact active admin and subscription after claiming and before network.
    const [employee,device]=await Promise.all([
      db.from("employees").select("auth_user_id,app_role,is_active").eq("auth_user_id",sub.user_id).limit(2),
      db.from("erp_push_subscriptions").select("id,user_id,endpoint,p256dh,auth,enabled").eq("id",sub.id).eq("user_id",sub.user_id).eq("enabled",true).limit(1)
    ]);
    const staff=rows(employee),current=rows(device);
    if(staff.length===1&&staff[0].app_role==="admin"&&staff[0].is_active===true&&current.length===1){
      const delivered=await pushTo(current,returnPickupPayload(active.length));
      if(delivered.succeeded===1){state="accepted";accepted++}else failed++;
    }else state="skipped";
   }catch{failed++}
   await finish(active,state);
  }
 }
 return {claimed,accepted,failed};
}
