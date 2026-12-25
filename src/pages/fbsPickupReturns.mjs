export const PICKUP_STATE="ArrivedAtReturnPlace";
const MAX_AGE=2*60*60*1000;
const DAY=86400000;
const time=value=>typeof value==="string"&&value?Date.parse(value):NaN;
const fresh=(value,now)=>{const t=time(value);return Number.isFinite(t)&&t<=now&&now-t<=MAX_AGE};
export function summarizeFbsPickupReturns(data,now=Date.now()){
 const unknown={rows:[],count:null,units:null,knownCount:0,unknown:true,staleCount:0,lastSeen:null};
 if(!data||!Array.isArray(data.rows)||!Number.isSafeInteger(data.total)||data.total<0||data.rows.length>data.total)return unknown;
 const seen=new Set(),rows=[];let invalid=0,stale=0;
 for(const row of data.rows){
  if(!row||row.scheme!=="FBS"||row.visual_status_code!==PICKUP_STATE||typeof row.return_id!=="string"||!/^\d+$/.test(row.return_id)||typeof row.seller_client_id!=="string"||!row.seller_client_id||!Number.isSafeInteger(row.quantity)||row.quantity<1){invalid++;continue;}
  const key=row.seller_client_id+":"+row.return_id;
  if(seen.has(key)){invalid++;continue;}seen.add(key);
  if(!fresh(row.observed_at,now)){stale++;continue;}
  const arrived=time(row.status_changed_at),estimate=Number.isFinite(arrived)&&arrived<=now?new Date(arrived+10*DAY).toISOString():null;
  rows.push({...row,key,estimatedHoldUntil:estimate});
 }
 const complete=fresh(data.latest_seen,now)&&data.total===data.rows.length&&invalid===0&&stale===0;
 return {rows,count:complete?rows.length:null,units:complete?rows.reduce((n,r)=>n+r.quantity,0):null,knownCount:rows.length,unknown:!complete,staleCount:stale,lastSeen:typeof data.latest_seen==="string"?data.latest_seen:null};
}
export function pickupCountText(s){return s.count!==null?String(s.count):s.knownCount>0?"≥"+s.knownCount:"—"}
