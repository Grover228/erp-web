export const action='withdrawal_grey56_utilization_preview';
const hex=/^[a-f0-9]{64}$/;
const gtin='04621208023071';
const only=(obj,keys)=>obj&&Object.keys(obj).length===keys.length&&Object.keys(obj).every(k=>keys.includes(k));
export function validateGrey56Utilization(v){
 if(!only(v,['reviewOnly','complete','legalReady','writeEnabled','signEnabled','sendEnabled','quantity','remainingBuyoutReserved','closedGrey56','checkedAt','evidence','cohortDigest','residualDigest','selectedDigest','reservedDigest','payloadHash'])||v.reviewOnly!==true||v.complete!==true||v.legalReady!==false||v.writeEnabled!==false||v.signEnabled!==false||v.sendEnabled!==false||v.quantity!==1||v.remainingBuyoutReserved!==4||v.closedGrey56!==79||!Number.isFinite(Date.parse(v.checkedAt))||![v.cohortDigest,v.residualDigest,v.selectedDigest,v.reservedDigest,v.payloadHash].every(s=>typeof s==='string'&&hex.test(s)))return null;
 const e=v.evidence;
 if(!only(e,['article','gtin','sku','supply','reportHash','reportLine','reportName','reportNumber','documentDate','disposalDate','reason','groupingCase'])||e.article!=='bini-grey-56'||e.gtin!==gtin||e.sku!==2802264562||!/^\d{8,18}$/.test(e.supply)||!hex.test(e.reportHash)||e.reportLine!==6||e.reportName!=='Отчет о списаниях без компенсаций (утилизации)'||e.reportNumber!=='Без номера'||e.documentDate!=='2026-11-30'||e.disposalDate!=='2026-11-16'||e.reason!=='UTILIZATION'||e.groupingCase!=='SR9471246')return null;
 return {checkedAt:v.checkedAt,quantity:1,reserved:4,payloadHash:v.payloadHash};
}
