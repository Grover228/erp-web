import assert from 'node:assert/strict';
import {test} from 'node:test';
import {coverage,compatibilityResult} from '../proposals/read-only-fbs-coverage-v4/coverage.mjs';
import {validFbsCoverage} from '../src/pages/fbsCoveragePayload.mjs';
import {completeCoverage,compactCoverageForExistingUi} from '../proposals/read-only-fbs-coverage-v4/complete-coverage.mjs';
const now=Date.now(),date=new Date(now).toISOString(),stock=(id,kind,free,reserved=0)=>({item_type:kind,product_id:kind==='product'?id:null,item_id:kind==='resale_product'?id:null,quantity_available:free,quantity_reserved:reserved,quantity_on_hand:free+reserved});
function setup(){
 const input={stocks:[],products:[],items:[],mappings:[],ozonProducts:[],legacy:[],pauses:[],markings:[],cards:[],warehouse:{complete:true,warehouse:{id:'1234567890123456',isRfbs:false},fetchedAt:date,stocks:[]},groupProofs:[],aggregate:null,now,snapshotAt:date,ownerApprovedAll:true};
 function add(n,kind,free,legacy,mirror=false,mapped=true){
  const id='id-'+n,article='article-'+n,sku=String(100+n);
  const local={id,article,name:article,is_active:true,item_type:kind,source_table:mirror?'products':null,tnved:'4201000000 - synthetic'};
  input[kind==='product'?'products':'items'].push(local);
  if(free!==null)input.stocks.push(stock(id,kind,free,free===0&&legacy?1:0));
  if(mapped){input.mappings.push({article,sku});input.ozonProducts.push({offer_id:article,ozon_product_id:String(1000+n),product_id:kind==='product'?id:null});}
  if(legacy){input.legacy.push({article,sku,kind,product_id:kind==='product'?id:null,item_id:kind==='resale_product'?id:null,enabled:true,last_agreed_free:Math.max(0,free??0)});input.warehouse.stocks.push({article,sku,free:Math.max(0,free??0),reserved:0,present:Math.max(0,free??0)});}
 }
 for(let n=1;n<=28;n++)add(n,n<=4?'product':'resale_product',n===28?0:1,true,n>=5&&n<=9);
 for(let n=29;n<=51;n++)add(n,n<=39?'product':'resale_product',2,false);
 for(let n=52;n<=116;n++)add(n,n<=79?'product':'resale_product',n<=108?0:null,false,false,n<=104);
 input.stocks.push(stock('orphan','product',469));
 return input;
}
test('live-equivalent 28 existing not old 22; 23 positive held plus orphan; 65 idle',()=>{
 const i=setup(),old=coverage({...i,stocks:i.stocks.filter(s=>s.quantity_available>0)});
 assert.equal(old.summary.existing,22);
 const r=completeCoverage(i);assert.equal(r.summary.existing,28);assert.equal(r.summary.existingNeedsReview,0);assert.equal(r.summary.blocked,24);assert.equal(r.summary.newCandidates,0);assert.equal(r.summary.idleNotEnrolled,65);assert.equal(r.summary.canonicalActive,116);assert.equal(r.summary.unmappedNotEnrolled,12);assert.equal(r.summary.positiveItems,51);assert.equal(r.summary.zeroNotEnrolled,57);assert.equal(r.summary.stockUnknownNotEnrolled,8);assert.equal(r.rows.length,117);assert.equal(r.publicationEnabled,false);
 assert.equal(r.rows.find(x=>x.article==='article-28').available,0);
 assert.equal(r.rows.find(x=>x.article==='article-5').reason,'existing_automation');
});
test('missing current legacy row stays counted but reviewed; unknown does not become zero',()=>{
 const i=setup();i.stocks=i.stocks.filter(s=>s.item_id!=='id-28');const r=completeCoverage(i);assert.equal(r.summary.existing,28);assert.equal(r.summary.existingNeedsReview,1);assert.equal(r.rows.find(x=>x.article==='article-28').available,null);
});
test('changed SKU or duplicate identity retained as enrolled but not claimed operational',()=>{
 const i=setup();i.mappings[0].sku='9009';i.products.push({...i.products[1],id:'duplicate',article:i.products[1].article.toUpperCase()});const r=completeCoverage(i);assert.equal(r.summary.existing,28);assert.equal(r.summary.existingNeedsReview,2);assert.equal(r.rows.find(x=>x.article==='article-1').reason,'existing_identity_review');
});
test('disabled member is not newly proposed and provider availability never authorizes zero',()=>{
 const i=setup();i.legacy[1].enabled=false;const r=completeCoverage(i);assert.equal(r.summary.existing,27);assert.equal(r.summary.existingDisabled,1);assert.equal(r.rows.find(x=>x.article==='article-2').reason,'paused');assert.equal(r.summary.newCandidates,0);
});

test('known baseline drift and explicit pause visible without losing enrollment',()=>{const i=setup();i.legacy[0].last_agreed_free=2;i.pauses.push({article:'article-2',created_at:date,state:'verified',target:0});const r=completeCoverage(i);assert.equal(r.summary.existing,28);assert.equal(r.summary.existingNeedsReview,2);assert.equal(r.rows.find(x=>x.article==='article-1').reason,'existing_reconcile');assert.equal(r.rows.find(x=>x.article==='article-2').reason,'existing_explicit_pause');});

test('v3 existing UI gets only active/positive rows, new UI has separate idle list and no fake candidates',()=>{const full=compatibilityResult(completeCoverage(setup())),wire=compactCoverageForExistingUi(full);assert.equal(wire.rows.length,52);assert.equal(wire.idleRows.length,65);assert.equal(wire.summary.existing,28);assert.equal(wire.summary.blocked,24);assert.ok(wire.rows.every(r=>r.target===null));assert.equal(validFbsCoverage(wire),true);});

test('v4 payload rejects false readiness, duplicate or malformed counts; v3 remains valid partial',()=>{const full=compatibilityResult(completeCoverage(setup())),wire=compactCoverageForExistingUi(full);assert.equal(validFbsCoverage(wire),true);for(const patch of [{existing:27},{existingNeedsReview:29},{idleNotEnrolled:64},{zeroNotEnrolled:1},{unmappedNotEnrolled:66},{newCandidates:1}])assert.equal(validFbsCoverage({...wire,summary:{...wire.summary,...patch}}),false);assert.equal(validFbsCoverage({...wire,rows:[...wire.rows,wire.rows[0]]}),false);assert.equal(validFbsCoverage({...wire,rows:wire.rows.map((r,i)=>i===1?{...r,target:1}:r)}),false);assert.equal(validFbsCoverage(compatibilityResult(coverage(setup()))),true);});
test('exact v4 UI refuses blocked counter mismatch',()=>{const payload=compactCoverageForExistingUi(compatibilityResult(completeCoverage(setup())));assert.equal(validFbsCoverage(payload),true);assert.equal(validFbsCoverage({...payload,summary:{...payload.summary,blocked:0}}),false)});
