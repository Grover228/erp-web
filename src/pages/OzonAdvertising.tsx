import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabase";
type Metric = "views"|"clicks"|"toCart"|"orders"|"sales"|"expense";
type Stats = Record<Metric,number|null>;
type Campaign = {id:string;title:string;state:string;paymentType:string;type:string;from:string;to:string;createdAt:string};
type Row = Stats & {id:string;title:string};
type SkuRow = Stats & {sku:string;campaignId:string;date:string;modelOrders:number|null;modelSales:number|null};
type Report = {campaigns:Campaign[];complete:boolean;reported:boolean;rows:Row[];warnings:{period:{dateFrom:string;dateTo:string};error:string}[];recentSku:SkuRow[]|null;from:string;to:string};
type Finance = {article:string;name:string;soldQty:number;returnQty:number;gross:number;net:number;cost:number;profit:number;missingCostQty:number};
const count=(v:number|null|undefined)=>v==null?"—":v.toLocaleString("ru-RU",{maximumFractionDigits:0});
const rub=(v:number|null|undefined)=>v==null?"—":v.toLocaleString("ru-RU",{style:"currency",currency:"RUB",maximumFractionDigits:2});
const ratio=(a:number|null,b:number|null,m=1)=>a!=null&&b!=null&&b>0?a/b*m:null;
const percent=(v:number|null)=>v==null?"—":v.toLocaleString("ru-RU",{maximumFractionDigits:1})+"%";
const states:Record<string,string>={CAMPAIGN_STATE_RUNNING:"Активна",CAMPAIGN_STATE_PLANNED:"Запланирована",CAMPAIGN_STATE_STOPPED:"Не хватает бюджета",CAMPAIGN_STATE_INACTIVE:"Остановлена",CAMPAIGN_STATE_ARCHIVED:"Архив",CAMPAIGN_STATE_FINISHED:"Завершена"};
const metricKeys:Metric[]=["views","clicks","toCart","orders","sales","expense"];
function totals(rows:Stats[]):Stats{
 return Object.fromEntries(metricKeys.map(k=>[k,rows.length&&rows.some(r=>r[k]==null)?null:rows.reduce((s,r)=>s+(r[k]??0),0)])) as Stats;
}
function today(){return new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());}
function firstDay(){return today().slice(0,7)+"-01";}
const box={border:"1px solid #e2e8f0",borderRadius:14,padding:16,background:"#fff"};
const cell={padding:10,borderBottom:"1px solid #e2e8f0",whiteSpace:"nowrap" as const};
const input={border:"1px solid #cbd5e1",borderRadius:8,padding:"10px",background:"white",minHeight:44};
const button={...input,fontWeight:700,cursor:"pointer"};
export default function OzonAdvertising({onFinance}:{onFinance:()=>void}){
 const [from,setFrom]=useState(firstDay),[to,setTo]=useState(today),[report,setReport]=useState<Report|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState("");
 const [finance,setFinance]=useState<Finance[]|null>(null),[financeError,setFinanceError]=useState(""),[financeLoading,setFinanceLoading]=useState(false);
 const seq=useRef(0);
 async function refresh(start=from,end=to){
  const n=++seq.current;
  setLoading(true);setReport(null);setError("");setFinance(null);setFinanceError("");
  try{
   const {data,error:invokeError}=await supabase.functions.invoke("ozon-advertising",{body:{action:"report",from:start,to:end}});
   if(n!==seq.current)return;
   if(invokeError||data?.error){setError(data?.error==="not_connected"?"Рекламный API не подключён.":"Не удалось получить отчёт Ozon."+(data?.httpStatus?" HTTP "+data.httpStatus:""));return;}
   if(!Array.isArray(data?.campaigns)||!Array.isArray(data?.rows)){setError("Ozon вернул неизвестный формат данных.");return;}
   setReport(data);
  }catch{if(n===seq.current)setError("Не удалось получить отчёт Ozon.");}finally{if(n===seq.current)setLoading(false);}
 }
 useEffect(()=>{void refresh();return()=>{seq.current++;};},[]);
 function preset(start:string,end:string){setFrom(start);setTo(end);void refresh(start,end);}
 async function loadFinance(){
  if(!report)return;const n=seq.current;setFinanceLoading(true);setFinanceError("");
  try{
   const {data,error}=await supabase.functions.invoke("ozon-analytics",{body:{from:report.from,to:report.to}});
   if(n!==seq.current)return;
   if(error||data?.error||!Array.isArray(data?.articles)){setFinanceError("Финансовый отчёт недоступен.");return;}
   if(!Number(data.operationCount)){setFinanceError("За период в ERP нет финансовых операций.");return;}
   setFinance(data.articles.filter((r:Finance)=>["sal-001","sal-005"].includes(r.article.toLowerCase())));
  }catch{if(n===seq.current)setFinanceError("Не удалось получить данные финансов.");}finally{setFinanceLoading(false);}
 }
 const stats=report?.reported?totals(report.rows):null;
 const cards=[["Расход",rub(stats?.expense)],["Показы",count(stats?.views)],["Клики",count(stats?.clicks)],["В корзину",count(stats?.toCart)],["Продано, шт.",count(stats?.orders)],["Продажи с рекламы",rub(stats?.sales)],["Расход на продажу",rub(stats?ratio(stats.expense,stats.orders):null)],["Доля расходов",percent(stats?ratio(stats.expense,stats.sales,100):null)]];
 const details=report?.campaigns??[];
 const rowById=new Map(report?.rows.map(r=>[r.id,r])??[]);
 const campaignRows=details.filter(c=>rowById.has(c.id)||!c.from||c.from<=report!.to&&(!c.to||c.to>=report!.from));
 return <section style={{display:"grid",gap:14,color:"#0f172a"}}>
 <div style={box}><h3 style={{margin:0,fontSize:20}}>Эффективность рекламы</h3><p style={{color:"#64748b",margin:"6px 0 14px"}}>Оплата за клик: от показов до заказов и расходов. Данные из Performance API.</p>
 <div style={{display:"flex",flexWrap:"wrap",gap:8,alignItems:"end"}}><label style={{display:"grid",gap:4}}>С<input aria-label="Начало периода" type="date" value={from} onChange={e=>setFrom(e.target.value)} style={input}/></label><label style={{display:"grid",gap:4}}>По<input aria-label="Конец периода" type="date" value={to} onChange={e=>setTo(e.target.value)} style={input}/></label><button style={button} disabled={loading||!from||!to||from>to} onClick={()=>void refresh()}>Обновить</button><button style={button} disabled={loading} onClick={()=>preset(firstDay(),today())}>Этот месяц</button><button style={button} disabled={loading} onClick={()=>preset(today().slice(0,4)+"-01-01",today())}>Весь год</button></div>
 <div role="status" style={{marginTop:10,color:error?"#b91c1c":report?.reported?"#15803d":"#64748b"}}>{loading?"Получаем отчёт Ozon…":error|| (report?report.reported?"Отчёт получен из Ozon":"Список кампаний получен, отчёт за часть периода недоступен.":"")}</div></div>
 <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(145px,1fr))",gap:10}}>{cards.map(([name,value])=><div key={name} style={box}><div style={{color:"#64748b",fontSize:13}}>{name}</div><div style={{fontSize:23,fontWeight:850,marginTop:6}}>{value}</div></div>)}</div>
 {report&&<><div style={box}><h3 style={{margin:"0 0 8px"}}>Кампании · {details.length} в кабинете</h3>
 {!report.complete&&<p style={{color:"#b45309"}}>Список кампаний получен не полностью.</p>}
 {report.warnings.map(w=><p key={w.period.dateFrom} style={{color:"#b45309",fontSize:13}}>{w.period.dateFrom} – {w.period.dateTo}: {w.error}</p>)}
 {campaignRows.length===0?<p style={{color:"#64748b"}}>За выбранный период кампаний не найдено.</p>:<div style={{overflowX:"auto"}}><table style={{borderCollapse:"collapse",width:"100%",fontSize:14}}><thead><tr>{["Кампания","Статус","Расход","Показы","Клики","Корзины","Продано, шт.","Продажи с рекламы","Расход на продажу","ДРР"].map(x=><th key={x} style={{...cell,textAlign:"left",color:"#64748b"}}>{x}</th>)}</tr></thead><tbody>{campaignRows.map(c=>{const r=report.reported?rowById.get(c.id):null;return <tr key={c.id}><td style={{...cell,whiteSpace:"normal",minWidth:180}}><strong>{c.title||c.id}</strong><div style={{fontSize:12,color:"#64748b"}}>{c.from||c.createdAt.slice(0,10)} · {c.paymentType==="CPC"?"За клик":c.paymentType==="CPO"?"За заказ":c.paymentType}</div></td><td style={cell}>{states[c.state]||c.state.replace("CAMPAIGN_STATE_","")}</td><td style={cell}>{rub(r?.expense)}</td><td style={cell}>{count(r?.views)}</td><td style={cell}>{count(r?.clicks)}</td><td style={cell}>{count(r?.toCart)}</td><td style={cell}>{count(r?.orders)}</td><td style={cell}>{rub(r?.sales)}</td><td style={cell}>{rub(r?ratio(r.expense,r.orders):null)}</td><td style={cell}>{percent(r?ratio(r.expense,r.sales,100):null)}</td></tr>})}</tbody></table></div>}
 <p style={{color:"#64748b",fontSize:12}}>Сводка по оплате за клик; сумма продаж — не чистая выручка. Прочие виды кампаний показаны без статистики. «—» означает нет сведений, а не нулевой результат.</p></div>
 <div style={box}><h3 style={{margin:"0 0 8px"}}>Товары и заказы модели</h3><p style={{color:"#64748b",fontSize:13}}>За последние два дня для активных кампаний. Заказы объединённых вариантов показываются отдельно, чтобы не удваивать продажи.</p>
 {report.recentSku?.length?<div style={{overflowX:"auto"}}><table style={{borderCollapse:"collapse",width:"100%"}}><thead><tr>{["SKU","Дата","Расход","Клики","Корзины","Заказы товара","Заказы модели"].map(x=><th key={x} style={cell}>{x}</th>)}</tr></thead><tbody>{report.recentSku.map((s,i)=><tr key={i}><td style={cell}>{s.sku==="6693390039"?"sal-001 (3 шт.)":s.sku==="6735909597"?"sal-005 (5 шт.)":s.sku}</td><td style={cell}>{s.date}</td><td style={cell}>{rub(s.expense)}</td><td style={cell}>{count(s.clicks)}</td><td style={cell}>{count(s.toCart)}</td><td style={cell}>{count(s.orders)}</td><td style={cell}>{count(s.modelOrders)}</td></tr>)}</tbody></table></div>:<p style={{color:"#64748b"}}>Нет свежего отчёта по активным товарам.</p>}</div>
 <div style={box}><h3 style={{margin:"0 0 8px"}}>Экономика теста салфеток</h3><p style={{color:"#64748b",fontSize:13}}>Считаем обе упаковки по фактическим начислениям ERP, даже если рекламируется только sal-001. Рекламу не списываем повторно: начисления Ozon могут уже содержать её.</p><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button style={button} disabled={financeLoading} onClick={()=>void loadFinance()}>{financeLoading?"Сверяем…":"Сверить с финансами ERP"}</button><button style={button} onClick={onFinance}>Продажи и прибыль →</button></div>{financeError&&<p role="status" style={{color:"#b45309"}}>{financeError}</p>}
 {finance&&<div style={{overflowX:"auto",marginTop:10}}><table style={{borderCollapse:"collapse",width:"100%"}}><thead><tr>{["Артикул","Продано","Возвраты","Нетто Ozon","Себестоимость","Результат по начислениям"].map(x=><th key={x} style={cell}>{x}</th>)}</tr></thead><tbody>{["sal-001","sal-005"].map(a=>{const r=finance.find(x=>x.article.toLowerCase()===a);return <tr key={a}><td style={cell}>{a}</td><td style={cell}>{count(r?.soldQty)}</td><td style={cell}>{count(r?.returnQty)}</td><td style={cell}>{rub(r?.net)}</td><td style={cell}>{r?.missingCostQty?"Не полная":rub(r?.cost)}</td><td style={cell}>{r?.missingCostQty?"—":rub(r?.profit)}</td></tr>})}</tbody></table><p style={{color:"#64748b",fontSize:12}}>До общих расходов и налогов. Не равно прибыли, которую можно однозначно отнести к рекламе.</p></div>}</div></>}
 </section>
}
