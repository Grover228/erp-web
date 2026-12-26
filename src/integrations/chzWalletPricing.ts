import {supabase} from "../supabase";
export const CHZ_DYNAMIC_PR_ENABLED = false; // activate only after server quote, atomic PR & owner-approved cutover.
export const OFFICIAL_TARIFF_OBSERVATION = Object.freeze({
  group: 1, unitKopecks: 61, checkedAt: "2026-12-26",
  source: "https://markirovka.ru/knowledge/tovarnie-gruppy/legkaya-promishlennost/stoimost-i-oplata-kodov-markirovki-legprom",
  label: "50 коп. + НДС 22%"
});
export type ChzBalanceRow={productGroupId:number;balanceKopecks:number|null};
export function lightIndustryBalance(rows:unknown):number|null {
  if(!Array.isArray(rows))return null;
  const group=rows.filter(x=>x&&Number(x.productGroupId)===1);
  if(group.length!==1||!Number.isSafeInteger(group[0].balanceKopecks))return null;
  return group[0].balanceKopecks;
}
export type ChzPlanQuote={
  kind:"marked"|"unmarked"; productId:string; techCardId:string; quantity:number;
  policyId:string; rateEvidenceId:string|null; status:"confirmed"|"planned_unverified";
  unitKopecks:number; qty:number; plannedKopecks:number; consumableId:string|null; lines:unknown[];
};
export async function loadChzPlanQuote(productId:string,techCardId:string,quantity:number):Promise<ChzPlanQuote|null>{
  if(!CHZ_DYNAMIC_PR_ENABLED)return null;
  const {data,error}=await supabase.rpc("chz_wallet_quote_v1",{p_product:productId,p_tech_card:techCardId,p_quantity:quantity});
  if(error)throw new Error("Не удалось подтвердить расчёт маркировки нового наряда.");
  if(data?.kind==='outside_pilot'&&data.productId===productId&&data.techCardId===techCardId&&data.quantity===quantity)return null;
  const q=data as ChzPlanQuote;
  if(!q||q.productId!==productId||q.techCardId!==techCardId||q.quantity!==quantity||!["marked","unmarked"].includes(q.kind)||!Number.isSafeInteger(q.plannedKopecks)||q.plannedKopecks<0)throw new Error("Не подтверждён расчёт маркировки.");
  return Object.freeze(q);
}
