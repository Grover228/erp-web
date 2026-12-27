import { useEffect, useRef, useState } from 'react';
import { supabase } from '../supabase';
import { edoInvokeErrorMessage } from './edoInvokeError.mjs';

const endpoint = 'chz-paid-cis-oct2026-report';
const states = new Set(['creating','created','uncertain','report_pending','report_complete','terminal']);
type Data = { status?: string; remoteStatus?: string; lastCheckedAt?: string; summary?: {schemaVerified:false; reviewRequired:true}; createAllowed:boolean; reportOnly:true; readOnlyBusinessData:true; legalReady:false; sendEnabled:false };
function valid(d: any): d is Data {
  return d?.reportOnly===true && d?.readOnlyBusinessData===true && d?.legalReady===false && d?.sendEnabled===false && typeof d.createAllowed==='boolean' &&
    (!d.status || states.has(d.status)) && (d.status!=='report_complete' || (d.summary?.schemaVerified===false && d.summary?.reviewRequired===true));
}
export default function ChzOctoberDetailReview(){
  const [data,setData]=useState<Data|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const lock=useRef(false),mounted=useRef(true);
  async function run(action:'detail_state'|'detail_create_report'|'detail_refresh_report'|'detail_download_report'){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try {
      const body=action==='detail_create_report'?{action,confirmed:true}:{action};
      const {data:d,error:e}=await supabase.functions.invoke(endpoint,{body});
      if(e)throw Error(await edoInvokeErrorMessage(e));
      if(action==='detail_download_report'){
        if(!(d instanceof Blob)||d.size<=0||d.size>8*1024*1024||d.type!=='application/octet-stream') throw Error('Архив отчёта не подтверждён');
        const url=URL.createObjectURL(d);
        const link=document.createElement('a'); link.href=url;link.download='paid-cis-detail-2026-10.zip';
        document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),2000);
      } else {
        if(!valid(d))throw Error('Ответ отчёта не подтверждён');
        if(mounted.current)setData(d);
      }
    } catch(e) {
      if(mounted.current){if(action==='detail_state')setData(null);else setError(e instanceof Error?e.message:'Отчёт не подтверждён');}
    } finally {lock.current=false;if(mounted.current)setBusy(false);}
  }
  useEffect(()=>{mounted.current=true;void run('detail_state');return()=>{mounted.current=false}},[]);
  if(!data)return null;
  return <section aria-label="Начисления по чёрным бини 56" style={{display:'grid',gap:8,padding:14,border:'1px solid #cbd5e1',borderRadius:14,marginTop:12}}>
    <b>Начисления по чёрным бини 56 · октябрь 2026</b>
    <p>Разовая выгрузка по товару 04621208023002. Не создаёт заказов кодов, документов на подпись или финансовых операций.</p>
    {!data.status && data.createAllowed && <button type="button" disabled={busy} onClick={()=>void run('detail_create_report')}>Запросить детализацию начислений</button>}
    {!data.status && !data.createAllowed && <p>Запрос отчёта пока отключён.</p>}
    {['created','report_pending'].includes(data.status||'') && <><p role="status">Честный знак формирует отчёт.</p><button type="button" disabled={busy} onClick={()=>void run('detail_refresh_report')}>Проверить готовность детализации</button></>}
    {data.status==='creating' && <p>Запрос уже начат.</p>}
    {data.status==='uncertain' && <p role="alert">Ответ на запрос отчёта не подтверждён. Повторный запрос заблокирован.</p>}
    {data.status==='terminal' && <p role="alert">Отчёт не сформирован. Повторный запрос заблокирован.</p>}
    {data.status==='report_complete' && <><p role="status">Оригинал отчёта получен. Его формат требует проверки.</p><button type="button" disabled={busy} onClick={()=>void run('detail_download_report')}>Скачать оригинал отчёта</button></>}
    {busy && <p role="status">Проверяем отчёт…</p>}{error && <p role="alert">{error}</p>}
  </section>;
}
