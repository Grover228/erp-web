// Read-only dashboard triage for the one-unit black-54 FBS pilot.
// Never mark the order as signable from mirror evidence or stock alone.
export const HAT_PILOT_ARTICLE="bini-black-54";
export const HAT_PILOT_SKU="2686526088";
export function fbsHatPilotTasks(reply){
 if(!reply||reply.fresh!==true||!Array.isArray(reply.rows)||reply.total!==reply.rows.length)return null;
 const seen=new Set(),tasks=[];
 for(const row of reply.rows){
  if(typeof row?.posting_number!=="string"||seen.has(row.posting_number))return null;
  seen.add(row.posting_number);
  if(!["awaiting_packaging","awaiting_deliver"].includes(row.status)||!Array.isArray(row.products))continue;
  const matches=row.products.filter(p=>p?.offer_id===HAT_PILOT_ARTICLE&&String(p.sku)===HAT_PILOT_SKU);
  if(!matches.length)continue;
  const mono=row.products.length===1&&matches.length===1&&matches[0].quantity===1;
  tasks.push({postingNumber:row.posting_number,article:HAT_PILOT_ARTICLE,shipmentAt:row.shipment_at??null,
    status:mono?"physical_scan_required":"ordinary_shipment",needsSignature:mono,signable:false,noLabelConfirmed:false});
 }
 return tasks;
}
// Deferred introduction is not general availability; permit at most one exact unit as a review candidate.
export function deferredHatPublication({article,sku,available,physicalReady,ownershipConfirmed,exactWarehouseZero,cardEligible,blocked,activePilot}){
 return article===HAT_PILOT_ARTICLE&&String(sku)===HAT_PILOT_SKU&&Number.isSafeInteger(available)&&available>=1&&
 physicalReady===true&&ownershipConfirmed===true&&exactWarehouseZero===true&&cardEligible===true&&blocked===false&&activePilot===false?1:0;
}

export function pilotTaskLabel(state){
 switch(state?.stage){
  case "ordinary_marked": return "Маркировка · обычная упаковка";
  case "signature": return "Требуется подпись · документ готов";
  case "verify": return "ЧЗ проверяет документ";
  case "bind": return "Требуется привязка КИЗ";
  case "bound": return "КИЗ и привязка подтверждены";
  case "review": case "binding_review": return "Требуется сверка маркировки";
  default: return "Требуется подпись · сканировать товар";
 }
}
