import {useState} from "react";
import {getPendingProductionIntent,recoverPendingProduction,type PendingProductionIntent} from "./createProductionOrder";
export default function ProductionRecoveryNotice({canRestore,onRestore,legend}:{canRestore:(p:PendingProductionIntent)=>boolean;onRestore:(p:PendingProductionIntent)=>void;legend:(p:PendingProductionIntent)=>string}){
 const [loading,setLoading]=useState(false),[notice,setNotice]=useState("");
 const p=getPendingProductionIntent();
 if(!p&&!notice)return null;
 async function check(){
  setLoading(true);setNotice("");
  try{const r=await recoverPendingProduction();
   if(r.status==="created")setNotice("Предыдущий заказ уже создан: "+r.orderNumber+". Повторно создавать его не нужно.");
   else if(r.status==="pending")setNotice("Предыдущая попытка ещё выполняется. Дождись результата.");
   else if(r.status==="not_found")setNotice("Сохранённого заказа пока нет. Восстанови параметры и повтори создание с тем же ключом.");
   else setNotice("Нет неподтверждённой попытки.");
  }catch(e){setNotice(e instanceof Error?e.message:"Не удалось проверить предыдущую попытку.")}
  finally{setLoading(false)}
 }
 return <section style={{display:"grid",gap:8,padding:10,border:"1px solid #fbbf24",borderRadius:10,background:"#fffbeb",color:"#78350f"}}>
  {p&&<>
   <strong>Неподтверждённая предыдущая попытка</strong>
   <span>{legend(p)} · {p.quantity} шт. · {p.source==="roll"?"рулон":"по техкарте"}</span>
   <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
    <button type="button" onClick={check} disabled={loading}>{loading?"Проверяю…":"Проверить предыдущий заказ"}</button>
    {canRestore(p)?<button type="button" onClick={()=>onRestore(p)}>Восстановить параметры</button>:<small>Параметры можно восстановить в соответствующей форме/сезоне.</small>}
   </div>
  </>}
  {notice&&<small role="status">{notice}</small>}
 </section>
}
