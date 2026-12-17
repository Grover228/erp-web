import {useCallback,useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
type Local={index:number|null;local_quantity:number|null;total_quantity:number|null};
type Row={sku:string;cluster:string;local_data:Local;overpayment:{total:number|null};recommended_supply:number|null};
type Turn={sku:string;article:string|null;available:number|null;unknown_available:number;ads:number|null;idc:number|null;grade:string|null;idle:number|null;conflict:boolean};
type Data={state:{status:string;error_summary:string|null}|null;latest:{day:string;refreshed_at:string;payload:{period:{from:string;to:string};total:{fbo_quantity:number|null;local_data:Local;overpayment:{total:number|null}};requested_skus:number;returned_skus:number;rows:Row[]}}|null;stock:{snapshot_day:string;requested_skus:number;returned_skus:number}|null;turnover:Turn[]};
const num=(v:number|null|undefined)=>v==null?"—":new Intl.NumberFormat("ru-RU",{maximumFractionDigits:2}).format(v);
export default function OzonLocality(){
 const [data,setData]=useState<Data|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[tab,setTab]=useState<"turn"|"local"|null>(null);
 const lock=useRef(false);
 const load=useCallback(async(sync=false)=>{if(lock.current)return;lock.current=true;if(sync){setBusy(true);setError("")}try{if(sync){const r=await supabase.functions.invoke("ozon-locality",{body:{action:"sync"}});if(r.error){const d=await (r.error as {context?:Response}).context?.json().catch(()=>null);setError(String(d?.error||r.error.message))}}const r=await supabase.functions.invoke("ozon-locality",{body:{action:"status"}});if(r.error)throw Error(r.error.message);setData(r.data)}catch(e){setError(e instanceof Error?e.message:"Ошибка загрузки")}finally{lock.current=false;setBusy(false)}},[]);
 useEffect(()=>{void load()},[load]);
 const p=data?.latest?.payload;
 const articles=new Map(data?.turnover.map(t=>[t.sku,t.article])??[]);
 return <section style={{background:"#fff",border:"1px solid #e2e8f0",borderRadius:14,padding:16,display:"grid",gap:10}}>
 <strong>Локальность и оборачиваемость FBO</strong>
 <div style={{fontSize:12,color:"#64748b"}}>Локальность — последние 30 завершённых дней, отдельный ежедневный снимок. Оборачиваемость — из уже сохранённого снимка FBO, без повторного суммирования показателей по складам. Рекомендации Ozon справочные, не изменяют план производства.</div>
 <button type="button" disabled={busy} onClick={()=>void load(true)} style={{border:0,borderRadius:10,padding:12,background:"#005bff",color:"#fff",fontWeight:700}}>{busy?"Загрузка…":"Обновить локальность"}</button>
 {error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}
 {data?.state?.status==="failed"&&<div style={{color:"#b91c1c"}}>Последняя попытка: {data.state.error_summary}. Прежний снимок сохранён.</div>}
 {p?<><div>Период {p.period.from} — {p.period.to}</div><div>Локальность: {num(p.total.local_data.index)}% · Локально: {num(p.total.local_data.local_quantity)} из {num(p.total.local_data.total_quantity)}</div><div>Переплата: {num(p.total.overpayment.total)} ₽ · SKU в ответе: {p.returned_skus} из {p.requested_skus}</div></>:<div>Первый снимок локальности ещё не получен.</div>}
 <div>Оборачиваемость: {data?.stock?.snapshot_day??"—"} · SKU в снимке: {data?.stock?.returned_skus??"—"} из {data?.stock?.requested_skus??"—"}</div>
 <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>{([["turn","Оборачиваемость по SKU"],["local","Локальность по SKU и кластерам"]] as const).map(([v,label])=><button key={v} type="button" onClick={()=>setTab(t=>t===v?null:v)} style={{border:0,borderRadius:8,padding:9,background:"#f1f5f9"}}>{label}</button>)}</div>
 {tab==="turn"&&<div style={{overflowX:"auto"}}><table style={{minWidth:560,width:"100%",fontSize:12}}><thead><tr>{["Артикул","Доступно","Продаж/день","Дней запаса","Статус Ozon","Дней без продаж"].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{data?.turnover.map(t=><tr key={t.sku}>{[t.article||t.sku,num(t.available)+(t.unknown_available?" + неизвестно":""),num(t.ads),num(t.idc),t.conflict?"Расхождение метрик":t.grade??"—",num(t.idle)].map((v,i)=><td key={i}>{v}</td>)}</tr>)}</tbody></table></div>}
 {tab==="local"&&<div style={{overflowX:"auto"}}><table style={{minWidth:580,width:"100%",fontSize:12}}><thead><tr>{["Артикул/SKU","ID кластера","Локальность %","Всего","Переплата ₽","Рекомендация Ozon, шт."].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{p?.rows.map(r=><tr key={r.sku+":"+r.cluster}>{[articles.get(r.sku)||r.sku,r.cluster,num(r.local_data.index),num(r.local_data.total_quantity),num(r.overpayment.total),num(r.recommended_supply)].map((v,i)=><td key={i}>{v}</td>)}</tr>)}</tbody></table></div>}
 </section>;
}
