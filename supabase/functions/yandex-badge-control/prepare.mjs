// One-time exact owner-approved adoption; read-only both marketplaces before atomic DB RPC.
import {readTargetedStock,targetShape} from '../ozon-fbs-stock-auto/targeted-stock-probe.mjs';
import {readAggregate,aggregateEvidence} from '../ozon-fbs-stock-auto/primary-catalog-aggregate.mjs';
const ACTIVE=["led-жигули","led-subaru","led-vw","led-hyundai","led-sline","led-suzuki","led-renault","led-honda","led-mazda","led-kia","led-volvo","led-mercedes","led-toyota","Led-gti","led-peugeot","led-mitsubishi","led-skoda","led-opel","led-lexus","led-chevrolet","led-ford","led-audi","led-bmw","led-eye","led-amg","led-lada"];
const AWAITING=["led-changan","led-chery","led-exeed","led-geely","led-great-wall","led-haval","led-jetour","led-lifan","led-omoda","led-tank","led-nissan","led-RS Line"];
const LEGACY_ZERO=["led-vw","led-suzuki","led-honda","led-mercedes","Led-gti","led-peugeot","led-chevrolet","led-bmw","led-amg"];
const exact=(list,expected)=>list.length===expected.length&&new Set(list).size===list.length&&expected.every(x=>list.includes(x));
const safeQty=x=>Number.isSafeInteger(x)&&x>=0;
export async function prepareShared({db,ozonCall,now=()=>Date.now()}){
 const preview=await db.functions.invoke('yandex-badge-fbs',{body:{action:'scope_preview'}});
 const data=preview.data;
 if(preview.error||data?.mode!=='scope_preview'||data.writes!==false||data.verifiedStockWriteScope!==true||!Array.isArray(data.rows))throw Error('scope_preview_unavailable');
 const rows=data.rows.filter(x=>x.scopeState!=='excluded_not_badge'),active=rows.filter(x=>x.scopeState==='active'),awaiting=rows.filter(x=>x.scopeState==='awaiting_card');
 if(rows.length!==38||!exact(active.map(x=>x.article),ACTIVE)||!exact(awaiting.map(x=>x.article),AWAITING)||new Set(rows.map(x=>x.itemId)).size!==38)throw Error('scope_mismatch');
 const obs=Date.parse(data.checkedAt);if(!Number.isFinite(obs)||obs>now()||now()-obs>120000)throw Error('scope_stale');
 for(const x of active){
  if(x.marketOfferId!==x.article||!['PUBLISHED','READY','NO_STOCKS'].includes(x.marketStatus)||x.marketReserved!==0||!safeQty(x.primaryFree)||x.primaryFree!==x.remoteFree||!x.ozonSku)throw Error('scope_mismatch');
  if(x.ozonSharedEnabled===true&&x.ozonLastAgreedFree!==x.remoteFree)throw Error('ozon_balance_mismatch');
 }
 if(awaiting.some(x=>x.primaryFree!==0||x.marketOfferId!==null||x.remoteFree!==null))throw Error('scope_mismatch');
 const legacy=active.filter(x=>!x.ozonSharedEnabled);
 if(!exact(legacy.map(x=>x.article),LEGACY_ZERO)||legacy.some(x=>x.remoteFree!==0))throw Error('ozon_legacy_scope_mismatch');
 const ag=await readAggregate(ozonCall,legacy.map(x=>x.article));
 const warehouse=await Promise.all(legacy.map(async x=>{
  const raw=ag.rows.filter(r=>r.offer_id===x.article);if(raw.length!==1)throw Error('ozon_zero_unconfirmed');
  const target={article:x.article,sku:x.ozonSku,productId:raw[0].product_id};
  const a=aggregateEvidence(ag,target,now());if(a.state!=='aggregate_exact_zero')throw Error('ozon_zero_unconfirmed');
  const t=await readTargetedStock(ozonCall,target),st=targetShape(t);
  if(!t.complete||st.present!==0||st.reserved!==0||st.free!==0)throw Error('ozon_zero_unconfirmed');
  return {article:x.article,sku:x.ozonSku,free:0};
 }));
 // Separate authoritative complete order read immediately before cutover; no fake orders.
 const orders=await db.functions.invoke('yandex-badge-fbs',{body:{action:'orders_preview'}});
 if(orders.error||orders.data?.mode!=='orders_preview'||orders.data.writes!==false||!Array.isArray(orders.data.orders)||orders.data.orders.length!==0)throw Error('existing_orders_require_review');
 if(now()-obs>120000)throw Error('scope_stale');
 const manifest=rows.map(x=>({itemId:x.itemId,article:x.article,scopeState:x.scopeState,marketOfferId:x.marketOfferId,marketStatus:x.marketStatus,marketReserved:x.marketReserved,remoteFree:x.remoteFree,ozonSku:x.ozonSku,ozonFree:warehouse.find(y=>y.article===x.article)?.free??null}));
 const prep=await db.rpc('yandex_badge_shared_prepare_confirmed',{p_rows:manifest,p_observed_at:data.checkedAt});
 if(prep.error||prep.data!==true)throw Error('prepare_recheck_required');
 return {active:active.length,awaiting:awaiting.length,free:active.reduce((s,x)=>s+x.remoteFree,0),legacyZero:warehouse.length,orders:0,readOnlyMarket:true};
}
