import {classifyMarkedMono,validPostingNumber} from "../ozon-fbs-orders/marking.mjs";
export const PILOT={seller:"2755428",warehouse:1020005000144499,article:"bini-black-54",sku:"2686526088"};
export function exactPilotContext(posting,settings,number,seller,scope=PILOT){
 if(seller!==PILOT.seller||!validPostingNumber(number)||posting?.posting_number!==number||!["awaiting_packaging","awaiting_deliver"].includes(posting.status))throw Error("Отправление не относится к действующему пилоту.");
 // Packaging is eligible ONLY to prepare a CHZ document. Binding requires actual awaiting_deliver.
 const context=classifyMarkedMono({...posting,status:"awaiting_deliver"},settings);
 if(!context.eligible||context.offerId!==scope.article||context.sku!==scope.sku||context.warehouseId!==scope.warehouse||context.quantity!==1)throw Error("Ozon не подтвердил одно точное изделие пилота.");
 return {...context,actualStatus:posting.status,noLabelConfirmed:false};
}
export function verifyPilotReserve(ops,reservations,warehouse,product,scope=PILOT){
 const reserve=ops.filter(o=>o.action==="reserve");
 const line=reserve[0]?.products;
 if(ops.length!==1||reserve.length!==1||!Array.isArray(line)||line.length!==1||line[0].offer_id!==scope.article||String(line[0].sku)!==scope.sku||Number(line[0].quantity)!==1||warehouse?.code!=="PRIMARY"||warehouse.id!==reserve[0].warehouse_id||product?.article!==scope.article||reservations.length!==1)return false;
 const r=reservations[0];
 return r.source_document_type==="ozon_auto_stock"&&r.source_document_id===reserve[0].id&&r.status==="active"&&r.warehouse_id===warehouse.id&&r.item_type==="product"&&r.product_id===product.id&&r.item_id==null&&Number(r.quantity)===1;
}
export function stage(queue,doc,binding,capable){
 const status=queue?.status;
 if(binding?.status==="bound")return {stage:"bound",signable:false,noLabelConfirmed:false,bindingConfirmed:true};
 if(binding)return {stage:"binding_review",signable:false,noLabelConfirmed:false,bindingConfirmed:false};
 if(!queue)return {stage:"scan",signable:false,noLabelConfirmed:false};
 if(status==="prepared"&&doc?.status==="prepared"&&doc.code_count===1)return {stage:"signature",signable:capable===true,noLabelConfirmed:false};
 if(status==="queued")return {stage:"prepare",signable:false,noLabelConfirmed:false};
 if(status==="submitted"&&doc?.status==="submitted")return {stage:"verify",signable:false,noLabelConfirmed:false};
 if(status==="confirmed"&&doc?.status==="confirmed"||status==="already_introduced")return {stage:"bind",signable:false,noLabelConfirmed:false};
 return {stage:"review",signable:false,noLabelConfirmed:false};
}
export function mayBind(context,proof,confirmed,exterior,packaging){
 return context?.eligible===true&&context.actualStatus==="awaiting_deliver"&&proof==="INTRODUCED"&&confirmed===true&&exterior===true&&packaging===true;
}
export function sameDocument(q,doc,text){
 return q?.document_id===doc?.id&&q?.status==="prepared"&&doc?.status==="prepared"&&doc?.code_count===1&&typeof text==="string"&&text===doc?.document_text;
}
export function validDetachedSignature(value){return typeof value==="string"&&/^[A-Za-z0-9+/=]+$/.test(value)&&value.length>=100&&value.length<=120000;}
export async function singleAttempt({claim,send,confirm,uncertain}){
 // If claim fails, no network call. After a successful claim any exception is uncertain;
 // the persisted claim is never released and callers must not retry.
 await claim();
 try{const result=await send();await confirm(result);return result;}
 catch(e){try{await uncertain()}catch{}throw e;}
}

export async function readPilotControl(server){
 try{
  const r=await server.from("chz_fbs_hat_pilot_control").select("enabled,stock_enabled").eq("seller_client_id",PILOT.seller).limit(2);
  const row=r.data?.length===1?r.data[0]:null;
  if(r.error||!row||typeof row.enabled!=="boolean"||typeof row.stock_enabled!=="boolean"||(!row.enabled&&row.stock_enabled))return {enabled:false,stockEnabled:false};
  return {enabled:row.enabled===true,stockEnabled:row.enabled===true&&row.stock_enabled===true};
 }catch{return {enabled:false,stockEnabled:false}}
}
export async function requirePilotControl(server,stock=false){
 const flags=await readPilotControl(server);
 if(!flags.enabled||(stock&&!flags.stockEnabled))throw Error("Пилот приостановлен.");
}

export function classifyControlledPosting(posting,scopes){
 if(!["awaiting_packaging","awaiting_deliver"].includes(posting?.status)||!Array.isArray(posting?.products))return null;
 const matches=posting.products.map(p=>scopes.find(s=>(p.offer_id??p.offerId)===s.article&&String(p.sku)===String(s.sku))).filter(Boolean);
 if(!matches.length)return null;
 if(posting.products.length!==1||matches.length!==1||Number(posting.products[0].quantity)!==1)return {kind:"ordinary_marked",scope:null};
 return {kind:"mono",scope:matches[0]};
}
