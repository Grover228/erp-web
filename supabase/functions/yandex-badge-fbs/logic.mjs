// Isolated LED FBS adapter. Exact SKU, no fuzzy links, sanitized order snapshots.
export const SHOP=Object.freeze({businessId:199065450,campaignId:143647382,warehouseId:1745795,programType:"FBS"});
const validSku=x=>typeof x==="string"&&x.length>0&&x.length<=255&&x.trim()===x&&!/[\x00-\x1f\x7f]/.test(x);
export const isBadge=x=>x?.is_active===true&&x.item_type==="resale_product"&&validSku(x.article)&&/^led-/i.test(x.article);
const whole=x=>x!==null&&x!==undefined&&Number.isSafeInteger(Number(x))&&Number(x)>=0?Number(x):null;
const one=(rows,pred)=>{const found=rows.filter(pred);return found.length===1?found[0]:null};
const posId=x=>Number.isSafeInteger(x)&&x>0;
const iso=x=>typeof x==="string"&&Number.isFinite(Date.parse(x))?new Date(x).toISOString():null;
const orderStates=new Set(["PLACING","RESERVED","UNPAID","PROCESSING","DELIVERY","PICKUP","DELIVERED","CANCELLED","PENDING","PARTIALLY_RETURNED","RETURNED","UNKNOWN"]);
const unitStates=new Set(["CREATED","SHIPPED","CANCELLED","DELIVERED_TO_BUYER","LOST","REJECTED","RETURNED"]);
export function makeBadgePreview({items,stock,offers,stocks,ozon=[],verifiedScope,now=Date.now()}){
 if(!Array.isArray(items)||!Array.isArray(stock)||!Array.isArray(offers)||!Array.isArray(stocks))throw Error("incomplete_snapshot");
 const local=items.filter(isBadge).sort((a,b)=>a.article.localeCompare(b.article,"ru"));
 const rows=local.map(i=>{
  const exactLocal=one(items,x=>x.is_active===true&&x.article===i.article);
  const offer=one(offers,x=>x.offerId===i.article);
  const mr=one(stocks,x=>x.offerId===i.article);
  const ledger=stock.filter(s=>s.item_id===i.id&&s.item_type==="resale_product");
  const l=ledger.length===1?ledger[0]:ledger.length===0?{quantity_on_hand:0,quantity_reserved:0,quantity_available:0}:null;
  const vals=l?[whole(l.quantity_on_hand),whole(l.quantity_reserved),whole(l.quantity_available)]:[null,null,null];
  const erpValid=vals.every(Number.isSafeInteger)&&vals[0]-vals[1]===vals[2]&&exactLocal?.id===i.id;
  const st=mr&&Array.isArray(mr.stocks)?mr.stocks:null;
  const available=st&&one(st,x=>x.type==="AVAILABLE"),fit=st&&one(st,x=>x.type==="FIT"),freeze=st&&one(st,x=>x.type==="FREEZE");
  const f=whole(fit?.count),z=whole(freeze?.count),marketFree=available?whole(available.count):(f!==null&&z!==null&&f>=z?f-z:null);
  const stockTypesValid=st&&new Set(st.map(x=>x.type)).size===st.length;
  const o=one(ozon,x=>x.article===i.article&&x.item_id===i.id);
  const ozonFresh=o&&iso(o.fetched_at)&&now-Date.parse(o.fetched_at)>=0&&now-Date.parse(o.fetched_at)<=120000;
  const remoteOzon=whole(o?.remote_free),remoteReserved=whole(o?.remote_reserved),dedicated=whole(o?.dedicatedFree);
  const exposed=ozonFresh&&[remoteOzon,remoteReserved,dedicated].every(Number.isSafeInteger)?Math.max(0,remoteOzon-dedicated)+remoteReserved:null;
  const surplus=erpValid&&exposed!==null?Math.max(0,vals[2]-exposed):null;
  let blocker=null;
  if(!erpValid)blocker="erp_ambiguous_or_invalid";
  else if(!offer)blocker="market_exact_mapping_missing";
  else if(!verifiedScope||!mr||!stockTypesValid||marketFree===null)blocker="market_stock_or_warehouse_unverified";
  else if(!["NO_STOCKS","PUBLISHED","READY"].includes(offer.status)||(offer.errors!==undefined&&(!Array.isArray(offer.errors)||offer.errors.length)))blocker="market_card_blocked";
  else if(exposed===null)blocker="ozon_evidence_missing_or_stale";
  else if(surplus===0)blocker="no_unallocated_shared_stock";
  else blocker="activation_and_channel_allocation_required";
  return{itemId:i.id,article:i.article,name:i.name,erpOnHand:erpValid?vals[0]:null,erpReserved:erpValid?vals[1]:null,erpFree:erpValid?vals[2]:null,marketOfferId:offer?.offerId??null,marketStatus:offer?.status??null,marketFree:stockTypesValid?marketFree:null,marketReserved:z,ozonFree:remoteOzon,ozonEvidenceFresh:Boolean(ozonFresh),uncoveredOzon:exposed,possibleSurplus:surplus,blocker,wouldSend:false,proposedLiveTarget:0};
 });
 return{count:rows.length,matched:rows.filter(x=>x.marketOfferId===x.article).length,positive:rows.filter(x=>x.erpFree>0).length,primaryOnHand:rows.reduce((n,x)=>n+(x.erpOnHand??0),0),primaryReserved:rows.reduce((n,x)=>n+(x.erpReserved??0),0),primaryFree:rows.reduce((n,x)=>n+(x.erpFree??0),0),verifiedScope:Boolean(verifiedScope),readOnly:true,rows};
}
export async function paginateMarket(read,path,body,{maxPages=30,limit=50,field,root=false}={}){
 const found=[],seen=new Set();let token;
 for(let i=0;i<maxPages;i++){
  const result=await read(path,body,{limit,pageToken:token});
  const data=root?result:result?.result;
  if(!Array.isArray(data?.[field]))throw Error("market_response_incomplete");
  found.push(...data[field]);if(found.length>6000)throw Error("market_row_limit");
  token=data.paging?.nextPageToken;if(token===undefined||token===null||token==="")return found;
  if(typeof token!=="string"||token.length>4096||seen.has(token))throw Error("market_pagination_invalid");
  seen.add(token);
 }
 throw Error("market_pagination_limit");
}
export function normalizeOrders(raw,preview){
 if(!Array.isArray(raw))throw Error("orders_incomplete");
 const seen=new Set(),map=new Map(preview.rows.filter(x=>x.marketOfferId===x.article&&x.erpFree!==null).map(x=>[x.article,x]));
 const normalized=[];
 for(const o of raw){
  if(o?.campaignId!==SHOP.campaignId||o.programType!=="FBS"||o.fake!==false||!posId(o.orderId)||!orderStates.has(o.status)||!Array.isArray(o.items)||!o.items.length||!iso(o.updateDate)||!iso(o.creationDate))throw Error("order_scope_or_shape_invalid");
  if(seen.has(o.orderId))throw Error("duplicate_order");seen.add(o.orderId);
  const lineIds=new Set();let review=o.sourcePlatform!==undefined&&o.sourcePlatform!=="MARKET";
  const lines=o.items.map(x=>{
   if(!posId(x?.id)||!validSku(x.offerId)||!Number.isSafeInteger(x.count)||x.count<=0||lineIds.has(x.id))throw Error("order_line_invalid");
   lineIds.add(x.id);const match=map.get(x.offerId);
   if(!match)review=true;
   let unitState=null;
   if(x.itemStatuses!==undefined&&x.itemStatuses!==null){
    if(!Array.isArray(x.itemStatuses))throw Error("unit_status_invalid");
    const statuses=x.itemStatuses.filter(v=>v?.count>0);
    if(x.itemStatuses.some(v=>!unitStates.has(v?.status)||!Number.isSafeInteger(v.count)||v.count<0)||new Set(statuses.map(v=>v.status)).size!==statuses.length||statuses.reduce((a,v)=>a+v.count,0)!==x.count)throw Error("unit_status_quantity_invalid");
    if(statuses.length!==1)review=true;else unitState=statuses[0].status;
   }
   if(x.requiredInstanceTypes?.length)review=true; // do not silently assume these goods are unmarked
   return{lineId:String(x.id),offerId:x.offerId,itemId:match?.itemId??null,quantity:x.count,unitState};
  }).sort((a,b)=>a.lineId.localeCompare(b.lineId));
  let state="review";
  if(!review){
   if(["PENDING","PROCESSING","UNPAID"].includes(o.status)&&lines.every(l=>!l.unitState||l.unitState==="CREATED"))state="reserve";
   else if(["DELIVERY","PICKUP","DELIVERED"].includes(o.status)&&lines.every(l=>!l.unitState||["SHIPPED","DELIVERED_TO_BUYER"].includes(l.unitState)))state="ship";
   else if(o.status==="CANCELLED"&&lines.every(l=>!l.unitState||l.unitState==="CANCELLED"))state="cancel";
   else if(["PLACING","RESERVED"].includes(o.status))state="observe";
  }
  normalized.push({orderId:String(o.orderId),campaignId:o.campaignId,programType:o.programType,createdAt:iso(o.creationDate),updatedAt:iso(o.updateDate),remoteStatus:o.status,substatus:typeof o.substatus==="string"&&/^[A-Z0-9_]{1,100}$/.test(o.substatus)?o.substatus:null,state,lines});
 }
 return normalized;
}
export function transition(previous,incoming){
 if(!previous)return incoming==="reserve"?"reserve":incoming==="cancel"?"cancel_no_reserve":incoming==="observe"?"noop":"review";
 if(incoming==="observe")return "noop";
 if(previous==="reserved")return incoming==="reserve"?"noop":incoming==="ship"?"ship":incoming==="cancel"?"cancel":"review";
 if(previous==="shipped")return incoming==="ship"?"noop":"review";
 if(previous==="cancelled")return incoming==="cancel"?"noop":"review";
 return "review";
}
// Explicitly one warehouse. Calling this builds a body, never sends it.
export function publicationPayload(claim){
 if(!claim||claim.warehouseId!==SHOP.warehouseId||!validSku(claim.article)||!/^led-/i.test(claim.article)||!Number.isSafeInteger(claim.target)||claim.target<0||!iso(claim.updatedAt))throw Error("invalid_publication_claim");
 return{offers:[{offerId:claim.article,partnerWarehouseId:SHOP.warehouseId,count:claim.target,updatedAt:claim.updatedAt}]};
}
export function publicationResult(result,article){
 if(result?.status!=="OK")return "uncertain";
 if(result.result===undefined)return "accepted";
 const rows=result.result?.rejectedOffers;
 if(!Array.isArray(rows))return "uncertain";
 if(!rows.length)return "accepted";
 if(rows.length===1&&rows[0]?.offerId===article)return "rejected";
 return "uncertain";
}

