import {invokeChzFbo,type QrSelection} from "./OzonFboChzPilot";
import {useCallback,useEffect,useId,useRef,useState} from "react";
import {Html5Qrcode} from "html5-qrcode";
import {supabase} from "../supabase";
import {parseBatchCode,verifiedBatch,emptyPacking,addPack,closeBox,summarizePacking,restorePacking,planVariance} from "./ozonFboPacking.mjs";
import type {Packing,Route} from "./ozonFboPacking.mjs";
import OzonFboSupplyPreview from "./OzonFboSupplyPreview";
const panel={background:"#fff",border:"1px solid #e2e8f0",borderRadius:14,padding:14,display:"grid",gap:10} as const;
const btn={border:"1px solid #cbd5e1",background:"#fff",borderRadius:10,padding:"12px",fontWeight:750,color:"#0f172a",cursor:"pointer"} as const;
const primary={...btn,background:"#005bff",color:"#fff",border:0};
const routeNames:Record<Route,string>={warehouse:"Обычная поставка FBO",pvz_direct:"Прямое размещение в ПВЗ / ППЗ",pvz_crossdock:"Размещение в ПВЗ / ППЗ кросс-докингом"};
function Camera({onScan,onError}:{onScan:(s:string)=>void;onError:(s:string)=>void}){
 const id="packing-"+useId().replace(/[^a-zA-Z0-9-]/g,"");
 const scanRef=useRef(onScan),errorRef=useRef(onError);scanRef.current=onScan;errorRef.current=onError;
 useEffect(()=>{
  let cancelled=false;const scanner=new Html5Qrcode(id);
  const start=scanner.start({facingMode:"environment"},{fps:8,qrbox:{width:220,height:220}},s=>{if(!cancelled)scanRef.current(s)},()=>{}).catch(e=>{if(!cancelled)errorRef.current("Камера: "+String(e));});
  return ()=>{cancelled=true;void start.then(async()=>{try{if(scanner.isScanning)await scanner.stop();}catch{}try{scanner.clear();}catch{}})};
 },[id]);
 return <div id={id} style={{width:"100%",maxWidth:420,margin:"0 auto",overflow:"hidden",borderRadius:12}}/>;
}
export default function OzonFboPackingTest({initialPlanId="",onBack,mobile=false}:{initialPlanId?:string;onBack?:()=>void;mobile?:boolean}){
 const [draft,setDraft]=useState<Packing>(emptyPacking),draftRef=useRef(draft),[ready,setReady]=useState(false),storageKey=useRef(""),[busy,setBusy]=useState(false),lock=useRef(false),[camera,setCamera]=useState(false),[manual,setManual]=useState(""),[error,setError]=useState(""),[notice,setNotice]=useState(""),[preview,setPreview]=useState(false);
 const last=useRef({text:"",time:0}),alive=useRef(true),[savedId,setSavedId]=useState(""),[saving,setSaving]=useState(false);
 const [plans,setPlans]=useState<QrSelection[]>([]),[planId,setPlanId]=useState(initialPlanId),baseStorageKey=useRef("");
 const plan=plans.find(p=>p.id===planId);
 const [acceptDifference,setAcceptDifference]=useState(false);
 useEffect(()=>{if(ready)void invokeChzFbo({action:"list"}).then(r=>setPlans((r.documents||[]).filter((d:QrSelection)=>d.summary.plan&&d.status==="draft"&&!d.summary.ozonDraftId&&!d.summary.ozonAttemptAt&&!d.summary.externalPvz))).catch(e=>setError(String(e)));},[ready]);
 async function saveSelection(){
  if(saving||lock.current||!draftRef.current.boxes.length||draftRef.current.current.length||!!planId&&!plan)return;
  setSaving(true);setError("");setNotice("");
  try{
   const d=draftRef.current;
   const changed=plan?.summary.plan&&(plan.summary.plan.boxes.length!==d.boxes.length||d.boxes.some((box,i)=>(plan.summary.plan?.boxes[i]?.quantity!==undefined&&box.packs.reduce((n,p)=>n+p.quantity,0)!==plan.summary.plan.boxes[i].quantity)||box.packs.length!==plan.summary.plan?.boxes[i]?.packs||box.packs.some(p=>p.article!==plan.summary.plan?.boxes[i]?.article)));
   if(changed&&!acceptDifference&&!window.confirm("План: "+plan.summary.plan.boxes.map(b=>b.quantity??"—").join(" / ")+" шт. Факт: "+d.boxes.map(b=>b.packs.reduce((n,p)=>n+p.quantity,0)).join(" / ")+" шт. Сохранить фактический состав?"))return;
   const result=await invokeChzFbo({action:"save_selection",route:d.route,boxes:d.boxes.map(b=>b.packs.map(p=>p.id)),...(planId?{planId,replaceConfirmed:true,acceptPlanDifference:!!changed}:{})});
   if(!result?.document?.id)throw Error("Сервер не подтвердил заявку.");
   setSavedId(result.document.id);setNotice("Заявка сохранена. Откройте Ozon → Склад → Поставки FBO на ноутбуке.");
  }catch(e){setError(e instanceof Error?e.message:"Не удалось сохранить заявку.");}finally{setSaving(false);}
 }
 const audioRef=useRef<AudioContext|null>(null);
 const [soundStatus,setSoundStatus]=useState<"idle"|"ready"|"unavailable">("idle");
 // Mobile browsers require audio to be unlocked directly by a user gesture.
 const unlockSound=useCallback(()=>{
  try {
   const AudioCtor=window.AudioContext||(window as Window & {webkitAudioContext?:typeof AudioContext}).webkitAudioContext;
   if(!AudioCtor){setSoundStatus("unavailable");return;}
   const ctx=audioRef.current??new AudioCtor();audioRef.current=ctx;
   if(ctx.state==="running"){setSoundStatus("ready");return;}
   void ctx.resume().then(()=>{if(audioRef.current===ctx&&alive.current)setSoundStatus(ctx.state==="running"?"ready":"unavailable");}).catch(()=>{if(audioRef.current===ctx&&alive.current)setSoundStatus("unavailable");});
  }catch{setSoundStatus("unavailable");}
 },[]);
 const beep=useCallback(()=>{
  try{
   const ctx=audioRef.current;
   if(!ctx||ctx.state!=="running"){setSoundStatus("unavailable");return;}
   const osc=ctx.createOscillator(),gain=ctx.createGain(),now=ctx.currentTime;
   osc.type="sine";osc.frequency.setValueAtTime(1150,now);
   gain.gain.setValueAtTime(0.001,now);gain.gain.exponentialRampToValueAtTime(0.22,now+0.012);gain.gain.exponentialRampToValueAtTime(0.001,now+0.15);
   osc.connect(gain);gain.connect(ctx.destination);
   osc.onended=()=>{osc.disconnect();gain.disconnect();};
   osc.start(now);osc.stop(now+0.16);
  }catch{setSoundStatus("unavailable");}
 },[]);
 useEffect(()=>()=>{const ctx=audioRef.current;audioRef.current=null;if(ctx&&ctx.state!=="closed")void ctx.close().catch(()=>{});},[]);
 useEffect(()=>{alive.current=true;let active=true;void supabase.auth.getUser().then(({data,error})=>{if(!active)return;if(error||!data.user){setError("Требуется вход в ERP");return;}baseStorageKey.current="erp:fbo-packing:v2:"+data.user.id;storageKey.current=baseStorageKey.current+(initialPlanId?":plan:"+initialPlanId:"");let next={...emptyPacking(),route:"warehouse" as Route};try{localStorage.removeItem("erp:fbo-packing-test:v1:"+data.user.id);const saved=localStorage.getItem(storageKey.current);if(saved)next=restorePacking(saved);}catch{setError("Локальное сохранение недоступно");}draftRef.current=next;setDraft(next);setReady(true);});return()=>{active=false;alive.current=false;};},[]);
 const commit=useCallback((next:Packing)=>{draftRef.current=next;setDraft(next);setPreview(false);setSavedId("");setAcceptDifference(false);try{localStorage.setItem(storageKey.current,JSON.stringify(next));}catch{setError("Не удалось сохранить черновик на телефоне");}},[]);
 const scan=useCallback(async(raw:string)=>{
  if(lock.current||!storageKey.current)return;
  if(raw===last.current.text&&Date.now()-last.current.time<1800)return;
  last.current={text:raw,time:Date.now()};lock.current=true;setBusy(true);setError("");setNotice("");
  try{
   const code=parseBatchCode(raw);
   if([...draftRef.current.current,...draftRef.current.boxes.flatMap(b=>b.packs)].some(p=>p.number===code))throw Error("Пачка уже учтена в этом черновике");
   if(mobile){
    const r=await invokeChzFbo({action:"inspect_pack",number:code});
    if(!r?.pack?.id)throw Error("ERP не подтвердила готовность пачки");
    if(!alive.current)return;
    commit(addPack(draftRef.current,r.pack));setNotice(r.pack.number+" · "+r.pack.quantity+" шт. добавлено");setManual("");beep();try{navigator.vibrate?.(90)}catch{};return;
   }
   const b=await supabase.from("production_batches").select("id,batch_number,production_order_id,status,current_operation_order,quantity,completed_quantity").eq("batch_number",code).single();
   if(b.error)throw Error("Пачка не найдена или недоступна: "+code);
   const [o,ops]=await Promise.all([supabase.from("production_orders").select("id,product:products(name,article)").eq("id",b.data.production_order_id).single(),supabase.from("production_order_operations").select("sort_order").eq("production_order_id",b.data.production_order_id)]);
   if(o.error||ops.error)throw Error("Не удалось проверить производство");
   const order={...o.data,product:Array.isArray(o.data.product)?o.data.product[0]:o.data.product};
   const pack=verifiedBatch(b.data,order,ops.data||[]);
   if(!alive.current)return;
   commit(addPack(draftRef.current,pack));setNotice(pack.number+" · "+pack.quantity+" шт. добавлено");setManual("");
   beep();try{navigator.vibrate?.(90);}catch{}
  }catch(e){if(alive.current)setError(e instanceof Error?e.message:"Ошибка сканирования");}finally{lock.current=false;if(alive.current)setBusy(false);}
 },[commit,beep,mobile]);
 const summary=summarizePacking(draft),planned=plan?.summary.plan?.boxes;
 const variance=planVariance(planned,draft.boxes,draft.current);
 const differs=!!planned&&draft.boxes.length>0&&(draft.boxes.length!==planned.length||draft.boxes.some((b,i)=>!planned[i]||b.packs.length!==planned[i].packs||b.packs.some(p=>p.article!==planned[i].article)||(planned[i].quantity!==undefined&&b.packs.reduce((n,p)=>n+p.quantity,0)!==planned[i].quantity)));
 const currentQty=draft.current.reduce((s,p)=>s+p.quantity,0);
 return <div style={{display:"grid",gap:12,minWidth:0,maxWidth:720,margin:"0 auto"}}>
  <section style={panel}>{onBack&&<button type="button" style={{...btn,justifySelf:"start"}} onClick={onBack}>← К поставкам</button>}<b style={{fontSize:20}}>{plan?"Поставка · "+plan.summary.plan?.destination:"Комплектация коробок FBO"}</b>{!mobile&&!initialPlanId&&<div style={{color:"#92400e",background:"#fffbeb",padding:10,borderRadius:8,fontSize:13}}>Сканируйте на телефоне, закрывайте коробки и сохраните заявку на сервере. На ноутбуке откройте её в поставках FBO, оформите Ozon и подпишите ввод кодов в оборот.</div>}
   {!mobile&&!initialPlanId&&<label>План поставки<select value={planId} disabled={!ready||busy||saving} style={{...btn,width:"100%"}} onChange={e=>{const id=e.target.value;setCamera(false);setPlanId(id);storageKey.current=baseStorageKey.current+(id?":plan:"+id:"");let next=emptyPacking();try{const raw=localStorage.getItem(storageKey.current);if(raw)next=restorePacking(raw);}catch{}commit(next);}}><option value="">Без плана · свободная комплектация</option>{plans.map(p=><option key={p.id} value={p.id}>{p.summary.plan?.destination} · {p.summary.plan?.boxes.length} коробки</option>)}</select></label>}
   {plan?.summary.plan&&<div style={{background:"#eff6ff",padding:10,borderRadius:8}}><b>{plan.summary.plan.destination}</b><div>Сдача: {plan.summary.plan.dropoff}</div>{plan.summary.plan.boxes.map((b,i)=><div key={i}>Коробка {i+1}: {b.name} · План {b.quantity??"—"} шт. · Факт {draft.boxes[i]?.packs.reduce((n,p)=>n+p.quantity,0)??(i===draft.boxes.length?draft.current.reduce((n,p)=>n+p.quantity,0):0)} шт.</div>)}<small>Факт считается только по сканам, в Ozon уйдёт факт.</small></div>}
   {!mobile&&!initialPlanId&&<label>Способ поставки (план)<select disabled={!ready||busy||!!planId} value={draft.route} onChange={e=>commit({...draftRef.current,route:e.target.value as Route})} style={{...btn,width:"100%",marginTop:5}}>{Object.entries(routeNames).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>}
   {draft.route!=="warehouse"&&<small>Для размещения в ПВЗ требуются уникальные этикетки Ozon на каждом товаре. QR пачек — только внутренний учёт. Доступность и тарифы проверяются перед реальной заявкой.</small>}
  </section>
  <section style={panel}><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",flexWrap:"wrap",gap:8}}><b>Коробка № {draft.boxes.length+1}</b><b style={{fontSize:23,color:"#15803d"}}>{currentQty} шт.</b></div><div style={{fontWeight:750}}>Пачек в коробке: {draft.current.length}</div>{plan?.summary.plan?.boxes[draft.boxes.length]&&<small>По плану: {plan.summary.plan.boxes[draft.boxes.length].name} · {plan.summary.plan.boxes[draft.boxes.length].quantity??"—"} шт. · {plan.summary.plan.boxes[draft.boxes.length].packs} пачки</small>}<small style={{color:"#64748b"}}>Сканируй пачки, затем закрой коробку.</small>
   <button type="button" disabled={!ready||busy||draft.boxes.length>=30||!!planId&&!plan} onClick={()=>{if(!camera)unlockSound();setCamera(x=>!x);}} style={primary}>{camera?"Выключить камеру":"Включить камеру"}</button>
   {soundStatus==="unavailable"&&<div style={{fontSize:13,color:"#92400e"}}>Звук недоступен. Проверьте громкость мультимедиа. <button type="button" style={btn} onClick={unlockSound}>Включить звук</button></div>}
   {camera&&<Camera onScan={s=>void scan(s)} onError={s=>{setError(s);setCamera(false)}}/>}
   <form onSubmit={e=>{e.preventDefault();unlockSound();void scan(manual)}} style={{display:"flex",gap:8,flexWrap:"wrap"}}><input aria-label="Номер пачки" placeholder="PK-… или содержимое QR" value={manual} onChange={e=>setManual(e.target.value)} style={{...btn,flex:"1 1 150px",minWidth:0}}/><button disabled={!ready||busy||!manual.trim()||!!planId&&!plan} style={btn}>Добавить</button></form>
   <div aria-live="polite">{busy?"Проверяю пачку…":notice&&<span style={{color:"#15803d"}}>{notice}</span>}{error&&<div style={{color:"#b91c1c"}}>{error}</div>}</div>
   {draft.current.map(p=><div key={p.id} style={{display:"flex",alignItems:"center",gap:8,borderTop:"1px solid #e2e8f0",paddingTop:8}}><div style={{flex:1}}><b>{p.name}</b><div style={{fontSize:12}}>{p.number} · {p.article}</div></div><b>{p.quantity} шт.</b><button aria-label={"Убрать "+p.number} type="button" disabled={busy} style={btn} onClick={()=>commit({...draftRef.current,current:draftRef.current.current.filter(x=>x.id!==p.id)})}>×</button></div>)}
   <button type="button" disabled={!ready||busy||!draft.current.length||draft.boxes.length>=30} onClick={()=>{commit(closeBox(draftRef.current));setNotice("Коробка закрыта");setError("");}} style={{...primary,background:"#15803d"}}>Закрыть коробку</button>
  </section>
  <section style={panel}><b>Фактически собрано: коробок — {summary.boxes.length} · пачек — {summary.packCount} · изделий — {summary.quantity}</b>{summary.boxes.map(b=><div key={b.number} style={{borderTop:"1px solid #e2e8f0",paddingTop:8}}><b>Коробка {b.number} · {b.quantity} шт.</b><div>{b.items.map(i=>i.article+" × "+i.quantity).join(" · ")}</div><small>{b.packs.join(", ")}</small></div>)}
   {mobile&&differs&&!draft.current.length&&<div style={{background:"#fff7ed",padding:12,borderRadius:10}}><b>Фактический состав отличается от плана</b><div style={{display:"grid",gap:8,marginTop:8}}>{variance.map(v=><div key={v.article}><b>{v.name}</b><div>План {v.planned} · Факт {v.actual} · <b>{v.difference===0?"Совпадает":v.difference<0?"Не хватает "+(-v.difference):"Сверх плана "+v.difference} шт.</b></div></div>)}</div><label style={{display:"flex",gap:10,alignItems:"center",padding:"10px 0"}}><input type="checkbox" checked={acceptDifference} onChange={e=>setAcceptDifference(e.target.checked)}/> Сохранить фактический состав</label></div>}
   <button type="button" disabled={!ready||busy||saving||!!savedId||!summary.boxes.length||!!draft.current.length||!!planId&&!plan||mobile&&differs&&!acceptDifference} style={primary} onClick={()=>{setCamera(false);void saveSelection()}}>{savedId?"Заявка сохранена":saving?"Сохраняю…":"Сохранить фактический состав"}</button>
   {savedId&&<div style={{background:"#dcfce7",color:"#166534",padding:10,borderRadius:8}}>Готово. На ноутбуке: Ozon → Склад → Поставки FBO → Заявки с телефона.</div>}
   {!mobile&&<button type="button" disabled={!ready||busy||!summary.boxes.length||!!draft.current.length} style={btn} onClick={()=>{setCamera(false);setPreview(true)}}>Предварительная сверка состава</button>}
   {preview&&<div style={{background:"#eff6ff",padding:12,borderRadius:10}}><b>Тестовый состав — не отправлен в Ozon</b><div>{routeNames[draft.route]}</div>{summary.items.map(i=><div key={i.article}>{i.article} — {i.quantity} шт.</div>)}<button type="button" style={{...btn,marginTop:8}} onClick={()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(summary,null,2)],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="fbo-packing-test.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}}>Скачать состав JSON</button></div>}
   {preview&&<OzonFboSupplyPreview draft={draft} />}
   <button type="button" style={btn} disabled={!ready||busy||!draft.boxes.length||!!draft.current.length} onClick={()=>{const last=draftRef.current.boxes.at(-1);if(!last)return;commit({...draftRef.current,boxes:draftRef.current.boxes.slice(0,-1),current:last.packs});}}>Открыть последнюю коробку</button>
   {!mobile&&<button type="button" style={btn} disabled={!ready||busy} onClick={()=>{if(window.confirm("Очистить только локальный тестовый черновик?")){commit({...emptyPacking(),route:"warehouse" as Route});setNotice("");setError("");}}}>Начать новый тест</button>}
  </section>
 </div>;
}
