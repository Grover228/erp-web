// Owner-protected grouped economic review only; never accepts individual CIS.
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const sum=(a,k)=>a.reduce((t,x)=>t+x[k],0);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const iso=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
export function previewReview({economics,subset,cohort,now=Date.now()}){
 if(!economics||!subset||!cohort?.complete||subset.version!=='historical-economic-sheet-review-v1'||subset.sourceKind!=='verified_grouped_sheet'||!hash(subset.groupedSheetSnapshotSha256)||subset.originalManifestDigestVerified!==false||subset.individualPriceEvidenceRestored!==false||subset.readOnly!==true||subset.legalReady!==false||subset.sendEnabled!==false||subset.allocationPerformed!==false||economics.oneReturnInTransit!==true||cohort.expected!==economics.wholeQuantity||cohort.confirmed!==cohort.expected||!hash(cohort.cohortDigest)||!Number.isFinite(Date.parse(cohort.checkedAt))||Date.parse(cohort.checkedAt)>now+10000||now-Date.parse(cohort.checkedAt)>120000)return null;
 const a=cohort.eligibilityByDay,g=subset.groups;
 if(!Array.isArray(a)||a.length!==1||!iso(a[0].date)||a[0].count!==cohort.expected||subset.cutoff!==a[0].date||!Array.isArray(g)||g.length<1||g.length>2000||!g.every(x=>iso(x.date)&&x.date>subset.cutoff&&typeof x.groupRef==='string'&&/^g[0-9]{1,4}$/.test(x.groupRef)&&nat(x.quantity)&&x.quantity>0&&nat(x.totalMinor))||new Set(g.map(x=>x.groupRef)).size!==g.length)return null;
 const expectedByDay=new Map(economics.documentedByDate.filter(x=>x.date>subset.cutoff).map(x=>[x.date,x.count]));
 const actualByDay=new Map();for(const x of g)actualByDay.set(x.date,(actualByDay.get(x.date)??0)+x.quantity);
 const before=economics.documentedByDate.filter(x=>x.date<subset.cutoff),same=economics.documentedByDate.filter(x=>x.date===subset.cutoff);
 if(actualByDay.size!==expectedByDay.size||[...actualByDay].some(([k,v])=>expectedByDay.get(k)!==v)||subset.early!==sum(before,'count')||subset.sameDay!==sum(same,'count')||subset.pending!==economics.pendingQuantity||subset.early+subset.sameDay+subset.pending+sum(g,'quantity')!==cohort.expected||sum(g,'quantity')!==subset.quantity||sum(g,'totalMinor')!==subset.totalMinor||g.length!==subset.groupCount||!nat(subset.excludedClosedMinor)||subset.totalMinor+subset.excludedClosedMinor!==economics.totalMinor)return null;
 const groups=g.slice().sort((a,b)=>a.date.localeCompare(b.date)||Number(a.groupRef.slice(1))-Number(b.groupRef.slice(1))).map(x=>({date:x.date,groupRef:x.groupRef,quantity:x.quantity,totalMinor:x.totalMinor}));
 return {version:'historical-economic-group-review-v1',quantity:subset.quantity,groupCount:g.length,totalMinor:subset.totalMinor,unassignedCount:cohort.expected-subset.quantity,early:subset.early,sameDay:subset.sameDay,pending:subset.pending,cancellationUnresolved:true,groups,individualSaleMapping:false,allocationPerformed:false,documentsCreated:false,shipmentModVerified:false,legalReady:false,sendEnabled:false};
}
