import {classifyErp,stockEligibility} from './groups.mjs';
// Read-only methods, despite POST transport for data retrieval. No external writes.
export const SHOP=Object.freeze({businessId:199065450,campaignId:143647382,placementType:'FBS'});
const ORIGIN='https://api.partner.market.yandex.ru';
const ENDPOINTS=Object.freeze({orders:['POST',`/v1/businesses/${SHOP.businessId}/orders`,50],campaigns:['GET','/v2/campaigns',100],catalog:['POST',`/v2/businesses/${SHOP.businessId}/offer-mappings`,100],offers:['POST',`/v2/campaigns/${SHOP.campaignId}/offers`,200],campaignStocks:['POST',`/v2/campaigns/${SHOP.campaignId}/offers/stocks`,100],partnerStocks:['POST',`/v3/businesses/${SHOP.businessId}/offers/stocks`,100],groupWarehouses:['POST',`/v2/businesses/${SHOP.businessId}/warehouses`,30],partnerWarehouses:['POST',`/v3/businesses/${SHOP.businessId}/warehouses`,30]});
const STOCK_TYPES=new Set(['FIT','FREEZE','AVAILABLE','QUARANTINE','UTILIZATION','DEFECT','EXPIRED']);
const MAX_PAGES=30,MAX_ROWS=5000,MAX_BODY=8*1024*1024;
export class MarketReadError extends Error {constructor(code,endpoint,status=null){super(code);this.code=code;this.endpoint=endpoint;this.status=status;}}
const fail=(code,endpoint,status)=>new MarketReadError(code,endpoint,status);
const rows=(x,endpoint)=>{if(!Array.isArray(x))throw fail('unexpected_response',endpoint);return x};
const positiveInt=x=>Number.isSafeInteger(x)&&x>0;
const sku=x=>typeof x==='string'&&x.length>0&&x.length<=255&&x===x.trim()&&!/[\x00-\x1f\x7f]/.test(x)?x:null;
const text=(x,max=300)=>typeof x==='string'?x.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,max):null;
const enumText=x=>typeof x==='string'&&/^[A-Z0-9_-]{1,100}$/.test(x)?x:null;
const calendarDay=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x?x:null;
const timeOfDay=x=>typeof x==="string"&&/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(x)?x:null;
const iso=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))?new Date(x).toISOString():null;
export function createMarketReader(apiKey,fetcher=fetch){
 if(typeof apiKey!=='string'||apiKey.length<16||apiKey.length>4096||/[\r\n]/.test(apiKey))throw fail('key_not_configured','auth');
 const deadline=Date.now()+95000;let requests=0;
 return async (endpoint,{body,pageToken,limit,shipmentId}={})=>{
  const shipmentRequest=endpoint==="shipment"&&typeof shipmentId==="string"&&/^\d{1,15}$/.test(shipmentId)&&positiveInt(Number(shipmentId));
  if(!shipmentRequest&&!Object.hasOwn(ENDPOINTS,endpoint))throw fail('endpoint_not_allowed',endpoint);
  if(++requests>100||Date.now()>deadline)throw fail('request_budget_exceeded',endpoint);
  const [method,path,maxLimit]=shipmentRequest?["GET",`/v2/campaigns/${SHOP.campaignId}/first-mile/shipments/${shipmentId}`,1]:ENDPOINTS[endpoint],url=new URL(path,ORIGIN);
  if(limit!==undefined){if(!Number.isInteger(limit)||limit<1||limit>maxLimit)throw fail('invalid_limit',endpoint);url.searchParams.set('limit',String(limit));}
  if(pageToken!==undefined){if(typeof pageToken!=='string'||pageToken.length>4096||!pageToken)throw fail('invalid_page_token',endpoint);url.searchParams.set('pageToken',pageToken);}
  if(method==='GET'&&body!==undefined)throw fail('invalid_request',endpoint);
  const headers={'Api-Key':apiKey,Accept:'application/json'};let init={method,headers,redirect:'error',signal:AbortSignal.timeout(Math.max(1,Math.min(12000,deadline-Date.now())))};
  if(method==='POST'){headers['Content-Type']='application/json';init.body=JSON.stringify(body??{});}
  let response;try{response=await fetcher(url.toString(),init)}catch{throw fail('transport_error',endpoint);}
  if(!response.ok)throw fail(response.status===401?'unauthorized':response.status===403?'permission_denied':response.status===429||response.status===420?'rate_limited':'market_http_error',endpoint,response.status);
  let payload;try{const raw=await response.text();if(raw.length>MAX_BODY)throw Error();payload=JSON.parse(raw)}catch{throw fail('invalid_response',endpoint,response.status)}
  if(!payload||typeof payload!=='object'||Array.isArray(payload)|| (payload.status!==undefined&&payload.status!=='OK'))throw fail('market_response_error',endpoint,response.status);
  return payload;
 };
}
async function pages(read,endpoint,field,{body,limit,root=false}={}){
 let token,all=[],seen=new Set();for(let i=0;i<MAX_PAGES;i++){
  const x=await read(endpoint,{body,pageToken:token,limit});const p=root?x:x.result;
  if(!p||typeof p!=='object')throw fail('unexpected_response',endpoint);
  all.push(...rows(p[field],endpoint));if(all.length>MAX_ROWS)throw fail('row_limit',endpoint);
  const next=p.paging?.nextPageToken;if(next===undefined||next===null||next==='')return all;
  if(typeof next!=='string'||seen.has(next))throw fail('pagination_loop',endpoint);seen.add(next);token=next;
 }throw fail('pagination_limit',endpoint);
}
async function verifyCampaign(read){
 const all=await pages(read,'campaigns','campaigns',{limit:100,root:true});
 const matched=all.filter(c=>c?.id===SHOP.campaignId&&c.business?.id===SHOP.businessId&&c.placementType===SHOP.placementType);
 if(matched.length!==1)throw fail('campaign_identity_mismatch','campaigns');
 const c=matched[0];return {businessId:SHOP.businessId,campaignId:SHOP.campaignId,placementType:SHOP.placementType,apiAvailability:enumText(c.apiAvailability)};
}
function cleanCatalogRow(x,archived){const offer=x?.offer,id=sku(offer?.offerId);if(!id)throw fail('invalid_offer_id','catalog');return {offerId:id,name:text(offer.name),vendorCode:sku(offer.vendorCode),archived:typeof offer.archived==='boolean'?offer.archived:archived,archiveMismatch:typeof offer.archived==='boolean'&&offer.archived!==archived,cardStatus:enumText(offer.cardStatus),marketSku:positiveInt(x.mapping?.marketSku)?x.mapping.marketSku:null,targetCampaign:Array.isArray(offer.campaigns)&&offer.campaigns.some(c=>c?.campaignId===SHOP.campaignId)};}
function cleanOfferRow(x){const id=sku(x?.offerId);if(!id)throw fail('invalid_offer_id','offers');const cleanCodes=a=>Array.isArray(a)?a.slice(0,20).map(e=>text(e?.message,160)||'UNSPECIFIED'):[];return{offerId:id,status:enumText(x.status),available:typeof x.available==='boolean'?x.available:null,errorCount:Array.isArray(x.errors)?x.errors.length:0,errorCodes:cleanCodes(x.errors),warningCount:Array.isArray(x.warnings)?x.warnings.length:0};}
function stockRow(x,warehouseId,scope){const id=sku(x?.offerId);if(!id||!Number.isSafeInteger(warehouseId)||warehouseId<0||!Array.isArray(x.stocks))throw fail('invalid_stock_row','stocks');const types={};let invalid=false;for(const v of x.stocks){if(!STOCK_TYPES.has(v?.type)||!Number.isSafeInteger(v.count)||v.count<0||Object.hasOwn(types,v.type)){invalid=true;continue;}types[v.type]=v.count;}return{offerId:id,warehouseId,scope,counts:types,available:!invalid&&Object.hasOwn(types,'AVAILABLE')?types.AVAILABLE:null,updatedAt:iso(x.updatedAt),invalid};}
const chunks=(list,n)=>Array.from({length:Math.ceil(list.length/n)},(_,i)=>list.slice(i*n,(i+1)*n));
export function safeError(e){return {code:e instanceof MarketReadError?e.code:'read_failed',endpoint:e instanceof MarketReadError?e.endpoint:'unknown',httpStatus:e instanceof MarketReadError?e.status:null,...(e instanceof MarketReadError&&e.campaign?{campaign:e.campaign}:{})};}
async function stockScope(read,configuredIds){
 if(configuredIds.length){return{mode:'partner',warehouseIds:configuredIds,verified:false,reason:'configured_warehouse_ids_not_verified_by_api'};}
 let lastError;try{
  const data=await pages(read,'groupWarehouses','warehouses',{body:{campaignIds:[SHOP.campaignId]},limit:30});const matches=data.filter(w=>positiveInt(w?.id)&&w.campaignId===SHOP.campaignId);
  if(matches.length&&matches.some(w=>Number.isSafeInteger(w?.groupInfo?.id)&&w.groupInfo.id>=0))return{mode:'campaign',warehouseIds:[...new Set(matches.map(w=>w.id))],verified:true,reason:null};
 }catch(e){lastError=safeError(e);}
 try{
  const data=await pages(read,'partnerWarehouses','warehouses',{body:{},limit:30});const matches=data.filter(w=>positiveInt(w?.id)&&Array.isArray(w.models)&&w.models.some(m=>m?.campaignId===SHOP.campaignId&&m.placementType===SHOP.placementType));
  if(matches.length){return{mode:'partner',warehouseIds:[...new Set(matches.map(w=>w.id))],verified:true,reason:null};}
 }catch(e){lastError=safeError(e);}
 return{mode:'campaign',warehouseIds:[],verified:false,reason:'warehouse_metadata_not_verified',metadataError:lastError??null};
}
async function readStocks(read,ids,scope){let all=[];if(!ids.length)return all;
 if(scope.mode==='partner'){
  for(const wid of scope.warehouseIds)for(const batch of chunks(ids,100)){
   const p=(await read('partnerStocks',{body:{offerIds:batch,partnerWarehouseId:wid}})).result;
   if(!p||p.partnerWarehouseId!==wid||p.paging?.nextPageToken)throw fail('warehouse_or_pagination_mismatch','partnerStocks');
   for(const x of rows(p.offers,'partnerStocks')){const r=stockRow(x,wid,scope.verified?'verified_partner':'configured_unverified');if(!batch.includes(r.offerId))throw fail('stock_offer_mismatch','partnerStocks');all.push(r);}
  }
 }else for(const batch of chunks(ids,100)){
  const p=(await read('campaignStocks',{body:{offerIds:batch}})).result;if(!p||p.paging?.nextPageToken)throw fail('stock_pagination_mismatch','campaignStocks');
  for(const w of rows(p.warehouses,'campaignStocks'))for(const x of rows(w?.offers,'campaignStocks')){const r=stockRow(x,w.warehouseId,scope.verified&&scope.warehouseIds.includes(w.warehouseId)?'verified_campaign':'unverified_or_return');if(!batch.includes(r.offerId))throw fail('stock_offer_mismatch','campaignStocks');all.push(r);}
 }
 if(all.length>MAX_ROWS)throw fail('row_limit','stocks');const keys=new Set();for(const r of all){const k=r.warehouseId+'|'+r.offerId;if(keys.has(k))throw fail('duplicate_stock_row','stocks');keys.add(k);}return all;
}
const group=(array,key)=>{const m=new Map();for(const x of array){const k=key(x);if(k===null||k===undefined)continue;if(!m.has(k))m.set(k,[]);m.get(k).push(x);}return m;};
const norm=x=>typeof x==='string'?x.trim().toLowerCase():null;
const safeErp=x=>({id:x.id,kind:x.kind,article:x.article,name:text(x.name),category:x.category??null,active:x.is_active===true,stock:x.stock??null});
export function compareCatalog(catalog,offers,stocks,erp,scope){
 const byCat=group(catalog,x=>x.offerId),byCampaign=group(offers,x=>x.offerId),byErp=group(erp,x=>sku(x.article)),byNorm=group(erp,x=>norm(x.article)),byStock=group(stocks,x=>x.offerId);
 const catalogIds=new Set([...byCat.keys(),...byCampaign.keys()]),matchedIds=new Set(),audit=[];
 for(const id of [...catalogIds].sort()){
  const c=byCat.get(id)||[],o=byCampaign.get(id)||[],m=byErp.get(id)||[],s=byStock.get(id)||[];let match='remote_only',matchItem=null;
  if(c.length>1||o.length>1||m.length>1)match='ambiguous';else if(m.length===1){match=m[0].is_active===true?'exact_active':'exact_inactive';matchItem=safeErp(m[0]);if(match==='exact_active')matchedIds.add(m[0].id);}
  let candidates=[];if(match==='remote_only'){
   const possible=[...(byNorm.get(norm(id))||[]),...(c[0]?.vendorCode?(byErp.get(c[0].vendorCode)||[]):[])];candidates=[...new Map(possible.map(e=>[e.id,safeErp(e)])).values()];
  }else if(match==='ambiguous')candidates=m.map(safeErp);
  const verified=s.filter(x=>x.scope==='verified_partner'||x.scope==='verified_campaign');const delta=match==='exact_active'&&scope.verified&&scope.warehouseIds.length===1&&verified.length===1&&verified[0].available!==null&&Number.isSafeInteger(matchItem?.stock?.available)?verified[0].available-matchItem.stock.available:null;
  audit.push({offerId:id,name:c[0]?.name??null,vendorCode:c[0]?.vendorCode??null,marketSku:c[0]?.marketSku??null,archived:c[0]?.archived??null,archiveMismatch:c.some(x=>x.archiveMismatch),cardStatus:c[0]?.cardStatus??null,inCampaign:o.length>0,targetCatalogFlag:c.some(x=>x.targetCampaign),campaignStatus:o[0]?.status??null,campaignAvailable:o[0]?.available??null,errors:o[0]?.errorCount??null,errorCodes:o[0]?.errorCodes??[],warnings:o[0]?.warningCount??null,match,erp:matchItem,suggestedCandidates:candidates,stocks:s,stockComparison:delta===null?null:{marketMinusErpAvailable:delta}});
 }
 const groups=Object.create(null);for(const a of audit)groups[a.match]=(groups[a.match]||0)+1;
 const statuses=Object.create(null);for(const a of offers){const k=a.status||'UNKNOWN';statuses[k]=(statuses[k]||0)+1;}
 const erpOnly=erp.filter(e=>e.is_active===true&&sku(e.article)&&!catalogIds.has(e.article)).map(safeErp);const erpNeedsReview=erp.filter(e=>e.is_active===true&&sku(e.article)&&catalogIds.has(e.article)&&!matchedIds.has(e.id)).map(safeErp);const errorTypes=Object.create(null);for(const a of offers)for(const code of a.errorCodes)errorTypes[code]=(errorTypes[code]||0)+1;
 for(const row of audit){row.group=classifyErp(row.erp);row.stockEligibility=stockEligibility(row,scope);}
 return{summary:{catalogUnique:byCat.size,catalogArchived:catalog.filter(x=>x.archived).length,catalogActive:catalog.filter(x=>!x.archived).length,campaignUnique:byCampaign.size,publishedStatus:offers.filter(o=>o.status==='PUBLISHED').length,publishedAvailable:offers.filter(o=>o.status==='PUBLISHED'&&o.available===true).length,errorTypes,explicitCampaignErrors:offers.filter(o=>o.errorCount>0).length,statuses,matchCounts:groups,campaignMatchCounts:audit.filter(a=>a.inCampaign).reduce((r,a)=>(r[a.match]=(r[a.match]||0)+1,r),Object.create(null)),erpOnly:erpOnly.length,erpNeedsReview:erpNeedsReview.length,stockRows:stocks.length,verifiedComparable:audit.filter(a=>a.stockComparison).length},offers:audit,erpOnly,erpNeedsReview};
}
export async function auditMarket({read,erp,configuredWarehouseIds=[]}){
 const campaign=await verifyCampaign(read);const phaseErrors={};let active=[],archived=[],offers=[];
 const phase=async(name,operation)=>{try{return await operation()}catch(e){phaseErrors[name]=safeError(e);return[];}};
 active=await phase('catalogActive',async()=> (await pages(read,'catalog','offerMappings',{body:{archived:false},limit:100})).map(x=>cleanCatalogRow(x,false)));
 archived=await phase('catalogArchived',async()=> (await pages(read,'catalog','offerMappings',{body:{archived:true},limit:100})).map(x=>cleanCatalogRow(x,true)));
 offers=await phase('campaignOffers',async()=> (await pages(read,'offers','offers',{body:{},limit:200})).map(cleanOfferRow));
 const catalogComplete=!phaseErrors.catalogActive&&!phaseErrors.catalogArchived,campaignOffersComplete=!phaseErrors.campaignOffers,all=[...active,...archived];
 const ids=[...new Set([...offers.map(o=>o.offerId),...all.filter(c=>c.targetCampaign).map(c=>c.offerId)])];
 let scope={mode:'unknown',warehouseIds:[],verified:false,reason:'stock_unavailable'},stocks=[],stockError=null;
 if(ids.length||campaignOffersComplete)try{scope=await stockScope(read,configuredWarehouseIds);stocks=await readStocks(read,ids,scope);}catch(e){stockError=safeError(e);}
 const missing=ids.filter(id=>!stocks.some(s=>s.offerId===id));const unknownAvailable=ids.filter(id=>!stocks.some(s=>s.offerId===id&&['verified_partner','verified_campaign'].includes(s.scope)&&s.available!==null));
 const comparison=compareCatalog(all,offers,stocks,erp,scope);const summary=comparison.summary;
 if(!catalogComplete){summary.retrievedCatalogUnique=summary.catalogUnique;summary.catalogUnique=null;}
 if(phaseErrors.catalogActive)summary.catalogActive=null;if(phaseErrors.catalogArchived)summary.catalogArchived=null;
 if(!campaignOffersComplete){summary.campaignUnique=null;summary.publishedStatus=null;summary.publishedAvailable=null;summary.explicitCampaignErrors=null;summary.statuses=null;summary.errorTypes=null;summary.campaignMatchCounts=null;}
 if(!catalogComplete||!campaignOffersComplete){summary.erpOnly=null;summary.erpNeedsReview=null;comparison.erpOnly=[];comparison.erpNeedsReview=[];}
 return{campaign,checkedAt:new Date().toISOString(),catalogComplete,campaignOffersComplete,phaseErrors,stockScope:scope,stockComplete:catalogComplete&&campaignOffersComplete&&!stockError&&scope.verified&&missing.length===0&&unknownAvailable.length===0,stockError,stockCoverage:{requested:ids.length,returned:ids.length-missing.length,missing,unknownAvailable},...comparison};
}
export function parseWarehouseIds(raw){if(!raw)return[];const parts=raw.split(',').map(x=>x.trim());if(!parts.length||parts.length>20||parts.some(x=>!/^\d{1,15}$/.test(x)||!positiveInt(Number(x))))throw fail('invalid_warehouse_config','config');return [...new Set(parts.map(Number))];}

