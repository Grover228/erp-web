import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {edoInvokeErrorMessage} from './edoInvokeError.mjs';
import {canReviewOperatorAuthority,validOperatorAuthorityResponse} from './edoOperatorAuthorityView.mjs';
const endpoint='edo-operator-authority-review';
const names:Record<string,string>={ACTIVE:'Действительна',CREATED:'Создана',PROCESSING:'На проверке',EXPIRED:'Истекла',REVOKED:'Отозвана',REJECTED:'Не зарегистрирована',NONE:'Не удалось проверить',unknown:'Неизвестно'};
export default function EdoOperatorAuthorityReview({row,documentKey,disabled}:{row:any;documentKey:string;disabled:boolean}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<any>(null);const live=useRef(true),lock=useRef(false);
 useEffect(()=>{live.current=true;return()=>{live.current=false}},[]);
 async function review(){
  if(disabled||lock.current||!canReviewOperatorAuthority(row,documentKey))return;lock.current=true;setBusy(true);setError('');setResult(null);
  try{const {data,error:e}=await supabase.functions.invoke(endpoint,{body:{action:'review_mchd',documentKey}});if(e)throw Error(await edoInvokeErrorMessage(e));if(!validOperatorAuthorityResponse(data,documentKey))throw Error('Ответ оператора не подтверждён.');if(live.current)setResult(data);}
  catch(e){if(live.current)setError(e instanceof Error?e.message:'Доверенность недоступна')}finally{lock.current=false;if(live.current)setBusy(false)}
 }
 if(!canReviewOperatorAuthority(row,documentKey))return null;
 return <div className="edo-archive__detail"><b>Полномочия представителя</b><button type="button" disabled={disabled||busy} onClick={()=>void review()}>{busy?'Проверяем полномочия…':'Проверить доверенность у оператора ЭДО'}</button>
 {result&&<><p role="status">{result.operatorAuthorityAtSignatureConfirmed?'Оператор подтвердил действительную доверенность на дату подписания; документ, доверитель и представитель совпали.':'Полное подтверждение полномочий не получено.'}</p><small>Статус оператора: {names[result.status]}. Сведения о периоде действия: {result.dateRangeConfirmed?'совпали':'не подтверждены'}.</small><small>Оригинал: {result.exactDocument&&result.sourceFilenameMatch&&result.documentTypeMatch?'совпал':'не подтверждён'}. Доверитель и представитель: {result.principalMatch&&result.representativeMatch&&result.delegationIdMatch?'совпали':'не подтверждены'}.</small></>}
 {error&&<p role="alert" className="edo-archive__warn">{error}</p>}
 <small>Это сведения оператора на дату подписи, а не независимая проверка реестра ФНС или доверенной цепочки сертификата. Подпись здесь отключена.</small></div>
}
