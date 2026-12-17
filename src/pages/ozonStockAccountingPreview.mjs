// Pure simulation. Never performs DB writes or API calls.
const norm=v=>String(v??"").trim().toLowerCase();
export const ACTIONS={reserve:"Резерв FBS",debit:"Списание",review:"Требуется проверка",wait:"Ожидание",legacy:"Старый период"};
export function moscowDay(value){
 const n=Date.parse(value||"");return Number.isFinite(n)?new Date(n+10800000).toISOString().slice(0,10):null;
}
export function nextDay(day){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day||""))return "";
 const n=Date.parse(day+"T00:00:00Z");return Number.isFinite(n)?new Date(n+86400000).toISOString().slice(0,10):"";
}
export function classify(scheme,status){
 if(!["FBS","FBO"].includes(scheme))return ["review","Неизвестная схема"];
 if(status==="cancelled")return ["review","Отмена: нужна история резерва / подтверждение возврата"];
 if(scheme==="FBS"&&["awaiting_packaging","awaiting_deliver"].includes(status))return ["reserve","Заказ до передачи Ozon"];
 if(scheme==="FBS"&&["delivering","delivered"].includes(status))return ["debit","Кандидат: передача Ozon или доставка"];
 if(scheme==="FBO"&&status==="delivered")return ["debit","Кандидат: доставленный заказ FBO"];
 if(scheme==="FBO"&&["awaiting_packaging","awaiting_deliver","delivering"].includes(status))return ["wait","FBO ещё не доставлен; не проводим автоматически"];
 return ["review","Неизвестный статус: нужна проверка"];
}
export function simulate(input,from){
 const legacyEnd=input.legacyEnd;
 const byArticle=new Map(),bySku=new Map(),wh=new Map(),stock=new Map();
 const push=(m,k,v)=>m.set(k,[...(m.get(k)||[]),v]);
 for(const x of input.catalog||[])if(x.is_active===true&&norm(x.article))push(byArticle,norm(x.article),x);
 for(const x of input.mappings||[])if(norm(x.sku))push(bySku,norm(x.sku),norm(x.article));
 for(const x of input.warehouses||[])if(x.is_active===true)push(wh,x.code,x.id);
 for(const x of input.stock||[]){
  const id=x.item_type==="product"?x.product_id:x.item_type==="resale_product"?x.item_id:null;
  if(id)push(stock,x.warehouse_id+":"+x.item_type+":"+id,x);
 }
 const counts=new Map();
 for(const o of input.orders||[])push(counts,o.scheme+":"+o.posting_number,o);
 const remaining=new Map(),rows=[],totals={reserve:0,debit:0,review:0,wait:0,legacy:0,shortage:0,invalid:0};
 const sorted=[...(input.orders||[])].sort((a,b)=>String(a.order_at||"").localeCompare(String(b.order_at||""))||String(a.scheme+":"+a.posting_number).localeCompare(String(b.scheme+":"+b.posting_number)));
 const stateOk=scheme=>{
  const a=(input.states||[]).filter(x=>x.scheme===scheme);
  return a.length===1&&a[0].status==="completed"&&Number.isFinite(Date.parse(a[0].refreshed_at))&&Date.parse(input.loadedAt)-Date.parse(a[0].refreshed_at)>=0&&Date.parse(input.loadedAt)-Date.parse(a[0].refreshed_at)<=3600000;
 };
 for(const o of sorted){
  const day=moscowDay(o.order_at),orderKey=o.scheme+":"+o.posting_number;
  if(day&&from&&day<from)continue;
  const [kind,why]=classify(o.scheme,o.status);
  const lines=Array.isArray(o.products)&&o.products.length?o.products:[{}];
  const distinct=new Map();for(const p of lines)push(distinct,norm(p?.sku)+":"+norm(p?.offer_id),p);
  for(let idx=0;idx<lines.length;idx++){
   const p=lines[idx]||{},article=norm(p.offer_id),sku=norm(p.sku),qty=Number(p.quantity);
   const code=o.scheme==="FBS"?"OZON_FBS":o.scheme==="FBO"?"OZON_FBO":"";
   const whs=wh.get(code)||[],local=byArticle.get(article)||[],mapped=bySku.get(sku)||[];
   let action=kind,issue="",available=null,after=null;
   if(!day||!legacyEnd||!from||!input.complete)issue="Нет полной исходной даты или данных";
   else if(day<=legacyEnd){action="legacy";issue="Пересечение со старым учётом; не проводить";}
   else if(!stateOk(o.scheme))issue="Синхронизация неактуальна или не завершена";
   else if(!o.posting_number||counts.get(orderKey)?.length!==1||distinct.get(sku+":"+article)?.length!==1)issue="Повтор отправления или товарной строки";
   else if(!article||!sku||!Number.isSafeInteger(qty)||qty<=0)issue="Некорректная строка заказа";
   else if(local.length!==1||mapped.length!==1||mapped[0]!==article)issue="Артикул / SKU не сопоставлены однозначно";
   else if(whs.length!==1)issue="Склад не настроен однозначно";
   else if(action==="reserve"||action==="debit"){
    const id=whs[0]+":"+local[0].kind+":"+local[0].id,records=stock.get(id)||[];
    const n=records.length===0?0:Number(records[0].quantity_available);
    if(records.length>1||!Number.isSafeInteger(n)||n<0||records.some(x=>x.quantity_available==null))issue="Неоднозначный или некорректный остаток";
    else{
     available=remaining.has(id)?remaining.get(id):n;
     after=available-qty;remaining.set(id,after);
     if(after<0)issue="Недостаточно доступного остатка";
    }
   }
   if(action!=="legacy"&&issue&&issue!=="Недостаточно доступного остатка"){action="review";totals.invalid++;}
   if(issue==="Недостаточно доступного остатка")totals.shortage++;
   if(Number.isSafeInteger(qty)&&qty>0)totals[action]+=qty;
   rows.push({key:orderKey+":"+idx,posting:o.posting_number,scheme:o.scheme,status:o.status,day,article:p.offer_id||"",sku:p.sku||"",name:local.length===1?local[0].name:p.name||"",qty:Number.isSafeInteger(qty)&&qty>0?qty:null,warehouse:code,action,why,issue,available,after});
  }
 }
 return {rows,totals};
}
