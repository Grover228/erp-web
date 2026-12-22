import {useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
import {getCryptoProCertificates,signChallengeWithCryptoPro,type CryptoProCertificateInfo} from "../integrations/cryptoproTest";
export type QrSelection={id:string;route:string;boxes:string[][];summary:{packs:Array<{id:string;number:string;quantity:number;article:string;name:string;gtin:string;documents:Array<{certificate_number:string;certificate_date:string}>}>;total:number;toIntroduce:number|null;alreadyIntroduced:number|null;ozonDraftId?:string;ozonAttemptAt?:string};status:string;external_id?:string;upstream_status?:string;detail?:string;created_at:string};
const btn={border:"1px solid #cbd5e1",background:"#fff",borderRadius:10,padding:"10px 12px",fontWeight:800,cursor:"pointer"} as const;
const primary={...btn,background:"#005bff",color:"#fff",border:0};
export async function invokeChzFbo(body:any){
 const {data,error}=await supabase.functions.invoke("chz-fbo-introduction",{body});
 if(error){let msg=error.message;try{msg=(await (error as any).context.json())?.error||msg}catch{}throw Error(msg);}
 if(data?.error)throw Error(data.error);
 return data;
}
const statusNames:Record<string,string>={draft:"Черновик",submitting:"Отправляется — не повторять",submitted:"На проверке ЧЗ",confirmed:"В обороте",already_introduced:"Уже в обороте",rejected:"Требуется сверка",uncertain:"Ответ не подтверждён"};
export default function OzonFboChzPilot({selectionId,onOpen}:{selectionId?:string;onOpen?:(d:QrSelection)=>void}){
 const [docs,setDocs]=useState<QrSelection[]>([]),[selected,setSelected]=useState(selectionId||""),[error,setError]=useState(""),[busy,setBusy]=useState(false),[physical,setPhysical]=useState(false),[certs,setCerts]=useState<CryptoProCertificateInfo[]>([]),[thumb,setThumb]=useState("");
 const lock=useRef(false);
 const row=docs.find(d=>d.id===selected);
 const list=async()=>{const r=await invokeChzFbo({action:"list"});setDocs(Array.isArray(r.documents)?r.documents:[]);};
 async function work(fn:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setError("");try{await fn()}catch(e){setError(e instanceof Error?e.message:"Ошибка ERP.")}finally{setBusy(false);lock.current=false;}}
 useEffect(()=>{setSelected(selectionId||"");setPhysical(false);void work(list)},[selectionId]);
 const refresh=async()=>{if(!row)return;const r=await invokeChzFbo({action:"refresh",id:row.id});setDocs(prev=>prev.map(d=>d.id===row.id?r.document:d));};
 const check=async()=>{if(!row)return;const r=await invokeChzFbo({action:"check",id:row.id});setDocs(prev=>prev.map(d=>d.id===row.id?r.document:d));setPhysical(false);};
 async function sign(){
  if(!row||!physical)return;
  let choices=certs;
  if(!choices.length){const now=Date.now();choices=(await getCryptoProCertificates()).filter(c=>c.hasPrivateKey&&Date.parse(c.validFrom)<=now&&Date.parse(c.validTo)>now);setCerts(choices);}
  if(!choices.length)throw Error("На ноутбуке не найден действующий сертификат УКЭП.");
  const choice=choices.find(c=>c.thumbprint===thumb)||(choices.length===1?choices[0]:null);
  if(!choice)return;
  const p=await invokeChzFbo({action:"signing_payload",id:row.id,physicalConfirmed:true});
  const signature=await signChallengeWithCryptoPro(p.documentText,choice.thumbprint,true);
  try{const r=await invokeChzFbo({action:"submit",id:row.id,documentText:p.documentText,signature,physicalConfirmed:true});setDocs(prev=>prev.map(d=>d.id===row.id?r.document:d));}
  finally{await list();}
  setPhysical(false);
 }
 return <section style={{border:"1px solid #bfdbfe",borderRadius:14,padding:14,display:"grid",gap:10,background:"#fff",minWidth:0}}>
  <div style={{fontWeight:900,fontSize:17}}>📦 Заявки с телефона · Честный ЗНАК</div>
  <small>Соберите коробки телефоном → откройте заявку на ноутбуке → оформите Ozon → подпишите ввод в оборот. Складские движения здесь не проводятся.</small>
  <button type="button" style={btn} disabled={busy} onClick={()=>void work(list)}>Обновить заявки</button>
  {!selectionId&&<label>Серверные заявки<select style={{...btn,width:"100%"}} disabled={busy} value={selected} onChange={e=>{setSelected(e.target.value);setPhysical(false);setError("")}}><option value="">Выберите заявку</option>{docs.map(d=><option key={d.id} value={d.id}>{new Date(d.created_at).toLocaleString("ru-RU")} · {d.summary.total} шт. · {d.boxes.length} кор. · {statusNames[d.status]||d.status}</option>)}</select></label>}
  {row&&<div style={{display:"grid",gap:8}}>
   <b>{row.boxes.length} коробок · {row.summary.packs.length} пачек · {row.summary.total} шт.</b>
   {row.boxes.map((box,i)=><div key={i} style={{borderTop:"1px solid #e2e8f0",paddingTop:6}}><b>Коробка {i+1}</b> {row.summary.packs.filter(p=>box.includes(p.id)).map(p=>p.number+" · "+p.article+" × "+p.quantity).join("; ")}</div>)}
   <div>Ozon: {row.summary.ozonDraftId?"заявка №"+row.summary.ozonDraftId:"ещё не оформлена"}</div>
   {row.summary.ozonAttemptAt&&!row.summary.ozonDraftId&&<div style={{color:"#9a3412"}}>Создание черновика Ozon уже запущено. Проверьте журнал поставок; повторная заявка заблокирована.</div>}
   {onOpen&&row.route==="pvz_crossdock"&&row.status==="draft"&&<button style={primary} disabled={busy||!!(row.summary.ozonAttemptAt&&!row.summary.ozonDraftId)} type="button" onClick={()=>onOpen(row)}>{row.summary.ozonDraftId?"Открыть связанную поставку":"Оформить поставку Ozon"}</button>}
   {row.route!=="pvz_crossdock"&&!row.summary.ozonDraftId&&<small>В этом пилоте оформление Ozon доступно для кросс-докинга через ПВЗ.</small>}
   {row.summary.ozonDraftId&&["draft","already_introduced"].includes(row.status)&&<button style={btn} disabled={busy} type="button" onClick={()=>void work(check)}>Сверить состав и статусы ЧЗ</button>}
   {row.summary.toIntroduce!==null&&<div>К вводу: <b>{row.summary.toIntroduce}</b> · уже в обороте: {row.summary.alreadyIntroduced}</div>}
   {row.summary.toIntroduce!==null&&<details><summary>Разрешительные документы</summary>{[...new Set(row.summary.packs.flatMap(p=>p.documents.map(d=>d.certificate_number+" от "+d.certificate_date)))].map(d=><div key={d}>{d}</div>)}</details>}
   {row.status==="draft"&&Number(row.summary.toIntroduce)>0&&<>
    <label style={{display:"flex",gap:8,alignItems:"start"}}><input type="checkbox" checked={physical} onChange={e=>setPhysical(e.target.checked)} disabled={busy}/>Подтверждаю: именно эти изделия промаркированы, упакованы и входят в выбранную поставку.</label>
    {certs.length>1&&<select style={btn} value={thumb} onChange={e=>setThumb(e.target.value)}><option value="">Выберите сертификат</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName.split(",")[0]} до {new Date(c.validTo).toLocaleDateString("ru-RU")}</option>)}</select>}
    <button style={primary} disabled={busy||!physical||(certs.length>1&&!thumb)} type="button" onClick={()=>void work(sign)}>Подписать и ввести в оборот {row.summary.toIntroduce} шт.</button>
   </>}
   {row.external_id&&<><div>Документ ЧЗ: {row.external_id}</div><button type="button" style={btn} disabled={busy} onClick={()=>void work(refresh)}>Проверить результат обработки</button></>}
   <b style={{color:["confirmed","already_introduced"].includes(row.status)?"#15803d":"#b45309"}}>{statusNames[row.status]||row.status}{row.upstream_status?" · "+row.upstream_status:""}</b>
   {row.detail&&<small>{row.detail}</small>}
   {!["confirmed","already_introduced"].includes(row.status)&&<div style={{background:"#fff7ed",color:"#9a3412",padding:8,borderRadius:8}}>Не сдавать маркированный товар в ПВЗ до подтверждения ввода в оборот.</div>}
  </div>}
  {error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}
 </section>;
}
