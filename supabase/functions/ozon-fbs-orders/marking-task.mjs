import {readMarkedContext,validPostingNumber,normalizeMarkedScan} from "./marking.mjs";
const num=v=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0?String(v):typeof v==="string"&&/^[1-9]\d*$/.test(v)?v:null;
const arr=v=>Array.isArray(v)?v:[];
const observationTable="ozon_fbs_kiz_task_observations";
export function classifyReadOnlyStatus(raw,context){
 const x=raw?.result??raw;
 if(x?.posting_number!==context.postingNumber||!Array.isArray(x.products)||x.products.length!==1)return "unknown";
 const p=x.products[0];if(num(p.product_id)!==context.sku||!Array.isArray(p.exemplars)||p.exemplars.length!==1)return "unknown";
 const ex=p.exemplars[0];if(!num(ex.exemplar_id)||x.status==="validation_in_process")return "unknown";
 const typed=arr(ex.marks).filter(m=>m?.mark_type==="mandatory_mark");
 const present=!!normalizeMarkedScan(ex.mandatory_mark)||typed.some(m=>!!normalizeMarkedScan(m.mark));
 const errors=[...arr(ex.mark_error_codes),...arr(ex.mandatory_mark_error_codes),...arr(ex.error_codes),...typed.flatMap(m=>arr(m.error_codes))];
 // The old status endpoint may omit marks even when submitted. Empty is NEVER proof.
 // Show a missing code only when Ozon explicitly returned MARK_REQUIRED for this exact SKU/exemplar.
 if(!present&&errors.includes("MARK_REQUIRED"))return "missing";
 if(present)return "present"; // Not the smart-scan ALREADY_BOUND proof.
 return "unknown";
}
export async function readObservation(db,seller,number){
 try{
  const r=await db.from(observationTable).select("state,sku,warehouse_id,observed_at").eq("seller_client_id",seller).eq("posting_number",number).maybeSingle();
  return r.error?null:r.data;
 }catch{return null;}
}
export async function saveObservation(db,seller,result){
 let state=null;
 if(result?.noLabelConfirmed===true&&result.status==="ALREADY_BOUND")state="bound";
 else if((result?.status==="MARK_REQUIRED"&&result?.taskRequiredConfirmed===true)||result?.status==="UNBOUND")state="required";
 if(!state||!validPostingNumber(result?.postingNumber)||!num(result?.sku)||!num(result?.warehouseId))return null;
 try{const r=await db.from(observationTable).upsert({seller_client_id:seller,posting_number:result.postingNumber,sku:String(result.sku),warehouse_id:String(result.warehouseId),state,observed_at:new Date().toISOString()},{onConflict:"seller_client_id,posting_number"});return !r.error;}catch{return false;}
}
export function observationMatches(observation,context,now=Date.now()){
 const age=now-Date.parse(observation?.observed_at);
 return !!observation&&num(observation.sku)===context.sku&&num(observation.warehouse_id)===num(context.warehouseId)&&Number.isFinite(age)&&age>=0&&age<=24*3600000;
}
export async function readMarkedTask(ozon,number,observation=null){
 try{
  const context=await readMarkedContext(ozon,number);
  if(!context.eligible)return {postingNumber:number,state:context.ordinary===true?"ordinary":"unknown",requiresMark:context.requiresMark??null};
  let status="unknown";
  try{status=classifyReadOnlyStatus(await ozon("/v5/fbs/posting/product/exemplar/status",{posting_number:number}),context);}catch{}
  if(status==="missing")return {postingNumber:number,state:"required",requiresMark:true};
  // Only the exact successful smart-scan reply recorded by ERP counts as confirmed bound.
  // Current read-only data is not suitable to authorize label omission; that stays session-confirmed.
  if(observationMatches(observation,context)&&observation.state==="bound")return {postingNumber:number,state:"ready",requiresMark:true,verifiedAt:observation.observed_at};
  // A recent explicit unbind/MARK_REQUIRED is evidence of a prior task, but unknown current data
  // cannot certify it remains missing after possible changes outside ERP.
  if(status==="present")return {postingNumber:number,state:"check",requiresMark:true};
  return {postingNumber:number,state:"check",requiresMark:true};
 }catch{return {postingNumber:number,state:"unknown",requiresMark:null};}
}
export function aggregateScanTasks(rows){
 if(!Array.isArray(rows))return {confirmed:null,unknown:null};
 const states=rows.map(x=>x?.state);
 const confirmed=states.filter(x=>x==="required").length;
 const unknown=states.filter(x=>!["required","ready","ordinary"].includes(x)).length;
 return {confirmed,unknown,total:unknown===0?confirmed:null};
}
