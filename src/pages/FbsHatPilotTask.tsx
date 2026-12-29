import {useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
import {readFbsBackground,invalidateFbsBackground} from "../integrations/fbsBackgroundRefresh";
import QueueCamera from "./SignatureQueueCamera";
import {getCryptoProCertificates,signChallengeWithCryptoPro,type CryptoProCertificateInfo} from "../integrations/cryptoproTest";
const btn={padding:"8px 12px",borderRadius:9,background:"#fff",border:"1px solid #cbd5e1",fontWeight:700,color:"#0f172a"};
const primary={...btn,background:"#005bff",color:"#fff",borderColor:"#005bff"};
export type PilotReply={article?:string|null;stage:string;enabled:boolean;actualStatus:string;signable:boolean;bindingConfirmed?:boolean;noLabelConfirmed:boolean;reserveConfirmed?:boolean;documentId?:string|null;documentText?:string;codeCount?:number};
export async function callPilot(postingNumber:string,action:string,fields:Record<string,unknown>={}):Promise<PilotReply>{
 const {data,error}=await supabase.functions.invoke("ozon-fbs-marking-readonly",{body:{action:"pilot_order_"+action,postingNumber,...fields}});
 if(error){const response=(error as {context?:Response}).context;const info=response&&typeof response.json==="function"?await response.json().catch(()=>null):null;throw Error(String(info?.error||error.message||"Пилот недоступен."))}
 if(!data||data.error||data.postingNumber!==postingNumber)throw Error(String(data?.error||"Отправление не подтверждено."));
 return data;
}
export async function callPilotTaskList(postingNumbers:string[],force=false):Promise<Record<string,PilotReply|null>>{
 postingNumbers=[...new Set(postingNumbers)].sort();
 if(postingNumbers.length>100){const all=await Promise.all(Array.from({length:Math.ceil(postingNumbers.length/100)},(_,i)=>callPilotTaskList(postingNumbers.slice(i*100,(i+1)*100),force)));return Object.assign({},...all)}
 if(!postingNumbers.length)return {};
 const {data,error}=await readFbsBackground("ozon-fbs-marking-readonly",{action:"pilot_order_tasks",postingNumbers},force);
 if(error||data?.readOnly!==true||!Array.isArray(data.tasks)||data.tasks.length>postingNumbers.length)throw Error("Состояние заказов не подтверждено.");
 const map:Record<string,PilotReply|null>={};
 for(const state of data.tasks){if(!postingNumbers.includes(state.postingNumber)||Object.hasOwn(map,state.postingNumber)||state.signable!==false)throw Error("Состав списка изменился.");map[state.postingNumber]=state;}
 return map;
}
export default function PilotHatTask({postingNumber,autoScan=false,onState}:{postingNumber:string;autoScan?:boolean;onState?:(s:PilotReply|null)=>void}){
 const [state,setState]=useState<PilotReply|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const [code,setCode]=useState(""),[physical,setPhysical]=useState(false),[camera,setCamera]=useState(false);
 const [certs,setCerts]=useState<CryptoProCertificateInfo[]>([]),[thumb,setThumb]=useState(""),[signatureConfirmed,setSignatureConfirmed]=useState(false);
 const [bindConfirmed,setBindConfirmed]=useState(false),[exterior,setExterior]=useState(false),[packaging,setPackaging]=useState(false);
 const lock=useRef(false),mounted=useRef(true),autoOpened=useRef(false),stateCallback=useRef(onState);
 stateCallback.current=onState;
 function publish(s:PilotReply|null){if(mounted.current){setState(s);stateCallback.current?.(s);}}
 useEffect(()=>{if(autoScan&&!autoOpened.current&&state?.stage==='scan'&&state.enabled&&state.reserveConfirmed){autoOpened.current=true;setCamera(true)}},[autoScan,state]);
 async function status(){const s=await callPilot(postingNumber,"status");publish(s);}
 async function run(fn:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setError("");
  try{await fn()}catch(e){if(mounted.current){setError(e instanceof Error?e.message:"Состояние не подтверждено.");try{await status()}catch{publish(null)}}}finally{lock.current=false;if(mounted.current)setBusy(false)}
 }
 useEffect(()=>{mounted.current=true;void run(status);return()=>{mounted.current=false}},[postingNumber]);
 async function action(name:string,fields:Record<string,unknown>={}){const s=await callPilot(postingNumber,name,fields);publish(s);invalidateFbsBackground("ozon-fbs-marking-readonly");window.dispatchEvent(new Event("erp:signature-updated"));}
 async function sign(){
  if(!state?.signable||!signatureConfirmed)return;
  let choices=certs;
  if(!choices.length){const now=Date.now();choices=(await getCryptoProCertificates()).filter(c=>c.hasPrivateKey&&Date.parse(c.validFrom)<=now&&Date.parse(c.validTo)>now);setCerts(choices)}
  const cert=choices.find(c=>c.thumbprint===thumb)||(choices.length===1?choices[0]:null);
  if(!cert){if(!choices.length)throw Error("Не найден действующий сертификат УКЭП.");return}
  const payload=await callPilot(postingNumber,"signing_payload",{physicalConfirmed:true});
  if(payload.codeCount!==1||payload.documentId!==state.documentId||!payload.documentText)throw Error("Документ изменился.");
  const signature=await signChallengeWithCryptoPro(payload.documentText,cert.thumbprint,true);
  try{await action("submit",{physicalConfirmed:true,documentText:payload.documentText,signature})}
  finally{setSignatureConfirmed(false)}
 }
 const stage=state?.stage;
 return <div aria-label="Маркировка конкретной шапки FBS" style={{display:"grid",gap:7,marginTop:8}}>
  {error&&<small role="alert" style={{color:"#9a3412"}}>{error}</small>}
  {busy&&<small role="status">Проверяю…</small>}
  <button type="button" style={btn} disabled={busy} onClick={()=>void run(status)}>Обновить состояние</button>
  {state&&!state.enabled&&<small>Пилот пока не включён.</small>}
  {state?.reserveConfirmed===false&&<small>Ожидается подтверждение резерва одной шапки.</small>}
  {stage==="scan"&&state?.enabled&&state.reserveConfirmed&&<>
   <small>Отсканируйте Data Matrix именно на этой шапке. Это подготовит документ на одну штуку, но не отправит его.</small>
   <button style={btn} disabled={busy} onClick={()=>setCamera(v=>!v)}>{camera?"Закрыть камеру":"Сканировать КИЗ"}</button>
   {camera&&<QueueCamera mode="single" onCode={value=>{setCamera(false);setCode(value);setPhysical(false)}} onError={m=>{setCamera(false);setError(m)}}/>}
   <input value={code} type="password" autoComplete="off" spellCheck={false} aria-label="Data Matrix товара" placeholder="Полный Data Matrix" disabled={busy} style={{...btn,width:"100%",boxSizing:"border-box"}} onChange={e=>{setCode(e.target.value);setPhysical(false)}}/>
   <label><input type="checkbox" checked={physical} disabled={busy||!code} onChange={e=>setPhysical(e.target.checked)}/> Товар и этот КИЗ физически в наличии.</label>
   <button type="button" style={primary} disabled={busy||!physical||!code} onClick={()=>void run(async()=>{await action("scan_prepare",{code,physicalConfirmed:true});setCode("");setPhysical(false)})}>Сформировать на подпись</button>
  </>}
  {stage==="prepare"&&<button type="button" style={primary} disabled={busy||!state?.enabled} onClick={()=>void run(()=>action("prepare"))}>Сформировать документ на 1 шт.</button>}
  {stage==="signature"&&<>
   <b>Документ на 1 товар, требуется УКЭП.</b>
   {certs.length>1&&<select value={thumb} style={btn} onChange={e=>setThumb(e.target.value)}><option value="">Выберите УКЭП</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName||c.thumbprint}</option>)}</select>}
   <label><input type="checkbox" checked={signatureConfirmed} disabled={busy||!state?.signable} onChange={e=>setSignatureConfirmed(e.target.checked)}/> Подтверждаю ввод этого КИЗ в оборот перед отгрузкой.</label>
   <button type="button" style={primary} disabled={busy||!state?.signable||!signatureConfirmed} onClick={()=>void run(sign)}>Подписать Рутокеном и отправить</button>
  </>}
  {stage==="verify"&&<><b>Документ отправлен на проверку ЧЗ.</b><button type="button" style={btn} disabled={busy||!state?.enabled} onClick={()=>void run(()=>action("refresh"))}>Проверить ввод в оборот</button></>}
  {stage==="bind"&&<>
   <b>ЧЗ подтвердил ввод в оборот. Требуется привязка к отправлению Ozon.</b>
   {state?.actualStatus!=="awaiting_deliver"&&<small>Ozon пока не перевёл заказ в ожидание отгрузки.</small>}
   <label><input type="checkbox" checked={bindConfirmed} disabled={busy} onChange={e=>setBindConfirmed(e.target.checked)}/> Подтверждаю привязку отсканированного КИЗ к заказу {postingNumber}.</label>
   <label><input type="checkbox" checked={exterior} disabled={busy} onChange={e=>setExterior(e.target.checked)}/> КИЗ читается снаружи изделия или упаковки.</label>
   <label><input type="checkbox" checked={packaging} disabled={busy} onChange={e=>setPackaging(e.target.checked)}/> Дополнительная упаковка по требованиям Ozon не обязательна.</label>
   <button style={primary} type="button" disabled={busy||!state?.enabled||state.actualStatus!=="awaiting_deliver"||!bindConfirmed||!exterior||!packaging} onClick={()=>void run(()=>action("bind",{confirmed:true,exteriorConfirmed:true,packagingConfirmed:true}))}>Привязать КИЗ к Ozon</button>
  </>}
  {stage==="bound"&&<><b>Ввод КИЗ и привязка Ozon подтверждены.</b><small>{state?.noLabelConfirmed?"Для этого товара дополнительная транспортная этикетка не требуется при подтверждённых условиях упаковки.":"Перед передачей проверьте читаемость КИЗ снаружи и условия упаковки. Обычная транспортная этикетка доступна."}</small></>}
  {["review","binding_review"].includes(stage??"")&&<small>Нужна сверка документа или привязки. Повторная отправка из ERP не доступна; до подтверждения передачу не завершать.</small>}
  {stage!=="bound"&&<small>Транспортная этикетка остаётся обычным вариантом; обязательная маркировка всё равно должна быть подтверждена.</small>}
 </div>
}


