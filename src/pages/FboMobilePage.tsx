import {useEffect,useState} from "react";
import OzonFboPackingTest from "./OzonFboPackingTest";
import {invokeChzFbo,type QrSelection} from "./OzonFboChzPilot";
export default function FboMobilePage(){
 const [plans,setPlans]=useState<QrSelection[]>([]),[selected,setSelected]=useState<string|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState("");
 const load=async()=>{setLoading(true);setError("");try{const r=await invokeChzFbo({action:"list"});setPlans((r.documents||[]).filter((d:QrSelection)=>d.route==="warehouse"&&d.status==="draft"&&d.summary.plan&&!d.summary.ozonAttemptAt&&!d.summary.ozonDraftId&&!d.summary.externalPvz));}catch(e){setError(String(e))}finally{setLoading(false)}};
 useEffect(()=>{void load()},[]);
 if(selected!==null)return <OzonFboPackingTest key={selected||"free"} initialPlanId={selected} mobile onBack={()=>{setSelected(null);void load()}}/>;
 return <div style={{maxWidth:620,margin:"0 auto",display:"grid",gap:12}}>
  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><b style={{fontSize:22}}>К комплектации</b><button type="button" onClick={()=>void load()} disabled={loading} style={{padding:12,background:"#fff",border:"1px solid #cbd5e1",borderRadius:10}}>Обновить</button></div>
  {loading&&<div>Загружаю планы…</div>}{error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}
  {!loading&&!plans.length&&!error&&<div style={{padding:16,background:"#fff",borderRadius:12}}>Нет запланированных поставок.</div>}
  {plans.map(p=><section key={p.id} style={{border:"1px solid #cbd5e1",background:"#fff",borderRadius:14,padding:16,display:"grid",gap:12}}>
   <div style={{fontSize:20,fontWeight:900}}>{p.summary.plan?.destination}</div>
   {p.summary.plan?.boxes.map((b,i)=><div key={i} style={{borderTop:"1px solid #e2e8f0",paddingTop:10}}><b>Коробка {i+1} · {b.name}</b><div>План: {b.quantity??"—"} шт. · {b.packs} пачки</div>{p.boxes.length>0&&(()=>{const actual=p.summary.packs.filter(q=>q.article===b.article).reduce((n,q)=>n+q.quantity,0),planned=p.summary.plan?.boxes.filter(v=>v.article===b.article).reduce((n,v)=>n+(v.quantity||0),0)||0;return <div style={{fontWeight:800,color:actual===planned?"#15803d":"#92400e"}}>Факт по размеру: {actual} шт. · {actual===planned?"совпадает":actual<planned?"не хватает "+(planned-actual):"сверх плана "+(actual-planned)}</div>})()}</div>)}
   {p.boxes.length?<div style={{color:"#15803d",fontWeight:800}}>Сохранено: {p.summary.total} шт. · {p.boxes.length} кор. Оформление на ноутбуке.</div>:<button type="button" style={{background:"#005bff",color:"#fff",border:0,borderRadius:10,padding:16,fontWeight:850,fontSize:17}} onClick={()=>setSelected(p.id)}>Комплектовать</button>}
  </section>)}
  <button type="button" onClick={()=>setSelected("")} style={{border:"1px solid #cbd5e1",background:"#fff",borderRadius:12,padding:16,fontWeight:750}}>Собрать поставку без плана</button>
 </div>
}
