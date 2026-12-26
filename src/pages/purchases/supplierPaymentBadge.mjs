// Read-only status from payment documents linked to a unique finance transaction.
export function supplierPaymentBadge(total, rows) {
  const cents=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))?Math.round(Number(v)*100):null;
  const required=cents(total);
  if (!Array.isArray(rows)||required===null||required<=0) return {kind:'unknown',label:'Оплата не подтверждена'};
  const seen=new Set();let paid=0;
  for(const row of rows){const amount=cents(row.amount),id=row.finance_transaction_id;if(!id||seen.has(id)||amount===null||amount<=0)return {kind:'unknown',label:'Оплата требует сверки'};seen.add(id);paid+=amount;}
  return paid>=required?{kind:'paid',label:'Оплачено'}:paid>0?{kind:'partial',label:'Частично оплачено'}:{kind:'unpaid',label:'Нет связанных оплат'};
}
