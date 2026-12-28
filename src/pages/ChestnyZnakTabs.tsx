import {useEffect,useState,type ReactNode} from "react";
import EdoArchivePanel from "./EdoArchivePanel";
import ChzRegistryPanel from "./ChzRegistryPanel";
import ChzDefectDraftPanel from "./ChzDefectDraftPanel";
export default function ChestnyZnakTabs({children,edoRequest=0,printRequest=0,authEnabled=null,serviceTools}:{children:(serviceMode:boolean)=>ReactNode;edoRequest?:number;printRequest?:number;authEnabled?:boolean|null;serviceTools?:ReactNode}){
 const [tab,setTab]=useState<"marking"|"edo"|"registry"|"service">(printRequest>0?"service":edoRequest>0?"edo":"marking");
 useEffect(()=>{if(edoRequest>0)setTab("edo")},[edoRequest]);
 useEffect(()=>{if(printRequest>0)setTab("service")},[printRequest]);
 return <div style={{display:"grid",gap:12}}>
  <nav className="edo-archive-tabs chz-registry-tabs" aria-label="Честный ЗНАК">
   <button type="button" aria-pressed={tab==="marking"} onClick={()=>setTab("marking")}>Маркировка</button>
   <button type="button" aria-pressed={tab==="edo"} onClick={()=>setTab("edo")}>ЭДО Лайт</button>
   <button type="button" aria-pressed={tab==="registry"} onClick={()=>setTab("registry")}>Реестр кодов</button>
   <button type="button" aria-pressed={tab==="service"} onClick={()=>setTab("service")}>Служебное</button>
  </nav>
  <div style={{display:tab==="edo"||tab==="registry"?"none":"grid",gap:16}}>{children(tab==="service")}</div>
  {tab==="service"&&<div className="chz-service-tools">{serviceTools}</div>}
  {tab==="registry"&&<><ChzDefectDraftPanel/><ChzRegistryPanel/></>}
  {tab==="edo"&&<div className="edo-archive-surface"><EdoArchivePanel autoLoad={true} authEnabled={authEnabled}/></div>}
 </div>
}
