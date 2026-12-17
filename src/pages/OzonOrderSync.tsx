import {useCallback,useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
type State={scheme:string;status:string;refreshed_at:string|null;order_count:number;error_summary:string|null};
type Order={scheme:string;posting_number:string;status:string;order_at:string|null;products:{sku:string;offer_id:string;name:string;quantity:number}[]};
const labels:Record<string,string>={awaiting_packaging:"Ожидает сборки",awaiting_deliver:"Ожидает отгрузки",delivering:"Доставляется",delivered:"Доставлен",cancelled:"Отменён"};
export default function OzonOrderSync(){
 const [states,setStates]=useState<State[]>([]),[recent,setRecent]=useState<Order[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(""),[accepted,setAccepted]=useState(0),[filter,setFilter]=useState("FBS"),[details,setDetails]=useState(false);
 const lock=useRef(false);
 const load=useCallback(async(sync=false)=>{
  if(lock.current)return;lock.current=true;if(sync){setBusy(true);setError("");}
  try{
   if(sync){const r=await supabase.functions.invoke("ozon-order-sync",{body:{action:"sync"}});if(r.error)throw Error(r.error.message);if(r.data?.results?.some((x:{status:string})=>x.status==="failed"))setError("Часть заказов не обновилась. Проверьте статусы ниже.");}
   const {data,error}=await supabase.functions.invoke("ozon-order-sync",{body:{action:"status"}});
   if(error||!Array.isArray(data?.states))throw Error("Не удалось получить статус заказов.");
   setStates(data.states);setRecent(data.recent??[]);setAccepted(data.pushAccepted??0);
  }catch(e){setError(e instanceof Error?e.message:"Ошибка синхронизации");}
  finally{lock.current=false;setBusy(false);}
 },[]);
 useEffect(()=>{void load();const t=setInterval(()=>void load(),60000);return()=>clearInterval(t)},[load]);
 const fmt=(v:string|null)=>v?new Date(v).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"} )+" МСК":"Ещё не обновлено";
 return <section style={{border:"1px solid #e2e8f0",background:"#fff",borderRadius:14,padding:14,display:"grid",gap:10}}>
 <strong>Синхронизация заказов Ozon</strong><div style={{fontSize:12,color:"#64748b"}}>Заказы и статусы за последние 30 дней. Первый сбор — без уведомлений о старых заказах. Новые FBS проверяются каждые 10 минут. Показано число отправлений, включая отменённые.</div>
 {["FBS","FBO"].map(s=>{const x=states.find(v=>v.scheme===s);return <div key={s}><b>{s}: {x?.order_count??"—"}</b><div style={{fontSize:12}}>{fmt(x?.refreshed_at??null)} {x?.status==="failed"?" · Ошибка "+x.error_summary:x?.status==="running"?" · Обновляется":""}</div></div>})}
 <div style={{fontSize:12}}>Push приняты сервисом доставки (по устройствам): {accepted}</div>
 <button type="button" disabled={busy} onClick={()=>void load(true)} style={{border:0,borderRadius:10,padding:12,background:"#005bff",color:"#fff",fontWeight:700}}>{busy?"Обновление…":"Синхронизировать заказы"}</button>
 {error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}
 <button type="button" onClick={()=>setDetails(v=>!v)} style={{padding:10,border:0,borderRadius:10,background:"#f1f5f9"}}>{details?"Скрыть":"Последние заказы из кэша"}</button>
 {details&&<><select value={filter} onChange={e=>setFilter(e.target.value)} style={{padding:8}}><option>FBS</option><option>FBO</option></select>{recent.filter(x=>x.scheme===filter).map(x=><div key={x.scheme+x.posting_number} style={{borderTop:"1px solid #e2e8f0",paddingTop:8,fontSize:13}}><b>{x.posting_number}</b> · {labels[x.status]||x.status}<div>{fmt(x.order_at)}</div>{x.products.map((p,i)=><div key={i}>{p.offer_id||p.name||p.sku} × {p.quantity}</div>)}</div>)}</>}
 </section>;
}
