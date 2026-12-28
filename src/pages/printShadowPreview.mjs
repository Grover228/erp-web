// Runtime-local aggregate only; no localStorage, no network, no posting or product IDs.
// One browser JS runtime tracks successfully prepared FBS PDFs. Never claims physical printing.
const byOwner=new Map();const LIMIT=200;
const int=(v,max=10000)=>Number.isSafeInteger(v)&&v>=0&&v<=max;
export function recordPreparedFbs(ownerId,counts,at=Date.now()){
 if(typeof ownerId!=='string'||!ownerId||!Number.isFinite(at)||!counts||!int(counts.productCount)||!int(counts.shipmentCount,100)||counts.shipmentCount<1||counts.annotatedCount!=null&&!int(counts.annotatedCount,counts.shipmentCount))return false;
 const old=byOwner.get(ownerId)??{events:[],dropped:false};
 old.events.push({at,channel:counts.channel==="yandex"?"yandex":"ozon",merchandise:counts.productCount,transport:counts.shipmentCount,annotated:counts.annotatedCount??null});
 if(old.events.length>LIMIT){old.events.shift();old.dropped=true}
 byOwner.set(ownerId,old);
 return true;
}
export function localPreparedFbs(ownerId,from=0,to=Date.now()+1,channel="ozon"){
 const store=byOwner.get(ownerId),events=(store?.events??[]).filter(x=>x.at>=from&&x.at<to&&x.channel===channel);
 if(!events.length)return {scope:'current_runtime_only',documents:null,merchandise:null,transport:null,annotated:null,printedSheets:null,limited:true};
 return {...events.reduce((o,e)=>({documents:o.documents+1,merchandise:o.merchandise+e.merchandise,transport:o.transport+e.transport,annotated:o.annotated===null||e.annotated===null?null:o.annotated+e.annotated}),{documents:0,merchandise:0,transport:0,annotated:0}),scope:'current_runtime_only',printedSheets:null,limited:true};
}
