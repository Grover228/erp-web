import {useRef,useState,useEffect,useId} from 'react';
import {Html5Qrcode,Html5QrcodeSupportedFormats} from 'html5-qrcode';
import {supabase} from '../supabase';
type PilotStock={enabled:boolean;generalEnabled?:boolean;status:string;article:string;target:number;available?:number;marking?:string;lastAgreedFree?:number;batchNumber?:string;transferNumber?:string};
async function pilotStock(action:string,fields:Record<string,unknown>={}):Promise<PilotStock>{
 const r=await supabase.functions.invoke("ozon-fbs-marking-readonly",{body:{action:"pilot_stock_"+action,...fields}});
 if(r.error){const c=(r.error as {context?:Response}).context;const info=c&&typeof c.json==="function"?await c.json().catch(()=>null):null;throw Error(String(info?.error||r.error.message||"Пилот недоступен."))}
 if(!r.data||r.data.article!=="bini-black-54"||r.data.error)throw Error("Состояние пилота не подтверждено.");
 return r.data;
}
function PilotCamera({onCode,onError}:{onCode:(s:string)=>void;onError:(s:string)=>void}){
 const id="fbs-hat-pilot-"+useId().replace(/[^a-zA-Z0-9_-]/g,""),cb=useRef(onCode),err=useRef(onError);cb.current=onCode;err.current=onError;
 useEffect(()=>{let cancelled=false,found=false;const scanner=new Html5Qrcode(id,{formatsToSupport:[Html5QrcodeSupportedFormats.DATA_MATRIX],verbose:false});const start=scanner.start({facingMode:"environment"},{fps:8,qrbox:{width:220,height:220}},value=>{if(!cancelled&&!found){found=true;cb.current(value)}},()=>{}).catch(()=>{if(!cancelled)err.current("Камера не открылась.")});return()=>{cancelled=true;void start.then(async()=>{try{if(scanner.isScanning)await scanner.stop()}catch{}try{scanner.clear()}catch{}})}},[id]);
 return <div id={id} style={{width:"100%",maxWidth:350,margin:"0 auto"}}/>;
}
type GtinReport={sourceSha256:string;observedAt:string;validUntil:string;rows:number;eligible:number};
type ManifestStatus={gtinReport?:GtinReport|null;enabled:boolean;truncated:boolean;scopes:{article:string;enabled:boolean}[];manifests:{quantity:number;state:string;reason?:string;article:string;batch:string;transfer:string;nextCheck?:string}[]};
const reviewReasons:Record<string,string>={explicit_exclusion:"Исключён из продажи",mapping_unconfirmed:"Уточнить ERP/SKU/GTIN",chz_mapping_unconfirmed:"Уточнить карточку ЧЗ",legacy_or_paused_catalog:"Прежний обмен требует проверки",primary_free_unconfirmed:"Уточнить свободный остаток",ozon_card_gtin_or_settings_unconfirmed:"Уточнить карточку/GTIN/настройки Ozon",warehouse_baseline_unconfirmed:"Сверить остаток Ozon",gis_pack_unconfirmed:"Проверить ЧЗ",source_not_confirmed:"Источник не подтвердил проверку",manifest_enrollment_unconfirmed:"Обмен ещё не подтверждён"};
export default function HatPilotPublication(){
 const [manifestStatus,setManifestStatus]=useState<ManifestStatus|null>(null),[manifestError,setManifestError]=useState("");
 const [reportFile,setReportFile]=useState<File|null>(null),[reportConfirmed,setReportConfirmed]=useState(false),[reportBusy,setReportBusy]=useState(false),[reportNotice,setReportNotice]=useState("");
 async function importReport(){if(!reportFile||!reportConfirmed||reportBusy)return;setReportBusy(true);setManifestError("");setReportNotice("");try{if(reportFile.size>300000)throw Error("Отчёт превышает 300 КБ.");const bytes=new Uint8Array(await reportFile.arrayBuffer());let raw="";for(const byte of bytes)raw+=String.fromCharCode(byte);const r=await supabase.functions.invoke("ozon-fbs-marking-readonly",{body:{action:"pilot_stock_import_gtin_report",fileBase64:btoa(raw),officialConfirmed:true}});if(r.error){const c=(r.error as {context?:Response}).context,body=c&&typeof c.json==="function"?await c.json().catch(()=>null):null;throw Error(String(body?.error||"Отчёт не подтверждён."))}if(r.data?.reportImported!==true)throw Error("Отчёт не подтверждён.");setReportNotice(`Отчёт сохранён: ${r.data.rows} строк, ${r.data.eligible} маркированных карточек прошли проверку.`);setReportFile(null);setReportConfirmed(false);await readManifests();}catch(e){setManifestError(e instanceof Error?e.message:"Не удалось загрузить отчёт.")}finally{setReportBusy(false)}}
 async function readManifests(){setManifestError("");const {data,error}=await supabase.functions.invoke("ozon-fbs-marking-readonly",{body:{action:"pilot_stock_manifest_status"}});if(error||data?.readOnly!==true||!Array.isArray(data.manifests)||!Array.isArray(data.scopes)){setManifestError("Не удалось проверить маркированные пачки.");return}setManifestStatus(data);}

 const [state,setState]=useState<PilotStock|null>(null),[code,setCode]=useState(""),[physical,setPhysical]=useState(false),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[camera,setCamera]=useState(false);
 const lock=useRef(false);
 const [cohortPhysical,setCohortPhysical]=useState(false),[cohortConfirmed,setCohortConfirmed]=useState(false);
 function reset(){setConfirmed(false);if(state?.status==="eligible")setState({...state,status:"not_started",target:0})}
 async function run(action:string){
  if(lock.current)return;lock.current=true;setBusy(true);setError("");
  try{const fields=action==="status"?{}:action.startsWith("cohort_")?{batchNumber:"PK-739288",transferNumber:"ПРМ-000009",physicalConfirmed:cohortPhysical,...(action==="cohort_enroll"?{confirmed:cohortConfirmed}:{})}:{code,physicalConfirmed:physical,...(action==="publish"?{confirmed}:{})};const result=await pilotStock(action,fields);setState(result);if(result.status==="listed"){setCode("");setPhysical(false);setConfirmed(false)}if(result.status==="cohort_enrolled")setCohortConfirmed(false)}
  catch(e){setError(e instanceof Error?e.message:"Публикация не подтверждена.");setConfirmed(false);setCohortConfirmed(false);if(action==="publish"||action==="cohort_enroll"){setState(null);try{setState(await pilotStock("status"))}catch{}}}
  finally{lock.current=false;setBusy(false)}
 }
 return <><details className="border-t pt-3 space-y-2"><summary className="font-semibold cursor-pointer">Маркированная продукция · автоматический обмен FBS</summary><p className="text-xs">После сканирования QR готовой пачки при перемещении на Основной склад ERP проверяет её и карточку Ozon. КИЗ вводятся перед отгрузкой заказа.</p><button type="button" className="rounded border px-3 py-2" onClick={()=>void readManifests()}>Проверить пачки</button><details className="border rounded p-2"><summary className="font-semibold cursor-pointer">Официальный отчёт GTIN Ozon</summary><p className="text-xs">Ozon Seller → FBS → Маркировка и прослеживаемость → Действия → Скачать отчёт. Снимите все фильтры. Один свежий отчёт по всем товарам служит подтверждением GTIN, если карточка Seller API не возвращает его.</p>{manifestStatus?.gtinReport&&<p className="text-sm">Последний отчёт: {manifestStatus.gtinReport.rows} строк · {manifestStatus.gtinReport.eligible} прошли проверку · действителен до {new Date(manifestStatus.gtinReport.validUntil).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"})} МСК.</p>}<input type="file" accept=".xlsx" aria-label="Официальный отчёт GTIN XLSX" disabled={reportBusy} onChange={e=>{setReportFile(e.target.files?.[0]??null);setReportConfirmed(false)}}/><label className="flex gap-2 text-sm"><input type="checkbox" checked={reportConfirmed} disabled={!reportFile||reportBusy} onChange={e=>setReportConfirmed(e.target.checked)}/> Это только что скачанный официальный отчёт Ozon без фильтров.</label><button type="button" className="rounded border px-3 py-2" disabled={!reportFile||!reportConfirmed||reportBusy} onClick={()=>void importReport()}>{reportBusy?"Проверяю отчёт…":"Сохранить отчёт GTIN"}</button>{reportNotice&&<p role="status">{reportNotice}</p>}</details>{manifestError&&<p role="alert">{manifestError}</p>}{manifestStatus&&<><b>{manifestStatus.enabled?"Автоматическая проверка включена":"Автоматическая проверка выключена"} · карточек {manifestStatus.scopes.filter(s=>s.enabled).length}</b>{manifestStatus.manifests.length===0&&<p>Подтверждённых перемещений пачек ещё нет.</p>}{manifestStatus.manifests.map((m,i)=><div key={m.batch??i} className="border rounded p-2"><b>{m.article} · {m.quantity} шт.</b><p className="text-xs">{m.batch} · {m.transfer} · {m.state==="verified"?"Обмен подтверждён":m.state==="pending"?"Ожидает проверки":reviewReasons[m.reason??""]??"Требуется сверка"}</p></div>)}{manifestStatus.truncated&&<small>Показаны последние 100 пачек.</small>}</>}</details><details className="border-t pt-3 space-y-2"><summary className="font-semibold cursor-pointer">Автоматический обмен FBS · чёрная шапка 54 · партия 21 шт.</summary>
  <p className="text-xs">Основной склад (свободный остаток) является источником количества для FBS. КИЗ перед продажей не вводим; конкретную шапку сканируем только по поступившему заказу.</p>
  <button type="button" className="rounded border px-3 py-2" disabled={busy} onClick={()=>void run("status")}>Проверить состояние пилота</button>
  {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  {state&&!state.enabled&&<p className="text-sm">Разовая публикация пока не включена.</p>}
  {state?.enabled&&["not_started","cohort_eligible"].includes(state.status)&&<>
   <p className="text-sm">Подтверждённая владельцем последняя субботняя пачка PK-739288 · перемещение ПРМ-000009 · 21 шт.</p>
   <label className="flex gap-2 text-sm"><input type="checkbox" checked={cohortPhysical} disabled={busy} onChange={e=>{setCohortPhysical(e.target.checked);setCohortConfirmed(false);if(state.status==="cohort_eligible")setState({...state,status:"not_started",target:0})}}/> Подтверждаю, что эта пачка из 21 готовой шапки находится на основном складе.</label>
   <button type="button" className="rounded border px-3 py-2" disabled={busy||!cohortPhysical} onClick={()=>void run("cohort_check")}>Проверить 21 КИЗ без ввода в оборот</button>
   {state.status==="cohort_eligible"&&<>
    {state.generalEnabled!==true&&<p className="text-sm">Автоматическая проверка пока выключена.</p>}
    <p className="text-sm">Подтверждены все 21 КИЗ в статусе «Нанесён». Готово подключение автоматического обмена на свободный остаток этой партии.</p>
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={cohortConfirmed} disabled={busy||!cohortPhysical} onChange={e=>setCohortConfirmed(e.target.checked)}/> Подтверждаю включение автоматического обмена 21 шт. с Ozon FBS.</label>
    <button type="button" className="rounded bg-blue-600 px-3 py-2 text-white" disabled={busy||!cohortConfirmed||!cohortPhysical||state.generalEnabled!==true} onClick={()=>void run("cohort_enroll")}>Включить автоматический обмен FBS</button>
   </>}
  </>}
  {state?.enabled&&["not_started","eligible"].includes(state.status)&&<>
   <button type="button" className="rounded border px-3 py-2" disabled={busy} onClick={()=>setCamera(v=>!v)}>{camera?"Закрыть камеру":"Сканировать Data Matrix"}</button>
   {camera&&<PilotCamera onCode={v=>{setCamera(false);setCode(v);setPhysical(false);reset()}} onError={e=>{setCamera(false);setError(e)}}/>}
   <input className="block w-full border rounded p-2" type="password" autoComplete="off" spellCheck={false} aria-label="Data Matrix выделенной шапки" placeholder="Полный Data Matrix" value={code} disabled={busy} onChange={e=>{setCode(e.target.value);setPhysical(false);reset()}}/>
   <label className="flex gap-2 text-sm"><input type="checkbox" checked={physical} disabled={busy||!code} onChange={e=>{setPhysical(e.target.checked);reset()}}/> Эта маркированная шапка готова и физически выделена для пробной продажи FBS, не для FBO.</label>
   <button type="button" className="rounded border px-3 py-2" disabled={busy||!code||!physical} onClick={()=>void run("check")}>Проверить одну шапку без ввода в оборот</button>
   {state.status==="eligible"&&<>
    <p className="text-sm">Готовность подтверждена. ERP: {state.available} шт.; выставляем только 1. КИЗ нанесён.</p>
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy||!physical} onChange={e=>setConfirmed(e.target.checked)}/> Подтверждаю разовую публикацию одной единицы.</label>
    <button type="button" className="rounded bg-blue-600 px-3 py-2 text-white" disabled={busy||!confirmed||!physical||!code} onClick={()=>void run("publish")}>Выставить 1 шт. FBS</button>
   </>}
  </>}
  {state?.status==="cohort_enrolled"&&<p className="font-semibold">Автообмен подключён для подтверждённой партии 21 шт. Последний согласованный остаток Ozon: {state.lastAgreedFree??"—"} шт. КИЗ до заказа не вводятся.</p>}
  {state?.status==="cohort_paused"&&<p>Обмен партии приостановлен. Проверьте текущие заказы и остатки.</p>}
  {state?.status==="listed"&&<p className="font-semibold">Ozon подтвердил публикацию 1 шт. КИЗ не вводился. Автоматического пополнения не будет.</p>}
  {["publishing","uncertain"].includes(state?.status??"")&&<p>Нужна сверка публикации или поступившего заказа. Повторная отправка недоступна.</p>}
 </details></>
}

