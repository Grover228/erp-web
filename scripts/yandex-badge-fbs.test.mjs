import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {SHOP,isBadge,makeBadgePreview,paginateMarket,normalizeOrders,transition,publicationPayload,publicationResult} from "../supabase/functions/yandex-badge-fbs/logic.mjs";
const skus=["led-amg","led-audi","led-bmw","led-changan","led-chery","led-chevrolet","led-exeed","led-eye","led-ford","led-geely","led-great-wall","Led-gti","led-haval","led-honda","led-hyundai","led-jetour","led-kia","led-lada","led-lexus","led-lifan","led-mazda","led-mercedes","led-mitsubishi","led-nissan","led-omoda","led-opel","led-peugeot","led-renault","led-RS Line","led-skoda","led-sline","led-subaru","led-suzuki","led-tank","led-toyota","led-volvo","led-vw","led-жигули"];
const items=skus.map((article,i)=>({id:"id"+i,article,name:article,item_type:"resale_product",is_active:true}));
const now=Date.parse("2026-12-25T10:00:00Z");const ts=new Date(now).toISOString();
const data={items,stock:items.map((x,i)=>({item_id:x.id,item_type:"resale_product",quantity_on_hand:i<17?2:0,quantity_reserved:i===1?1:0,quantity_available:i<17?(i===1?1:2):0})),offers:items.map(x=>({offerId:x.article,status:"PUBLISHED",errors:[]})),stocks:items.map(x=>({offerId:x.article,stocks:[{type:"AVAILABLE",count:0},{type:"FREEZE",count:0}]})),ozon:items.map((x,i)=>({article:x.article,item_id:x.id,fetched_at:ts,remote_free:i<17?2:0,remote_reserved:0,dedicatedFree:0})),verifiedScope:true,now};
const preview=makeBadgePreview(data);
test("all 38 active badges dynamically; exact case/space/Cyrillic, zero targets while disabled",()=>{
 assert.equal(preview.count,38);assert.equal(preview.matched,38);assert.equal(preview.positive,17);assert.equal(preview.primaryFree,33);
 assert.ok(preview.rows.every(x=>!x.wouldSend&&x.proposedLiveTarget===0&&x.possibleSurplus===0));
 assert.ok(preview.rows.some(x=>x.article==="Led-gti"));assert.ok(preview.rows.some(x=>x.article==="led-RS Line"));assert.ok(preview.rows.some(x=>x.article==="led-жигули"));
 const next={id:"new",article:"led-future",name:"future",is_active:true,item_type:"resale_product"};
 assert.equal(makeBadgePreview({...data,items:[...items,next]}).count,39);
 assert.equal(isBadge({...next,is_active:false}),false);assert.equal(isBadge({...next,item_type:"material"}),false);
});
test("case mismatch, duplicate mapping, stale Ozon, invalid ledger and missing market remain blocked",()=>{
 const r=makeBadgePreview({...data,offers:data.offers.filter(x=>x.offerId!=="Led-gti").concat({offerId:"led-gti",status:"PUBLISHED"}),ozon:data.ozon.map(x=>({...x,fetched_at:"2026-12-24T10:00:00Z"}))});
 assert.equal(r.rows.find(x=>x.article==="Led-gti").blocker,"market_exact_mapping_missing");
 assert.equal(r.rows.find(x=>x.article==="led-audi").possibleSurplus,null);
 const dup=makeBadgePreview({...data,items:[...items,{...items[1],id:"duplicate"}]});
 assert.ok(dup.rows.filter(x=>x.article==="led-audi").every(x=>x.erpFree===null));
 const bad=makeBadgePreview({...data,stock:data.stock.map((x,i)=>i===0?{...x,quantity_available:900}:x)});assert.equal(bad.rows.find(x=>x.article==="led-amg").erpFree,null);
});
test("Ozon dedicated balance backs its own exposure, primary surplus only if independently free",()=>{
 const r=makeBadgePreview({...data,ozon:data.ozon.map(x=>({...x,dedicatedFree:x.remote_free}))});
 assert.equal(r.rows.find(x=>x.article==="led-amg").possibleSurplus,2);
 assert.equal(r.rows.find(x=>x.article==="led-audi").possibleSurplus,1);
});
const order=(status,unitStatus)=>({orderId:100,campaignId:SHOP.campaignId,programType:"FBS",fake:false,sourcePlatform:"MARKET",creationDate:ts,updateDate:ts,status,items:[{id:11,offerId:"led-audi",count:1,...(unitStatus?{itemStatuses:[{status:unitStatus,count:1}]}:{})}],buyer:{name:"private should not appear"},delivery:{address:"private should not appear"}});
test("sanitize order evidence, monotonic state selection, no unknown/mixed/marked input",()=>{
 assert.equal(normalizeOrders([order("PROCESSING","CREATED")],preview)[0].state,"reserve");
 assert.equal(normalizeOrders([order("DELIVERY","SHIPPED")],preview)[0].state,"ship");
 assert.equal(normalizeOrders([order("CANCELLED","CANCELLED")],preview)[0].state,"cancel");
 assert.equal(normalizeOrders([order("RETURNED","RETURNED")],preview)[0].state,"review");
 assert.equal(normalizeOrders([order("UNPAID")],preview)[0].state,"reserve");
 assert.ok(!JSON.stringify(normalizeOrders([order("PROCESSING")],preview)).includes("private"));
 const wrong=order("PROCESSING");wrong.items[0].offerId="LED-AUDI";assert.equal(normalizeOrders([wrong],preview)[0].state,"review");
 const partial=order("PROCESSING");partial.items[0].count=2;partial.items[0].itemStatuses=[{status:"CREATED",count:1},{status:"CANCELLED",count:1}];assert.equal(normalizeOrders([partial],preview)[0].state,"review");
 assert.throws(()=>normalizeOrders([{...order("PROCESSING"),fake:true}],preview));
 assert.throws(()=>normalizeOrders([{...order("PROCESSING"),campaignId:99}],preview));
});
test("transition duplicate, ship once, late cancellation/returns require review",()=>{
 assert.equal(transition(null,"reserve"),"reserve");assert.equal(transition("reserved","reserve"),"noop");assert.equal(transition("reserved","ship"),"ship");assert.equal(transition("shipped","ship"),"noop");
 assert.equal(transition("shipped","cancel"),"review");assert.equal(transition("reserved","cancel"),"cancel");assert.equal(transition("cancelled","reserve"),"review");assert.equal(transition(null,"ship"),"review");
});
test("pagination requires complete snapshot, rejects replayed token",async()=>{
 const read=async(_p,_b,params)=>params.pageToken?{orders:[{id:2}],paging:{}}:{orders:[{id:1}],paging:{nextPageToken:"a"}};
 assert.equal((await paginateMarket(read,"fixed",{}, {root:true,field:"orders"})).length,2);
 await assert.rejects(()=>paginateMarket(async()=>({orders:[],paging:{nextPageToken:"loop"}}),"fixed",{}, {root:true,field:"orders"}));
});
test("publication fixed warehouse and exact article, response 200 with rejected offers is not success",()=>{
 const body=publicationPayload({warehouseId:SHOP.warehouseId,article:"led-RS Line",target:2,updatedAt:ts});
 assert.deepEqual(body.offers,[{offerId:"led-RS Line",partnerWarehouseId:SHOP.warehouseId,count:2,updatedAt:ts}]);
 assert.throws(()=>publicationPayload({warehouseId:99,article:"led-audi",target:2,updatedAt:ts}));
 assert.equal(publicationResult({status:"OK",result:{rejectedOffers:[]}},"led-audi"),"accepted");
 assert.equal(publicationResult({status:"OK",result:{rejectedOffers:[{offerId:"led-audi"}]}},"led-audi"),"rejected");
 assert.equal(publicationResult({status:"OK",result:{rejectedOffers:[{offerId:"other"}]}},"led-audi"),"uncertain");
});
test("migration and worker have dormant legal gates, shared locks and once-only movements",()=>{
 const sql=readFileSync(new URL("../supabase/migrations/20261225_yandex_badge_fbs_dormant.sql",import.meta.url),"utf8");
 const edge=readFileSync(new URL("../supabase/functions/yandex-badge-fbs/index.ts",import.meta.url),"utf8");
 for(const x of [/enabled boolean not null default false/,/publish_enabled boolean not null default false/,/stock_transfer_posting/,/share row exclusive mode/,/yandex_badge_debit_once/,/exposure_remaining=greatest\(0,exposure_remaining-q\)/,/e\.remote_free=0 and a\.exposure_remaining=0/,/orders_review/,/sync_lease_id is distinct from p_lease/,/revoke all on function/])assert.match(sql,x);
 assert.match(edge,/YANDEX_BADGE_FBS_EXECUTE/);assert.match(edge,/YANDEX_BADGE_FBS_PUBLISH/);assert.match(edge,/YANDEX_BADGE_FBS_WRITE_API_KEY/);
 assert.match(edge,/mode:"preview_only"/);assert.match(edge,/yandex_badge_fbs_begin_sync/);
});

test("independently deployable preview has only read endpoints and no database writes or execution path",()=>{
 const preview=readFileSync(new URL("../supabase/functions/yandex-badge-fbs-preview/index.ts",import.meta.url),"utf8");
 assert.match(preview,/\["preview","orders_preview"\]/);
 assert.match(preview,/serverAuth\(req\)/);
 assert.doesNotMatch(preview,/offers\/stocks\/update|YANDEX_BADGE_FBS_WRITE_API_KEY|\.rpc\(|\.insert\(|\.update\(|\.upsert\(|\.delete\(/);
 assert.doesNotMatch(preview,/yandex_badge_fbs_(control|orders|allocations|evidence)/);
});
