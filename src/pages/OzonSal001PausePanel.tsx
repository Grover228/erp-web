import {useRef,useState} from "react";
export const SAL001_CAMPAIGN="56388338";
const terminal=new Set(["CAMPAIGN_STATE_INACTIVE","CAMPAIGN_STATE_FINISHED","CAMPAIGN_STATE_ARCHIVED"]);
type Result={campaignId?:string;sku?:string;state?:string;readback?:boolean;canPause?:boolean;readOnly?:boolean;mutationAttempted?:boolean;error?:string};
type Props={invoke:(body:Record<string,string>)=>Promise<Result>;onVerified:(state:string)=>void};
export default function OzonSal001PausePanel({invoke,onVerified}:Props){
 const [busy,setBusy]=useState(false),[preview,setPreview]=useState(false),[message,setMessage]=useState(""),lock=useRef(false);
 async function run(confirm:boolean){
  if(lock.current||confirm&&!preview)return;
  lock.current=true;setBusy(true);setPreview(false);setMessage(confirm?"Проверяем результат остановки…":"Проверяем точную кампанию Ozon…");
  try{
   const r=await invoke({action:confirm?"sal001_pause_confirm":"sal001_pause_preview",campaignId:SAL001_CAMPAIGN,...(confirm?{confirm:"PAUSE_56388338_2000"}:{})});
   if(r?.campaignId===SAL001_CAMPAIGN&&r.readback===true&&typeof r.state==="string"&&terminal.has(r.state)){
    onVerified(r.state);setMessage(r.state==="CAMPAIGN_STATE_INACTIVE"?"Ozon подтвердил: кампания неактивна.":"Ozon подтвердил: кампания больше не активна.");return;
   }
   if(!confirm&&r?.campaignId===SAL001_CAMPAIGN&&r.sku==="6693390039"&&r.readOnly===true&&r.canPause===true&&["CAMPAIGN_STATE_RUNNING","CAMPAIGN_STATE_STOPPED"].includes(r.state??"")){
    setPreview(true);setMessage(r.state==="CAMPAIGN_STATE_STOPPED"?"Недельный бюджет исчерпан. Для окончательной паузы подтвердите отключение.":"Кампания активна. Подтвердите отключение только SAL-001.");return;
   }
   setMessage(confirm?"Результат не подтверждён. Сначала снова проверьте состояние кампании.":"Не удалось подтвердить состояние кампании. Никаких изменений не выполнено.");
  }catch{setMessage(confirm?"Результат не подтверждён. Сначала снова проверьте состояние кампании.":"Не удалось подтвердить состояние кампании.");}
  finally{lock.current=false;setBusy(false);}
 }
 return <section aria-label="Управление тестовой кампанией SAL-001" style={{display:"grid",gap:8,margin:"12px 0",padding:12,border:"1px solid #cbd5e1",borderRadius:10}}>
  <strong>SAL-001 · кампания 56388338</strong>
  <small>Остановка только этой кампании. Суммы бюджета, ставки, цены, остатки и другие кампании не меняются.</small>
  <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
   <button type="button" disabled={busy} onClick={()=>void run(false)} style={{minHeight:44}}>Проверить состояние кампании</button>
   {preview&&<button type="button" disabled={busy} onClick={()=>void run(true)} style={{minHeight:44,color:"#991b1b"}}>Подтверждаю отключение SAL-001</button>}
  </div>
  {message&&<div role="status">{message}</div>}
 </section>
}
