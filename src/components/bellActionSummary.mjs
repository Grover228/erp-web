export function summarizeFbsBell(data){
 if(data?.fresh!==true||!Number.isSafeInteger(data.total)||data.total<0||!Array.isArray(data.rows))return {total:null,newCount:null};
 const full=data.rows.length===data.total&&new Set(data.rows.map(r=>r?.posting_number)).size===data.total&&data.rows.every(r=>r?.posting_number&&["awaiting_packaging","awaiting_deliver"].includes(r.status));
 return {total:data.total,newCount:full?data.rows.filter(r=>r.status==="awaiting_packaging").length:null};
}
function moscowParts(date){const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",hourCycle:"h23"}).formatToParts(date);const o=Object.fromEntries(parts.map(p=>[p.type,p.value]));return {day:o.year+"-"+o.month+"-"+o.day,hour:Number(o.hour)}}
export function shiftBellCount(rows,now=new Date()){
 if(!Array.isArray(rows)||rows.length>1||!Number.isFinite(now.getTime()))return null;
 if(!rows.length)return 0;
 const opened=new Date(rows[0]?.opened_at);if(!Number.isFinite(opened.getTime())||opened>now)return null;
 const current=moscowParts(now),start=moscowParts(opened);
 return start.day<current.day||current.hour>=19?1:0;
}
export function ordinaryBellCount(counts){const known=counts.filter(x=>Number.isSafeInteger(x)&&x>=0);return {count:known.reduce((a,b)=>a+b,0),exact:known.length===counts.length}}
