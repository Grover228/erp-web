// Source is complete immutable visitor IDs, not a high-water ID (late commits can reorder).
export function sanitizeSupportSnapshot(raw,now=Date.now()){
 if(!raw||Object.keys(raw).sort().join(',')!=='events,observedAt'||!Array.isArray(raw.events)||raw.events.length>4000)throw Error('Invalid snapshot');
 const date=Date.parse(raw.observedAt);if(!Number.isFinite(date)||Math.abs(now-date)>120000)throw Error('Stale snapshot');
 const ids=new Set();
 const events=raw.events.map(e=>{
  if(!e||Object.keys(e).sort().join(',')!=='at,id,waiting'||typeof e.id!=='string'||!/^([1-9][0-9]{0,18})$/.test(e.id)||BigInt(e.id)>9223372036854775807n||ids.has(e.id)||typeof e.waiting!=='boolean'||!Number.isFinite(Date.parse(e.at))||Date.parse(e.at)>date)throw Error('Invalid event');
  ids.add(e.id);return {id:e.id,at:new Date(e.at).toISOString(),waiting:e.waiting};
 });
 return {observedAt:new Date(date).toISOString(),events};
}
export const supportPayload=id=>{
 if(typeof id!=='string'||!(/^[1-9][0-9]{0,18}$/).test(id))throw Error('Invalid event');
 return {title:'Стритстрим ERP · Сообщения с сайта',body:'Новое сообщение с сайта',url:'/?erp_screen=website&website_tab=messages&support_event='+id,tag:'website-support-'+id,renotify:false};
};
export async function runWebsiteSupportNotifications(db,pushTo,{fetchSnapshot,now=Date.now()}){
 const snapshot=sanitizeSupportSnapshot(await fetchSnapshot(),now);
 const saved=await db.rpc('erp_support_ingest_snapshot',{p_snapshot:snapshot});
 if(saved.error||saved.data?.ok!==true)throw Error('Snapshot rejected');
 if(saved.data.baseline===true)return {baseline:true,claimed:0};
 const result=await db.rpc('erp_support_claim_next',{p_limit:100});
 if(result.error||!Array.isArray(result.data))throw Error('Claim unavailable');
 let accepted=0,failed=0;
 for(const row of result.data){
  let state='skipped';
  try {
   const check=await db.rpc('erp_support_authorized_device',{p_subscription:row.subscription_id,p_user:row.user_id});
   if(check.error)throw Error('Authorization unavailable');
   if(Array.isArray(check.data)&&check.data.length===1){
    const delivery=await pushTo(check.data,supportPayload(row.event_id));
    state=delivery.succeeded===1?'accepted':'failed';
   }
  }catch{state='failed'}
  if(state==='accepted')accepted++; else if(state==='failed')failed++;
  // Durable claim BEFORE delivery; never retry after ambiguity.
  await db.from('erp_support_push_outbox').update({state,finished_at:new Date().toISOString()}).eq('event_id',row.event_id).eq('subscription_id',row.subscription_id).eq('state','claimed');
 }
 return {claimed:result.data.length,accepted,failed};
}
