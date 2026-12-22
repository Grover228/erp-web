import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {calculateDemand,isOpenProduction,hasPendingSubmission} from './demand.mjs';

const source=readFileSync(new URL('./index.ts',import.meta.url),'utf8').replace(/^import .*?\n/,'');
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
function make({free=378,older=378}={}) {
  let handler,order=null,item=null,externalCalls=0;
  const own={id:"new",product_id:"p",order_number:"PR-NEW",quantity:420,status:"in_progress"};
  const previous={id:"old",product_id:"p",order_number:"PR-OLD",quantity:older,status:"in_progress"};
  const json=value=>new Response(JSON.stringify(value),{headers:{"content-type":"application/json"}});
  async function fetch(url,opts={}) {
    const u=new URL(url);const table=u.pathname.split('/').at(-1);const method=opts.method||"GET";const body=opts.body?JSON.parse(opts.body):null;
    if(u.hostname==="suzgrid.crpt.ru"){externalCalls++; return json({orderId:"MOCK-ONLY",orderStatus:"submitted"});}
    if(u.pathname==="/auth/v1/user")return json({id:"admin"});
    if(table==="employees")return json([{app_role:"admin"}]);
    if(table==="chz_integration_state")return json([{oms_id:"demo",client_token:"fake",expires_at:"2099-01-01"}]);
    if(table==="production_orders")return json(u.searchParams.has("id")?[own]:[own,previous]);
    if(table==="production_batches")return json([]);
    if(table==="chz_product_mappings")return json([{id:"m",product_id:"p",gtin:"04621208023033"}]);
    if(table==="chz_marking_codes") {
      const offset=Number(u.searchParams.get("offset")||0);
      return json(Array.from({length:Math.min(500,Math.max(0,free-offset))},(_,i)=>({id:"f"+(i+offset),status:"received",production_batch_id:null,printed_at:null,applied_at:null})));
    }
    if(table==="chz_code_orders"){
      if(method==="GET")return json(order?[order]:[]);
      if(method==="POST"){if(order)return json([]);order={id:"co",...body[0]};return json([order]);}
      if(method==="PATCH"){
        const status=u.searchParams.get("status");
        if(status && status!==("eq."+order.status))return json([]);
        if(u.searchParams.has("external_order_id") && order.external_order_id)return json([]);
        Object.assign(order,body);return json([order]);
      }
    }
    if(table==="chz_code_order_items"){
      if(method==="GET")return json(item?[item]:[]);
      if(method==="POST"){if(item)return json([]);item={id:"ci",...body[0]};return json([item]);}
      if(method==="PATCH"){Object.assign(item,body);return json([item]);}
    }
    throw new Error("unexpected "+table+" "+method);
  }
  const Deno={serve:fn=>{handler=fn},env:{get:key=>key==="SUPABASE_URL"?"https://mock.invalid":"fake"}};
  new Function("Deno","fetch","calculateDemand","isOpenProduction","hasPendingSubmission",compiled)(Deno,fetch,calculateDemand,isOpenProduction,hasPendingSubmission);
  const invoke=async(action,extra={})=>(await handler(new Request("https://mock.invalid",{method:"POST",headers:{authorization:"Bearer mock","content-type":"application/json"},body:JSON.stringify({action,productionOrderId:"new",...extra})}))).json();
  return {invoke,calls:()=>externalCalls};
}
test("real handler calculates missing codes for new order and doesn't rebuy on repeat",async()=>{
  const {invoke,calls}=make();const a=await invoke("prepare_production_code_order");
  assert.equal(a.item?.requested_quantity,420);assert.equal(a.demand.toOrder,420);assert.equal(calls(),0);
  const b=await invoke("prepare_production_code_order");assert.equal(b.item?.id,a.item.id);assert.equal(b.existing,true);
  const p=await invoke("prepare_suz_order_submission");assert.equal(p.payload?.products?.[0]?.quantity,420);
  const both=await Promise.all([invoke("submit_suz_order",{signature:"mock",payloadString:p.payloadString}),invoke("submit_suz_order",{signature:"mock",payloadString:p.payloadString})]);
  assert.equal(calls(),1);assert.ok(both.some(x=>x.submitted));
  const after=await invoke("prepare_production_code_order");assert.equal(after.codeOrder.external_order_id,"MOCK-ONLY");assert.equal(calls(),1);
});
test("real handler paginates and avoids creating zero-code orders",async()=>{
  const {invoke,calls}=make({free:1000,older:378});const a=await invoke("prepare_production_code_order");assert.equal(a.covered,true);assert.equal(a.demand.toOrder,0);assert.equal(calls(),0);
});
