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
