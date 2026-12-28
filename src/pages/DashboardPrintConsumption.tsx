import {useEffect,useState} from "react";
import {supabase} from "../supabase";
import {localPreparedFbs} from "./printShadowPreview.mjs";
type Group={jobs:number;pending:number;claimed:number;printed:number;failed:number;otherStatus:number;claimCount:number;repeatedClaimJobs:number;expectedSheets:number|null;spoolExpectedSheets:number|null;physicalSheets:null};
type Confirmation={batchesConfirmed:number;codesConfirmed:number};
type Report={schemaVersion:1;from:string;to:string;days:7|30;queue:null|{groups:Record<string,Group>;totalJobs:number;pending:number;claimed:number;unverifiedCompletedOrFailed:number};confirmations:null|{groups:Record<string,Confirmation>;totalRecords:number};qrLogs:null|{records:number};fbsHistorical:{preparedDocuments:null;printedSheets:null};fbo:{preparedDocuments:null;printedSheets:null};physical:{good:null;waste:null;total:null};noStockWrites:true};
const names:Record<string,string>={qr:"QR пачек",chz_labels:"Этикетки ЧЗ",product_labels:"Товарные этикетки",test:"Пробная печать",other:"Другие задания"};
const num=(n:number|null|undefined)=>Number.isSafeInteger(n)&&Number(n)>=0?String(n):"Не подтверждено";
const date=(s:string)=>new Date(s).toLocaleString("ru-RU",{timeZone:"Europe/Moscow",dateStyle:"short",timeStyle:"short"});
const nonneg=(x:unknown)=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0;
function valid(x:unknown,days:7|30):x is Report {
 const v=x as Report;
 if(!v||v.schemaVersion!==1||v.days!==days||v.noStockWrites!==true||!Number.isFinite(Date.parse(v.from))||!Number.isFinite(Date.parse(v.to))||Date.parse(v.from)>=Date.parse(v.to)||v.physical?.total!==null||v.fbsHistorical?.preparedDocuments!==null||v.fbsHistorical?.printedSheets!==null||v.fbo?.printedSheets!==null)return false;
 if(v.queue!==null){if(!v.queue?.groups||!nonneg(v.queue.totalJobs)||!nonneg(v.queue.pending)||!nonneg(v.queue.claimed)||!nonneg(v.queue.unverifiedCompletedOrFailed))return false;
  for(const k of Object.keys(names)){const g=v.queue.groups[k];if(!g||![g.jobs,g.pending,g.claimed,g.printed,g.failed,g.otherStatus,g.claimCount,g.repeatedClaimJobs].every(nonneg)||g.physicalSheets!==null||g.expectedSheets!==null&&!nonneg(g.expectedSheets)||g.spoolExpectedSheets!==null&&!nonneg(g.spoolExpectedSheets))return false;}
 }
 if(v.confirmations!==null){if(!v.confirmations?.groups||!nonneg(v.confirmations.totalRecords))return false;for(const k of ["preview","historical","other"]){const g=v.confirmations.groups[k];if(!g||!nonneg(g.batchesConfirmed)||!nonneg(g.codesConfirmed))return false;}}
 if(v.qrLogs!==null&&(!v.qrLogs||!nonneg(v.qrLogs.records)))return false;
 return true;
}
export default function DashboardPrintConsumption({ownerId,queueOnly=false}:{ownerId:string;queueOnly?:boolean}){
 const [capability,setCapability]=useState<{owner:string;enabled:boolean}|null>(null);
 const enabled=capability?.owner===ownerId&&capability.enabled;
 useEffect(()=>{if(!ownerId)return;let alive=true;void supabase.functions.invoke("print-consumption-shadow",{body:{action:"capability"}}).then(({data,error})=>{if(alive)setCapability({owner:ownerId,enabled:!error&&data?.readOnly===true&&data?.enabled===true})}).catch(()=>{});return()=>{alive=false}},[ownerId]);
 const [open,setOpen]=useState(false),[days,setDays]=useState<7|30>(7),[refresh,setRefresh]=useState(0);
 const [state,setState]=useState<{owner:string;days:7|30;request:number;status:"loading"|"ok"|"error";data:Report|null}>({owner:ownerId,days,request:refresh,status:"loading",data:null});
 const current=state.owner===ownerId&&state.days===days&&state.request===refresh?state:null;
 useEffect(()=>{if(!enabled||!open||!ownerId)return;let alive=true;setState({owner:ownerId,days,request:refresh,status:"loading",data:null});
  (async()=>{try{const r=await supabase.functions.invoke("print-consumption-shadow",{body:{days}});if(r.error||!valid(r.data,days))throw Error("unavailable");
    if(alive)setState({owner:ownerId,days,request:refresh,status:"ok",data:r.data});
   }catch{if(alive)setState({owner:ownerId,days,request:refresh,status:"error",data:null});}})();
  return()=>{alive=false};},[enabled,open,ownerId,days,refresh]);
 const data=current?.data;
 const since=data?Date.parse(data.from):Date.now()-days*864e5;
 const local=localPreparedFbs(ownerId,since);
 const yandex=localPreparedFbs(ownerId,since,Date.now()+1,"yandex");
 const line={display:"flex",justifyContent:"space-between",gap:10,alignItems:"start",flexWrap:"wrap" as const};
 const cell={display:"grid",gap:5,padding:8,border:"1px solid currentColor",borderRadius:8,minWidth:0};
 if(!enabled)return null;
 if(queueOnly)return <section className="production-fbs-tasks" aria-label="Очередь печати" style={{padding:open?undefined:0}}>
 <button type="button" className="production-fbs-open" aria-expanded={open} onClick={()=>setOpen(x=>!x)}>Очередь печати <span aria-hidden>{open?"▾":"▸"}</span></button>
 {open&&<div style={{display:"grid",gap:6,padding:8}}>
 <button type="button" onClick={()=>setRefresh(x=>x+1)}>Обновить очередь</button>
 {!current||current.status==="loading"?<p role="status">Проверяю очередь…</p>:current.status==="error"||!data?.queue?<p role="status">Состояние очереди не подтверждено.</p>:<><div style={line}><span>Ожидают / приняты агентом</span><b>{num(data.queue.pending)} / {num(data.queue.claimed)}</b></div><small>По заданиям созданным за последние 7 суток. Это не подтверждение физической печати.</small></>}
 </div>}
 </section>;
 return <section className="production-fbs-tasks" aria-label="Расход этикеток" style={{padding:open?undefined:0}}>
 <button type="button" className="production-fbs-open" aria-expanded={open} onClick={()=>setOpen(x=>!x)}><strong>Расход этикеток · наблюдение</strong><span aria-hidden>{open?"▾":"▸"}</span></button>
 {open&&<div style={{display:"grid",gap:10,padding:10}}>
 <p>Фактическая бумага отдельно от заданий принтера и подтверждений кодов. Запись расхода пока не включена.</p>
 <div style={line}><label>Период <select value={days} onChange={e=>setDays(e.target.value==="30"?30:7)}><option value={7}>Последние 7 суток</option><option value={30}>Последние 30 суток</option></select></label><button type="button" onClick={()=>setRefresh(x=>x+1)}>Обновить</button></div>
 {!current||current.status==="loading"?<p role="status">Проверяю источники…</p>:current.status==="error"?<p role="alert">Данные журнала не подтверждены. Повторите проверку.</p>:data&&<><small>Срез: {date(data.from)} — {date(data.to)} МСК. Задания созданы в этот период; статусы на момент проверки.</small>
 <div style={cell}><strong>Фактический расход бумаги</strong><div style={line}><span>Годные листы</span><b>Не подтверждено</b></div><div style={line}><span>Брак</span><b>Не подтверждено</b></div><small>Нет надёжного счётчика физических листов. Spool, QR-журнал и подтверждение ЧЗ не суммируются.</small></div>
 <div style={cell}><strong>Очередь принтера</strong>{!data.queue?<p>Не подтверждено</p>:<><div style={line}><span>Ожидают / приняты агентом</span><b>{num(data.queue.pending)} / {num(data.queue.claimed)}</b></div><div style={line}><span>Завершённых/ошибочных заданий без измерения листов</span><b>{num(data.queue.unverifiedCompletedOrFailed)}</b></div>
 {Object.entries(names).map(([key,label])=>{const x=data.queue?.groups[key];return <div key={key} style={{display:"grid",gap:3,paddingBlock:5,borderTop:"1px solid currentColor"}}><strong>{label}</strong><div style={line}><span>Заданий / spool «printed» / ошибок</span><b>{num(x?.jobs)} / {num(x?.printed)} / {num(x?.failed)}</b></div><div style={line}><span>Ожидаемых листов (1 на QR/test)</span><b>{num(x?.expectedSheets)}</b></div><div style={line}><span>Листов по принятым spool-заданиям, оценка</span><b>{num(x?.spoolExpectedSheets)}</b></div><small>Повторно принятых заданий: {num(x?.repeatedClaimJobs)}; не равно повторной физической печати.</small></div>})}</>}
 </div>
 <div style={cell}><strong>Ручное подтверждение ЧЗ</strong>{!data.confirmations?<p>Не подтверждено</p>:<>{Object.entries({preview:"Подтверждения из предпросмотра",historical:"Исторические подтверждения",other:"Другие подтверждения"}).map(([k,l])=>{const x=data.confirmations?.groups[k];return <div key={k} style={line}><span>{l}</span><b>{num(x?.batchesConfirmed)} записей · {num(x?.codesConfirmed)} кодов</b></div>})}<small>Это заявленное подтверждение кодов, а не независимый счётчик бумажных листов.</small></>}</div>
 <div style={cell}><strong>QR-журнал производства</strong><div style={line}><span>Записей о печати пачек</span><b>{num(data.qrLogs?.records)}</b></div><small>Может пересекаться с очередью, количество изделий не является количеством листов.</small></div>
 </>}
 <div style={cell}><strong>Ozon FBS · PDF</strong><div style={line}><span>Подготовлено в текущем сеансе страницы, документов</span><b>{num(local.documents)}</b></div><div style={line}><span>Товарных / транспортных страниц, ожидаемо</span><b>{num(local.merchandise)} / {num(local.transport)}</b></div><div style={line}><span>Ярлыков с артикулом (не дополнительные листы)</span><b>{num(local.annotated)}</b></div><small>Только метаданные PDF, переданных в окно предпросмотра в этой вкладке/сеансе; история других вкладок, скачивания/печать и физический расход не подтверждены. SAL-комплект рассчитывается по существующему плану FBS.</small></div>
 <div style={cell}><strong>Яндекс FBS · PDF</strong><div style={line}><span>Подготовлено в этом сеансе, документов / транспортных страниц</span><b>{num(yandex.documents)} / {num(yandex.transport)}</b></div><small>Оригинальные ярлыки Маркета 58×40; факт физической печати не подтверждён.</small></div>
 <div style={cell}><strong>Ozon FBO · PDF</strong><div style={line}><span>Распечатано физически</span><b>Не подтверждено</b></div><small>Отдельные бумажные форматы; исторический журнал отпечатков отсутствует.</small></div>
 </div>}
 </section>
}
