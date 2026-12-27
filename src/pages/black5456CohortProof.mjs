import {dateBuckets,validateBlack58} from './black58CohortProof.mjs';
export const COHORT_ACTIONS=Object.freeze({54:'check_black54_cohort',56:'check_black56_cohort'});
const PIN=Object.freeze({
 54:{article:'bini-black-54',gtin:'04621208023026',remote:820,local:1533,dec:441,octNov:1092,moscow:42},
 56:{article:'bini-black-56',gtin:'04621208023002',remote:809,local:507,dec:0,octNov:507,moscow:0},
});
const nat=v=>Number.isSafeInteger(v)&&v>=0&&v<=3000;
const record=(o,keys,total)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>nat(o[k]))&&keys.reduce((s,k)=>s+o[k],0)===total;
export function availableExtraSizes(cap){
 if(cap?.readOnly!==true||cap?.enabled!==true||cap?.article!=='bini-black-58'||!Array.isArray(cap.articles)||cap.articles.length!==3||new Set(cap.articles).size!==3||!['bini-black-54','bini-black-56','bini-black-58'].every(a=>cap.articles.includes(a)))return [];
 return [54,56];
}
export function validateNewCohort(v,size){
 if((size!==54&&size!==56)||!v)return false;
 const p=PIN[size];
 if(v.article!==p.article||v.gtin!==p.gtin||v.baselineRemote!==p.remote||v.baselineLocal!==p.dec||v.localBaselineCount!==p.dec||v.localCurrentCount!==p.local||v.moscowExpected!==p.moscow||v.moscowLocalBaselineOverlap!==p.moscow||v.moscowIdentityExclusionOnly!==true||v.baselineRemoteReferenceOnly!==true)return false;
 if(!nat(v.discovery)||!nat(v.historicalDiscovery)||!nat(v.moscowExcluded)||v.discovery!==v.historicalDiscovery+v.moscowExcluded||v.moscowExcluded>p.moscow)return false;
 if(v.baselineRemoteCountMatches!==(v.searchComplete===true&&v.historicalDiscovery===p.remote))return false;
 if(!record(v.localReceiptBuckets,dateBuckets,p.local)||v.localReceiptBuckets.beforeOct1!==0||v.localReceiptBuckets.octNov!==p.octNov||v.localReceiptBuckets.dec1to23!==p.dec||v.localReceiptBuckets.dec24OrLater!==0||v.localReceiptBuckets.unknown!==0)return false;
 const overlap=v.localBaselineOverlap+v.localOtherOverlap;
 if(!nat(overlap)||!record(v.localReceivedOverlap,dateBuckets,overlap)||!record(v.localStatusOverlap,['printed','received','applied','other'],overlap)||v.localReceivedOverlap.dec1to23!==v.localBaselineOverlap||v.localBaselineOverlap>p.dec-p.moscow||!dateBuckets.every(b=>v.localReceivedOverlap[b]<=v.localReceiptBuckets[b]))return false;
 // Existing validator verifies all count, status, exact proof, date provenance and completeness invariants
 // against the historical cohort (not the discovery total that may include Moscow identities).
 return validateBlack58({...v,article:'bini-black-58',discovery:v.historicalDiscovery,baselineRemoteCountMatches:v.historicalDiscovery===v.baselineRemote});
}
