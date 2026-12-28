import {useRef,useState,useEffect,useId} from 'react';
import {Html5Qrcode,Html5QrcodeSupportedFormats} from 'html5-qrcode';
import {supabase} from '../supabase';
type PilotStock={enabled:boolean;status:string;article:string;target:number;available?:number;marking?:string};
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
export default function HatPilotPublication(){
 const [state,setState]=useState<PilotStock|null>(null),[code,setCode]=useState(""),[physical,setPhysical]=useState(false),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[camera,setCamera]=useState(false);
 const lock=useRef(false);
 function reset(){setConfirmed(false);if(state?.status==="eligible")setState({...state,status:"not_started",target:0})}
 async function run(action:string){
  if(lock.current)return;lock.current=true;setBusy(true);setError("");
  try{const result=await pilotStock(action,action==="status"?{}:{code,physicalConfirmed:physical,...(action==="publish"?{confirmed}: {})});setState(result);if(result.status==="listed"){setCode("");setPhysical(false);setConfirmed(false)}}
  catch(e){setError(e instanceof Error?e.message:"Публикация не подтверждена.");setConfirmed(false);if(action==="publish"){setState(null);try{setState(await pilotStock("status"))}catch{}}}
  finally{lock.current=false;setBusy(false)}
 }
 return <details className="border-t pt-3 space-y-2"><summary className="font-semibold cursor-pointer">Пилот FBS · чёрная шапка 54 · 1 шт.</summary>
  <p className="text-xs">Код ЧЗ до продажи не вводим. Проверяем наличие и выделяем одну конкретную шапку. После заказа документ появится в «На подпись».</p>
  <button type="button" className="rounded border px-3 py-2" disabled={busy} onClick={()=>void run("status")}>Проверить состояние пилота</button>
  {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  {state&&!state.enabled&&<p className="text-sm">Разовая публикация пока не включена.</p>}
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
  {state?.status==="listed"&&<p className="font-semibold">Ozon подтвердил публикацию 1 шт. КИЗ не вводился. Автоматического пополнения не будет.</p>}
  {["publishing","uncertain"].includes(state?.status??"")&&<p>Нужна сверка публикации или поступившего заказа. Повторная отправка недоступна.</p>}
 </details>
}

