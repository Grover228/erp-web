// The existing read-only endpoint is an exact complete 30-day FBS list. Never
// infer an empty queue from failures, incomplete shapes or stale timestamps.
const DATE=/^\d{4}-\d{2}-\d{2}$/;
const notWarehouseWork=new Set(["DELIVERY","PICKUP","DELIVERED","CANCELLED","RETURNED","PARTIALLY_RETURNED"]);
const timestamp=v=>typeof v==="string"&&Number.isFinite(Date.parse(v));
export function readYandexDashboardReport(data, now=Date.now()){
 if(data?.ok!==true||data.readOnly!==true||data.writes!==false||!Array.isArray(data.orders)||
  !timestamp(data.checkedAt)||Math.abs(now-Date.parse(data.checkedAt))>600000||
  !DATE.test(data.period?.from??"")||!DATE.test(data.period?.to??"")||data.period.from>data.period.to)return null;
 const seen=new Set();
 for(const o of data.orders){
  if(!o||typeof o.orderId!=="string"||!o.orderId||seen.has(o.orderId)||typeof o.remoteStatus!=="string"||!o.remoteStatus||!timestamp(o.createdAt)||!timestamp(o.updatedAt)||!Array.isArray(o.lines)||!o.lines.length)return null;
  seen.add(o.orderId);const lines=new Set();
  for(const l of o.lines){
   if(!l||typeof l.lineId!=="string"||!l.lineId||lines.has(l.lineId)||typeof l.offerId!=="string"||!l.offerId||!Number.isSafeInteger(l.quantity)||l.quantity<=0)return null;
   lines.add(l.lineId);
  }
 }
 return {checkedAt:data.checkedAt,period:data.period,orders:data.orders.filter(o=>!notWarehouseWork.has(o.remoteStatus))};
}
