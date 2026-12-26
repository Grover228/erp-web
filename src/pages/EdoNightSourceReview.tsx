import {useEffect,useRef,useState} from 'react';
import EdoOperatorAuthorityReview from './EdoOperatorAuthorityReview';
import {supabase} from '../supabase';
import {decodeBytes,hashBytes} from '../integrations/edoRepresentativeCryptoReview.mjs';
import {edoInvokeErrorMessage} from './edoInvokeError.mjs';
import {verifyNightSource,sourceRoutes,actManualReview,ACT_CABINET_URL} from './edoNightReview.mjs';
export default function EdoNightSourceReview({row,documentKey,disabled}:{row:any;documentKey:string;disabled:boolean}){
 const [busy,setBusy]=useState(false),[err,setErr]=useState(''),[download,setDownload]=useState<{url:string;name:string;sig:string}|null>(null);
 const live=useRef(true),lock=useRef(false),urls=useRef<string[]>([]);
 const clear=()=>{urls.current.forEach(x=>URL.revokeObjectURL(x));urls.current=[]};
 useEffect(()=>{live.current=true;return()=>{live.current=false;clear()}},[]);
 async function getSource(){
  if(disabled||lock.current)return;lock.current=true;setBusy(true);setErr('');clear();setDownload(null);
  try{
   const route=sourceRoutes[row.sourceKind as keyof typeof sourceRoutes];if(!route)throw Error("Источник не поддерживается");
   const {data,error}=await supabase.functions.invoke(route.endpoint,{body:{action:route.action,documentKey,[route.selector]:row.sourceSelector}});
   if(error)throw Error(await edoInvokeErrorMessage(error));
   if(!verifyNightSource(data,row,documentKey))throw Error('Ответ источника не соответствует выбранному документу.');
   const content=decodeBytes(data.contentBase64,2*1024*1024),sig=decodeBytes(data.signatureBase64,256*1024);
   if(await hashBytes(content)!==(row.sourceKind==='act'?data.sellerPdfHash:data.sellerXmlHash)||await hashBytes(sig)!==data.sellerSignatureHash)throw Error('Хэши полученных файлов не совпали.');
   if(!live.current)return;
   urls.current=[URL.createObjectURL(new Blob([content],{type:row.sourceKind==='act'?'application/pdf':'application/xml'})),URL.createObjectURL(new Blob([sig],{type:'application/pkcs7-signature'}))];
   setDownload({url:urls.current[0],name:data.sellerFilename,sig:urls.current[1]});
  }catch(e){if(live.current)setErr(e instanceof Error?e.message:'Оригинал недоступен')}finally{lock.current=false;if(live.current)setBusy(false)}
 }
 const manualAct=actManualReview(row);
 return <div className="edo-archive__detail">
  <b>{row.label}</b><p>{row.sourceKind==='act'?'Сальдо на дату акта':row.sourceKind==='return'?'Оценка возвращаемого товара':'Стоимость услуги'}: {(row.totalMinor/100).toLocaleString('ru-RU',{minimumFractionDigits:2})} ₽</p>
  <p>{row.evidence}</p><p><b>Сверка:</b> {row.difference}</p><small>Снимок аудита: {row.asOf}. Не юридическая готовность.</small>
  <button type="button" disabled={busy||disabled} onClick={()=>void getSource()}>{busy?'Получаем оригинал…':'Получить точный оригинал и ЭП'}</button>
  {err&&<p role="alert" className="edo-archive__warn">{err}</p>}
  {download&&<><p role="status">Оригинал и ЭП получены; контроль хэшей совпал. Подпись продавца и полномочия ещё проверяются.</p><div className="edo-archive__review-actions"><a href={download.url} download={download.name}>Скачать оригинал</a><a href={download.sig} download={download.name+'.sig'}>Скачать подпись продавца</a></div></>}
  <EdoOperatorAuthorityReview row={row} documentKey={documentKey} disabled={disabled||busy}/>
  {manualAct?<section className="edo-archive__detail"><b>Акт сверки · отдельный маршрут</b>
   {manualAct.signatureMathVerified&&<p>Математическая подпись исходного PDF проверена. Независимые полномочия подписанта не подтверждены.</p>}
   {manualAct.ownerBalanceAccepted&&<p>Владелец признал сальдо своим. Это не независимая сверка и не оплата.</p>}
   <p>Подписание PDF через опубликованный API не поддерживается. В официальном кабинете: {manualAct.cabinet}. Сверьте этот точный акт; подпись только вашим Рутокеном.</p>
   <a className="edo-archive__primary" href={ACT_CABINET_URL} target="_blank" rel="noopener noreferrer">Открыть официальный кабинет</a>
   <small>После самостоятельного подписания обновите архив ЭДО. В ERP статус меняется только по подтверждению оператора.</small>
  </section>:<small>Нет юридических действий. Подписание здесь отключено.</small>}
 </div>
}
