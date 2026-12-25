export function signaturePayload(chz,upd,daily=false){
 if(!Number.isSafeInteger(chz)||chz<0||!Number.isSafeInteger(upd)||upd<0||chz+upd===0)throw Error("No verified signature tasks");
 return {title:daily?"Стритстрим ERP · Напоминание о подписи":"Стритстрим ERP · Важно: на подпись",
  body:`ЧЗ: ${chz} кодов · УПД: ${upd} док. Откройте задачи на подпись в ERP.`,
  url:"/?erp_screen=dashboard&erp_sign_queue=1",tag:daily?"erp-signature-daily":"erp-signature-events",renotify:true};
}
function requireRows(result){if(result.error||!Array.isArray(result.data))throw Error("Signature claim unavailable");return result.data}
export async function runSignatureNotifications(db,pushTo,daily=false){
 const employees=requireRows(await db.from("employees").select("auth_user_id,app_role,role,is_active").not("auth_user_id","is",null));
 const multiplicity=new Map();
 for(const employee of employees){const a=multiplicity.get(employee.auth_user_id)||[];a.push(employee);multiplicity.set(employee.auth_user_id,a)}
 const admins=[...multiplicity.entries()].filter(([,rows])=>rows.length===1&&rows[0].is_active!==false&&(rows[0].app_role||rows[0].role)==="admin").map(([id])=>id);
 if(!admins.length)return {claimed:0,accepted:0,failed:0};
 const devices=requireRows(await db.from("erp_push_subscriptions").select("id,user_id,endpoint,p256dh,auth").in("user_id",admins).eq("enabled",true));
 let claimed=0,accepted=0,failed=0;
 for(const sub of devices){
  const rows=requireRows(await db.rpc(daily?"erp_signature_claim_daily":"erp_signature_claim_events",daily?{p_subscription:sub.id}:{p_subscription:sub.id,p_limit:100}));
  if(!rows.length)continue;
  const keys=rows.map(row=>row.claim_key);
  let chz=daily?rows[0].chz_count:rows.filter(r=>r.kind==="chz_code").length;
  let upd=daily?rows[0].upd_count:rows.filter(r=>r.kind==="fbo_upd").length;
  claimed+=keys.length;
  let state="failed";
  try{
   // Claim before sending. A possibly delivered push is never retried on uncertainty.
   if(daily){
    const [codes,docs]=await Promise.all([db.from("erp_signature_push_events").select("event_key",{count:"exact",head:true}).eq("active",true).eq("kind","chz_code"),db.from("erp_signature_push_events").select("event_key",{count:"exact",head:true}).eq("active",true).eq("kind","fbo_upd")]);
    if(codes.error||docs.error||!Number.isSafeInteger(codes.count)||!Number.isSafeInteger(docs.count))throw Error("Daily count unavailable");
    chz=codes.count;upd=docs.count;
   }else{
    const active=requireRows(await db.from("erp_signature_push_events").select("event_key,kind").in("event_key",keys).eq("active",true));
    chz=active.filter(r=>r.kind==="chz_code").length;upd=active.filter(r=>r.kind==="fbo_upd").length;
   }
   if(chz+upd===0)state="skipped";
   else {
    const delivery=await pushTo([sub],signaturePayload(chz,upd,daily));
    if(delivery.succeeded===1){state="accepted";accepted++}else{failed++}
   }
  }catch{failed++}
  const finish=await db.from("erp_signature_push_claims").update({state,finished_at:new Date().toISOString()}).eq("subscription_id",sub.id).in("claim_key",keys).eq("state","claimed");
  // Preserve the durable claimed state if recording the outcome failed. Never retry blindly.
  if(finish.error)console.error("Signature delivery outcome not persisted",{subscriptionId:sub.id});
 }
 return {claimed,accepted,failed};
}
