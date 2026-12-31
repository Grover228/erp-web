import {useEffect,useMemo,useState} from "react";
import {supabase} from "../../supabase";
import {requirementsForQuantity,formatStock} from "./stockPreview.mjs";
type StockRow={item_type:string;item_id:string;item_name:string;unit:string;per_unit_stock:number;available:number;required:number;shortage:number};
type Snapshot={snapshot_at:string;sleeve:StockRow[];roll:StockRow[]|null};
export default function ProductionAvailabilityPreview({card,source,quantity,serverRows,onClearServerRows}:{card:string|null;source:"roll"|"sleeve";quantity:string|number;serverRows?:StockRow[]|null;onClearServerRows?:()=>void}){
 const [refresh,setRefresh]=useState(0),[snapshot,setSnapshot]=useState<Snapshot|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState("");
 useEffect(()=>{
  let stale=false;setSnapshot(null);setError("");
  if(!card){setLoading(false);return;}
  setLoading(true);
  void (async()=>{try{
   const {data,error}=await supabase.rpc("erp_production_preview_v2",{p_card:card});
   if(error)throw error;
   if(!stale)setSnapshot(data as Snapshot);
  }catch(e){if(!stale)setError(e instanceof Error?e.message:"Не удалось загрузить потребность");}
  finally{if(!stale)setLoading(false)}})();
  return()=>{stale=true};
 },[card,refresh]);
 const rows=useMemo(()=>serverRows||requirementsForQuantity(snapshot,source,Number(quantity)),[snapshot,source,quantity,serverRows]);
 const shortages=rows?.filter((r:StockRow)=>r.shortage>1e-9)||[];
 if(!card)return null;
 return <section style={{display:"grid",gap:8,padding:12,border:"1px solid #cbd5e1",borderRadius:12,background:"#f8fafc",minWidth:0}}>
  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,flexWrap:"wrap"}}>
   <strong>Материалы и расходники</strong>
   <button type="button" disabled={loading} onClick={()=>{onClearServerRows?.();setRefresh(n=>n+1)}} style={{minHeight:32}}>Обновить остатки</button>
  </div>
  {loading&&<span>Загружаю остатки…</span>}
  {error&&<span role="alert">{error}. Можно повторить загрузку.</span>}
  {!loading&&snapshot&&<small>Остатки на {new Date(snapshot.snapshot_at).toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"})}, за вычетом резервов. Количество пересчитывается без запросов.</small>}
  {snapshot&&source==="roll"&&snapshot.roll===null&&<span role="alert">Рулон для этой техкарты недоступен.</span>}
  {rows&&rows.length===0&&<small>Для этой техкарты нет материальных потребностей.</small>}
  {rows?.map((r:StockRow)=><div key={r.item_type+":"+r.item_id} style={{display:"grid",gap:4,padding:8,borderRadius:8,border:"1px solid "+(r.shortage>1e-9?"#fca5a5":"#cbd5e1"),background:r.shortage>1e-9?"#fef2f2":"white",minWidth:0}}>
   <strong style={{overflowWrap:"anywhere"}}>{r.item_name} · {r.unit}</strong>
   <div style={{display:"grid",gridTemplateColumns:"repeat(3,minmax(0,1fr))",gap:4,wordBreak:"break-word",fontSize:12}}>
    <div>Нужно<br/><b>{formatStock(r.required)}</b></div>
    <div>Свободно<br/><b>{formatStock(r.available)}</b></div>
    <div>Не хватает<br/><b style={{color:r.shortage>1e-9?"#b91c1c":"#166534"}}>{formatStock(r.shortage)}</b></div>
   </div>
  </div>)}
  {shortages.length>0&&<b style={{color:"#b91c1c"}}>Не хватает {shortages.length} позиций. Заказ не будет создан, если остатки не изменятся.</b>}
  <small>Окончательный резерв выполняется одной операцией при создании заказа.</small>
 </section>
}
