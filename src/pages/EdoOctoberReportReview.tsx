import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {edoInvokeErrorMessage} from './edoInvokeError.mjs';
const ENDPOINT='chz-paid-cis-oct2026-report';
type Summary={paidCodes:number;freeCodes:number;netMinor:number;paidCountDifference:number;netDifferenceMinor:number;correctionsAfterClose:number;correctionsWithinPeriod:number;exactBusinessAmountMatch:boolean;requiresCorrectionReview:boolean;legalReady:false;sendEnabled:false};
type Data={readOnlyBusinessData:true;reportOnly:true;legalReady:false;sendEnabled:false;status?:'creating'|'created'|'uncertain'|'report_pending'|'report_complete'|'terminal';remoteStatus?:string;http?:number|null;lastCheckedAt?:string|null;summary?:Summary|null};
const statuses=new Set(['creating','created','uncertain','report_pending','report_complete','terminal']);
const fmt=(n:number)=>(n/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
function validate(d:any):d is Data{if(!(d?.readOnlyBusinessData===true&&d.reportOnly===true&&d.legalReady===false&&d.sendEnabled===false&&(!d.status||statuses.has(d.status))))return false;if(d.status!=='report_complete')return true;const s=d.summary;return !!s&&s.legalReady===false&&s.sendEnabled===false&&['paidCodes','freeCodes','netMinor','paidCountDifference','netDifferenceMinor','correctionsAfterClose','correctionsWithinPeriod'].every(k=>Number.isSafeInteger(s[k]))&&typeof s.exactBusinessAmountMatch==='boolean'&&typeof s.requiresCorrectionReview==='boolean';}
export default function EdoOctoberReportReview({disabled=false}:{disabled?:boolean}){
 const [data,setData]=useState<Data|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');const lock=useRef(false),mounted=useRef(true);
 async function run(action:'state'|'create_report'|'refresh_report'){if(lock.current||(disabled&&action!=='state'))return;lock.current=true;setBusy(true);setError('');try{const body=action==='create_report'?{action,confirmed:true}:{action};const {data:d,error:e}=await supabase.functions.invoke(ENDPOINT,{body});if(e)throw Error(await edoInvokeErrorMessage(e));if(!validate(d))throw Error('Ответ отчёта не подтверждён');if(mounted.current)setData(d);}catch(e){if(mounted.current){if(action==='state')setData(null);else setError(e instanceof Error?e.message:'Отчёт не подтверждён');}}finally{lock.current=false;if(mounted.current)setBusy(false);}}
 useEffect(()=>{mounted.current=true;void run('state');return()=>{mounted.current=false}},[]);
 // The protected owner-only endpoint denies other accounts; don't display an access-denied widget.
 if(!data)return null;const state=data.status;const summary=data.status==='report_complete'?data.summary:null;
 return <section className="edo-package__result" aria-label="Сверка начислений ЦРПТ"><b>Начисления ЦРПТ · октябрь 2026</b><p>Разовая выгрузка из Честного знака для сверки количества и стоимости кодов. Заказы, маркировка и финансы не изменяются.</p>
 {!state&&<button type="button" className="edo-archive__primary" disabled={disabled||busy} onClick={()=>void run('create_report')}>Запросить отчёт за октябрь</button>}
 {['created','report_pending'].includes(state||'')&&<><p role="status">Отчёт запрошен. {data.remoteStatus==='COMPLETED'?'Получаем готовую выгрузку.':'Обрабатывается в Честном знаке.'}</p><button type="button" disabled={disabled||busy} onClick={()=>void run('refresh_report')}>Проверить готовность отчёта</button></>}
 {state==='creating'&&<p role="status">Запрос уже начат. Повторное создание заблокировано.</p>}{state==='uncertain'&&<p role="alert">Ответ создания отчёта не подтверждён. Повторно не заказываем; нужна проверка в личном кабинете.{data.http?` HTTP ${data.http}.`:''}</p>}{state==='terminal'&&<p role="alert">Отчёт не сформирован. Повторное создание заблокировано.</p>}
 {summary&&<div role="status"><b>{summary.exactBusinessAmountMatch?'Количество и сумма совпали':'Требуется дополнительная сверка'}</b><p>Платных кодов: {summary.paidCodes}; бесплатных: {summary.freeCodes}; начислено без НДС: {fmt(summary.netMinor)}.</p><p>Разница: {summary.paidCountDifference} кодов, {fmt(summary.netDifferenceMinor)}. {summary.requiresCorrectionReview?`Корректировки: ${summary.correctionsAfterClose} / ${summary.correctionsWithinPeriod}.`:''}</p><small>Это сверка начислений, не юридическая готовность УПД к подписи.</small></div>}
 {busy&&<p role="status">Проверяем отчёт…</p>}{error&&<p role="alert">{error}</p>}
 </section>;
}
