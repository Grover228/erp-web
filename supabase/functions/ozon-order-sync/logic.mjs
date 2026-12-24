export const SCHEMES=["FBS","FBO"];
export const PATHS={FBS:"/v4/posting/fbs/list",FBO:"/v3/posting/fbo/list"};
const err=code=>{throw Error(code)};
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const str=(x,max=256)=>typeof x==="string"?x.slice(0,max):"";
const timestamp=x=>typeof x==="string"&&Number.isFinite(Date.parse(x))&&!x.startsWith("0001-")?new Date(x).toISOString():null;
// Preserve exact int64 when Ozon sends a string; never infer numbers from posting IDs.
const orderNumber=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x)?x:null;
const orderId=x=>typeof x==="number"&&Number.isSafeInteger(x)&&x>0?String(x):typeof x==="string"&&/^[1-9][0-9]{0,19}$/.test(x)?x:null;
export function normalizePosting(p){
 if(!obj(p)||typeof p.posting_number!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(p.posting_number)||typeof p.status!=="string"||!p.status||p.status.length>128||!Array.isArray(p.products))err("posting_shape");
 const products=p.products.map(x=>{
  if(!obj(x)||!Number.isSafeInteger(Number(x.quantity))||Number(x.quantity)<=0)err("posting_product_shape");
  if(typeof x.sku==="number"&&!Number.isSafeInteger(x.sku))err("unsafe_sku");
  const sku=String(x.sku??"");
  if(!/^[1-9][0-9]{0,19}$/.test(sku))err("invalid_sku");
  return {sku,offer_id:str(x.offer_id,200),name:str(x.name,300),quantity:Number(x.quantity)};
 });
 return {posting_number:p.posting_number,ozon_order_number:orderNumber(p.order_number),ozon_order_id:orderId(p.order_id),status:p.status,substatus:str(p.substatus,128)||null,order_at:timestamp(p.in_process_at)||timestamp(p.created_at),shipment_at:timestamp(p.shipment_date),products};
}
export async function collectOrders(request,scheme,now=new Date()){
 if(!SCHEMES.includes(scheme))err("invalid_scheme");
 const since=new Date(now.getTime()-30*86400000).toISOString(),to=now.toISOString();
 let cursor="";const cursors=new Set(),postings=new Map();
 for(let i=0;i<50;i++){
  const body={filter:{since,to},limit:100,cursor,sort_dir:"DESC",with:{analytics_data:false,financial_data:false,...(scheme==="FBS"?{barcodes:false}:{legal_info:false})}};
  if(scheme==="FBO")body.translit=false;
  const page=await request(PATHS[scheme],body);
  if(!obj(page)||!Array.isArray(page.postings)||typeof page.has_next!=="boolean")err("posting_page_shape");
  for(const p of page.postings){
   const row=normalizePosting(p);
   if(postings.has(row.posting_number))err("duplicate_posting");
   postings.set(row.posting_number,row);
  }
  if(!page.has_next)return [...postings.values()];
  if(typeof page.cursor!=="string"||!page.cursor||cursors.has(page.cursor)||page.cursor.length>4096)err("posting_cursor_loop");
  cursors.add(page.cursor);cursor=page.cursor;
 }
 err("posting_page_limit");
}
export function pushPayload(posting,task=null){
 const products=posting.products||[];
 const count=products.reduce((a,p)=>a+p.quantity,0);
 const names=products.slice(0,2).map(p=>p.offer_id||p.name||p.sku).join(", ");
 const prompt=task?.state==="required"?"Нужно отсканировать маркировку. ":task?.state==="check"&&task.requiresMark===true?"Маркированный товар: проверьте КИЗ. ":task?.state==="ordinary"&&task.requiresMark===true?"Маркированный товар: обычная сборка. ":"";
 const url=prompt&&task?.state!=="ordinary"?"/erp/?erp_screen=dashboard&fbs_marking_posting="+encodeURIComponent(posting.posting_number):"/?erp_screen=ozon&ozon_tab=fbs";
 return {title:"Стритстрим ERP · Новый заказ FBS",body:(prompt+"Заказ "+posting.posting_number+" · "+count+" шт. "+names).slice(0,240),url,tag:"ozon-fbs-"+posting.posting_number,renotify:false};
}
export function isCronToken(header){return typeof header==="string"?/^Bearer ([a-f0-9]{64})$/.exec(header)?.[1]??null:null;}
