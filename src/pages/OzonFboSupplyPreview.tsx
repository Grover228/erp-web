import {useEffect,useMemo,useRef,useState} from "react";
import {supabase} from "../supabase";
import {verifiedBatch} from "./ozonFboPacking.mjs";
import type {Packing,Pack} from "./ozonFboPacking.mjs";
import {planSupply,compareSupply} from "./ozonFboSupplyPreview.mjs";
const btn={border:"1px solid #cbd5e1",background:"#fff",color:"#0f172a",borderRadius:10,padding:10,fontWeight:750,cursor:"pointer"} as const;
const fmt=(v:number|null)=>v===null?"—":String(v);
type Snapshot={local:any;remote:any;verified:Pack[];drafts:any[];signature:string};
export default function OzonFboSupplyPreview({draft}:{draft:Packing}){
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[selected,setSelected]=useState(""),[now,setNow]=useState(Date.now);
 const active=useRef(true),lock=useRef(false),signature=JSON.stringify(draft);
 useEffect(()=>{active.current=true;const t=setInterval(()=>setNow(Date.now()),30000);return()=>{active.current=false;clearInterval(t)}},[]);
 async function load(){
  if(lock.current)return;lock.current=true;setBusy(true);setSnapshot(null);setSelected("");setError("");
  try{
   const packs=draft.boxes.flatMap(b=>b.packs);
   if(!packs.length||draft.current.length)throw Error("Закройте все коробки");
   const [l,r,d]=await Promise.all([supabase.functions.invoke("ozon-order-sync",{body:{action:"stock_preview"}}),supabase.functions.invoke("ozon-stocks",{body:{saveSnapshot:false}}),supabase.from("ozon_fbo_drafts").select("draft_id,status,kanban_stage,archived,workflow_data",{count:"exact"}).eq("archived",false).eq("status","SUCCESS").neq("kanban_stage","CANCELLED")]);
   if(l.error||l.data?.complete!==true||r.error||r.data?.error||!Array.isArray(r.data?.stocks))throw Error("Не удалось получить полный снимок ERP и Ozon");
   if(d.error||d.count==null||d.count!==(d.data||[]).length)throw Error("Не удалось проверить сохранённые поставки");
   const verified:Pack[]=[];
   // Bound each query, and verify counts. No database writes.
   for(let start=0;start<packs.length;start+=50){
    const ids=packs.slice(start,start+50).map(p=>p.id);
    const b=await supabase.from("production_batches").select("id,batch_number,production_order_id,status,current_operation_order,quantity,completed_quantity",{count:"exact"}).in("id",ids);
    if(b.error||b.count!==ids.length||b.data?.length!==ids.length)throw Error("Не найдены все пачки");
    const orderIds=[...new Set(b.data.map(x=>x.production_order_id))];
    const [o,ops]=await Promise.all([supabase.from("production_orders").select("id,product:products(name,article)",{count:"exact"}).in("id",orderIds),supabase.from("production_order_operations").select("production_order_id,sort_order",{count:"exact"}).in("production_order_id",orderIds)]);
    if(o.error||o.count!==orderIds.length||o.data?.length!==orderIds.length||ops.error||ops.count==null||ops.count!==ops.data?.length)throw Error("Не удалось повторно проверить операции производства");
    for(const batch of b.data){
     const order=o.data.find(x=>x.id===batch.production_order_id);
     if(!order)throw Error("Не найден производственный заказ");
     verified.push(verifiedBatch(batch,{...order,product:Array.isArray(order.product)?order.product[0]:order.product},(ops.data||[]).filter(x=>x.production_order_id===batch.production_order_id)));
    }
   }
   if(active.current){setNow(Date.now());setSnapshot({local:l.data,remote:r.data,verified,drafts:d.data||[],signature});}
  }catch(e){if(active.current)setError(e instanceof Error?e.message:"Ошибка проверки");}finally{lock.current=false;if(active.current)setBusy(false);}
 }
 const plan=useMemo(()=>snapshot?.signature===signature?planSupply(draft,snapshot.local,snapshot.remote,snapshot.verified,now):null,[snapshot,signature,draft,now]);
 const comparison=plan&&selected?compareSupply(plan,snapshot?.drafts.find(x=>String(x.draft_id)===selected)):null;
 return <section style={{display:"grid",gap:10,border:"1px solid #cbd5e1",borderRadius:12,padding:12}}>
 <b>Поставка и складское перемещение — тест</b><small>Повторно проверим пачки, сопоставим FBO SKU, посчитаем состав поставки и доступный остаток основного склада. Ничего не отправляем и не списываем.</small>
 <button type="button" style={btn} disabled={busy} onClick={()=>void load()}>{busy?"Проверяю…":"Проверить состав и наличие"}</button>
 {error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}
 {plan&&<><div style={{fontWeight:750,color:plan.matches?"#166534":"#92400e"}}>{plan.matches?"Предварительные проверки состава и остатка пройдены":"Есть вопросы к составу или остаткам"} · {plan.boxes.length} коробок · {plan.quantity} шт.</div>
 {plan.issues.map(s=><div key={s} style={{color:"#92400e"}}>{s}</div>)}
 {plan.rows.map(r=><div key={r.article} style={{borderTop:"1px solid #e2e8f0",paddingTop:8}}><b>{r.article} · {r.quantity} шт.</b><div>SKU FBO: {r.sku||"—"}</div><div>Основной: {fmt(r.available)} → {fmt(r.after)} (если отгрузить)</div>{r.errors.map(s=><small key={s} style={{display:"block",color:"#b45309"}}>{s}</small>)}</div>)}
 {plan.boxes.map(b=><div key={b.number}><b>Коробка {b.number}</b> · {b.quantity} шт.<div>{b.items.map(i=>(i.offerId||i.article)+" × "+i.quantity+" (SKU "+(i.sku||"—")+")").join(" · ")}</div></div>)}
 <label>Сравнить с существующей активной поставкой<select value={selected} onChange={e=>setSelected(e.target.value)} style={{...btn,width:"100%"}}><option value="">Не выбрана</option>{snapshot?.drafts.map(d=><option key={d.draft_id} value={String(d.draft_id)}>№{d.draft_id} · {d.kanban_stage}</option>)}</select></label>
 {!snapshot?.drafts.length&&<small>Активных подтверждённых черновиков нет.</small>}{comparison&&<div style={{color:comparison.match?"#166534":"#92400e"}}>{comparison.reason}</div>}
 <div style={{background:"#fffbeb",color:"#92400e",padding:10,borderRadius:8}}><b>Складская схема (план, не операция)</b><div>Упаковка: товар остаётся на основном складе, будущий резерв.</div><div>Подтверждённая сдача: уменьшение основного остатка, товар в пути.</div><div>Фактическая приёмка: только принятые единицы поступают на FBO; расхождения отдельно.</div>{plan.blockers.map(s=><small key={s} style={{display:"block",marginTop:5}}>• {s}</small>)}</div>
 <small>Проверка количества не доказывает, что конкретные пачки ещё физически на складе. Нужен серверный журнал и сверка старого учёта перед реальным проведением.</small></>}
 </section>;
}
