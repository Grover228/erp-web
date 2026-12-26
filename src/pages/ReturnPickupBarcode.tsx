import {useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
const LIFETIME=90000;
function imageBlob(data:unknown):Blob {
 const d=data as {readOnly?:boolean;available?:boolean;mime?:string;pngBase64?:string;width?:number;height?:number;observedAt?:string};
 if(d?.readOnly!==true||d.available!==true||d.mime!=="image/png"||typeof d.pngBase64!=="string"||d.pngBase64.length>1400000||!Number.isSafeInteger(d.width)||!Number.isSafeInteger(d.height))throw Error("invalid_image");
 const stamp=Date.parse(d.observedAt||"");if(!Number.isFinite(stamp)||Math.abs(Date.now()-stamp)>60000)throw Error("expired_image");
 const b=Uint8Array.from(atob(d.pngBase64),c=>c.charCodeAt(0));
 if(b.length<45||b.length>1048576||![137,80,78,71,13,10,26,10].every((n,i)=>b[i]===n))throw Error("invalid_image");
 return new Blob([b],{type:"image/png"});
}
export default function ReturnPickupBarcode({ready}:{ready:boolean}){
 const [allowed,setAllowed]=useState(false),[url,setUrl]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const seq=useRef(0),current=useRef(""),timer=useRef<number|null>(null),inflight=useRef(false);
 function clear(update=true){seq.current++;inflight.current=false;if(timer.current!==null)window.clearTimeout(timer.current);timer.current=null;if(current.current)URL.revokeObjectURL(current.current);current.current="";if(update){setUrl("");setBusy(false)}}
 useEffect(()=>{
  let active=true;setAllowed(false);setError("");clear();
  if(!ready)return;
  void supabase.functions.invoke("ozon-return-pickup-code",{body:{action:"capability"}}).then(({data,error})=>{if(active&&!error&&data?.readOnly===true&&data.available===true)setAllowed(true)}).catch(()=>{});
  const hide=()=>{if(document.visibilityState!=="visible"){clear();setError("")}};
  const pageHide=()=>{clear();setError("")};
  document.addEventListener("visibilitychange",hide);window.addEventListener("pagehide",pageHide);
  return ()=>{active=false;clear(false);document.removeEventListener("visibilitychange",hide);window.removeEventListener("pagehide",pageHide)};
 },[ready]);
 async function show(){
  if(!ready||!allowed||inflight.current)return;
  clear();inflight.current=true;const request=++seq.current;setBusy(true);setError("");
  try{
   const {data,error}=await supabase.functions.invoke("ozon-return-pickup-code",{body:{action:"show"}});
   if(request!==seq.current||document.visibilityState!=="visible")return;
   if(!error&&data?.available===false){setError(data.reason==="ozon_pickup_not_enabled"?"Ozon пока не разрешил получение по штрихкоду.":"Готовые возвраты больше не подтверждены.");return}
   if(error)throw Error("request_failed");
   const next=URL.createObjectURL(imageBlob(data));
   if(request!==seq.current){URL.revokeObjectURL(next);return}
   current.current=next;setUrl(next);timer.current=window.setTimeout(()=>clear(),LIFETIME);
  }catch{if(request===seq.current)setError("Штрихкод не получен. Откройте Ozon Seller или повторите позже.")}
  finally{if(request===seq.current){inflight.current=false;setBusy(false)}}
 }
 if(!ready||!allowed)return null;
 return <div className="fbs-pickup-code" style={{display:"grid",gap:7,minWidth:0}}>
  {url?<><b>Общий штрихкод получения возвратов</b><img src={url} alt="Штрихкод получения возвратов Ozon" draggable={false} style={{width:"100%",maxWidth:350,objectFit:"contain",margin:"0 auto",background:"white",padding:8,borderRadius:8}} onError={()=>{clear();setError("Не удалось показать изображение.")}}/><small>Покажите сотруднику ПВЗ. Код скрывается автоматически.</small><button type="button" className="fbs-pickup-open" onClick={()=>clear()}>Скрыть штрихкод</button></>:<button type="button" className="fbs-pickup-open" disabled={busy} onClick={()=>void show()}>{busy?"Получаю штрихкод…":"Показать штрихкод получения"}</button>}
  {error&&<small role="alert">{error}</small>}
 </div>;
}
