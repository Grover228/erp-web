import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {enqueueBeforeSale,presaleCapability} from '../supabase/functions/chz-intro-queue/presale.mjs';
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
 async rpc(name,args){calls.push({name,args});if(name==='chz_intro_queue_guard_ready')return {data:guard};if(name==='chz_intro_queue_presale_ready')return {data:ready};assert.equal(name,'chz_intro_queue_presale_admit');return rpcError?{error:{message:'unknown'}}:{data:{inserted:1,existing:0}}}};
 const fetcher=async(url,init)=>{assert.equal(url,'https://markirovka.crpt.ru/api/v3/true-api/cises/info?pg=lp');assert.deepEqual(JSON.parse(init.body),[cis]);return Response.json([{cisInfo:{requestedCis:cis,cis,gtin,ownerInn:wrongOwner?'other':inn,producerInn:inn,emissionType:'LOCAL',packageType:'UNIT',productGroup:'lp',status}}])};
 const props={server,actor:'00000000-0000-0000-0000-000000000001',code:raw,physicalConfirmed:true,enabled:true,fetcher,now};
 return {server,fetcher,calls,props};
}

test('single confirmed full scan, APPLIED only, no posting or stock inference',async()=>{const f=fixture();assert.deepEqual(await enqueueBeforeSale(f.props),{inserted:1,existing:0,alreadyIntroduced:0});const args=f.calls.at(-1).args;assert.equal(args.p_entry.source,'single_scan');assert.equal(args.p_entry.cis,cis);assert.equal(args.p_entry.batch_id,'batch');assert(!('p_posting' in args));assert(!('p_sku' in args));});
test('gate/guard/explicit confirmation/full scanner code/ownership/batch each required; no mutation on failures',async()=>{for(const [opt,patch] of [[{guard:false},{}],[{ready:false},{}],[{},{enabled:false}],[{},{physicalConfirmed:false}],[{},{code:'PK-000010'}],[{},{code:raw+'wrong'}],[{wrongOwner:true},{}],[{wrongBatch:true},{}]]){const f=fixture(opt);await assert.rejects(enqueueBeforeSale({...f.props,...patch}));assert(!f.calls.some(x=>x.name==='chz_intro_queue_presale_admit'));}});
test('already introduced excludes; same FBO CIS blocked; disjoint code can coexist, uncertainty not success',async()=>{let f=fixture({status:'INTRODUCED'});assert.equal((await enqueueBeforeSale(f.props)).alreadyIntroduced,1);assert(!f.calls.some(x=>x.name==='chz_intro_queue_presale_admit'));f=fixture({claim:cis});await assert.rejects(enqueueBeforeSale(f.props),/документ FBO/);f=fixture({claim:cis.slice(0,-1)+'B'});assert.equal((await enqueueBeforeSale(f.props)).inserted,1);f=fixture({rpcError:true});await assert.rejects(enqueueBeforeSale(f.props),/не подтвердила очередь/);});
test('UI pre-sale only single Data Matrix no QR batch; no auto-sign/send or publication',()=>{const edge=fs.readFileSync('supabase/functions/chz-intro-queue/index.ts','utf8'),ui=fs.readFileSync('src/pages/DashboardChzSignatureQueue.tsx','utf8');assert.match(edge,/CHZ_INTRO_QUEUE_PRESALE_ENABLED/);assert.match(edge,/signEnabled:false,submitEnabled:false/);assert(!edge.includes('enqueue_batch'));assert(!ui.includes('enqueue_batch'));assert(!ui.includes('QR_CODE'));assert.match(ui,/physicalConfirmed:true/);assert.match(ui,/data.presaleEnabled===true/);assert(!ui.includes('signChallengeWithCryptoPro'));});
