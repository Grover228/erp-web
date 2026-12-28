// Owner-only, bounded historical evidence. Nothing here allocates CIS or signs/sends documents.
import {adultWithdrawalCapabilities,WITHDRAWAL_SCOPES,WITHDRAWAL_SIZES} from './adultHistoricalWithdrawalReview.mjs';
const fixed=(size,buckets)=>Object.freeze({size,action:`withdrawal_aggregation${size}_readonly`,buckets:Object.freeze(buckets.map(([date,count])=>Object.freeze({date,count}))),expected:buckets.reduce((n,x)=>n+x[1],0)});
export const SAMPLE_SCOPES=Object.freeze({54:fixed(54,[['2026-08-28',2]]),56:fixed(56,[['2026-06-23',1],['2026-08-12',2],['2026-08-28',2]]),58:fixed(58,[['2026-08-28',2]])});
export const EVENT_LABELS=Object.freeze({AGGREGATION:'Агрегирование упаковки',DISAGGREGATION:'Расформирование упаковки',AUTODISAGGREGATED:'Автоматическое расформирование',TRANSFORMATION:'Преобразование'});
const keys=(v,allowed)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===allowed.length&&allowed.every(k=>Object.hasOwn(v,k));
const nat=(n,max)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
const iso=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const fresh=(at,now)=>typeof at==='string'&&Number.isFinite(Date.parse(at))&&Date.parse(at)<=now+10000&&now-Date.parse(at)<=120000;
export function aggregationSampleCapabilities(r){
 const c=adultWithdrawalCapabilities(r),actions=r?.adultAggregationSampleActions;
 return c.sizes.length===2&&Array.isArray(actions)&&actions.length===3&&new Set(actions).size===3&&WITHDRAWAL_SIZES.every(s=>actions.includes(SAMPLE_SCOPES[s].action))?[54,56,58]:[];
}
export function validateAggregationSample(r,size,now=Date.now()){
 if(!WITHDRAWAL_SIZES.includes(size)||!keys(r,['version','readOnly','article','gtin','expectedSamples','confirmedSamples','historyResponses','codesWithHistory','complete','sourceDateBuckets','events','distinctParents','parentDigest','hasHistoricalAggregation','sampleOnly','legalReady','sendEnabled','checkedAt']))return null;
 const scope=WITHDRAWAL_SCOPES[size],sample=SAMPLE_SCOPES[size];
 if(r.version!=='withdrawal-aggregation-sample-v1'||r.readOnly!==true||r.article!==scope.article||r.gtin!==scope.gtin||r.expectedSamples!==sample.expected||r.confirmedSamples!==sample.expected||r.historyResponses!==sample.expected||!nat(r.codesWithHistory,sample.expected)||r.complete!==true||r.sampleOnly!==true||r.legalReady!==false||r.sendEnabled!==false||!fresh(r.checkedAt,now))return null;
 if(!Array.isArray(r.sourceDateBuckets)||r.sourceDateBuckets.length!==sample.buckets.length||new Set(r.sourceDateBuckets.map(x=>x?.date)).size!==sample.buckets.length||!sample.buckets.every(b=>r.sourceDateBuckets.some(x=>keys(x,['date','count'])&&x.date===b.date&&x.count===b.count)))return null;
 if(!Array.isArray(r.events)||r.events.length>500)return null;
 const seen=new Set();let total=0;
 for(const e of r.events){if(!keys(e,['operationType','dateBucket','count'])||!Object.hasOwn(EVENT_LABELS,e.operationType)||!(e.dateBucket==='unknown'||iso(e.dateBucket))||!nat(e.count,500)||e.count<1)return null;const k=e.operationType+'|'+e.dateBucket;if(seen.has(k))return null;seen.add(k);total+=e.count;if(total>500)return null;}
 if(!nat(r.distinctParents,total)||typeof r.hasHistoricalAggregation!=='boolean'||r.hasHistoricalAggregation!==(r.distinctParents>0)||(r.distinctParents===0?r.parentDigest!==null:!hash(r.parentDigest))||(r.codesWithHistory===0)!==(total===0)||r.codesWithHistory>total)return null;
 return {size,checkedAt:r.checkedAt,confirmedSamples:r.confirmedSamples,codesWithHistory:r.codesWithHistory,sourceDateBuckets:sample.buckets.map(b=>({...b})),events:r.events.map(e=>({operationType:e.operationType,dateBucket:e.dateBucket,count:e.count})).sort((a,b)=>a.dateBucket.localeCompare(b.dateBucket)||a.operationType.localeCompare(b.operationType)),distinctParents:r.distinctParents,parentDigest:r.parentDigest,hasHistoricalAggregation:r.hasHistoricalAggregation,sampleOnly:true,legalReady:false};
}
