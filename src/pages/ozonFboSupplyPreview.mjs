// Simulation only; not an executable marketplace or inventory payload.
import {restorePacking,summarizePacking} from "./ozonFboPacking.mjs";
const norm=v=>String(v??"").trim().toLowerCase();
const int=v=>v!==null&&v!==undefined&&v!==""&&Number.isSafeInteger(Number(v))&&Number(v)>=0?Number(v):null;
function groups(rows,key){const m=new Map();for(const x of rows||[]){const k=key(x);m.set(k,[...(m.get(k)||[]),x]);}return m;}
export function planSupply(draft,local,remote,verified,now=Date.now()){
 const blockers=["Старый учёт активен: реальное проведение отключено","Нет серверного резерва пачек и проверки их использования в предыдущих поставках","Факт сдачи, товар в пути и приёмка ещё не связаны с журналом складских движений"];
 const issues=[],fresh=t=>{const d=now-Date.parse(t||"");return Number.isFinite(d)&&d>=-60000&&d<=600000};
 const clean=restorePacking(JSON.stringify(draft));
 const valid=clean.boxes.length>0&&!clean.current.length&&JSON.stringify(clean)===JSON.stringify(draft);
 const summary=summarizePacking(clean);
 if(!valid)issues.push("Пустой, незакрытый или некорректный черновик");
 if(local?.complete!==true||!fresh(local.loadedAt)||!fresh(remote?.fetchedAt)||!Array.isArray(remote?.stocks)||!remote.stocks.length)issues.push("Нет свежих полных исходных данных");
 if(clean.route!=="warehouse")issues.push("Маршрут ПВЗ/ППЗ пока требует отдельной проверки API и этикеток");
 const prim=(local?.warehouses||[]).filter(w=>w.is_active===true&&w.code==="PRIMARY"),fbo=(local?.warehouses||[]).filter(w=>w.is_active===true&&w.code==="OZON_FBO");
 if(prim.length!==1||fbo.length!==1||prim[0]?.id===fbo[0]?.id)issues.push("Склад отправления или назначения не определён");
 const cat=groups((local?.catalog||[]).filter(x=>x.is_active===true),x=>norm(x.article));
 const rem=groups(remote?.stocks,x=>norm(x.article)),skuMap=groups(local?.mappings,x=>norm(x.sku)),remoteSku=groups((remote?.stocks||[]).filter(x=>norm(x.fboSku)),x=>norm(x.fboSku));
 const stock=groups((local?.stock||[]).filter(s=>s.warehouse_id===prim[0]?.id&&s.item_type==="product"),s=>s.product_id);
 const checked=groups(verified,p=>p.id),all=clean.boxes.flatMap(b=>b.packs);
 for(const p of all){
  const v=checked.get(p.id)||[];
  if(v.length!==1||v[0].number!==p.number||v[0].article!==p.article||v[0].quantity!==p.quantity)issues.push("Пачка "+p.number+" не подтверждена повторной проверкой");
 }
 // Combine exact article totals before comparing the available stock.
 const rows=summary.items.map(x=>{
  const a=norm(x.article),l=cat.get(a)||[],r=rem.get(a)||[],errors=[];
  const product=l.length===1&&l[0].kind==="product"?l[0]:null,remoteRow=r.length===1?r[0]:null;
  if(!a||!product||!remoteRow)errors.push("Нет однозначного товара ERP / карточки Ozon");
  const sku=norm(remoteRow?.fboSku),m=skuMap.get(sku)||[];
  if(!sku||m.length!==1||norm(m[0].article)!==a||remoteSku.get(sku)?.length!==1)errors.push("SKU FBO не подтверждён");
  const stocks=product&&prim.length===1?stock.get(product.id)||[]:[];
  let available=product&&prim.length===1&&stocks.length===0?0:null;
  if(stocks.length===1){const s=stocks[0],n=int(s.quantity_on_hand),res=int(s.quantity_reserved),v=int(s.quantity_available);if(n!==null&&res!==null&&v!==null&&n-res===v)available=v;}
  if(available===null)errors.push("Некорректный или неоднозначный остаток");
  else if(available<x.quantity)errors.push("Недостаточно на основном складе");
  if(summary.items.filter(i=>norm(i.article)===a).length!==1)errors.push("Дубли нормализованного артикула в составе");
  return {article:x.article,offerId:remoteRow?.article||null,sku:remoteRow?.fboSku||null,productId:product?.id||null,quantity:x.quantity,available,after:available===null?null:available-x.quantity,errors};
 });
 const byArticle=new Map(rows.map(r=>[r.article,r]));
 const boxes=summary.boxes.map(b=>({...b,items:b.items.map(i=>({...i,offerId:byArticle.get(i.article)?.offerId??null,sku:byArticle.get(i.article)?.sku??null}))}));
 const matches=valid&&!issues.length&&rows.length>0&&rows.every(r=>!r.errors.length);
 return {matches,canPost:false,issues,blockers,rows,boxes,quantity:summary.quantity,packCount:summary.packCount,route:clean.route,from:prim[0]?.id??null,to:fbo[0]?.id??null};
}
export function compareSupply(plan,draft){
 if(!draft||draft.archived||draft.kanban_stage==="CANCELLED"||draft.status!=="SUCCESS")return {match:false,reason:"Черновик не активен или не подтверждён"};
 const items=Array.isArray(draft.workflow_data?.supplyItems)&&draft.workflow_data.supplyItems.length?draft.workflow_data.supplyItems:draft.workflow_data?.items;
 if(!Array.isArray(items)||!items.length)return {match:false,reason:"Нет подтверждённого состава поставки"};
 const expected=new Map();
 for(const x of items){const sku=norm(x.sku),article=norm(x.offer_id||x.offerId||x.contractor_item_code),q=int(x.quantity);if(!sku||!article||!q||expected.has(sku))return {match:false,reason:"Неоднозначный состав поставки"};expected.set(sku,{article,q});}
 const match=plan.matches&&expected.size===plan.rows.length&&plan.rows.every(r=>{const x=expected.get(norm(r.sku));return x?.article===norm(r.offerId)&&x.q===r.quantity;});
 return {match,reason:match?"Состав совпадает по SKU, артикулу и количеству":"Состав не совпадает или не прошёл проверку"};
}
