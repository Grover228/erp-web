import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {xmlSelfTestCapability,xmlSelfTestResult} from './edoXmlSelfTest.mjs';

// The service tab mounts this only for a confirmed active ERP admin. The Edge
// enforces the exact owner and supplies capability; other roles see no test UI.
// Neither capability nor a test runs on load of the signing/archive view.
export default function EdoXmlSelfTest({userId}:{userId:string}){
 const [cap,setCap]=useState<ReturnType<typeof xmlSelfTestCapability>>(null),[busy,setBusy]=useState(false),[error,setError]=useState(false),[result,setResult]=useState<ReturnType<typeof xmlSelfTestResult>>(null);
 const generation=useRef(0),lock=useRef(false);
 useEffect(()=>{
  const g=++generation.current;setCap(null);setBusy(false);setError(false);setResult(null);lock.current=false;
  async function capability(){try{
   const r=await supabase.functions.invoke('edo-verified-historical-1',{body:{action:'self_test_capability'}});
   if(g===generation.current&&!r.error)setCap(xmlSelfTestCapability(r.data));
  }catch{/* No exact owner capability: keep the tool hidden. */}}
  // Deferring until the current mount avoids duplicate development StrictMode probes.
  const timer=window.setTimeout(()=>void capability(),0);
  return()=>{window.clearTimeout(timer);generation.current++;};
 },[userId]);
 async function run(){
  if(!cap||lock.current)return;lock.current=true;const g=generation.current;setBusy(true);setError(false);setResult(null);
  try{
   const response=await supabase.functions.invoke('edo-verified-historical-1',{body:{action:'self_test',documentKey:cap.documentKey}});
   if(response.error)throw Error();
   const next=xmlSelfTestResult(response.data);if(!next)throw Error();
   if(g===generation.current)setResult(next);
  }catch{if(g===generation.current)setError(true);}
  finally{if(g===generation.current){lock.current=false;setBusy(false);}}
 }
 if(!cap)return null;
 return <section aria-label="Диагностика формирования XML ЭДО" className="edo-archive__detail" style={{padding:16,background:"var(--card-bg,#fff)",color:"var(--text,#172033)",border:"1px solid var(--border,#cbd5e1)",borderRadius:14,display:"grid",gap:8}}>
  <b>Формирование XML ЭДО Лайт</b>
  <small>Проверка на вымышленных примерах: без оператора ЭДО, реальных документов, подписи и отправки.</small>
  <button type="button" disabled={busy} onClick={()=>void run()} style={{justifySelf:"start",maxWidth:"100%",whiteSpace:"normal",padding:"8px 12px",borderRadius:8,border:"1px solid #64748b"}}>{busy?'Проверяю…':'Проверить формирование XML'}</button>
  {error&&<p role="alert">Проверка не подтверждена. Готовность реальных документов не изменилась.</p>}
  {result&&<div role="status"><b>{result.ok?'Проверка XML пройдена':'Проверка XML не пройдена'} · {result.passed} из {result.total}</b><ul style={{paddingLeft:18,margin:"6px 0"}}>{result.checks.map(check=><li key={check.label}>{check.passed?'✓':'Не пройдено:'} {check.label}</li>)}</ul><small>Это технический тест, не разрешение на подпись. Готовность реальных документов не изменилась.</small></div>}
 </section>;
}