// One transport for both modes: shared mode may send all changed exact eligible badges 
// in a single bounded v4 request, exclusive mode still submits just one.
export function publicationBatchPayload(claims){
 if(!Array.isArray(claims)||!claims.length||claims.length>100||new Set(claims.map(c=>c.article)).size!==claims.length)throw Error("invalid_publication_batch");
 return {offers:claims.flatMap(c=>publicationPayload(c).offers)};
}
export function publicationBatchResult(result,articles){
 const uncertain=()=>articles.map(article=>({article,state:"uncertain"}));
 if(result?.status!=="OK"||new Set(articles).size!==articles.length)return uncertain();
 if(result.result===undefined)return articles.map(article=>({article,state:"accepted"}));
 const rejected=result.result?.rejectedOffers;
 if(!Array.isArray(rejected)||new Set(rejected.map(x=>x?.offerId)).size!==rejected.length||rejected.some(x=>!articles.includes(x?.offerId)||x.partnerWarehouseId!==SHOP.warehouseId))return uncertain();
 const ids=new Set(rejected.map(x=>x.offerId));return articles.map(article=>({article,state:ids.has(article)?"rejected":"accepted"}));
}
export function exactMarketReadback(result,articles){
 if(result?.partnerWarehouseId!==SHOP.warehouseId||result.paging?.nextPageToken||!Array.isArray(result.offers)||result.offers.length!==articles.length||new Set(articles).size!==articles.length)throw Error("market_stock_scope_incomplete");
 return articles.map(article=>{
  const row=one(result.offers,x=>x.offerId===article);
  const st=row?.stocks;
  if(!Array.isArray(st)||new Set(st.map(x=>x.type)).size!==st.length)throw Error("market_stock_invalid");
  const avail=one(st,x=>x.type==="AVAILABLE"),fit=one(st,x=>x.type==="FIT"),freeze=one(st,x=>x.type==="FREEZE");const f=whole(fit?.count),z=whole(freeze?.count);
  const free=avail?whole(avail.count):f!==null&&z!==null&&f>=z?f-z:null;
  if(free===null)throw Error("market_stock_unknown");
  return {article,remoteFree:free};
 });
}
export function stableOrderFingerprint(orders){
 if(!Array.isArray(orders))throw Error("orders_incomplete");
 return JSON.stringify([...orders].sort((a,b)=>a.orderId.localeCompare(b.orderId)));
}
