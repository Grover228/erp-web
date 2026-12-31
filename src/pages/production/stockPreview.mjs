export function requirementsForQuantity(snapshot,source,quantity) {
 if(!snapshot||!Number.isSafeInteger(quantity)||quantity<=0)return null;
 const rows=snapshot[source];
 if(!Array.isArray(rows))return null;
 return rows.map(r=>{
  const required=Number(r.per_unit_stock)*quantity,available=Number(r.available);
  if(!Number.isFinite(required)||required<0||!Number.isFinite(available))throw new Error("Некорректный остаток");
  return {...r,required,available,shortage:Math.max(0,required-available)};
 });
}
export function formatStock(n){
 if(n>0&&n<.001)return "<0,001";
 if(n<0&&n>-.001)return "−<0,001";
 return Number(n).toLocaleString("ru-RU",{maximumFractionDigits:3});
}
export function intentKey({card,quantity,source,comment,plan=null}){
 return JSON.stringify([card,Number(quantity),source,(comment||"").trim(),plan]);
}
