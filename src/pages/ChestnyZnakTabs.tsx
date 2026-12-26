import {useEffect,useState,type ReactNode} from "react";
import EdoArchivePanel from "./EdoArchivePanel";
export default function ChestnyZnakTabs({children,edoRequest=0,authEnabled=null,serviceTools}:{children:(serviceMode:boolean)=>ReactNode;edoRequest?:number;authEnabled?:boolean|null;serviceTools?:ReactNode}){
 const [tab,setTab]=useState<"marking"|"edo"|"service">(edoRequest>0?"edo":"marking");
 useEffect(()=>{if(edoRequest>0)setTab("edo")},[edoRequest]);
 return <div style={{display:"grid",gap:12}}>
  <nav className="edo-archive-tabs" aria-label="Честный ЗНАК">
   <button type="button" aria-pressed={tab==="marking"} onClick={()=>setTab("marking")}>Маркировка</button>
   <button type="button" aria-pressed={tab==="edo"} onClick={()=>setTab("edo")}>ЭДО Лайт</button>
   <button type="button" aria-pressed={tab==="service"} onClick={()=>setTab("service")}>Служебное</button>
  </nav>
  <div style={{display:tab==="edo"?"none":"grid",gap:16}}>{children(tab==="service")}</div>
  {tab==="service"&&<div className="chz-service-tools">{serviceTools}</div>}
  {tab==="edo"&&<div className="edo-archive-surface"><EdoArchivePanel autoLoad={true} authEnabled={authEnabled}/></div>}
 </div>
}
