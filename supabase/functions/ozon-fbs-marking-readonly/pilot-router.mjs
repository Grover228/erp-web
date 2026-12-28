// Explicit new action namespace inside the existing JWT-verified FBS function.
// Unrecognized actions never enter either pilot handler; legacy dispatch remains unchanged.
const order=new Set(["tasks","status","scan_prepare","prepare","signing_payload","submit","refresh","bind"]);
const stock=new Set(["status","check","publish","cohort_check","cohort_enroll","manifest_status","import_gtin_report"]);
export function routePilotAction(value){
 if(typeof value!=="string")return null;
 if(value.startsWith("pilot_order_")){const action=value.slice("pilot_order_".length);return order.has(action)?{kind:"order",action}:null}
 if(value.startsWith("pilot_stock_")){const action=value.slice("pilot_stock_".length);return stock.has(action)?{kind:"stock",action}:null}
 return null;
}
