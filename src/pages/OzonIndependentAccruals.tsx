import {useEffect,useState} from "react";
import {supabase} from "../supabase";
import OzonAccrualBySku from "./OzonAccrualBySku";

type Report={
 from:string;to:string;expected_days:number;loaded_days:number;missing_days:string[];latest_import:string|null;
 totals:{operation_count:number;net_cents:number;sales_net_returns_cents:number;sales_cents:number|null;returns_cents:number|null;commission_cents:number;service_cents:number;bonus_cents:number;abs_daily_residual_cents:number;differing_rows:number;unclassified_rows:number;missing_commission:number;commission_conflicts:number}|null;
 fees:{type_id:string;amount_cents:number;entry_count:number}[];
};
const money=(x:number)=>new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB"}).format(x/100);
const formatDay=(x:string)=>x.split("-").reverse().join(".");
const localDay=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const period=(month:string)=>{
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return null;
 const from=month+"-01",[y,m]=month.split("-").map(Number);
 const maxDay=new Date(Date.parse(localDay()+"T00:00:00Z")-86400000).toISOString().slice(0,10);
 const to=[new Date(Date.UTC(y,m,0)).toISOString().slice(0,10),maxDay].sort()[0];
 return from<=to?{from,to}:null;
};
export default function OzonIndependentAccruals(){
 const [month,setMonth]=useState(()=>localDay().slice(0,7));
 const [refresh,setRefresh]=useState(0);
 const [view,setView]=useState<{month:string;refresh:number;report?:Report;message?:string}|null>(null);
 useEffect(()=>{
  let active=true;
  function publish(result:{report?:Report;message?:string}){
   if(active)setView({month,refresh,...result});
  }
  async function read(){
   const days=period(month);
   if(!days){publish({message:"В этом месяце ещё нет завершённых дней."});return;}
   const {data,error}=await supabase.rpc("ozon_independent_accrual_report",{p_from:days.from,p_to:days.to});
   if(error||!data||data.source!=="ozon_accrual_api"||!Array.isArray(data.missing_days)){
     publish({message:"Не удалось прочитать начисления Ozon. Нулевые суммы не подставляются."});return;
   }
   publish({report:data as Report});
  }
  void read().catch(()=>publish({message:"Не удалось прочитать начисления Ozon."}));
  return()=>{active=false;};
 },[month,refresh]);
 const shown=view?.month===month&&view.refresh===refresh?view:null;
 const r=shown?.report,t=r?.totals;
 const warnings=t&&(t.differing_rows+t.unclassified_rows+t.missing_commission+t.commission_conflicts>0||t.returns_cents===null);
 return <section aria-label="Независимый отчёт начислений Ozon" style={{border:"1px solid #dbeafe",background:"#f8fbff",borderRadius:14,padding:14,display:"grid",gap:8}}>
  <div style={{display:"flex",flexWrap:"wrap",justifyContent:"space-between",alignItems:"center",gap:8}}><strong>Начисления по данным Ozon</strong>
  <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><input type="month" aria-label="Месяц начислений Ozon" value={month} max={localDay().slice(0,7)} onChange={e=>setMonth(e.target.value)}/>
  <button type="button" onClick={()=>setRefresh(x=>x+1)}>Обновить сводку</button></div></div>
  <div style={{fontSize:12,color:"#475569"}}>Только завершённые дни. Источник: начисления Ozon, без старого журнала. Это не банковская выплата и не чистая прибыль.</div>
  {!shown&&<div role="status">Читаю начисления Ozon…</div>}
  {shown?.message&&<div role="status">{shown.message}</div>}
  {r&&<>
   <div><b>{formatDay(r.from)} – {formatDay(r.to)}</b> · загружено {r.loaded_days} из {r.expected_days} дней</div>
   {r.latest_import&&<div style={{fontSize:12,color:"#475569"}}>Последняя загрузка: {new Date(r.latest_import).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"})} МСК</div>}
   {r.missing_days.length>0&&<details style={{color:"#92400e"}}><summary>Период неполный. Итог только по загруженным дням.</summary>{r.missing_days.map(formatDay).join(", ")}</details>}
   {!t&&<div role="status">Недостаточно данных для расчёта.</div>}
   {t&&<>
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(120px,1fr))",gap:8}}>
    {(t.sales_cents!==null&&t.returns_cents!==null?[["Продажи",t.sales_cents],["Возвраты",t.returns_cents]]:[["Продажи за вычетом возвратов",t.sales_net_returns_cents]]).concat([["Комиссия",t.commission_cents],["Логистика и прочие услуги",t.service_cents],["Отдельные бонусы",t.bonus_cents],["Итог начислений",t.net_cents]]).map(([label,value])=><div key={label}><div style={{fontSize:12,color:"#475569"}}>{label}</div><b>{money(Number(value))}</b></div>)}
    </div>
    <div style={{fontSize:12,color:"#475569"}}>Операций: {t.operation_count}{r.fees.length>0? " · услуги и корректировки не прибавляются к итогу повторно":""}.</div>
    {warnings&&<div role="status" style={{color:"#92400e"}}>Требует сверки: несопоставленные строки {t.unclassified_rows}, расхождения сумм {t.differing_rows}, пропуски комиссии {t.missing_commission}, конфликты комиссии {t.commission_conflicts}. Неразложенная сумма по дням: {money(t.abs_daily_residual_cents)}.</div>}
    <OzonAccrualBySku key={month+":"+refresh} from={r.from} to={r.to} net={t.net_cents} loadedDays={r.loaded_days}/>
    {r.fees.length>0&&<details><summary>Услуги по кодам Ozon</summary>{r.fees.map(f=><div key={f.type_id}>{f.type_id==="unclassified"?"Без кода": "Код "+f.type_id}: <b>{money(f.amount_cents)}</b> · строк {f.entry_count}</div>)}</details>}
   </>}
  </>}
 </section>;
}
