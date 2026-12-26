import {supplierPaymentBadge,type PaymentBadgeRow} from './supplierPaymentBadge.mjs';
export default function SupplierPaymentBadge({total,rows}:{total:number|string|null|undefined;rows:PaymentBadgeRow[]|null}) {
 const {kind,label}=supplierPaymentBadge(total,rows);
 return <span role="status" style={{display:'inline-block',borderRadius:8,padding:'3px 7px',fontSize:12,fontWeight:700,color:kind==='paid'?'#166534':kind==='partial'?'#92400e':'#475569',background:kind==='paid'?'#dcfce7':kind==='partial'?'#fef3c7':'#f1f5f9'}}>{label}</span>;
}
