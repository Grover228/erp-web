const SIZES=['54','56','58'];const EXPECT=Object.freeze({'54':{gtin:'04621208023026',closed:699,residual:79,buyoutQuantity:14},'56':{gtin:'04621208023002',closed:694,residual:73,buyoutQuantity:18},'58':{gtin:'04621208023033',closed:750,residual:77,buyoutQuantity:21}});const HEX=/^[a-f0-9]{64}$/;
const fail=()=>{throw Error('Свежая сверка не подтверждена')};
export function black229ReadonlyAction(size){if(!SIZES.includes(size))fail();return 'withdrawal_black229_'+size+'_readonly'}
export function validateBlack229Result(x,size,now=Date.now()){
 const p=EXPECT[size],age=now-Date.parse(x?.checkedAt);
 if(!p||!x||x.readOnly!==true||x.complete!==true||x.writeEnabled!==false||x.signEnabled!==false||x.sendEnabled!==false||x.legalReady!==false||x.size!==size||x.gtin!==p.gtin||x.closed!==p.closed||x.residual!==p.residual||x.buyoutQuantity!==p.buyoutQuantity||!HEX.test(x.cohortPin)||!HEX.test(x.remainingDigest)||!HEX.test(x.sourceManifestDigest)||!(age>=0&&age<=180000)||!Array.isArray(x.eventProof)||!Array.isArray(x.buyoutChronology)||!Array.isArray(x.blockers))fail();
 const events=x.eventProof.map(e=>{if(!['LOSS','UTILIZATION'].includes(e.kind)||e.size!==size||!Number.isSafeInteger(e.count)||e.count<1||e.individualCodeLink!==false||!/^\d{4}-\d{2}-\d{2}$/.test(e.eventDate)||!/^\d{4}-\d{2}-\d{2}$/.test(e.documentDate)||!Number.isSafeInteger(e.chronologicalCapacity)||e.chronologicalCapacity<0||e.chronologicalCapacity>p.residual)fail();return {kind:e.kind,count:e.count,eventDate:e.eventDate,documentDate:e.documentDate,chronologicalCapacity:e.chronologicalCapacity}});
 if(events.reduce((n,e)=>n+e.count,0)!==({'54':3,'56':1,'58':1})[size])fail();
 let previous=0;
 const chronology=x.buyoutChronology.map(e=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(e.handoffDate)||!Number.isSafeInteger(e.requiredCumulative)||e.requiredCumulative<=previous||!Number.isSafeInteger(e.availableBeforeHandoff)||e.availableBeforeHandoff<0||e.availableBeforeHandoff>p.residual)fail();previous=e.requiredCumulative;return {handoffDate:e.handoffDate,requiredCumulative:e.requiredCumulative,availableBeforeHandoff:e.availableBeforeHandoff}});
 if(previous!==p.buyoutQuantity)fail();
 // Strip all fields except fixed metadata; no raw provider values or CIS ever shown.
 return {...p,size,checkedAt:x.checkedAt,cohortPin:x.cohortPin,remainingDigest:x.remainingDigest,sourceManifestDigest:x.sourceManifestDigest,events,chronology,chronologySufficient:chronology.every(e=>e.availableBeforeHandoff>=e.requiredCumulative)};
}
export async function runBlack229Readonly(invoke,{onStage=()=>{},onResult=()=>{},clock=()=>Date.now()}={}){
 const results=[];
 for(const size of SIZES){onStage(size);const data=await invoke(black229ReadonlyAction(size));const result=validateBlack229Result(data,size,clock());results.push(result);onResult(result)}
 return results;
}