export function PilotHatModal({postingNumber,onClose,onState}:{postingNumber:string;onClose:()=>void;onState:(s:PilotReply|null)=>void}){
 const closeRef=useRef<HTMLButtonElement>(null),returnFocus=useRef<HTMLElement|null>(null);
 useEffect(()=>{returnFocus.current=document.activeElement instanceof HTMLElement?document.activeElement:null;closeRef.current?.focus();const old=document.body.style.overflow;document.body.style.overflow="hidden";return()=>{document.body.style.overflow=old;returnFocus.current?.focus()}},[]);
 useEffect(()=>{const close=(e:KeyboardEvent)=>{if(e.key==="Escape")onClose()};window.addEventListener("keydown",close);return()=>window.removeEventListener("keydown",close)},[onClose]);
 return <div className="fbs-hat-pilot-backdrop" role="presentation"><section role="dialog" aria-modal="true" aria-labelledby="fbs-hat-pilot-title" className="fbs-hat-pilot-modal">
  <header className="fbs-hat-pilot-modal__header"><div><h3 id="fbs-hat-pilot-title">Требуется подпись</h3><small>Ozon FBS · {postingNumber}</small></div><button type="button" ref={closeRef} style={btn} onClick={onClose}>Закрыть</button></header>
  <PilotHatTask key={postingNumber} postingNumber={postingNumber} autoScan onState={onState}/>
 </section></div>
}
