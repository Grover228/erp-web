// Diagnostic only: never builds an executable Ozon payload.
const norm=v=>String(v??"").trim().toLowerCase();
const qty=v=>v!==null&&v!==undefined&&v!==""&&Number.isSafeInteger(Number(v))&&Number(v)>=0?Number(v):null;
const add=(m,k,v)=>m.set(k,[...(m.get(k)||[]),v]);
export function planFbs(local,remote,now=Date.now()){
 const blockers=["Старый учёт активен; граница перехода не утверждена","Нет подтверждённой привязки склада ERP к складу FBS Ozon","Не проверены значения полей и контракт API публикации по конкретному складу","Нет серверного журнала операций и защиты от повторной отправки"];
 const fresh=t=>{const age=now-Date.parse(t||"");return Number.isFinite(age)&&age>=-60000&&age<=600000};
 const freshLocal=local?.complete===true&&fresh(local.loadedAt);
 const freshRemote=Array.isArray(remote?.stocks)&&remote.stocks.length>0&&fresh(remote.fetchedAt);
 if(!freshLocal)blockers.push("Снимок ERP неполный или старше 10 минут");
 if(!freshRemote)blockers.push("Снимок Ozon отсутствует или старше 10 минут");
 const warehouses=(local?.warehouses||[]).filter(w=>w.code==="OZON_FBS"&&w.is_active===true);
 if(warehouses.length!==1)blockers.push("Неоднозначный склад FBS ERP");
 const wh=warehouses.length===1?warehouses[0].id:null;
 const localBy=new Map(),remoteBy=new Map(),skuBy=new Map(),stockBy=new Map(),remoteSku=new Map();
 for(const p of local?.catalog||[])if(p.is_active===true)add(localBy,norm(p.article),p);
 for(const p of remote?.stocks||[]){add(remoteBy,norm(p.article),p);if(norm(p.fbsSku))add(remoteSku,norm(p.fbsSku),p);}
 for(const m of local?.mappings||[])if(norm(m.sku))add(skuBy,norm(m.sku),norm(m.article));
 for(const s of local?.stock||[])if(s.warehouse_id===wh)add(stockBy,s.item_type+":"+(s.item_type==="product"?s.product_id:s.item_id),s);
 const fbsRows=(local?.stock||[]).filter(s=>s.warehouse_id===wh);
 const fbsEmpty=!!wh&&fbsRows.every(r=>qty(r.quantity_on_hand)===0&&qty(r.quantity_reserved)===0&&qty(r.quantity_available)===0);
 if(fbsEmpty)blockers.push("Склад FBS ERP пуст: публикация нулей заблокирована");
 const rows=[];
 for(const article of new Set([...localBy.keys(),...remoteBy.keys()])){
  const ls=localBy.get(article)||[],rs=remoteBy.get(article)||[],l=ls[0],r=rs[0],issues=[];
  let target=null,present=null,reserved=null,localReserve=null,onHand=null;
  if(!article||ls.length!==1||rs.length!==1)issues.push("Нет однозначной пары ERP / Ozon");
  if(!freshLocal||!freshRemote)issues.push("Неактуальные исходные данные");
  if(!wh)issues.push("Склад FBS ERP не определён");
  if(r&&rs.length===1){present=qty(r.fbsPresent);reserved=qty(r.fbsReserved);if(present===null||reserved===null)issues.push("Некорректный остаток Ozon");}
  if(l&&ls.length===1&&wh&&freshLocal){
   const ss=stockBy.get(l.kind+":"+l.id)||[];
   if(!ss.length){onHand=0;localReserve=0;target=0;}
   else if(ss.length===1){onHand=qty(ss[0].quantity_on_hand);localReserve=qty(ss[0].quantity_reserved);target=qty(ss[0].quantity_available);if(onHand===null||localReserve===null||target===null||localReserve>onHand||target!==onHand-localReserve){target=null;issues.push("Остаток и резерв ERP не согласованы");}}
   else issues.push("Дубли складской строки ERP");
  }
  const sku=norm(r?.fbsSku),mapped=skuBy.get(sku)||[];
  if(!sku||mapped.length!==1||mapped[0]!==article||remoteSku.get(sku)?.length!==1)issues.push("SKU FBS не подтверждён");
  if(reserved!==null&&reserved!==localReserve)issues.push("Резервы ERP и Ozon различаются");
  const zeroRisk=target===0&&(present>0||reserved>0);
  if(zeroRisk)issues.push("Риск обнуления продаваемой позиции");
  const comparable=issues.length===0;
  const delta=comparable&&target!==null&&present!==null?target-present:null;
  rows.push({key:article,article:r?.article||l?.article||"—",name:l?.name||r?.name||"",sku:r?.fbsSku||"",onHand,localReserve,target,present,reserved,delta,zeroRisk,issues,status:issues.length?"review":delta===0?"same":"difference"});
 }
 rows.sort((a,b)=>Number(b.zeroRisk)-Number(a.zeroRisk)||Number(b.status==="review")-Number(a.status==="review")||a.article.localeCompare(b.article,"ru"));
 return {rows,blockers,canPublish:false,summary:{total:rows.length,review:rows.filter(r=>r.status==="review").length,difference:rows.filter(r=>r.status==="difference").length,same:rows.filter(r=>r.status==="same").length,zeroRisk:rows.filter(r=>r.zeroRisk).length}};
}
