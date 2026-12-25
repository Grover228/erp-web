import {useState,type ReactNode} from "react";
import EdoArchivePanel from "./EdoArchivePanel";
export default function ChestnyZnakTabs({children}:{children:ReactNode}){
 const [tab,setTab]=useState<"marking"|"edo">("marking");
 return <div style={{display:"grid",gap:12}}>
  <nav className="edo-archive-tabs" aria-label="Честный ЗНАК">
   <button type="button" aria-pressed={tab==="marking"} onClick={()=>setTab("marking")}>Маркировка</button>
   <button type="button" aria-pressed={tab==="edo"} onClick={()=>setTab("edo")}>ЭДО Лайт</button>
  </nav>
  <div style={{display:tab==="marking"?"grid":"none",gap:16}}>{children}</div>
  {tab==="edo"&&<div className="edo-archive-surface"><EdoArchivePanel/></div>}
 </div>
}
