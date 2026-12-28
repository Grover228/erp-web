import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {primaryEnrollmentDecision} from "../supabase/functions/ozon-fbs-hat-pilot-stock/primary-enrollment.mjs";
import {ATTESTED_COHORT} from "../supabase/functions/ozon-fbs-hat-pilot-stock/cohort-proof.mjs";
const scope={article:"bini-black-54",sku:"2686526088",active:true,exactMapping:true,activeCard:true,channelEnabled:true,primaryFree:21,category:"marked",cohort:{article:"bini-black-54",sku:"2686526088",physicalConfirmed:true,ownershipConfirmed:true,current:true,available:21},alreadyEnrolled:false};
test("PRIMARY free master, cohort limits unverified new inflows, no introduction prerequisite",()=>{
 assert.deepEqual(primaryEnrollmentDecision(scope),{eligible:true,target:21,reason:"verified_marked_cohort"});
 assert.equal(primaryEnrollmentDecision({...scope,primaryFree:40}).target,21);
 assert.equal(primaryEnrollmentDecision({...scope,primaryFree:17}).target,17);
 assert.equal(primaryEnrollmentDecision({...scope,primaryFree:0,alreadyEnrolled:true}).target,0);
 assert.equal(primaryEnrollmentDecision({...scope,cohort:{...scope.cohort,available:0}}).target,0);
});
test("marked attribution, card, mapping, group unknown and explicit pink exclusion fail closed",()=>{
 for(const change of [{cohort:null},{cohort:{...scope.cohort,current:false}},{cohort:{...scope.cohort,physicalConfirmed:false}},{cohort:{...scope.cohort,ownershipConfirmed:false}},{cohort:{...scope.cohort,sku:"wrong"}},{activeCard:false},{exactMapping:false},{category:"unknown"},{paused:true},{explicitlyExcluded:true},{article:"bini-pink-36-40"},{primaryFree:-1}])assert.equal(primaryEnrollmentDecision({...scope,...change}).eligible,false);
});
test("unmarked categories need current official rule; channel without eligible mapping remains off",()=>{
 const u={...scope,article:"other",sku:"1234",category:"unmarked",primaryFree:9,groupProof:{officialConfirmed:true,current:true}};assert.equal(primaryEnrollmentDecision(u).target,9);assert.equal(primaryEnrollmentDecision({...u,groupProof:{officialConfirmed:true,current:false}}).eligible,false);
});
test("only exact owner-attested Saturday pack and transfer selected",()=>{assert.equal(ATTESTED_COHORT.batchNumber,"PK-739288");assert.equal(ATTESTED_COHORT.transferNumber,"ПРМ-000009");assert.equal(ATTESTED_COHORT.quantity,21);});
test("cohort enrollment uses existing worker, never new direct stock POST nor pre-introduction",()=>{
 const s=fs.readFileSync("supabase/functions/ozon-fbs-hat-pilot-stock/index.ts","utf8");
 const branch=s.slice(s.indexOf("  if(cohortAction){"),s.indexOf("  const proof=await resolveSingleMark"));
 assert.match(branch,/checkAttestedCohort/);assert.match(branch,/primaryEnrollmentDecision/);assert.match(branch,/primary_marked_manifest_verify/);assert.doesNotMatch(branch,/\/v2\/products\/stocks|LP_INTRODUCE_GOODS|documents\/create/);
 const proof=fs.readFileSync("supabase/functions/ozon-fbs-hat-pilot-stock/cohort-proof.mjs","utf8");
 assert.match(proof,/readChzStatuses\(server,local,fetcher\)/);assert.match(proof,/gis.needs.length!==ATTESTED_COHORT.quantity/);assert.doesNotMatch(proof,/makeDocument|documents\/create/);
});
test("cohort member, exact active reservation, and exact posting maintain per-order scan",()=>{
 const s=fs.readFileSync("supabase/functions/ozon-fbs-hat-pilot/index.ts","utf8");
 assert.match(s,/primary_marked_manifest_codes/);assert.match(s,/exactMember\(server,scope,proof.info.codeId\)/);assert.match(s,/claimReserve\(server,seller,number,scope\)/);
 const branch=s.slice(s.indexOf('if(action==="tasks")'),s.indexOf('if(!Object.hasOwn(actions,action)'));assert.match(branch,/ids.length>100/);assert.match(branch,/signable:false/);assert.doesNotMatch(branch,/api-seller.ozon.ru|scanMarkedPosting/);
});
test("generalized scope cap, old rows preserved, exact transfer evidence and automatic enrollment",()=>{
 const sql=fs.readFileSync("supabase/migrations/20261228110000_primary_marked_fbs_automation.sql","utf8");
 for(const re of [/m.quantity<0 and m.created_at>=first_transfer/,/r.status='active'/,/verified_qty-outgoing-reserved-held/,/create_stock_transfer_with_mark_manifest/,/primary_marked_manifest_verify/,/primary_marked_fbs_fbo_guard/,/primary_marked_fbs_scope/,/bini-pink-36-40/])assert.match(sql,re);
 const worker=fs.readFileSync("supabase/functions/ozon-fbs-stock-auto/primary-marked-auto.mjs","utf8");
 assert.match(worker,/readManifestProof/);assert.match(worker,/primary_marked_manifest_verify/);assert.doesNotMatch(worker,/\/v2\/products\/stocks|LP_INTRODUCE_GOODS|documents\/create/);
 const transfer=fs.readFileSync("src/pages/warehouse/TransfersPage.tsx","utf8");assert.match(transfer,/QueueCamera mode="batch"/);assert.match(transfer,/packManifest:packNumbers/);
});

