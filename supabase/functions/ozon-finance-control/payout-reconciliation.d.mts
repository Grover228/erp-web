export interface CashFlow {
 period: { begin: string; end: string };
 invoice_transfer: string | number;
 invoice_references?: string[];
}
export interface BankRow {
 id: string;
 account_id: string;
 type: string;
 marketplace: string;
 operation_date: string;
 amount: string | number;
 invoice_references?: string[];
}
export type PayoutStatus="confirmed_reference"|"amount_candidate"|"ambiguous"|"not_seen_in_bank";
export interface PayoutResult {
 rows: {report_from:string;report_to:string;amount_cents:number;status:PayoutStatus;bank_id:string|null;bank_date:string|null}[];
 totals: Record<string,number|undefined>;
}
export function reconcilePayouts(input: {cashFlowDetails:CashFlow[];bankRows:BankRow[];accountId:string;asOf:string;maxLagDays?:number}):PayoutResult;
