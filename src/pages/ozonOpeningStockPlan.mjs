// Read-only minimum allocation. Ozon FBO available is NOT physical on-hand.
const norm=v=>String(v??"").trim().toLowerCase();
const qty=v=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0?v:typeof v==="string"&&/^\d+$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):null;
const signed=v=>typeof v==="number"&&Number.isSafeInteger(v)?v:typeof v==="string"&&/^-?\d+$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):null;
const group=(rows,key)=>{const m=new Map();for(const r of rows||[]){const k=key(r);m.set(k,[...(m.get(k)||[]),r]);}return m;};
export function planOpeningStock(local,cutover,fbs,fbo,physical=[],now=Date.now()){
 const fresh=t=>{const a=now-Date.parse(t||"");return Number.isFinite(a)&&a>=-60000&&a<=600000};
 const blockers=["Начальные остатки не утверждены; проведение и публикация отключены","Доступно к продаже FBO — нижняя граница, а не полный физический остаток","Нужно сверить резервы, товары в пути, возвраты и переходящие отправления","Не считать отсутствующие строки Ozon нулём"];
 if(local?.complete!==true||!fresh(local.loadedAt)||!cutover?.testOnly||cutover.legacyEnd!==local.legacyEnd)throw Error("local_snapshot_invalid");
 if(!Array.isArray(cutover.articles)||!Array.isArray(local.catalog)||!Array.isArray(local.stock)||!Array.isArray(local.warehouses))throw Error("local_shape_invalid");
 if(cutover.missingDays?.length||cutover.overlapSaleDifferences||cutover.duplicateSaleKeys||cutover.invalidLines)blockers.push("Последний отчёт содержит нерешённые расхождения");
 const wh={};for(const code of ["PRIMARY","OZON_FBS","OZON_FBO"]){const w=local.warehouses.filter(x=>x.is_active===true&&x.code===code);if(w.length!==1)throw Error("warehouse_invalid");wh[code]=w[0].id;}
 if(new Set(Object.values(wh)).size!==3)throw Error("warehouse_invalid");
 const fbsOk=fbs?.complete===true&&fbs?.warehouse?.isRfbs===false&&fresh(fbs.fetchedAt)&&Array.isArray(fbs.stocks);
 const fboOk=fbo?.attempt_status==="completed"&&fresh(fbo.refreshed_at)&&Array.isArray(fbo.summary?.products)&&fbo.summary.completed_batches===fbo.summary.expected_batches&&fbo.summary.unknown_available_rows===0;
 if(!fbsOk)blockers.push("Нет свежего снимка выбранного склада FBS");
 if(!fboOk)blockers.push("Нет свежего завершённого кэша доступности FBO");
 const lc=group(local.catalog.filter(x=>x.is_active===true),x=>norm(x.article)),sales=group(cutover.articles,x=>norm(x.article)),fs=group(fbsOk?fbs.stocks:[],x=>norm(x.article)),fo=group(fboOk?fbo.summary.products:[],x=>norm(x.article)),pc=group(physical,x=>norm(x.article)),maps=group(local.mappings,x=>String(x.sku));
 const all=new Set([...lc.keys(),...sales.keys(),...fs.keys(),...fo.keys(),...pc.keys()]);
 const rows=[];
 for(const article of all){
  const issues=[],c=lc.get(article)||[],s=sales.get(article)||[],a=fs.get(article)||[],b=fo.get(article)||[],p=pc.get(article)||[];
  const balance={PRIMARY:null,OZON_FBS:null,OZON_FBO:null};
  let reservations=0,localTotal=null;
  if(!article||c.length!==1)issues.push("Неоднозначный товар ERP");
  else{
   const item=c[0];
   for(const code of Object.keys(wh)){
    const r=local.stock.filter(x=>x.warehouse_id===wh[code]&&x.item_type===item.kind&&(item.kind==="product"?x.product_id:x.item_id)===item.id);
    if(!r.length){balance[code]=0;continue;}
    const n=r.length===1?signed(r[0].quantity_on_hand):null,rs=r.length===1?qty(r[0].quantity_reserved):null,available=r.length===1?signed(r[0].quantity_available):null;
    if(n===null||rs===null||available===null||n-rs!==available){issues.push("Некорректный складской остаток "+code);continue;}
    balance[code]=n;reservations+=rs;if(n<0||available<0)issues.push("Отрицательный остаток ERP "+code);
   }
   if(Object.values(balance).every(n=>n!==null))localTotal=Object.values(balance).reduce((n,x)=>n+x,0);
  }
  const sold=s.length===0?0:s.length===1?qty(s[0].quantity):null;
  if(sold===null)issues.push("Некорректный расчёт продаж");
  const after=localTotal===null||sold===null?null:localTotal-sold;
  if(after!==null&&after<0)issues.push("После старого отчёта отрицательный остаток");
  const mapped=x=>{const m=maps.get(String(x.sku))||[];return m.length===1&&norm(m[0].article)===article};
  let fbsPresent=null,fbsReserve=null,fboAvailable=null,physicalCount=null;
  if(a.length===1&&mapped(a[0])){
   const present=qty(a[0].present),free=qty(a[0].free),reserved=qty(a[0].reserved);
   if(present!==null&&free!==null&&reserved!==null&&present===free+reserved){fbsPresent=present;fbsReserve=reserved;}else issues.push("Не сходятся поля остатка FBS");
  }else if(a.length)issues.push("Неоднозначная строка FBS");
  if(b.length===1&&mapped(b[0])&&b[0].unknown===0){fboAvailable=qty(b[0].available);if(fboAvailable===null)issues.push("Неизвестное количество FBO");}
  else if(b.length)issues.push("Неоднозначная строка FBO");
  if(p.length===1&&p[0].confirmed===true)physicalCount=qty(p[0].quantity);
  if(p.length&&physicalCount===null)issues.push("Фактическое наличие не подтверждено");
  if(physicalCount!==null&&fbsPresent!==null&&physicalCount<fbsPresent)issues.push("FBS Ozon превышает подтверждённое наличие в цехе");
  // FBS is physically local; confirmed physical count includes it, not in addition to it.
  const localMinimum=physicalCount===null?fbsPresent:fbsPresent===null?physicalCount:Math.max(physicalCount,fbsPresent);
  const knownMinimum=(localMinimum??0)+(fboAvailable??0);
  const gap=after===null||localMinimum===null&&fboAvailable===null?null:Math.max(0,knownMinimum-after);
  if(gap>0)issues.push("Недостаточно ERP даже для подтверждённого минимума");
  if(reservations>0||fbsReserve>0)issues.push("Сверить активные резервы");
  const primaryRemainder=after===null||fbsPresent===null||fboAvailable===null?null:after-fbsPresent-fboAvailable;
  rows.push({article,name:c[0]?.name||article,primary:balance.PRIMARY,fbsErp:balance.OZON_FBS,fboErp:balance.OZON_FBO,localTotal,sold,after,fbsPresent,fbsReserve,fboAvailable,physicalCount,knownMinimum,gap,primaryRemainder,issues});
 }
 rows.sort((a,b)=>(b.gap||0)-(a.gap||0)||b.issues.length-a.issues.length||a.article.localeCompare(b.article,"ru"));
 return {rows,blockers,canApply:false,fbsOk,fboOk,summary:{articles:rows.length,gapArticles:rows.filter(r=>r.gap>0).length,gapUnits:rows.reduce((n,r)=>n+(r.gap||0),0),fbsReported:rows.reduce((n,r)=>n+(r.fbsPresent||0),0),fboAvailable:rows.reduce((n,r)=>n+(r.fboAvailable||0),0),unknownFbs:rows.filter(r=>r.fbsPresent===null).length,unknownFbo:rows.filter(r=>r.fboAvailable===null).length}};
}
