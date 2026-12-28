export const marketReady=o=>o?.remoteStatus==='PROCESSING'&&['STARTED','READY_TO_SHIP'].includes(o.remoteSubstatus);
export const yandexDeadline=o=>{
 const plan=Date.parse(o?.shipmentPlan?.until??"");if(Number.isFinite(plan))return plan;
 const date=o?.shipmentDate,time=o?.shipmentTime;
 if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date)))return Infinity;
 return Date.parse(date+'T'+(typeof time==='string'&&/^\d\d:\d\d(?::\d\d)?$/.test(time)?time.length===5?time+':00':time:'23:59:59')+'+03:00');
};
export function mergeFbsOrders(ozon,yandex){return [
 ...ozon.map(o=>({channel:'ozon',key:'ozon:'+o.postingNumber,deadline:Date.parse(o.shipmentDate)||Infinity,row:o})),
 ...yandex.map(o=>({channel:'yandex',key:'yandex:'+o.orderId,deadline:yandexDeadline(o),row:o}))
].sort((a,b)=>a.deadline-b.deadline||a.key.localeCompare(b.key))}
export function combineFbsCounts(ozon,yandex,hasYandex=true){
 const valid=n=>Number.isSafeInteger(n)&&n>=0;
 const a=valid(ozon)?ozon:null,b=hasYandex?(valid(yandex)?yandex:null):0;
 return {count:(a??0)+(b??0),exact:a!==null&&b!==null};
}