/** Display-only order list. No stock/catalog lookup, tax state, reserve or buyer details. */
export async function readOrders(read,now=new Date(),includeShipments=true){
 const campaign=await verifyCampaign(read);
 const day=offset=>new Date(now.getTime()+3*3600000-offset*86400000).toISOString().slice(0,10);
 const period={from:day(29),to:day(0)};
 const raw=await pages(read,'orders','orders',{body:{campaignIds:[SHOP.campaignId],programTypes:['FBS'],fake:false,dates:{creationDateFrom:period.from,creationDateTo:period.to}},limit:50,root:true});
 const seen=new Set();
 const orders=raw.map(o=>{
  if(!o||o.campaignId!==SHOP.campaignId||o.programType!=='FBS'||o.fake!==false||!positiveInt(o.orderId)||seen.has(o.orderId)||!enumText(o.status)||!iso(o.creationDate)||!iso(o.updateDate)||!Array.isArray(o.items)||!o.items.length)throw fail('order_scope_or_shape_invalid','orders');
  seen.add(o.orderId);const lineIds=new Set();
  const lines=o.items.map(i=>{
   if(!positiveInt(i?.id)||lineIds.has(i.id)||!sku(i.offerId)||!positiveInt(i.count))throw fail('order_line_invalid','orders');
   lineIds.add(i.id);return {lineId:String(i.id),offerId:i.offerId,offerName:text(i.offerName),quantity:i.count};
  });
  const shipment=o.delivery?.shipment;
  return {orderId:String(o.orderId),remoteStatus:o.status,remoteSubstatus:enumText(o.substatus),createdAt:iso(o.creationDate),updatedAt:iso(o.updateDate),shipmentDate:calendarDay(shipment?.shipmentDate),shipmentTime:timeOfDay(shipment?.shipmentTime),shipmentId:positiveInt(shipment?.id)?String(shipment.id):null,lines};
 }).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||a.orderId.localeCompare(b.orderId));
 const ids=includeShipments?[...new Set(orders.filter(o=>["PROCESSING","PENDING"].includes(o.remoteStatus)&&o.shipmentId).map(o=>o.shipmentId))].slice(0,4):[];
 for(const id of ids){
   try{const data=await read("shipment",{shipmentId:id});const r=data.result;
   if(String(r?.id)!==id||!Array.isArray(r.orderIds)||!["IMPORT","WITHDRAW"].includes(r.shipmentType))continue;
   const place=r.shipmentType==="IMPORT"?r.warehouseTo:r.warehouse;
   const safePlace=positiveInt(place?.id)&&text(place.address,400)?text(place.address,400):null;
   const until=iso(r.planIntervalTo);
   for(const o of orders){if(o.shipmentId===id&&r.orderIds.includes(Number(o.orderId))){o.shipmentPlan={type:r.shipmentType,address:safePlace,until};}}
   }catch{/* Order remains visible with its own dates; missing shipment detail is unknown. */}
 }
 return {campaign,period,checkedAt:now.toISOString(),orders,readOnly:true,writes:false};
}
