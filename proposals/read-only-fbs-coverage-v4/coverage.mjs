// Server-only, no write endpoints. Evidence is never a publication authorization.
import {aggregateEvidence} from './aggregate-read.mjs';
const id=x=>typeof x==="number"&&Number.isSafeInteger(x)&&x>0?String(x):typeof x==="string"&&/^[1-9][0-9]{0,19}$/.test(x)?x:null;
const qty=x=>/^(?:0|[1-9]\d*)(?:\.0+)?$/.test(String(x))&&Number.isSafeInteger(Number(x))?Number(x):null;
const one=(rows,p)=>{const a=rows.filter(p);return a.length===1?a[0]:null};
const fresh=(date,now)=>Number.isFinite(Date.parse(date))&&Date.parse(date)<=now&&Date.parse(date)>=now-120000;
export function cardGate(card,expected){
 if(!card||card.offer_id!==expected.article||id(card.id)!==id(expected.ozonProductId)||id(card.sku)!==id(expected.sku))return 'card_identity';
 if(card.is_archived!==false||card.is_autoarchived!==false)return 'archived_or_unknown';
 const s=card.statuses;
 if(!s||s.status!=='price_sent'||s.is_created!==true||s.moderate_status!=='approved'||s.validation_status!=='success'||s.status_failed!==''||card.visibility_details?.has_price!==true||!Array.isArray(card.errors)||card.errors.length)return 'card_blocked';
 const source=one(Array.isArray(card.sources)?card.sources:[],x=>id(x.sku)===id(expected.sku)&&x.source==='sds'&&x.shipment_type==='SHIPMENT_TYPE_GENERAL');
 const avail=one(Array.isArray(card.availabilities)?card.availabilities:[],x=>id(x.sku)===id(expected.sku)&&x.source==='sds');
 if(!source||!avail||avail.availability!=='AVAILABLE'||!Array.isArray(avail.reasons)||avail.reasons.length)return 'fbs_channel_unconfirmed';
 return 'eligible_card';
}
export async function readCards(call,offers){
 if(!Array.isArray(offers)||offers.length>1000||new Set(offers).size!==offers.length||offers.some(x=>typeof x!=='string'||!x.trim()||x.length>200))throw Error('invalid_offers');
 const rows=[];for(let i=0;i<offers.length;i+=100){const batch=offers.slice(i,i+100);const r=await call('/v3/product/info/list',{offer_id:batch});if(!Array.isArray(r?.items)||r.items.length>batch.length||r.items.some(x=>!batch.includes(x.offer_id)))throw Error('card_response_shape');rows.push(...r.items);}
 return rows;
}
export function classify({row,marking,groupProofs,now}){
 const code=String(row.tnved??'').match(/^([0-9]{10})(?:\s|$)/)?.[1]??null;
 // Existing published mapping is evidence product requires codes; 6104/6203/6505 LP headings known.
 const required=Boolean(marking?.good_mark_flag===true)||Boolean(code&&['6104','6203','6505'].includes(code.slice(0,4)));
 if(required)return {type:'marked',proof:'lp'};
 // No generic inference from absent GTIN or product title. Only private official reviewed rules.
 const p=one(groupProofs??[],x=>x.tnved===code&&x.classification==='unmarked'&&x.groupEnabled===true&&typeof x.proofSha256==='string'&&/^[a-f0-9]{64}$/.test(x.proofSha256)&&Date.parse(x.expiresAt)>now);
 return p?{type:'unmarked',proof:p.proofSha256}:{type:'unknown',proof:null};
}
const oldReasons={local_identity_unconfirmed:'mapping_or_warehouse',warehouse_sku_conflict:'mapping_or_warehouse',warehouse_missing_exact_aggregate_zero:'mapping_or_warehouse',warehouse_missing_aggregate_nonzero:'mapping_or_warehouse',warehouse_and_aggregate_unconfirmed:'mapping_or_warehouse',aggregate_warehouse_disagreement:'mapping_or_warehouse',existing_warehouse_row_missing:'mapping_or_warehouse',mirror_excluded:'local_missing',inactive_excluded:'local_missing',orphan_stock:'local_missing'};
export function compatibilityResult(result){
 const detailCounts={};
 const rows=result.rows.map(r=>{const k=r.reason+'|'+(r.classification||'unknown');const x=detailCounts[k]??{rows:0,units:0};x.rows++;if(Number.isFinite(r.available))x.units+=r.available;detailCounts[k]=x;return {...r,detailReason:r.reason,reason:oldReasons[r.reason]??r.reason};});
 return {...result,rows,summary:{...result.summary,detailCounts}};
}
export function coverage({stocks,products,items,mappings,ozonProducts,legacy,pauses,markings,cards,warehouse,groupProofs=[],aggregate=null,now=Date.now(),snapshotAt,ownerApprovedAll=false}){
 if(!warehouse?.complete||warehouse.warehouse?.isRfbs!==false||!fresh(warehouse.fetchedAt,now)||!fresh(snapshotAt,now))throw Error('snapshot_stale');
 const out=[];
 for(const stock of stocks){
  if(!['product','resale_product'].includes(stock.item_type))continue;
  const q=qty(stock.quantity_available),reserved=qty(stock.quantity_reserved),hand=qty(stock.quantity_on_hand);
  if(q===0)continue;
  const kind=stock.item_type,local=one(kind==='product'?products:items,x=>x.id===(kind==='product'?stock.product_id:stock.item_id)&&x.is_active===true&&(kind==='product'||x.source_table!=='products')&&(kind==='product'||x.item_type==='resale_product'));
  const article=local?.article??null;
  if(!article){
   const raw=one(kind==='product'?products:items,x=>x.id===(kind==='product'?stock.product_id:stock.item_id));
   const why=raw?.source_table==='products'&&kind==='resale_product'?'mirror_excluded':raw?.is_active===false?'inactive_excluded':'orphan_stock';
   out.push({article:raw?.article??null,name:raw?.name??'Не сопоставлен',available:q,reason:why,target:null});continue;
  }
  const r={article,name:String(local.name??article),available:q,reserved,classification:'unknown',target:null,reason:'unknown'};
  if(q===null||reserved===null||hand===null||q+reserved!==hand){r.reason='stock_invalid';out.push(r);continue;}
  const duplicate=products.filter(x=>x.is_active&&x.article===article).length+items.filter(x=>x.is_active&&x.item_type==='resale_product'&&x.source_table!=='products'&&x.article===article).length;
  const map=one(mappings,x=>x.article===article),op=one(ozonProducts,x=>x.offer_id===article);
  const remote=one(warehouse.stocks,x=>x.article===article);
  const current=one(legacy,x=>x.article===article);
  const pause=pauses.filter(x=>x.article===article).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))[0];
  if(duplicate!==1||!map||!op||!id(map.sku)||mappings.filter(x=>String(x.sku)===String(map.sku)).length!==1||op.product_id!=null&&op.product_id!==(kind==='product'?local.id:null)){r.reason='local_identity_unconfirmed';out.push(r);continue;}
  if(remote&&String(map.sku)!==remote.sku){r.reason='warehouse_sku_conflict';out.push(r);continue;}
  if(current?.enabled===false||pause&&(Number(pause.target)===0||pause.state!=='verified')){r.reason='paused';out.push(r);continue;}
  if(current?.enabled===true){r.reason=remote?'existing_automation':'existing_warehouse_row_missing';out.push(r);continue;}
  const card=one(cards,x=>x.offer_id===article);
  r.cardState=cardGate(card,{article,sku:map.sku,ozonProductId:op.ozon_product_id});
  const mk=kind==='product'?one(markings,x=>x.product_id===local.id):null;
  r.classification=classify({row:local,marking:mk,groupProofs,now}).type;
  const agg=aggregateEvidence(aggregate,{article,sku:map.sku,productId:op.ozon_product_id},now);r.aggregateEvidence=agg.state;r.warehouseEvidence=remote?'exact_warehouse_row':'warehouse_row_missing';
  if(r.cardState!=='eligible_card'){r.reason=r.cardState;out.push(r);continue;}
  if(!ownerApprovedAll){r.reason='group_scope_not_confirmed';out.push(r);continue;}
  if(!remote){
   r.reason=agg.state==='aggregate_exact_zero'?'warehouse_missing_exact_aggregate_zero':agg.state==='aggregate_nonzero'?'warehouse_missing_aggregate_nonzero':'warehouse_and_aggregate_unconfirmed';
   // Even confirmed aggregate zero does not prove an explicit warehouse row.
   // This is diagnostic only; current publisher's exact warehouse guard stays in force.
   out.push(r);continue;
  }
  if(agg.state==='aggregate_nonzero'&&remote.present===0){r.reason='aggregate_warehouse_disagreement';out.push(r);continue;}
  if(qty(remote.free)===null||qty(remote.present)===null||qty(remote.reserved)===null||remote.present!==remote.free+remote.reserved||remote.free!==0||remote.reserved!==0){r.reason='remote_baseline_review';out.push(r);continue;}
  if(r.classification==='unknown'){r.reason='classification_unknown';out.push(r);continue;}
  if(r.classification==='marked'){r.reason=mk&&local.gtin&&mk.good_turn_flag===true?'physical_and_gis_proof_required':'gtin_or_catalog_missing';r.target=0;out.push(r);continue;}
  r.reason='candidate_unmarked';r.target=q;out.push(r);
 }
 return {readOnly:true,publicationEnabled:false,snapshotAt,rows:out,summary:{positiveItems:out.length,existing:out.filter(x=>x.reason==='existing_automation').length,newCandidates:out.filter(x=>x.reason==='candidate_unmarked').length,excluded:out.filter(x=>['mirror_excluded','inactive_excluded'].includes(x.reason)).length,blocked:out.filter(x=>!['existing_automation','candidate_unmarked','mirror_excluded','inactive_excluded'].includes(x.reason)).length}};
}
