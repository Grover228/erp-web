import test from 'node:test';import assert from 'node:assert/strict';import {sanitizeSupportSnapshot,supportPayload,runWebsiteSupportNotifications} from '../supabase/functions/erp-push/websiteSupportNotifications.mjs';
const now=Date.now(), at=new Date(now-1000).toISOString(),snapshot={observedAt:new Date(now).toISOString(),events:[{id:'9007199254740993',at,waiting:true}]};
test('exact bigint string and waiting event',()=>assert.deepEqual(sanitizeSupportSnapshot(snapshot,now),snapshot));
test('reject body injection',()=>assert.throws(()=>sanitizeSupportSnapshot({...snapshot,events:[{...snapshot.events[0],body:'private'}]},now)));
test('reject stale/duplicate',()=>{assert.throws(()=>sanitizeSupportSnapshot(snapshot,now+121000));assert.throws(()=>sanitizeSupportSnapshot({...snapshot,events:[...snapshot.events,...snapshot.events]},now))});
test('generic event-linked payload with no body from source',()=>{const payload=supportPayload(snapshot.events[0].id);assert.match(payload.url,/support_event=9007199254740993$/);assert.equal(payload.body,'Новое сообщение с сайта');assert.throws(()=>supportPayload('../'))});
test('baseline never pushes',async()=>{const db={rpc:async(name)=>{assert.equal(name,'erp_support_ingest_snapshot');return {data:{ok:true,baseline:true}}}};assert.equal((await runWebsiteSupportNotifications(db,()=>{throw Error('push prohibited')},{fetchSnapshot:async()=>snapshot,now})).claimed,0)});
function fakeDb({authorized=true}={}){const calls=[];const claim={event_id:'123',subscription_id:'a',user_id:'b'};const db={rpc:async(name)=>{calls.push(name);if(name==='erp_support_ingest_snapshot')return {data:{ok:true,baseline:false}};if(name==='erp_support_claim_next')return {data:[claim]};if(name==='erp_support_authorized_device')return {data:authorized?[{id:'a'}]:[]};throw Error(name)},from:()=>({update:v=>{calls.push(v.state);const q={eq:()=>q,then:(f)=>f({})};return q}})};return {db,calls}}
test('claim and verify before generic delivery',async()=>{const {db,calls}=fakeDb();const r=await runWebsiteSupportNotifications(db,async(dev,payload)=>{assert.equal(calls.at(-1),'erp_support_authorized_device');assert.match(payload.url,/support_event=123/);return {succeeded:1}},{fetchSnapshot:async()=>snapshot,now});assert.equal(r.accepted,1);assert.equal(calls.at(-1),'accepted')});
test('revoked device gets no push',async()=>{const {db,calls}=fakeDb({authorized:false});await runWebsiteSupportNotifications(db,()=>{throw Error('must not send')},{fetchSnapshot:async()=>snapshot,now});assert.equal(calls.at(-1),'skipped')});
test('ambiguous network marks failed, no loop retry',async()=>{const {db,calls}=fakeDb();let attempts=0;await runWebsiteSupportNotifications(db,()=>{attempts++;throw Error('timeout')},{fetchSnapshot:async()=>snapshot,now});assert.equal(attempts,1);assert.equal(calls.at(-1),'failed')});
import {readFileSync} from 'node:fs';
const file=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('source and state RPC grants are narrow, release off',()=>{
 const source=file('docs/website-support-push/tatnet-schema.DRAFT.sql');
 assert.match(source,/grant execute.+to service_role;/);assert.doesNotMatch(source,/m\.body|token_hash|jsonb_build_object\('session_id'/);
 const state=file('docs/website-support-push/erp-schema.DRAFT.sql');
 assert.match(state,/for update skip locked/);assert.match(state,/primary key\(event_id,subscription_id\)/);
 assert.match(state,/if public\.erp_is_admin\(\) is distinct from true/);
 const edge=file('supabase/functions/erp-push/index.ts');assert.match(edge,/WEBSITE_SUPPORT_RELEASE_ENABLED = false/);assert.match(edge,/erp_support_signed_request/);assert.match(edge,/read_website_support_events/);assert.doesNotMatch(edge,/WEBSITE_SUPPORT_MACHINE_BEARER/);
 const signer=file('docs/website-support-push/erp-hmac-bridge.sql');assert.match(signer,/website-support-events-v1/);assert.match(signer,/website-support-events-request:v1:/);
});
test('link target is distinct from orders and signatures',()=>{
 const bell=file('src/components/WebsiteNotificationBell.tsx'),page=file('src/pages/WebsitePage.tsx'),app=file('src/App.tsx');
 assert.match(bell,/Сообщения с сайта/);assert.match(bell,/Ждут ответа/);assert.match(bell,/onOpenMessages\(\)/);
 assert.match(app,/get\("erp_screen"\)==="website"/);assert.match(app,/get\("support_event"\)/);assert.match(page,/selected\=support\.summary\?\.events\.find/);
});
