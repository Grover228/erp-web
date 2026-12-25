// Incoming EDO list only. An unreadable or expired archive never certifies zero
// and never changes the notification journal. Historical first scan is baseline.
const key=/^[a-f0-9]{64}$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function rows(r){if(r?.error||!Array.isArray(r?.data))throw Error("EDO notification data unavailable");return r.data}
export function pendingIncomingKeys(report){
 const p=report?.results?.incoming,docs=report?.documents;
 if(report?.readOnly!==true||report.complete!==true||p?.complete!==true||p.startOffset!==0||!Array.isArray(docs)||docs.length!==report.total||docs.length>2000||docs.some(d=>d.direction!=="incoming"||!key.test(d.documentKey)||d.needsOurSignature!==([3,13].includes(d.status)))||new Set(docs.map(d=>d.documentKey)).size!==docs.length)throw Error("Incomplete incoming EDO snapshot");
 const pending=docs.filter(d=>d.needsOurSignature===true).map(d=>d.documentKey);
 if(pending.length!==report.needsOurSignature)throw Error("Incoming EDO count mismatch");
 return pending;
}
export function incomingEdoPayload(n,daily=false){
 if(!Number.isSafeInteger(n)||n<1||n>2000)throw Error("No confirmed EDO documents");
 return {title:daily?"Стритстрим ERP · Напоминание об ЭДО":"Стритстрим ERP · Новые входящие ЭДО",body:daily?"Входящие ЭДО: "+n+" документов требуют внимания. Откройте очередь на дашборде.":"Входящие ЭДО: "+n+" новых документов требуют проверки. Откройте очередь на дашборде.",url:"/?erp_screen=dashboard&erp_sign_queue=1",tag:daily?"erp-incoming-edo-daily":"erp-incoming-edo-events",renotify:true};
}
export async function runIncomingEdoNotifications(db,pushTo,readArchive,daily=false,now=Date.now()){
 // EDO auth function is already owner-only; reject ambiguity rather than send
 // a different company's records to every administrator.
 const owners=rows(await db.from("edo_lite_auth_state").select("user_id,unified_token,expires_at"));
 if(owners.length!==1)return {skipped:"EDO owner ambiguous"};
 const owner=owners[0];if(!uuid.test(owner.user_id)||!uuid.test(owner.unified_token)||!(Date.parse(owner.expires_at)>now))return {skipped:"EDO session unavailable"};
 const e=rows(await db.from("employees").select("app_role,is_active").eq("auth_user_id",owner.user_id).limit(2));
 if(e.length!==1||e[0].app_role!=="admin"||e[0].is_active!==true)return {skipped:"EDO owner not active"};
 const report=await readArchive({token:owner.unified_token,offsets:{incoming:0},mode:"metadata",internal:false});
 const pending=pendingIncomingKeys(report);
 const sync=await db.rpc("erp_edo_incoming_push_sync",{p_owner:owner.user_id,p_keys:pending});
 if(sync.error||!sync.data||sync.data.pending!==pending.length||typeof sync.data.baseline!=="boolean")throw Error("EDO baseline not confirmed");
 // No replay of historical documents during registration.
 if(sync.data.baseline&&!daily)return {baseline:true,pending:pending.length,accepted:0};
 const devices=rows(await db.from("erp_push_subscriptions").select("id,user_id,endpoint,p256dh,auth").eq("user_id",owner.user_id).eq("enabled",true));
 let claimed=0,accepted=0,failed=0;
 for(const sub of devices){
  const claim=rows(await db.rpc("erp_edo_incoming_push_claim",{p_owner:owner.user_id,p_subscription:sub.id,p_daily:daily}));
  if(!claim.length)continue;
  const ids=claim.map(r=>r.claim_key);if(ids.some(k=>typeof k!=="string"||!(/^(?:daily:\d{4}-\d{2}-\d{2}|[a-f0-9]{64})$/.test(k))))throw Error("Invalid EDO claim");
  claimed+=ids.length;let state="failed";
  try{
   // Re-read persisted pending keys immediately before sending. No raw names,
   // document IDs, certificate or code contents in push messages.
   const latest=rows(await db.from("erp_edo_incoming_push_events").select("document_key").eq("owner_id",owner.user_id).eq("pending",true));
   const active=new Set(latest.map(x=>x.document_key));
   const count=daily?active.size:ids.filter(k=>active.has(k)).length;
   if(count===0)state="skipped";else{const r=await pushTo([sub],incomingEdoPayload(count,daily));if(r.succeeded===1){state="accepted";accepted++}else failed++}
  }catch{failed++}
  const done=await db.from("erp_edo_incoming_push_claims").update({state,finished_at:new Date(now).toISOString()}).eq("owner_id",owner.user_id).eq("subscription_id",sub.id).in("claim_key",ids).eq("state","claimed");
  if(done.error)failed++; // Preserve claimed record: no blind resend.
 }
 return {pending:pending.length,claimed,accepted,failed};
}
