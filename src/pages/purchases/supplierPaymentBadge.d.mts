export type PaymentBadgeRow={amount:number|string|null;finance_transaction_id:string|null};
export function supplierPaymentBadge(total:number|string|null|undefined, rows:PaymentBadgeRow[]|null):{kind:'unknown'|'paid'|'partial'|'unpaid';label:string};
