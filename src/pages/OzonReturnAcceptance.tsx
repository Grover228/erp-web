import {useState} from "react";
import {supabase} from "../supabase";
const panel={background:"#fff",border:"1px solid #e2e8f0",borderRadius:14,padding:14,display:"grid",gap:10} as const;
const btn={border:"1px solid #cbd5e1",background:"#fff",color:"#0f172a",padding:10,borderRadius:10,fontWeight:750,cursor:"pointer"} as const;
const day=(n:number)=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
export default function OzonReturnAcceptance(){
 const [from,setFrom]=useState(()=>day(-14)),[to,setTo]=useState(()=>day(0)),[rows,setRows]=useState<any[]|null>(null),[supplies,setSupplies]=useState<any[]>([]),[selected,setSelected]=useState(""),[acts,setActs]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function load(action:string){
  setBusy(true);setError("");
  if(action==="returns")setRows(null);else setActs(null);
  try{
   const body=action==="returns"?{action,from:from+"T00:00:00Z",to:to+"T23:59:59Z"}:action==="acts"?{action,draftId:selected}:{action};
   const r=await supabase.functions.invoke("ozon-stock-evidence",{body});
   if(r.error||r.data?.testOnly!==true)throw Error("Не удалось получить подтверждённые данные. Проверьте доступ API и период.");
   if(action==="returns")setRows(r.data.rows);else if(action==="supplies"){setSupplies(r.data.supplies);setSelected("");}else setActs(r.data);
  }catch(e){setError(e instanceof Error?e.message:"Ошибка");}finally{setBusy(false);}
 }
 return <div style={{display:"grid",gap:12}}>
 <section style={panel}><b style={{fontSize:20}}>Возвраты и приёмка FBO — сверка</b><div style={{background:"#fffbeb",color:"#92400e",padding:10,borderRadius:8}}>Только чтение. Отмена, возврат денег и статус поставки не означают физическое поступление. Ни один товар не оприходуется автоматически; акты не согласовываются.</div>{error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}</section>
 <section style={panel}><b>Возвраты FBS / FBO</b><small>Период изменения статуса, UTC, до 31 дня. Сверка с журналом фактических списаний.</small><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><label>С <input type="date" value={from} onChange={e=>setFrom(e.target.value)} style={btn}/></label><label>По <input type="date" value={to} onChange={e=>setTo(e.target.value)} style={btn}/></label><button style={btn} disabled={busy||!from||!to||from>to} onClick={()=>void load("returns")}>Получить возвраты</button></div>
 {rows&&<><b>Возвратов: {rows.length} · единиц: {rows.reduce((n,r)=>n+r.quantity,0)}</b>{rows.map(r=><div key={r.id} style={{borderTop:"1px solid #e2e8f0",paddingTop:8}}><b>{r.scheme} · {r.article||r.sku} × {r.quantity}</b><div>{r.posting} · возврат {r.id}</div><small>{r.label||r.status||"Статус неизвестен"} · {r.place}</small><div style={{color:"#92400e"}}>{r.issue}</div></div>)}{!rows.length&&<small>Возвратов за этот период нет.</small>}</>}
 </section>
 <section style={panel}><b>Акты поставок FBO</b><button style={btn} disabled={busy} onClick={()=>void load("supplies")}>Загрузить сохранённые поставки</button><select style={btn} value={selected} onChange={e=>{setSelected(e.target.value);setActs(null)}} disabled={busy}><option value="">Выбрать поставку</option>{supplies.map(s=><option key={s.draft_id} value={String(s.draft_id)}>№{s.supply_id} · {s.kanban_stage} · заявка {s.order_id}</option>)}</select><button style={btn} disabled={busy||!selected} onClick={()=>void load("acts")}>Получить акты Ozon</button>
 {acts&&<><b>Поставка {acts.supply.supply_id}</b>{acts.data.issues.map((s:string)=><div key={s} style={{color:"#92400e"}}>{s}</div>)}{acts.data.acts.map((a:any)=><small key={a.id}>Акт {a.id} · {a.type} · {a.state}</small>)}{acts.data.rows.map((r:any)=><div key={r.actId+":"+r.sku} style={{borderTop:"1px solid #e2e8f0",paddingTop:8}}><b>{r.article||r.sku} · {r.type}</b><div>Заявлено {r.declared} · принято {r.fact} · согласовано {r.approved} · разница {r.difference}</div></div>)}<small>Количество из актов не суммируется между типами документов. Для проводки необходимы журнал передачи товара, подтверждение пригодности и согласование расхождений.</small></>}
 </section></div>;
}
