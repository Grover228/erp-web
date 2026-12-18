import {useEffect,useState} from "react";
import {supabase} from "../supabase";

type Line={
 sku:string;article:string|null;name:string|null;sales_cents:number;returns_cents:number;
 commission_cents:number;service_cents:number;bonus_cents:number;net_cents:number;
};
type Breakdown={
 source:"ozon_sku_accruals";status:"ok"|"empty"|"needs_reconciliation";
 loaded_days:number;expected_days:number;rows:Line[];net_cents:number;assigned_cents:number;
 unassigned_cents:number;without_sku_cents:number;without_sku_count:number;
 unexplained_cents:number;unexplained_count:number;
};
const currency=new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB"});
const money=(n:number)=>currency.format(n/100);
export default function OzonAccrualBySku({from,to,net,loadedDays}:{from:string;to:string;net:number;loadedDays:number}){
 const [open,setOpen]=useState(false);
 const [filter,setFilter]=useState("");
 const [result,setResult]=useState<Breakdown|null>(null);
 const [failed,setFailed]=useState(false);
 useEffect(()=>{
  if(!open)return;
  let active=true;
  void (async()=>{
   try{
    const {data,error}=await supabase.rpc("ozon_independent_accrual_by_sku",{p_from:from,p_to:to});
    if(!active)return;
    if(error||data?.source!=="ozon_sku_accruals"){setFailed(true);return;}
    setResult(data as Breakdown);
   }catch{if(active)setFailed(true);}
  })();
  return()=>{active=false;};
 },[open,from,to]);
 const r=result;
 const reconciles=r?.status==="ok"&&r.net_cents===net&&r.loaded_days===loadedDays&&
   r.assigned_cents+r.unassigned_cents===r.net_cents&&Array.isArray(r.rows);
 const query=filter.trim().toLowerCase();
 const rows=reconciles?r.rows.filter(x=>!query||[x.sku,x.article,x.name].some(s=>s?.toLowerCase().includes(query))):[];
 return <details onToggle={e=>setOpen(e.currentTarget.open)}>
  <summary style={{cursor:"pointer",fontWeight:600}}>Начисления по товарам</summary>
  {open&&<div style={{display:"grid",gap:10,paddingTop:8}}>
   <div style={{fontSize:12,color:"#475569"}}>Только суммы, которые Ozon привязал к SKU. Без себестоимости, налогов и банковских выплат.</div>
   {failed?<div role="status">Не удалось загрузить разбивку. Нажмите «Обновить сводку».</div>:!r?
    <div role="status">Загружаю разбивку по товарам…</div>:!reconciles?
    <div role="status">Разбивка не сверилась со сводкой. Обновите сводку, чтобы проверить ещё раз.</div>:<>
    <div><b>По товарам: {money(r.assigned_cents)}</b> · Без привязки к товару: <b>{money(r.unassigned_cents)}</b></div>
    {r.without_sku_count>0&&<div style={{fontSize:12}}>Операции, где Ozon не указал товар: {money(r.without_sku_cents)} · {r.without_sku_count} операций</div>}
    {r.unexplained_count>0&&<div style={{fontSize:12,color:"#92400e"}}>Детализация Ozon не объясняет часть суммы: {money(r.unexplained_cents)} · {r.unexplained_count} операций</div>}
    <label style={{display:"grid",gap:4,maxWidth:320}}>Найти товар<input type="search" value={filter} onChange={e=>setFilter(e.target.value)} placeholder="Название, артикул или SKU"/></label>
    {rows.length>0?<div style={{overflowX:"auto",maxWidth:"100%"}} tabIndex={0} aria-label="Таблица начислений по товарам">
     <table style={{width:"100%",textAlign:"right",borderCollapse:"collapse",fontVariantNumeric:"tabular-nums",fontSize:13}}>
      <thead><tr>{["Товар","Продажи","Возвраты","Комиссия","Услуги","Бонусы","Итог"].map((x,i)=><th key={x} scope="col" style={{padding:"6px 8px",whiteSpace:"nowrap",textAlign:i===0?"left":"right"}}>{x}</th>)}</tr></thead>
      <tbody>{rows.map(x=><tr key={x.sku} style={{borderTop:"1px solid #e2e8f0"}}>
       <th scope="row" style={{padding:"6px 8px",minWidth:140,textAlign:"left",fontWeight:500}}>
        {x.name||x.article||"Товар без артикула в ERP"}<div style={{color:"#475569",fontSize:12}}>{x.article&&x.name?x.article+" · ":""}SKU {x.sku}</div>
       </th>
       {[x.sales_cents,x.returns_cents,x.commission_cents,x.service_cents,x.bonus_cents,x.net_cents].map((n,i)=><td key={i} style={{padding:"6px 8px",whiteSpace:"nowrap",fontWeight:i===5?700:400}}>{money(n)}</td>)}
      </tr>)}</tbody>
     </table>
    </div>:<div role="status">{query?"Товары не найдены.":"За этот период начислений по товарам нет."}</div>}
   </>}
  </div>}
 </details>;
}
