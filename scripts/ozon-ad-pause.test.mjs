import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {pauseSal001Pilot,isPilotOwner,PILOT_OWNER_HASH} from "../supabase/functions/ozon-advertising/pilot-pause.mjs";
const id="56388338",sku="6693390039",active="CAMPAIGN_STATE_RUNNING",inactive="CAMPAIGN_STATE_INACTIVE",stopped="CAMPAIGN_STATE_STOPPED";
const confirm={action:"sal001_pause_confirm",campaignId:id,confirm:"PAUSE_56388338_2000"}, creds={clientId:"fake-client",secret:"fake-secret"};
const fixtures=[["running",{},[1,true]],["already inactive",{before:inactive},[0,true]],["budget-exhausted remains pausable",{before:stopped},[1,true]],["wrong SKU",{sku:"other"},[0,false]],["wrong campaign",{id:"wrong"},[0,false]],["preview",{body:{action:"sal001_pause_preview",campaignId:id}},[0,false]],["wrong confirmation",{body:{...confirm,confirm:"wrong"}},[0,false]],["uncertain remains running",{after:active},[1,false]],["timeout with verified inactive",{timeout:true},[1,true]],["unexpected provider response",{responseId:"wrong"},[1,false]],["partial list",{list:[]},[0,false]],["non-CPC campaign",{paymentType:"CPO"},[0,false]],["extra product",{extraSku:true},[0,false]],["forbidden credential error",{tokenStatus:403},[0,false]],["non-pausable state",{before:"CAMPAIGN_STATE_PLANNED"},[0,false]]];
for(const [name,f,expected] of fixtures)test(name,async()=>{
 let calls=[],count=0;
 const answer=(x,status=200)=>Response.json(x,{status});
 const mock=async(url,opts)=>{
  calls.push({url,method:opts.method,body:opts.body});
  if(url.endsWith("/token"))return answer({access_token:"fake"},f.tokenStatus??200);
  if(url.includes("?campaignIds=")){count++;return answer({list:f.list??[{id:f.id??id,advObjectType:"SKU",paymentType:f.paymentType??"CPC",state:count===1?(f.before??active):(f.after??inactive)}]})}
  if(url.includes("/v2/products?"))return answer({products:[{sku:f.sku??sku},...(f.extraSku?[{sku:"another"}]:[])]});
  if(url.endsWith("/deactivate")){if(f.timeout)throw Error("timeout");return answer({id:f.responseId??id,state:inactive})}
  throw Error("unexpected path");
 };
 const result=await pauseSal001Pilot(f.body??confirm,creds,mock),writes=calls.filter(x=>x.url.endsWith("/deactivate"));
 assert.equal(writes.length,expected[0]);assert.equal(Boolean(result.readback),expected[1]);assert.ok(calls.every(x=>x.url.startsWith("https://api-performance.ozon.ru/api/client/")));
 for(const w of writes){assert.equal(w.url,"https://api-performance.ozon.ru/api/client/campaign/56388338/deactivate");assert.equal(w.method,"POST");assert.equal(w.body,"{}");}
 assert.ok(!JSON.stringify(result).includes("fake-secret"));assert.ok(!JSON.stringify(result).includes("fake-client"));
});
test("strict owner role and active account before credential lookup",async()=>{
 assert.match(PILOT_OWNER_HASH,/^[0-9a-f]{64}$/);
 assert.equal(await isPilotOwner("00000000-0000-0000-0000-000000000001",{is_active:true,app_role:"admin"}),false);
 assert.equal(await isPilotOwner("x",{is_active:false,app_role:"admin"}),false);
 assert.equal(await isPilotOwner("x",{is_active:true,app_role:"manager"}),false);
 const src=readFileSync(new URL("../supabase/functions/ozon-advertising/index.ts",import.meta.url),"utf8");
 assert.ok(src.indexOf("isPilotOwner(data.user.id,employee)")<src.indexOf("ozon_api_resolve"));assert.ok(src.includes('pilot?pauseSal001Pilot'));
 assert.ok(src.includes('"report","phrases"'));assert.ok(src.includes('"sal001_pause_preview","sal001_pause_confirm"'));
});
test("owner UI uses exact fixed campaign, local double-submit guard, no automatic submit",()=>{
 const page=readFileSync(new URL("../src/pages/OzonAdvertising.tsx",import.meta.url),"utf8");
 const panel=readFileSync(new URL("../src/pages/OzonSal001PausePanel.tsx",import.meta.url),"utf8");
 assert.match(page,/pilotOwner&&report.complete&&details.filter/);
 assert.match(page,/c.id===SAL001_CAMPAIGN&&c.type==="SKU"&&c.paymentType==="CPC"/);
 assert.match(panel,/if\(lock.current\|\|confirm&&!preview\)return/);assert.match(panel,/onClick=\{\(\)=>void run\(true\)\}/);
 assert.ok(!panel.includes("useEffect"));assert.ok(!panel.includes("activate"));assert.ok(!panel.includes("setInterval"));
});
