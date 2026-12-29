import {useState} from "react";
import OzonFboUpdPanel,{useUpdList} from "./OzonFboUpdPanel";
import {getVerifiedSignatureDocuments} from "./fboDocumentsStage.mjs";
import "./dashboardEdoUpd.css";

const supplyLink=(id:string)=>"/erp/?erp_screen=ozon&ozon_tab=fbo&erp_fbo_upd="+encodeURIComponent(id);

// Display only. Signing, verification, refresh and confirmation remain in the
// same FBO panel and backend used in the supply details.
export default function DashboardEdoUpdQueue({feed}:{feed:ReturnType<typeof useUpdList>}){
 const {result,error}=feed;
 const [expandedId,setExpandedId]=useState<string|null>(null);
 const documents=error?null:result?.documents??null;
 const pending=result?.sendEnabled===true?getVerifiedSignatureDocuments(documents):[];
 if(!pending.length)return null;
 return <div className="dashboard-edo-upd" aria-label="УПД на подпись">
   <small className="dashboard-edo-upd-count"><b>УПД на подпись: {pending.length}</b></small>
   {error&&<small role="status">Статус ЭДО не подтверждён</small>}
   {pending.map(row=>{
     const expanded=expandedId===row.id;
     const detailId="dashboard-upd-"+row.id;
     return <div className="dashboard-edo-upd-item" key={row.id}>
       <button type="button" className="dashboard-edo-upd-toggle" aria-expanded={expanded} aria-controls={detailId} onClick={()=>setExpandedId(expanded?null:row.id)}>
         <span>Поставка {row.order_number} · {row.quantity} шт.</span><span>{expanded?"Свернуть":"Готов к подписи"} {expanded?"⌃":"⌄"}</span>
       </button>
       {expanded&&<div id={detailId} className="dashboard-edo-upd-detail">
         <OzonFboUpdPanel key={row.id} selectionId={row.selection_id} completed={true} feed={feed}/>
         <a href={supplyLink(row.selection_id)}>Открыть поставку {row.order_number} →</a>
       </div>}
     </div>;
   })}

 </div>;
}
