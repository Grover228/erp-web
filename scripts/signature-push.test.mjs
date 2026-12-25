import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {signaturePayload,runSignatureNotifications} from "../supabase/functions/erp-push/signatureNotifications.mjs";
const mock=()=>{
 const events=[{event_key:"chz:1",kind:"chz_code",active:true},{event_key:"upd:1",kind:"fbo_upd",active:true}];
 const claims=new Map(),calls=[];
 const emp=[{auth_user_id:"admin",app_role:"admin",is_active:true},{auth_user_id:"worker",app_role:"employee",is_active:true}];
 const subs=[{id:"device-a",user_id:"admin",enabled:true},{id:"device-b",user_id:"admin",enabled:true},{id:"worker-device",user_id:"worker",enabled:true}];
 return {events,claims,calls,db:{
  from(table){let selected=[],filter=[],update=null,head=false;return {
   select(_cols,options){head=options?.head===true;selected=table==="employees"?emp:table==="erp_push_subscriptions"?subs:table==="erp_signature_push_events"?events:[];return this},
   not(){return this},in(k,values){filter.push(x=>values.includes(x[k]));return this},eq(k,v){filter.push(x=>x[k]===v);return this},update(v){update=v;selected=[...claims.values()];return this},
   then(done){const rows=selected.filter(x=>filter.every(f=>f(x)));if(update)rows.forEach(x=>Object.assign(x,update));done(head?{count:rows.length,error:null}:{data:rows,error:null})}
  }},
  async rpc(name,args){calls.push([name,args]);const sub=args.p_subscription,rows=name.endsWith("daily")?[{claim_key:"daily:today",chz_count:events.filter(x=>x.active&&x.kind==="chz_code").length,upd_count:events.filter(x=>x.active&&x.kind==="fbo_upd").length}].filter(r=>r.chz_count+r.upd_count):events.filter(x=>x.active).map(x=>({claim_key:x.event_key,kind:x.kind}));return {data:rows.filter(r=>{const key=sub+"|"+r.claim_key;if(claims.has(key))return false;claims.set(key,{...r,subscription_id:sub,state:"claimed"});return true}),error:null}}
 }};
};
test("immediate event delivered once per admin subscription even with concurrent runs",async()=>{
 const m=mock(),sent=[];const deliver=async(sub,payload)=>{sent.push({id:sub[0].id,payload});return {succeeded:1,failed:0}};
 await Promise.all([runSignatureNotifications(m.db,deliver),runSignatureNotifications(m.db,deliver)]);
 await runSignatureNotifications(m.db,deliver);
 assert.equal(sent.length,2);assert.deepEqual(new Set(sent.map(s=>s.id)),new Set(["device-a","device-b"]));
 assert(sent.every(s=>s.payload.body.includes("ЧЗ: 1 кодов · УПД: 1 док.")));
 assert([...m.claims.values()].every(c=>c.state==="accepted"));
});
test("17:00 reminder separate claim, zero task skip, no retry after uncertain push",async()=>{
 const m=mock();let count=0;
 const fail=async()=>{count++;throw Error("uncertain network")};
 await runSignatureNotifications(m.db,fail,true);await runSignatureNotifications(m.db,fail,true);
 assert.equal(count,2);
 assert([...m.claims.values()].every(c=>c.state==="failed"));
 const m2=mock();m2.events.forEach(e=>e.active=false);
 await runSignatureNotifications(m2.db,fail,true);assert.equal(count,2);
});
test("payload contains no source IDs, XML or KIZ and links only signature dashboard",()=>{
 const p=signaturePayload(42,1,true);assert.equal(p.url,"/?erp_screen=dashboard&erp_sign_queue=1");assert.equal(p.tag,"erp-signature-daily");
 assert.throws(()=>signaturePayload(0,0));assert.throws(()=>signaturePayload(null,1));
});
test("reviewed migration is additive, RLS protected, unique claims, cron separately opt-in",()=>{
 const up=fs.readFileSync("docs/signature-push/01-reviewed-schema.sql","utf8"),activation=fs.readFileSync("docs/signature-push/02-reviewed-activation.sql","utf8"),edge=fs.readFileSync("supabase/functions/erp-push/index.ts","utf8");
 assert.match(up,/primary key\(claim_key,subscription_id\)/);assert.match(up,/enable row level security/);assert.match(up,/revoke all .*from public,anon,authenticated/);assert.match(up,/upstream_status=0/);assert.doesNotMatch(up,/cron.schedule/);
 assert.match(activation,/'\*\/2 \* \* \* \*'/);assert.match(activation,/'0 14 \* \* \*'/);assert.match(edge,/const SIGNATURE_PUSH_RELEASE_ENABLED = false/);assert.match(edge,/if\(!SIGNATURE_PUSH_RELEASE_ENABLED\)/);assert.match(edge,/cronKey!==secret.cron_secret/);
});

test("verified unsigned FBO predicate is required in trigger, backfill and both claims",()=>{
 const up=fs.readFileSync("docs/signature-push/01-reviewed-schema.sql","utf8");
 for(const prefix of ["new.","","u."]){
  const p=prefix.replaceAll(".","\\.");
  assert.match(up,new RegExp(p+"returned_hash"));
  assert.match(up,new RegExp(p+"returned_xml_base64"));
  assert.match(up,new RegExp(p+"signing_actor is null"));
  assert.match(up,new RegExp(p+"signing_requested_at is null"));
 }
 assert.equal((up.match(/u\.signing_actor is null and u\.signing_requested_at is null/g)||[]).length,2);
 assert.match(up,/after insert or update or delete on public.edo_lite_supply_upd/);
});
