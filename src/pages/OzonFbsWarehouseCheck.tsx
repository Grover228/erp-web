import {useState,useMemo} from "react";
import {supabase} from "../supabase";
import {reconcile} from "../../supabase/functions/ozon-fbs-warehouse/logic.mjs";
const btn={border:"1px solid #cbd5e1",background:"#fff",borderRadius:10,padding:10,fontWeight:750,cursor:"pointer"} as const;
export default function OzonFbsWarehouseCheck({local,now}:{local:any;now:number}){
 const [warehouses,setWarehouses]=useState<any[]>([]),[warehouse,setWarehouse]=useState(""),[remote,setRemote]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function load(action:"warehouses"|"stocks"){
  setBusy(true);setError("");setRemote(null);
  try{const r=await supabase.functions.invoke("ozon-fbs-warehouse",{body:action==="warehouses"?{action}:{action,warehouseId:warehouse}});if(r.error||r.data?.complete!==true)throw Error("Не получен полный ответ API склада; публикация заблокирована.");if(action==="warehouses"){setWarehouses(r.data.warehouses);setWarehouse("");}else setRemote(r.data);}catch(e){setError(e instanceof Error?e.message:"Ошибка чтения");}finally{setBusy(false);}
 }
 const result=useMemo(()=>{if(!local||!remote)return null;try{return reconcile(local,remote,now)}catch{return null}},[local,remote,now]);
 return <section style={{background:"#fff",border:"1px solid #e2e8f0",borderRadius:14,padding:14,display:"grid",gap:10}}>
 <b>Остатки конкретного склада Ozon FBS</b><small>Только чтение. Выбор склада действует на этом экране и не сохраняет привязку для публикации. rFBS исключён.</small>
 <button type="button" disabled={busy} style={btn} onClick={()=>void load("warehouses")}>Получить склады Ozon</button>
 <select aria-label="Склад Ozon FBS" style={btn} value={warehouse} disabled={busy} onChange={e=>{setWarehouse(e.target.value);setRemote(null)}}><option value="">Выберите склад</option>{warehouses.filter(w=>!w.isRfbs).map(w=><option key={w.id} value={w.id}>{w.name} · {w.id} · {w.status}</option>)}</select>
 <button type="button" disabled={busy||!warehouse} style={btn} onClick={()=>void load("stocks")}>Сверить остатки склада</button>
 {error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}
 {remote&&!result&&<small>Обновите снимок ERP и Ozon: сравнение недоступно или устарело.</small>}
 {result&&<><b>{remote.warehouse.name} · {result.rows.length} позиций</b>{result.unknownLocal.length>0&&<div>Не возвращены Ozon: {result.unknownLocal.join(", ")}</div>}<div style={{overflowX:"auto"}}><table style={{width:"100%",minWidth:540,fontSize:13}}><thead><tr>{["Артикул","В наличии Ozon","Резерв Ozon","Свободно Ozon","Доступно ERP","Разница","Проверка"].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{result.rows.map(r=><tr key={r.article}><td>{r.article}</td><td>{r.present}</td><td>{r.reserved}</td><td>{r.free}</td><td>{r.target??"—"}</td><td>{r.delta??"—"}</td><td>{r.issues.join("; ")||"Сверено"}</td></tr>)}</tbody></table></div></>}
 </section>;
}
