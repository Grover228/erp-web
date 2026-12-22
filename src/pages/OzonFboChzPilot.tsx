import {useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
import {getCryptoProCertificates,signChallengeWithCryptoPro,type CryptoProCertificateInfo} from "../integrations/cryptoproTest";
export type QrSelection={id:string;route:string;boxes:string[][];summary:{packs:Array<{id:string;number:string;quantity:number;article:string;name:string;gtin:string;documents:Array<{certificate_number:string;certificate_date:string}>}>;total:number;shipment?:{destination:string;dropoffName?:string;dropoffAddress?:string;slotFrom?:string;slotTo?:string;handoffAt?:string;handoffObservedAt?:string;deliveryEstimate?:number;acceptanceEstimate?:number;source?:string};plan?:{destination:string;dropoff:string;boxes:Array<{article:string;name:string;packs:number;quantity?:number}>};toIntroduce:number|null;alreadyIntroduced:number|null;ozonDraftId?:string;ozonAttemptAt?:string;externalPvz?:{orderId:string;orderNumber:string;supplyId:string;verifiedItems:boolean;apiState:string;placement?:string;cargo?:{ids:string[];contentVerified:boolean;checkedAt:string;labelOperationId?:string;labelStatus?:string;labelUrl?:string;fileGuid?:string;labelAttemptAt?:string;creationAttemptAt?:string;creationOperationId?:string}};direct?:{address:string;orderNumber:string;orderId?:string;verifiedItems:boolean;verification:string}};status:string;external_id?:string;upstream_status?:string;detail?:string;created_at:string};
const btn={border:"1px solid #cbd5e1",background:"#fff",borderRadius:10,padding:"10px 12px",fontWeight:800,cursor:"pointer"} as const;
const primary={...btn,background:"#005bff",color:"#fff",border:0};
export async function invokeChzFbo(body:any){
 const {data,error}=await supabase.functions.invoke("chz-fbo-introduction",{body});
 if(error){let msg=error.message;try{msg=(await (error as any).context.json())?.error||msg}catch{}throw Error(msg);}
 if(data?.error)throw Error(data.error);
 return data;
}
export async function downloadFboLabels(row:QrSelection){
 const action=row.summary.externalPvz?"external_pvz_label_pdf":"wizard_labels_pdf";
 const r=await invokeChzFbo({action,id:row.id});
 const bytes=Uint8Array.from(atob(r.pdf),c=>c.charCodeAt(0)), url=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"}));
 const a=document.createElement("a");a.href=url;a.download="ozon-"+(row.summary.externalPvz?.orderNumber||row.summary.ozonDraftId||row.id)+"-A4.pdf";a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export async function printFboLabels(row:QrSelection){
 const preview=window.open("","_blank");
 if(!preview)throw Error("Разрешите всплывающие окна для печати.");
 preview.document.title="Печать транспортных этикеток";
 preview.document.body.textContent="Подготавливаю этикетки А4…";
 try{
  const action=row.summary.externalPvz?"external_pvz_label_pdf":"wizard_labels_pdf";
  const r=await invokeChzFbo({action,id:row.id});
  const bytes=Uint8Array.from(atob(r.pdf),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"}));
  if(preview.closed){URL.revokeObjectURL(url);return;}
  const doc=preview.document;doc.body.replaceChildren();doc.body.style.margin="0";
  const toolbar=doc.createElement("div");toolbar.style.cssText="padding:10px;background:#fff;display:flex;align-items:center;gap:12px;font:14px sans-serif";
  const button=doc.createElement("button");button.textContent="Печать А4";button.style.cssText="padding:10px 20px;background:#005bff;color:white;border:0;border-radius:8px;font-weight:bold";toolbar.append(button);
  const hint=doc.createElement("span");hint.textContent="Выберите принтер и масштаб 100%. Если диалог не открылся, используйте значок печати в PDF.";toolbar.append(hint);
  const frame=doc.createElement("iframe");frame.title="Транспортные этикетки А4";frame.style.cssText="border:0;width:100%;height:calc(100vh - 64px);display:block";
  const print=()=>{try{frame.contentWindow?.focus();frame.contentWindow?.print()}catch{hint.textContent="Нажмите значок принтера в просмотре PDF."}};
  button.onclick=print;frame.onload=()=>{preview.focus();print()};frame.src=url;doc.body.append(toolbar,frame);
  preview.addEventListener("pagehide",()=>URL.revokeObjectURL(url),{once:true});
 }catch(e){if(!preview.closed)preview.document.body.textContent=e instanceof Error?e.message:"Не удалось подготовить PDF";throw e}
}
const statusNames:Record<string,string>={draft:"Черновик",submitting:"Отправляется — не повторять",submitted:"На проверке ЧЗ",confirmed:"В обороте",already_introduced:"Уже в обороте",rejected:"Требуется сверка",uncertain:"Ответ не подтверждён"};
export default function OzonFboChzPilot({selectionId,onOpen,onDocumentsChange}:{selectionId?:string;onOpen?:(d:QrSelection)=>void;onDocumentsChange?:(docs:QrSelection[])=>void}){
 const [docs,setDocs]=useState<QrSelection[]>([]),[selected,setSelected]=useState(selectionId||""),[error,setError]=useState(""),[busy,setBusy]=useState(false),[physical,setPhysical]=useState(false),[certs,setCerts]=useState<CryptoProCertificateInfo[]>([]),[thumb,setThumb]=useState("");
 const lock=useRef(false);
 const [lookup,setLookup]=useState<any>(null);
 const [existingId,setExistingId]=useState(""),[existingNumber,setExistingNumber]=useState("");
 const [directNumber,setDirectNumber]=useState(""),[directAddress,setDirectAddress]=useState("Саранск, ул. Семашко, 9А"),[directQuantities,setDirectQuantities]=useState(false),[directLabels,setDirectLabels]=useState(false),[directManual,setDirectManual]=useState(false);
 const row=docs.find(d=>d.id===selected);
 const list=async()=>{const r=await invokeChzFbo({action:"list"});setDocs(Array.isArray(r.documents)?r.documents:[]);};
 async function work(fn:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setError("");try{await fn()}catch(e){setError(e instanceof Error?e.message:"Ошибка ERP.")}finally{setBusy(false);lock.current=false;}}
 useEffect(()=>{setSelected(selectionId||"");setPhysical(false);void work(list)},[selectionId]);
 useEffect(()=>{onDocumentsChange?.(docs)},[docs,onDocumentsChange]);
 const externalAction=async(action:string)=>{if(!row)return;const r=await invokeChzFbo({action,id:row.id});setDocs(prev=>prev.map(d=>d.id===row.id?r.document:d));};
 const downloadWizardLabels=async()=>{if(!row)return;const r=await invokeChzFbo({action:"wizard_labels_pdf",id:row.id});const bytes=Uint8Array.from(atob(r.pdf),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"}));const a=document.createElement("a");a.href=url;a.download="ozon-"+(row.summary.ozonDraftId||row.id)+"-A4.pdf";a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);};
 const downloadLabel=async()=>{if(!row)return;const r=await invokeChzFbo({action:"external_pvz_label_pdf",id:row.id});const bytes=Uint8Array.from(atob(r.pdf),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"}));const a=document.createElement("a");a.href=url;a.download=`ozon-${row.summary.externalPvz?.orderNumber}-A4.pdf`;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);};
 const refresh=async()=>{if(!row)return;const r=await invokeChzFbo({action:"refresh",id:row.id});setDocs(prev=>prev.map(d=>d.id===row.id?r.document:d));};
 const check=async()=>{if(!row)return;const r=await invokeChzFbo({action:"check",id:row.id});setDocs(prev=>prev.map(d=>d.id===row.id?r.document:d));setPhysical(false);};
 async function sign(){
  if(!row||!physical)return;
  let choices=certs;
  if(!choices.length){const now=Date.now();choices=(await getCryptoProCertificates()).filter(c=>c.hasPrivateKey&&Date.parse(c.validFrom)<=now&&Date.parse(c.validTo)>now);setCerts(choices);}
  if(!choices.length)throw Error("На ноутбуке не найден действующий сертификат УКЭП.");
  const choice=choices.find(c=>c.thumbprint===thumb)||(choices.length===1?choices[0]:null);
  if(!choice)return;
  const p=await invokeChzFbo({action:"signing_payload",id:row.id,physicalConfirmed:true});
  const signature=await signChallengeWithCryptoPro(p.documentText,choice.thumbprint,true);
  try{const r=await invokeChzFbo({action:"submit",id:row.id,documentText:p.documentText,signature,physicalConfirmed:true});setDocs(prev=>prev.map(d=>d.id===row.id?r.document:d));}
  finally{await list();}
  setPhysical(false);
 }
 return <section style={{border:"1px solid #bfdbfe",borderRadius:14,padding:14,display:"grid",gap:10,background:"#fff",minWidth:0}}>
  <div style={{fontWeight:900,fontSize:17}}>📦 Заявки с телефона · Честный ЗНАК</div>
  <small>Соберите коробки телефоном → откройте заявку на ноутбуке → оформите Ozon → подпишите ввод в оборот. Складские движения здесь не проводятся.</small>
  <button type="button" style={btn} disabled={busy} onClick={()=>void work(list)}>Обновить заявки</button>
  {!selectionId&&<label>Серверные заявки<select style={{...btn,width:"100%"}} disabled={busy} value={selected} onChange={e=>{setSelected(e.target.value);setPhysical(false);setDirectNumber("");setExistingId("");setExistingNumber("");setDirectQuantities(false);setDirectLabels(false);setDirectManual(false);setError("")}}><option value="">Выберите заявку</option>{docs.map(d=><option key={d.id} value={d.id}>{new Date(d.created_at).toLocaleString("ru-RU")} · {d.summary.plan&&!d.boxes.length?d.summary.plan.destination+" · план "+d.summary.plan.boxes.length+" кор.":d.summary.total+" шт. · "+d.boxes.length+" кор."} · {statusNames[d.status]||d.status}</option>)}</select></label>}
  {row&&<div style={{display:"grid",gap:8}}>
   <>{row.summary.plan&&<details style={{background:"#eff6ff",padding:10,borderRadius:8}} open={!row.boxes.length}><summary style={{fontWeight:800,cursor:"pointer"}}>{row.boxes.length?"Первоначальный план (история)":"План"} · {row.summary.plan.destination}</summary><div>Сдача: {row.summary.plan.dropoff}</div>{row.summary.plan.boxes.map((b,i)=><div key={i}>Коробка {i+1}: {b.name} · {b.quantity??0} шт. по плану · {b.packs} пачки{row.boxes[i]&&" · факт "+row.summary.packs.filter(p=>row.boxes[i].includes(p.id)).reduce((n,p)=>n+p.quantity,0)+" шт."}</div>)}{!row.boxes.length&&<small>Ожидает комплектации телефоном. В Ozon не отправлено.</small>}</details>}</>
   <b>Фактический состав: {row.boxes.length} коробок · {row.summary.packs.length} пачек · {row.summary.total} шт.</b>
   {row.boxes.map((box,i)=><div key={i} style={{borderTop:"1px solid #e2e8f0",paddingTop:6}}><b>Коробка {i+1}</b> {row.summary.packs.filter(p=>box.includes(p.id)).map(p=>p.number+" · "+p.article+" × "+p.quantity).join("; ")}</div>)}
   <div>Ozon: {row.summary.externalPvz?"заявка №"+row.summary.externalPvz.orderNumber+" (сверена API)":row.summary.direct?"прямая заявка №"+row.summary.direct.orderNumber:row.summary.ozonDraftId?"заявка №"+row.summary.ozonDraftId:"ещё не оформлена"}</div>
   {row.route==="pvz_direct"&&row.status==="draft"&&!row.summary.direct&&<div style={{display:"grid",gap:8,padding:10,border:"1px solid #cbd5e1",borderRadius:10}}>
    <b>Прямая поставка в ПВЗ</b>
    <button type="button" style={btn} disabled={busy} onClick={()=>void work(async()=>{setLookup(null);const r=await invokeChzFbo({action:"pvz_lookup"});setLookup(r.lookup);})}>Проверить Семашко, 9А через API Ozon</button>
    {lookup&&<div style={{background:lookup.matched?"#eff6ff":"#fff7ed",borderRadius:8,padding:8}}>
      <b>{lookup.matched?"Ozon вернул точку для прямой поставки":"Ozon не вернул Семашко, 9А в ответах поиска прямых точек"}</b>
      {lookup.points?.map((p:any)=><div key={p.id}>{p.name} · {p.address} · ID {p.id}</div>)}
      {lookup.clusterMatches?.map((p:any)=><div key={p.pointId}>Кластер размещения: {p.clusterName}</div>)}
      {lookup.matched&&lookup.clusterChecked&&!lookup.clusterMatches.length&&<small>Точка есть в поиске, но не найдена в списке складов размещения API.</small>}
      <small>Проверка {new Date(lookup.checkedAt).toLocaleString("ru-RU")} — это ещё не созданная заявка.</small>
    </div>}
    <div>{Object.entries(row.summary.packs.reduce<Record<string,number>>((m,p)=>({...m,[p.article]:(m[p.article]||0)+p.quantity}),{})).map(([a,q])=><div key={a}>{a} × {q} шт.</div>)}</div>
    <a href="https://seller.ozon.ru/app/supply/orders" target="_blank" rel="noreferrer">Открыть Ozon Seller → Создать поставку в ПВЗ</a>
    <small>Выберите прямую поставку, укажите точку и точный состав выше. Сгенерируйте, привяжите и наклейте уникальные QR Ozon в кабинете. Seller API эти QR пока не выдаёт.</small>
    <label>Номер оформленной заявки (для сверки через API — внутренний order_id)<input style={{...btn,width:"100%",boxSizing:"border-box"}} value={directNumber} onChange={e=>setDirectNumber(e.target.value)}/></label>
    <label>ПВЗ назначения<input style={{...btn,width:"100%",boxSizing:"border-box"}} value={directAddress} onChange={e=>setDirectAddress(e.target.value)}/></label>
    <label><input type="checkbox" checked={directQuantities} onChange={e=>setDirectQuantities(e.target.checked)}/> Состав этой прямой поставки совпадает с QR-подборкой.</label>
    <label><input type="checkbox" checked={directLabels} onChange={e=>setDirectLabels(e.target.checked)}/> Уникальные QR Ozon напечатаны, привязаны и наклеены на каждую упаковку.</label>
    <label><input type="checkbox" checked={directManual} onChange={e=>setDirectManual(e.target.checked)}/> Подтвердить состав по кабинету вручную, если Ozon API не видит эту заявку.</label>
    <button style={primary} type="button" disabled={busy||!directNumber.trim()||!directAddress.trim()||!directQuantities||!directLabels} onClick={()=>void work(async()=>{const r=await invokeChzFbo({action:"bind_direct",id:row.id,orderNumber:directNumber,address:directAddress,quantitiesConfirmed:directQuantities,labelsConfirmed:directLabels,manual:directManual});setDocs(prev=>prev.map(d=>d.id===row.id?r.document:d));})}>Связать прямую поставку</button>
   </div>}
   {row.summary.direct&&<small>{row.summary.direct.address} · {row.summary.direct.verifiedItems?"Состав проверен через Ozon API":"Состав подтверждён оператором по кабинету Ozon"}</small>}
   {row.summary.ozonAttemptAt&&!row.summary.ozonDraftId&&<div style={{color:"#9a3412"}}>Создание черновика Ozon уже запущено. Проверьте журнал поставок; повторная заявка заблокирована.</div>}
   {["warehouse","pvz_crossdock"].includes(row.route)&&row.boxes.length>0&&row.status==="draft"&&!row.summary.ozonDraftId&&!row.summary.externalPvz&&!row.summary.ozonAttemptAt&&<details><summary>Связать уже оформленную складскую поставку Ozon</summary><p>Введите внутренний ID из адреса страницы Ozon и номер заявки. ERP сверит артикул и количество через Seller API; новая заявка не создаётся.</p><label>Внутренний ID Ozon<input style={{...btn,width:"100%",boxSizing:"border-box"}} value={existingId} onChange={e=>setExistingId(e.target.value)}/></label><label>Номер заявки Ozon<input style={{...btn,width:"100%",boxSizing:"border-box"}} value={existingNumber} onChange={e=>setExistingNumber(e.target.value)}/></label><button style={primary} disabled={busy||!existingId.trim()||!existingNumber.trim()} type="button" onClick={()=>void work(async()=>{const r=await invokeChzFbo({action:"bind_existing_pvz",id:row.id,orderId:existingId,orderNumber:existingNumber});setDocs(prev=>prev.map(d=>d.id===row.id?r.document:d));})}>Сверить и связать по API</button></details>}
   {row.summary.externalPvz&&!row.summary.externalPvz.placement&&row.status==="confirmed"&&<details><summary>Связать новую складскую заявку после отмены прежней</summary><label>Внутренний ID новой складской заявки<input style={{...btn,width:"100%",boxSizing:"border-box"}} value={existingId} onChange={e=>setExistingId(e.target.value)}/></label><label>Номер новой заявки Ozon<input style={{...btn,width:"100%",boxSizing:"border-box"}} value={existingNumber} onChange={e=>setExistingNumber(e.target.value)}/></label><button type="button" style={primary} disabled={busy||!existingId||!existingNumber} onClick={()=>void work(async()=>{const r=await invokeChzFbo({action:"rebind_warehouse_order",id:row.id,orderId:existingId,orderNumber:existingNumber});setDocs(prev=>prev.map(d=>d.id===row.id?r.document:d));})}>Связать складскую заявку (ЧЗ не меняется)</button></details>}
   {row.summary.externalPvz&&<div style={{display:"grid",gap:8,padding:10,border:"1px solid #cbd5e1",borderRadius:10}}><b>Грузоместо и транспортная этикетка Ozon</b>
    <small>Статус Ozon: {row.summary.externalPvz.apiState}. {row.summary.externalPvz.placement==="warehouse"?"Обычная складская поставка FBO: заполните состав коробки.":"Поштучные QR Ozon обязательны для размещения в ПВЗ; их наличие не подтверждается этикеткой коробки."}</small>
    <button style={btn} disabled={busy} type="button" onClick={()=>void work(()=>externalAction("external_pvz_refresh"))}>Обновить грузоместо и статус Ozon</button>
    {row.summary.externalPvz.cargo&&<><div>Коробок в Ozon: <b>{row.summary.externalPvz.cargo.ids.length}</b> · состав коробки: {row.summary.externalPvz.cargo.contentVerified?"сверен":"ещё не подтверждён"}</div>
     {row.summary.externalPvz.placement==="warehouse"&&row.summary.externalPvz.cargo.ids.length===0&&!row.summary.externalPvz.cargo.creationAttemptAt&&<button style={primary} disabled={busy} type="button" onClick={()=>void work(()=>externalAction("warehouse_cargo_create"))}>Передать точный состав коробки в Ozon</button>}
     {row.summary.externalPvz.cargo.creationOperationId&&!row.summary.externalPvz.cargo.ids.length&&<button style={btn} disabled={busy} type="button" onClick={()=>void work(()=>externalAction("warehouse_cargo_check"))}>Проверить создание грузоместа</button>}
     {row.summary.externalPvz.cargo.ids.length===1&&row.boxes.length===1&&(row.summary.externalPvz.placement!=="warehouse"||row.summary.externalPvz.cargo.contentVerified)&&!row.summary.externalPvz.cargo.labelOperationId&&!row.summary.externalPvz.cargo.labelAttemptAt&&<button style={primary} disabled={busy} type="button" onClick={()=>void work(()=>externalAction("external_pvz_label_start"))}>Запросить транспортную этикетку</button>}
     {row.summary.externalPvz.cargo.labelOperationId&&!row.summary.externalPvz.cargo.labelUrl&&!row.summary.externalPvz.cargo.fileGuid&&<button style={btn} disabled={busy} type="button" onClick={()=>void work(()=>externalAction("external_pvz_label_get"))}>Проверить готовность PDF</button>}
     {row.summary.externalPvz.cargo.labelStatus&&<small>Этикетка: {row.summary.externalPvz.cargo.labelStatus}</small>}
     {row.summary.externalPvz.cargo.labelUrl&&<a href={row.summary.externalPvz.cargo.labelUrl} target="_blank" rel="noreferrer">Оригинальная этикетка Ozon (PDF)</a>}
     {row.summary.externalPvz.cargo.fileGuid&&<div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button style={primary} disabled={busy} type="button" onClick={()=>void work(()=>printFboLabels(row))}>Печатать этикетки А4</button><button style={btn} disabled={busy} type="button" onClick={()=>void work(downloadLabel)}>Скачать этикетку А4 (А5 сверху)</button></div>}
     {row.summary.externalPvz.cargo.ids.length!==1&&<small>Нужна сверка количества коробок. ERP не создаёт и не удаляет грузоместа автоматически.</small>}
    </>}
   </div>}
   {onOpen&&["warehouse","pvz_crossdock"].includes(row.route)&&row.boxes.length>0&&row.status==="draft"&&!row.summary.externalPvz&&<button style={primary} disabled={busy||!!(row.summary.ozonAttemptAt&&!row.summary.ozonDraftId)} type="button" onClick={()=>onOpen(row)}>{row.summary.ozonDraftId?"Открыть связанную поставку":"Оформить поставку Ozon"}</button>}

   {(row.summary.ozonDraftId||row.summary.direct||row.summary.externalPvz)&&["draft","already_introduced"].includes(row.status)&&<button style={btn} disabled={busy} type="button" onClick={()=>void work(check)}>Сверить состав и статусы ЧЗ</button>}
   {row.route==="warehouse"&&row.summary.ozonDraftId&&<div style={{display:"flex",flexWrap:"wrap",gap:8}}><button type="button" style={primary} disabled={busy} onClick={()=>void work(()=>printFboLabels(row))}>Печатать этикетки А4</button><button type="button" style={btn} disabled={busy} onClick={()=>void work(downloadWizardLabels)}>Скачать все этикетки А4 (две А5 на листе)</button></div>}
   {row.summary.toIntroduce!==null&&<div>К вводу: <b>{row.status==="confirmed"||row.status==="already_introduced"?0:row.summary.toIntroduce}</b> · уже в обороте: {row.status==="confirmed"||row.status==="already_introduced"?row.summary.total:row.summary.alreadyIntroduced}</div>}
   {row.summary.toIntroduce!==null&&<details><summary>Разрешительные документы</summary>{[...new Set(row.summary.packs.flatMap(p=>p.documents.map(d=>d.certificate_number+" от "+d.certificate_date)))].map(d=><div key={d}>{d}</div>)}</details>}
   {row.status==="draft"&&Number(row.summary.toIntroduce)>0&&<>
    <label style={{display:"flex",gap:8,alignItems:"start"}}><input type="checkbox" checked={physical} onChange={e=>setPhysical(e.target.checked)} disabled={busy}/>Подтверждаю: именно эти изделия промаркированы, упакованы и входят в выбранную поставку.</label>
    {certs.length>1&&<select style={btn} value={thumb} onChange={e=>setThumb(e.target.value)}><option value="">Выберите сертификат</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName.split(",")[0]} до {new Date(c.validTo).toLocaleDateString("ru-RU")}</option>)}</select>}
    <button style={primary} disabled={busy||!physical||(certs.length>1&&!thumb)} type="button" onClick={()=>void work(sign)}>Подписать и ввести в оборот {row.summary.toIntroduce} шт.</button>
   </>}
   {row.external_id&&<><div>Документ ЧЗ: {row.external_id}</div><button type="button" style={btn} disabled={busy} onClick={()=>void work(refresh)}>Проверить результат обработки</button></>}
   <b style={{color:["confirmed","already_introduced"].includes(row.status)?"#15803d":"#b45309"}}>{statusNames[row.status]||row.status}{row.upstream_status?" · "+row.upstream_status:""}</b>
   {row.detail&&<small>{row.detail}</small>}
   {!["confirmed","already_introduced"].includes(row.status)&&<div style={{background:"#fff7ed",color:"#9a3412",padding:8,borderRadius:8}}>Не сдавать маркированный товар в ПВЗ до подтверждения ввода в оборот.</div>}
  </div>}
  {error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}
 </section>;
}
