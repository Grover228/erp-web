// Aggregate only non-sensitive scalar fields. No DB/UI/queue actions.
const TYPES=['qr','chz_labels','product_labels','test'];
const STATUS=['pending','claimed','printed','failed'];
const int=(v)=>Number.isSafeInteger(v)&&v>=0;
export function requestDays(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).sort().join(',')!=='days'||![7,30].includes(body.days))throw Error('invalid_request');
 return body.days;
}
export function activeOwner(user,employee,ownerId){
 return typeof ownerId==='string'&&/^[0-9a-f-]{36}$/i.test(ownerId)&&user?.id===ownerId&&employee?.app_role==='admin'&&employee?.is_active===true;
}
function countRow(){return {jobs:0,pending:0,claimed:0,printed:0,failed:0,otherStatus:0,claimCount:0,repeatedClaimJobs:0,expectedSheets:null,spoolExpectedSheets:null,physicalSheets:null}}
export function queueSummary(rows){
 if(rows===null)return null;
 if(!Array.isArray(rows))throw Error('invalid_queue');
 const groups=Object.fromEntries([...TYPES,'other'].map(k=>[k,countRow()]));
 for(const r of rows){
   if(!r||typeof r.job_type!=='string'||typeof r.status!=='string'||!int(r.attempts))throw Error('invalid_queue_metadata');
   const kind=TYPES.includes(r.job_type)?r.job_type:'other',g=groups[kind];
   g.jobs++;g[STATUS.includes(r.status)?r.status:'otherStatus']++;g.claimCount+=r.attempts;if(r.attempts>1)g.repeatedClaimJobs++;
 }
 for(const k of ['qr','test']){groups[k].expectedSheets=groups[k].jobs;groups[k].spoolExpectedSheets=groups[k].printed}
 // For label arrays, no authorized scalar count exists; not inferred from job count.
 return {groups,totalJobs:rows.length,pending:rows.filter(r=>r.status==='pending').length,claimed:rows.filter(r=>r.status==='claimed').length,unverifiedCompletedOrFailed:rows.filter(r=>r.status==='printed'||r.status==='failed').length};
}
export function confirmationSummary(rows){
 if(rows===null)return null;if(!Array.isArray(rows))throw Error('invalid_confirmations');
 const groups={preview:{batchesConfirmed:0,codesConfirmed:0},historical:{batchesConfirmed:0,codesConfirmed:0},other:{batchesConfirmed:0,codesConfirmed:0}};
 for(const r of rows){if(!r||typeof r.confirmation_source!=='string'||!int(r.codes_count))throw Error('invalid_confirmation_metadata');
  const k=['preview','historical'].includes(r.confirmation_source)?r.confirmation_source:'other';groups[k].batchesConfirmed++;groups[k].codesConfirmed+=r.codes_count;
 }
 return {groups,totalRecords:rows.length,physicalSheets:null};
}
export function reportSummary({queueRows,confirmationRows,qrLogsCount,from,to,days}){
 return {schemaVersion:1,from,to,days,queue:queueSummary(queueRows),confirmations:confirmationSummary(confirmationRows),qrLogs:qrLogsCount===null?null:{records:qrLogsCount,physicalSheets:null},fbsHistorical:{preparedDocuments:null,printedSheets:null},fbo:{preparedDocuments:null,printedSheets:null},physical:{good:null,waste:null,total:null},noStockWrites:true};
}
