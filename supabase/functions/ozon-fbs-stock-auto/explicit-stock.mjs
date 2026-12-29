import {stockRequest,verifyWriteResult} from "./logic.mjs";
const integer=v=>(typeof v==="number"&&Number.isSafeInteger(v)&&v>=0)||
 (typeof v==="string"&&/^\d+$/.test(v)&&Number.isSafeInteger(Number(v)))?Number(v):null;

export function catalogFbs(row,job) {
 if(!row||row.offer_id!==job.article||String(row.product_id)!==String(job.external_product_id)||!Array.isArray(row.stocks))return null;
 const fbs=row.stocks.filter(s=>String(s.type).toLowerCase()==="fbs");
 if(fbs.length!==1)return null;
 const s=fbs[0],present=integer(s.present),reserve=integer(s.reserved);
 if(String(s.sku)!==job.sku||present===null||reserve===null||reserve>present)return null;
 return {present,reserve,free:present-reserve};
}
export async function explicitStock(job,{read,aggregate,allow,claim,send,finish,promotionGate}) {
 // Any indeterminate accepted/attempted write is never repeated.
 const check=async()=>{
  const w=await read(job.warehouse),r=w?.stocks?.filter(x=>x.article===job.article)??[];
  if(w?.complete!==true||w.warehouse?.id!==job.warehouse||w.warehouse.isRfbs!==false||r.length>1)return null;
  if(r.length)return String(r[0].sku)===job.sku&&r[0].reserved===0&&r[0].present===r[0].free?Number(r[0].free):null;
  // Warehouse listings can omit new/zero lines. Accept only explicit zero across FBS for this exact SKU.
  const a=await aggregate(job);
  return a?.free===0&&a.present===0&&a.reserve===0?0:null;
 };
 const current=await check();
 if(current===null||!(await allow(job))){await finish(job,"blocked","stock_or_identity_unconfirmed","pending");return "blocked";}
 if(current===job.target){await finish(job,"verified","already_at_target","pending");return "verified";}
 if(current!==(job.target===0?job.expected_erp_free:0)){await finish(job,"blocked","ozon_changed","pending");return "blocked";}
 if(job.target>0){const gate=await promotionGate({article:job.article,productId:job.external_product_id,sku:job.sku});if(gate?.ok!==true){await finish(job,"blocked",gate?.reason??"promotion_check_failed","pending");return "blocked";}}
 if(!(await claim(job)))return "occupied";
 let accepted=false;
 try{
  if(!(await allow(job))){await finish(job,"blocked","erp_changed","sending");return "blocked";}
  const req=stockRequest(job.warehouse,job.article,job.target);
  if(!verifyWriteResult(await send("/v2/products/stocks",req),req)){await finish(job,"uncertain","write_unconfirmed","sending");return "uncertain";}
  accepted=true;
  if(await check()===job.target){await finish(job,"verified","readback_matches","sending");return "verified";}
 } catch {}
 await finish(job,accepted?"accepted":"uncertain",accepted?"waiting_for_readback":"transport_unknown","sending");
 return accepted?"accepted":"uncertain";
}
