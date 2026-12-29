function toId(value){const n=Number(value);if(!Number.isSafeInteger(n)||n<=0)throw Error("Некорректный идентификатор Ozon");return n;}

function chunks(items,size){const result=[];for(let i=0;i<items.length;i+=size)result.push(items.slice(i,i+size));return result;}

async function getCatalog(api){let cursor="";const seen=new Set(),items=new Map();for(let i=0;i<100;i++){const data=await api("/v3/product/list",{filter:{visibility:"ALL"},last_id:cursor,limit:1000});const rows=data?.result?.items;if(!Array.isArray(rows))throw Error("Неизвестный формат списка Ozon");for(const item of rows){const id=toId(item.product_id);items.set(id,{product_id:id,offer_id:String(item.offer_id||"")});}const next=String(data.result.last_id||"");if(!rows.length||!next)return [...items.values()].sort((a,b)=>a.product_id-b.product_id);if(seen.has(next))throw Error("Повтор курсора каталога Ozon");seen.add(next);cursor=next;}throw Error("Превышен лимит страниц каталога Ozon");}

function priceSignature(p){if(p?.price==null||p.price===""||!Number.isFinite(Number(p.price))||Number(p.price)<=0)return null;return JSON.stringify(["price","old_price","min_price","retail_price","currency_code","vat","auto_action_enabled"].map(k=>p[k]==null?null:String(p[k])));}

async function getStatuses(api,products){const result=new Map();for(const part of chunks(products,100)){const ids=new Set(part.map(p=>p.product_id));let cursor="";const seen=new Set();for(let i=0;i<10;i++){const data=await api("/v5/product/info/prices",{filter:{product_id:part.map(p=>String(p.product_id)),visibility:"ALL"},cursor,limit:100});if(!Array.isArray(data?.items))throw Error("Неизвестный формат цен Ozon");for(const item of data.items){const id=toId(item.product_id);if(!ids.has(id))throw Error("Ozon вернул товар вне запрошенного списка");if(result.has(id))throw Error("Ozon вернул дубликат товара");const p=item.price;const flag=p?.auto_add_to_ozon_actions_list_enabled;result.set(id,{enabled:typeof flag==="boolean"?flag:null,signature:priceSignature(p)});}const next=String(data.cursor||"");if(!data.items.length||!next||part.every(p=>result.has(p.product_id)))break;if(seen.has(next)||i===9)throw Error("Не удалось прочитать все страницы цен");seen.add(next);cursor=next;}}return result;}

function makePayload(products){return {prices:products.map(p=>({product_id:p.product_id,auto_add_to_ozon_actions_list_enabled:"DISABLED"}))};}

function stateFor(product,status){const value=status.get(product.product_id);return {...product,enabled:value?.enabled??null,price_readable:value?.signature!=null};}

export async function processCatalog(api,action){const products=await getCatalog(api);if(!products.length)throw Error("Ozon вернул пустой каталог; изменения отменены");const before=await getStatuses(api,products);const errors=[];let attempted=0,stopped=false;const targets=products.filter(p=>before.get(p.product_id)?.enabled===true&&before.get(p.product_id)?.signature!=null);const unavailable=products.filter(p=>{const b=before.get(p.product_id);return b?.enabled==null||(b.enabled===true&&b.signature==null);});for(const p of unavailable)errors.push({product_id:p.product_id,offer_id:p.offer_id,error:"Нет достоверного статуса или цены; изменение пропущено"});let after=before;
if(action==="disable_all"&&targets.length){for(const group of [[targets[0]],...chunks(targets.slice(1),100)]){if(stopped)break;attempted+=group.length;let response;try{response=await api("/v1/product/import/prices",makePayload(group));}catch(error){errors.push({error:String(error?.message||error)});stopped=true;break;}const accepted=new Map();if(Array.isArray(response?.result)){for(const row of response.result){const id=toId(row.product_id);accepted.set(id,row.updated===true&&Array.isArray(row.errors)&&row.errors.length===0);}}for(const p of group){if(accepted.get(p.product_id)!==true){errors.push({product_id:p.product_id,offer_id:p.offer_id,error:"Ozon не подтвердил обновление"});stopped=true;}}let checked;try{checked=await getStatuses(api,group);}catch(error){errors.push({error:"Контроль после записи: "+String(error?.message||error)});stopped=true;break;}for(const p of group){const s=checked.get(p.product_id);if(s?.enabled!==false||s.signature!==before.get(p.product_id)?.signature){errors.push({product_id:p.product_id,offer_id:p.offer_id,error:"Запрет или сохранение цены не подтверждены"});stopped=true;}}}
try{after=await getStatuses(api,products);}catch(error){errors.push({error:"Итоговая проверка: "+String(error?.message||error)});after=new Map();stopped=true;}}
const rows=products.map(p=>stateFor(p,after));const pricesChanged=action==="disable_all"?products.filter(p=>{const b=before.get(p.product_id)?.signature,a=after.get(p.product_id)?.signature;return b!=null&&a!=null&&a!==b;}).map(p=>p.offer_id||String(p.product_id)):[];
if(pricesChanged.length){errors.push({error:"При контрольном чтении обнаружено изменение цен или иных ценовых настроек: "+pricesChanged.join(", ")});}
return {total:rows.length,disabled:rows.filter(p=>p.enabled===false).length,enabled:rows.filter(p=>p.enabled===true).length,unknown:rows.filter(p=>p.enabled===null).length,attempted,stopped,prices_changed:pricesChanged,errors,rows};}

// Exact single-card gate. Never change a price field, never accept a missing/duplicate identity,
// and never authorize publication until the API confirms DISABLED with the same price signature.
export async function ensureProductOptOut(api,{article,productId=null,sku=null}){
 if(typeof article!=="string"||!article.trim()||article.length>200)return {ok:false,reason:"promotion_identity_unconfirmed"};
 try{
  const current=await api("/v3/product/info/list",{offer_id:[article]});
  const cards=current?.items??current?.result?.items;if(!Array.isArray(cards)||cards.length!==1||cards[0]?.offer_id!==article)return {ok:false,reason:"promotion_identity_unconfirmed"};
  const card=cards[0],id=toId(card.id??card.product_id);if(productId!==null&&toId(productId)!==id)return {ok:false,reason:"promotion_identity_unconfirmed"};
  if(sku!==null){const expected=String(toId(sku)),skus=[card.sku,...(Array.isArray(card.sources)?card.sources.map(x=>x.sku):[])].map(String);if(!skus.includes(expected))return {ok:false,reason:"promotion_identity_unconfirmed"};}
  const products=[{product_id:id,offer_id:article}],before=(await getStatuses(api,products)).get(id);
  if(before?.enabled==null||before.signature==null)return {ok:false,reason:"promotion_price_unconfirmed"};
  if(before.enabled===false)return {ok:true,changed:false,productId:id};
  let response;try{response=await api("/v1/product/import/prices",makePayload(products));}catch{return {ok:false,reason:"promotion_write_uncertain"};}
  const accepted=response?.result;if(!Array.isArray(accepted)||accepted.length!==1||toId(accepted[0].product_id)!==id||accepted[0].updated!==true||!Array.isArray(accepted[0].errors)||accepted[0].errors.length!==0)return {ok:false,reason:"promotion_write_unconfirmed"};
  const after=(await getStatuses(api,products)).get(id);if(after?.enabled!==false)return {ok:false,reason:"promotion_readback_unconfirmed"};
  if(after.signature!==before.signature)return {ok:false,reason:"promotion_price_changed"};
  return {ok:true,changed:true,productId:id};
 }catch{return {ok:false,reason:"promotion_check_failed"};}
}
