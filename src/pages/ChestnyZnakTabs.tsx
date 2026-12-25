import {useEffect,useState,type ReactNode} from "react";
import EdoArchivePanel from "./EdoArchivePanel";
export default function ChestnyZnakTabs({children,edoRequest=0}:{children:ReactNode;edoRequest?:number}){
 const [tab,setTab]=useState<"marking"|"edo">(edoRequest>0?"edo":"marking");
 useEffect(()=>{if(edoRequest>0)setTab("edo")},[edoRequest]);
 return <div style={{display:"grid",gap:12}}>
  <nav className="edo-archive-tabs" aria-label="Честный ЗНАК">
   <button type="button" aria-pressed={tab==="marking"} onClick={()=>setTab("marking")}>Маркировка</button>
   <button type="button" aria-pressed={tab==="edo"} onClick={()=>setTab("edo")}>ЭДО Лайт</button>
  </nav>
  <div style={{display:tab==="marking"?"grid":"none",gap:16}}>{children}</div>
  {tab==="edo"&&<div className="edo-archive-surface"><EdoArchivePanel autoLoad={true}/></div>}
 </div>
}
