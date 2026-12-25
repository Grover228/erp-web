import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {enqueueFbsIntro,inspectFbsIntro,queueCapability} from '../supabase/functions/ozon-fbs-orders/fbs-intro-enqueue.mjs';
const gtin='04600000000001',cis='01'+gtin+'21'+'A'.repeat(13),raw=cis+'\x1d91AB\x1d92long-crypto-synthetic',now=Date.parse('2026-12-25T10:00Z'),inn='123456789012';
const context={eligible:true,postingNumber:'123-456-1',sku:'789',offerId:'hat',quantity:1,warehouseId:123};
function fixture({guard=true,ready=true,status='APPLIED',claim=null,wrongSku=false,wrongBatch=false,wrongOwner=false,rpcError=false}={}){
 const calls=[];
 const rows={
  ozon_sku_mappings:[{article:wrongSku?'different':'hat'}],
  chz_marking_codes:[{id:'code-1',code:raw,production_batch_id:'batch',status:'printed',printed_at:'2026-12-24'}],
  production_batches:[{id:'batch',production_order_id:'order',status:wrongBatch?'running':'done',completed_quantity:1,current_operation_order:1,chz_gtin:gtin}],
  production_orders:[{id:'order',product_id:'product',product:{article:'hat'}}],
  production_order_operations:[{sort_order:1}],
  chz_product_mappings:[{product_id:'product',gtin,tnved:'6505009000',good_mark_flag:true,good_turn_flag:true,raw_data:{producer_inn:inn,good_attrs:[{attr_name:'декларация о соответствии',attr_value:'D TEST:::2026-01-01'}]}}],
  chz_fbo_intro_batch_claims:claim?[{batch_id:'batch',document_id:'doc'}]:[],
  chz_fbo_intro_documents:claim?[{document_text:JSON.stringify({production_type:'OWN_PRODUCTION',products:[{uit_code:claim}]})}]:[],
  chz_integration_state:[{gis_token:'mock-token',gis_expires_at:'2026-12-26T00:00Z'}]
 };
 const server={from(name){let data=rows[name]||[];const q={select(){return q},eq(k,v){if(name==='chz_marking_codes'&&k==='code')data=data.filter(r=>r.code===v);return q},like(){return q},limit(n){return Promise.resolve({data:data.slice(0,n),error:null})},then(resolve){return Promise.resolve({data,error:null}).then(resolve)}};return q;},
 async rpc(name,args){calls.push({name,args});if(name==='chz_intro_queue_guard_ready')return {data:guard};if(name==='chz_intro_fbs_admission_ready')return {data:ready};assert.equal(name,'chz_intro_fbs_admit');return rpcError?{error:{message:'unknown'}}:{data:{inserted:1,existing:0}}}};
 const fetcher=async(url,init)=>{assert.equal(url,'https://markirovka.crpt.ru/api/v3/true-api/cises/info?pg=lp');assert.deepEqual(JSON.parse(init.body),[cis]);return Response.json([{cisInfo:{requestedCis:cis,cis,gtin,ownerInn:wrongOwner?'other':inn,producerInn:inn,emissionType:'LOCAL',packageType:'UNIT',productGroup:'lp',status}}])};
 const props={server,actor:'00000000-0000-0000-0000-000000000001',seller:'99',context,raw,physicalConfirmed:true,enabled:true,fetcher,now};
 return {server,fetcher,calls,props};
}
test('exact fresh APPLIED scan confirmed physically, only one queue RPC and no external mutation',async()=>{const f=fixture();assert.deepEqual(await enqueueFbsIntro(f.props),{inserted:1,existing:0,alreadyIntroduced:0});const a=f.calls.filter(x=>x.name==='chz_intro_fbs_admit');assert.equal(a.length,1);assert.equal(a[0].args.p_posting,context.postingNumber);assert.equal(a[0].args.p_sku,context.sku);assert.equal(a[0].args.p_entry.batch_id,'batch');assert.equal(a[0].args.p_entry.cis,cis);});
test('guard, activation, explicit confirmation, exact scope, ownership, full raw, complete batch fail closed',async()=>{for(const [opt,patch] of [[{}, {physicalConfirmed:false}],[{}, {enabled:false}],[{guard:false},{}],[{ready:false},{}],[{wrongSku:true},{}],[{wrongBatch:true},{}],[{wrongOwner:true},{}],[{}, {raw:raw+'wrong'}],[{}, {context:{...context,quantity:2}}]]){const f=fixture(opt);await assert.rejects(enqueueFbsIntro({...f.props,...patch}));assert.equal(f.calls.filter(x=>x.name==='chz_intro_fbs_admit').length,0);}});
test('same CIS in FBO blocked, different one in same batch supported; INTRODUCED never queued',async()=>{let f=fixture({claim:cis});await assert.rejects(enqueueFbsIntro(f.props),/документе FBO/);assert(!f.calls.some(x=>x.name==='chz_intro_fbs_admit'));f=fixture({claim:cis.slice(0,-1)+'B'});assert.equal((await enqueueFbsIntro(f.props)).inserted,1);f=fixture({status:'INTRODUCED'});assert.equal((await enqueueFbsIntro(f.props)).alreadyIntroduced,1);assert(!f.calls.some(x=>x.name==='chz_intro_fbs_admit'));});
test('uncertain ERP reply not counted as successful',async()=>{const f=fixture({rpcError:true});await assert.rejects(enqueueFbsIntro(f.props),/не подтвердила постановку/);});
test('server no external write routes; explicit capability and dashboard refresh',()=>{const edge=fs.readFileSync('supabase/functions/ozon-fbs-marking-readonly/index.ts','utf8'),ui=fs.readFileSync('src/pages/OzonFbsMarkingPanel.tsx','utf8'),q=fs.readFileSync('supabase/functions/chz-intro-queue/index.ts','utf8');assert(edge.includes('CHZ_FBS_PHYSICAL_QUEUE_ENABLED'));assert(!edge.includes('/exemplar/scan'));assert(!edge.includes('/exemplar/unbind'));assert.match(edge,/writeEnabled:false/);assert.match(q,/writeEnabled:false/);assert.match(q,/signEnabled:false,submitEnabled:false/);assert.match(q,/CHZ_INTRO_QUEUE_PREPARE_ENABLED/);assert.match(q,/CHZ_INTRO_QUEUE_PRESALE_ENABLED/);assert.ok(!q.includes("documents/create"));assert.ok(!q.includes("/exemplar/scan"));assert.match(ui,/erp:signature-updated/);assert.match(ui,/Подтверждаю: КИЗ нанесён/);});