import {classifyControlledPosting} from "../supabase/functions/ozon-fbs-hat-pilot/logic.mjs";
import {exactMarkedChannel,exactStockEvidence} from "../supabase/functions/ozon-fbs-stock-auto/primary-marked-auto.mjs";
test("new article is auto-routed per posting; exact SKU and mono only",()=>{
 const scopes=[{article:"hat-grey-56",sku:"1002",warehouse:1020005000144499,controlled:true},{article:"dress-116",sku:"1003",warehouse:1020005000144499,controlled:true}];
 const row={status:"awaiting_packaging",products:[{offer_id:"dress-116",sku:1003,quantity:1}]};
 assert.equal(classifyControlledPosting(row,scopes).scope.article,"dress-116");
 assert.equal(classifyControlledPosting({...row,products:[{...row.products[0],quantity:2}]},scopes).kind,"ordinary_marked");
 assert.equal(classifyControlledPosting({...row,products:[{...row.products[0],sku:1002}]},scopes),null);
 assert.equal(classifyControlledPosting({...row,status:"cancelled"},scopes),null);
});
test("exact Ozon GTIN membership, category attributes, fast assembly + split and zero warehouse evidence",()=>{
 const card={offer_id:"dress-116",id:20,sku:1003,is_archived:false,is_autoarchived:false,statuses:{status:"price_sent",is_created:true,moderate_status:"approved",validation_status:"success",status_failed:""},visibility_details:{has_price:true},errors:[],description_category_id:21,type_id:22,sources:[{sku:1003,source:"sds",shipment_type:"SHIPMENT_TYPE_GENERAL"}],availabilities:[{sku:1003,source:"sds",availability:"AVAILABLE",reasons:[]}]};
 const attrs={offer_id:card.offer_id,id:20,description_category_id:21,type_id:22,attributes:[{id:1,values:[{value:"04621208023026"},{value:"04621208023027"}]},{id:2,values:[{value:"6505009000"}]},{id:3,values:[{value:"true"}]}]};
 const definitions=[{id:1,name:"GTIN"},{id:2,name:"ТН ВЭД коды ЕАЭС"},{id:3,name:"Нужен код маркировки"}];
 const settings={processing_postings:{fbs_auto_ship:"ENABLED",fbs_auto_split:"ENABLED"}};
 const e={card,attrs,definitions,article:card.offer_id,sku:"1003",productId:20,gtin:"04621208023026",tnved:"6505009000",settings};
 assert.equal(exactMarkedChannel(e),true);assert.equal(exactMarkedChannel({...e,gtin:"04621200000000"}),false);assert.equal(exactMarkedChannel({...e,tnved:"6505009001"}),false);
 assert.equal(exactMarkedChannel({...e,settings:{processing_postings:{...settings.processing_postings,fbs_auto_split:"DISABLED"}}}),false);
 const wh="1020005000144499",stock={complete:true,warehouse:{id:wh,isRfbs:false},stocks:[{article:card.offer_id,sku:"1003",free:0,present:0,reserved:0}]};assert.equal(exactStockEvidence(stock,card.offer_id,"1003",wh).free,0);assert.equal(exactStockEvidence({...stock,complete:false},card.offer_id,"1003",wh),null);
});
test("all three existing deployment payloads preserve one entry and mapped local imports",async()=>{
 const {buildPrimaryMarkedWorker,buildMarkedStockTransfer}=await import("./build-primary-marked-edge-payload.mjs");
 for(const payload of [buildPrimaryMarkedWorker(),buildMarkedStockTransfer()]){const names=new Set(payload.files.map(x=>x.name));for(const file of payload.files)for(const match of file.content.matchAll(/from\s*["']\.\/([^"']+)["']/g))assert.ok(names.has(match[1]),match[1]);assert.equal(payload.files.filter(f=>f.content.includes("Deno.serve")).length,1);}
});
