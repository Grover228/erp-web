const ORIGIN = "https://api-performance.ozon.ru";
export const metrics = ["views","clicks","toCart","orders","sales","expense"];
const day = 86400000;
function iso(s){return typeof s==="string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;}
export function dateChunks(from,to){
 if(!iso(from)||!iso(to)||from>to||Date.parse(to)-Date.parse(from)>365*day)return null;
 const result=[];
 for(let n=Date.parse(from);n<=Date.parse(to);n+=62*day)result.push({dateFrom:new Date(n).toISOString().slice(0,10),dateTo:new Date(Math.min(n+61*day,Date.parse(to))).toISOString().slice(0,10)});
 return result;
}
export function numeric(value){
 if(value==null||String(value).trim()===""||String(value).trim()==="—")return null;
 const n=Number(String(value).replace(/[\s\u00a0\u202f]/g,"").replace(",","."));
 return Number.isFinite(n)?n:null;
}
function csvRows(raw,separator){
 const rows=[];let row=[],field="",quoted=false;
 for(let i=0;i<raw.length;i++){
  const c=raw[i];
  if(c==='"'){if(quoted&&raw[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}
  else if(!quoted&&c===separator){row.push(field);field="";}
  else if(!quoted&&(c==="\n"||c==="\r")){if(c==="\r"&&raw[i+1]==="\n")i++;row.push(field);if(row.some(Boolean))rows.push(row);row=[];field="";}
  else field+=c;
 }
 row.push(field);if(row.some(Boolean))rows.push(row);
 return rows;
}
const canon=s=>String(s??"").toLowerCase().replace(/^\uFEFF/,"").replace(/ё/g,"е").replace(/[^a-zа-я0-9]/g,"");
function field(s){
 const n=canon(s);
 if(["id","campaignid","идентификаторкампании","idкампании","номеркампании","идкампании","idрекламнойкампании"].includes(n))return "id";
 if(["title","name","campaignname","названиекампании","название","названиепродвижения"].includes(n))return "title";
 if(["views","impressions","показы","показышт","количествопоказов"].includes(n))return "views";
 if(["clicks","клики","кликишт","количествокликов"].includes(n))return "clicks";
 if(["tocart","addstocart","вкорзину","вкорзинушт","добавлениявкорзину","добавленовкорзину","количестводобавленийтоваравкорзину"].includes(n))return "toCart";
 if(["orders","заказы","заказышт","заказыштуки","заказывштуках","количествозаказов","проданотоваровшт","проданотоваров"].includes(n))return "orders";
 if(["sales","orderamount","заказыруб","заказыврублях","заказы","суммазаказов","продажируб","продажи","выручка","заказанонасумму","продаживпродвижениируб","продаживпродвижении"].includes(n))return "sales";
 if(["expense","spend","расход","расходруб","расходврублях","расходы","затратыруб"].includes(n))return "expense";
 return null;
}
export function parseCampaignReport(raw,onHeader=()=>{}){
 const clean=raw.replace(/^\uFEFF/,"").trim();
 if(!clean)throw Error("empty_report");
 // Ozon exports CSV in a locale-dependent delimiter; identify header by known fields.
 let best=null;
 for(const sep of [";","\t",","]){
  const rows=csvRows(clean,sep);
  for(let i=0;i<Math.min(rows.length,8);i++){
   const keys=rows[i].map(field);
   if(keys.includes("id")&&keys.includes("expense")&&keys.includes("clicks")&&keys.includes("views")){
    best={keys,header:rows[i],rows:rows.slice(i+1)};break;
   }
  }
  if(best)break;
 }
 if(!best)throw Error("unknown_report_header");
 onHeader(best.header,best.keys);
 const out=[];
 for(const row of best.rows){
  const by=Object.fromEntries(best.keys.flatMap((k,i)=>k?[[k,row[i]]]:[]));
  if(!/^\d+$/.test(String(by.id??"").trim()))continue;
  out.push({id:String(by.id).trim(),title:by.title??"",...Object.fromEntries(metrics.map(k=>[k,numeric(by[k])]))});
 }
 return out;
}
export function campaignList(data){
 if(!Array.isArray(data?.list))throw Error("invalid_campaign_list");
 return data.list.map(x=>({id:String(x.id??""),title:String(x.title??""),state:String(x.state??""),paymentType:String(x.paymentType??""),type:String(x.advObjectType??""),placement:String(x.placement??""),from:String(x.fromDate??""),to:String(x.toDate??""),createdAt:String(x.createdAt??"")})).filter(x=>/^\d+$/.test(x.id));
}
export function combineReports(reports){
 const acc=new Map();
 for(const report of reports)for(const r of report){
  const old=acc.get(r.id);
  if(!old)acc.set(r.id,{...r});
  else for(const k of metrics)old[k]=old[k]==null||r[k]==null?null:old[k]+r[k];
 }
 return [...acc.values()];
}
export async function loadAds({from,to},creds,fetcher=fetch,now=new Date()){
 const chunks=dateChunks(from,to);
 if(!chunks)return {error:"invalid_period"};
 if(!creds?.clientId||!creds?.secret)return {error:"not_connected"};
 const tokenResponse=await fetcher(ORIGIN+"/api/client/token",{method:"POST",redirect:"error",signal:AbortSignal.timeout(12000),headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({client_id:creds.clientId,client_secret:creds.secret,grant_type:"client_credentials"})});
 if(!tokenResponse.ok)return {error:"token_rejected",httpStatus:tokenResponse.status};
 const token=(await tokenResponse.json()).access_token;
 if(typeof token!=="string"||!token)return {error:"token_rejected"};
 const get=(path)=>fetcher(ORIGIN+path,{method:"GET",redirect:"error",signal:AbortSignal.timeout(15000),headers:{"Authorization":"Bearer "+token,"Accept":"application/json,text/csv"}});
 const campaigns=[];let complete=false;
 for(let page=1;page<=10;page++){
  const resp=await get("/api/client/campaign?page="+page+"&pageSize=100");
  if(!resp.ok)return {error:"campaigns_unavailable",httpStatus:resp.status};
  const items=campaignList(await resp.json());
  campaigns.push(...items);
  if(items.length<100){complete=true;break;}
 }
 const warnings=[];const reports=[];
 // Reports are official read-only downloads; do not execute campaign mutations.
 for(let i=0;i<chunks.length;i+=3){
  const batch=await Promise.all(chunks.slice(i,i+3).map(async chunk=>{
   try{
    const r=await get("/api/client/statistics/campaign/product?"+new URLSearchParams(chunk));
    if(!r.ok)return {error:"HTTP "+r.status,chunk};
    let header=[];let keys=[];const rows=parseCampaignReport(await r.text(),(h,k)=>{header=h;keys=k;});return {rows,chunk,columns:header.filter((h,j)=>!keys[j]).map(x=>String(x).slice(0,100)).slice(0,30),missing:metrics.filter(k=>!keys.includes(k))};
   }catch{return {error:"формат отчёта или ответ недоступен",chunk};}
  }));
  for(const result of batch){if(result.error)warnings.push({period:result.chunk,error:result.error});else {reports.push(result.rows);if(result.missing?.length)warnings.push({period:result.chunk,error:"Часть показателей отсутствует в отчёте Ozon."});}}
 }
 // Current per-SKU report exposes model orders separately. It only supports today/yesterday.
 const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
 const yesterday=new Date(Date.parse(today)-day).toISOString().slice(0,10);
 const cpc=campaigns.filter(c=>c.paymentType==="CPC"||c.type==="SKU").filter(c=>c.state==="CAMPAIGN_STATE_RUNNING").map(c=>c.id);
 let recentSku=null;
 if(cpc.length && to>=yesterday && from<=today){
  try{
   const resp=await fetcher(ORIGIN+"/api/client/statistics/products/sku",{method:"POST",redirect:"error",signal:AbortSignal.timeout(15000),headers:{"Authorization":"Bearer "+token,"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({campaignIds:cpc,dateFrom:from>yesterday?from:yesterday,dateTo:to<today?to:today})});
   if(resp.ok){const result=await resp.json();if(Array.isArray(result.rows))recentSku=result.rows.map(r=>({sku:String(r.sku??""),campaignId:String(r.campaignId??""),date:String(r.date??""),...Object.fromEntries([...metrics,"modelOrders","modelSales"].map(k=>[k,numeric(r[k])]))}));}
  }catch{/* optional, never show fake zeros */}
 }
 let pilot=null;
 if(to>=yesterday) {
  try{
   const ps=await fetcher(ORIGIN+"/api/client/min/sku",{method:"POST",redirect:"error",signal:AbortSignal.timeout(12000),headers:{"Authorization":"Bearer "+token,"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({marketplaceId:"MARKETPLACE_ID_RU",paymentType:"CPC_TOP",sku:["6693390039"]})});
   const bs=await get("/api/client/products_with_bonuses");
   const bid=ps.ok?(await ps.json()).minBids?.find(x=>String(x.sku)==="6693390039")?.bid:null;
   const bonus=bs.ok?(await bs.json()).skus:null;
   pilot={sku:"6693390039",minBid:numeric(bid),bonusEligible:Array.isArray(bonus)?bonus.map(String).includes("6693390039"):null};
   if(pilot.minBid!==null)warnings.push({period:{dateFrom:today,dateTo:today},error:"Справочно: минимальная ставка в поиске для sal-001 — "+pilot.minBid.toLocaleString("ru-RU")+" ₽; "+(pilot.bonusEligible===true?"есть рекламные бонусы":pilot.bonusEligible===false?"рекламных бонусов нет":"бонусы не подтверждены")+"."});
  }catch{/* Optional quote, no side effects */}
 }
 return {campaigns,complete,reported:reports.length===chunks.length,rows:combineReports(reports),warnings,recentSku,pilot,from,to};
}

// The official search-phrases report includes queries with a click, not every impression.
// Request one campaign per report, with fixed Ozon endpoints and no campaign mutations.
export function parsePhraseReport(raw){
 const clean=raw.replace(/^\uFEFF/,"").trim();
 if(!clean)return {columns:[],rows:[]};
 const period=/^период[:\s]/i;
 for(const sep of [";","\t",","]){
  const rows=csvRows(clean,sep);
  for(let i=0;i<Math.min(rows.length,8);i++){
   const keys=rows[i].map(canon);
   const key=keys.findIndex(k=>["поисковыйзапрос","поисковаяфраза","запрос","фраза","клю­чеваяфраза","searchquery","searchphrase","phrase","query"].includes(k));
   if(key>=0 && keys.length>=2){
    return {columns:rows[i].map(x=>x.slice(0,150)),rows:rows.slice(i+1).filter(r=>r[key]?.trim()&&!/^итого$/i.test(r[key].trim())).slice(0,1000).map(r=>rows[i].map((_,j)=>String(r[j]??"").slice(0,500)))};
   }
  }
  if(rows.length===1 && period.test(rows[0][0])&&rows[0].slice(1).every(x=>!x.trim()))return {columns:[],rows:[]};
 }
 throw Error("unknown_phrase_report");
}
export async function loadPhrases({from,to,campaignId,uuid},creds,fetcher=fetch){
 const chunks=dateChunks(from,to);
 if(!chunks||chunks.length!==1||!/^\d{1,20}$/.test(String(campaignId??"")))return {error:"invalid_phrase_request"};
 if(uuid&&!/^[a-zA-Z0-9_-]{1,128}$/.test(uuid))return {error:"invalid_phrase_request"};
 if(!creds?.clientId||!creds?.secret)return {error:"not_connected"};
 const t=await fetcher(ORIGIN+"/api/client/token",{method:"POST",redirect:"error",signal:AbortSignal.timeout(12000),headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({client_id:creds.clientId,client_secret:creds.secret,grant_type:"client_credentials"})});
 if(!t.ok)return {error:"token_rejected",httpStatus:t.status};
 const token=(await t.json()).access_token;
 if(typeof token!=="string"||!token)return {error:"token_rejected"};
 const request=(path,method="GET",body)=>fetcher(ORIGIN+path,{method,redirect:"error",signal:AbortSignal.timeout(15000),headers:{"Authorization":"Bearer "+token,"Accept":"application/json,text/csv","Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});
 if(!uuid){
  const r=await request("/api/client/statistics/phrases","POST",{campaigns:[String(campaignId)],dateFrom:from,dateTo:to,groupBy:"NO_GROUP_BY"});
  if(!r.ok)return {error:"phrase_report_unavailable",httpStatus:r.status};
  uuid=(await r.json()).UUID;
  if(typeof uuid!=="string"||!/^[a-zA-Z0-9_-]{1,128}$/.test(uuid))return {error:"invalid_report_id"};
 }
 const status=await request("/api/client/statistics/"+encodeURIComponent(uuid));
 if(!status.ok)return {error:"phrase_status_unavailable",httpStatus:status.status,uuid};
 const info=await status.json();
 if(info.kind&&info.kind!=="SEARCH_PHRASES")return {error:"unexpected_report_type"};
 const ids=info.request?.campaigns;
 if(Array.isArray(ids)&&(!ids.includes(String(campaignId))||ids.length!==1))return {error:"unexpected_report_campaign"};
 if(info.state==="ERROR")return {error:"phrase_report_failed",uuid};
 if(info.state!=="OK")return {state:"pending",uuid,campaignId,from,to};
 const report=await request("/api/client/statistics/report?"+new URLSearchParams({UUID:uuid}));
 if(!report.ok)return {error:"phrase_download_unavailable",httpStatus:report.status,uuid};
 try{return {state:"ready",uuid,campaignId,from,to,...parsePhraseReport(await report.text()),checkedAt:new Date().toISOString()};}
 catch{return {error:"unknown_phrase_report",uuid};}
}
