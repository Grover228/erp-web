import VkPostManagement from './VkPostManagement';
import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
const route='ozon-api-connections?route=vk-user-oauth';
const appId=55009197,groupId=235899081,callback='https://streetstream.ru/api/vk-oauth-callback';
const text:Record<string,string>={post_changed:'Запись изменилась.',duplicate_post:'Такой текст уже опубликован.',photo_mismatch:'Фото не совпало с предпросмотром.',vk_post_mismatch:'ВКонтакте не подтвердил запись.',post_not_enabled:'Публикация не разрешена.',post_text_not_approved:'Текст не совпадает с согласованным.',post_draft_expired:'Предпросмотр истёк.',post_result_unknown:'Результат публикации неизвестен.',post_key_near_expiry:'Ключ VK скоро истечёт. Обновите авторизацию, затем подтвердите черновик заново.',not_enabled:'VK ещё не подтвердил нужные права приложения. Вход временно отключён.',scope_missing:'VK не выдал все права wall, photos и groups. Публикации недоступны.',not_group_admin:'ВКонтакте не подтвердил права администратора сообщества СТРИТСТРИМ.',state_invalid:'Запрос входа истёк или уже использован. Начните заново.',provider_rejected:'VK не подтвердил вход.',provider_unavailable:'VK недоступен. Попробуйте позже.',group_changed:'Подключение сообщества изменилось. Проверьте настройки.',connection_changed:'Настройки изменились. Обновите статус.',refresh_pending:'Обновление авторизации уже выполняется. Обновите статус чуть позже.',reauth_required:'Не удалось обновить авторизацию. Подключите личный аккаунт ВКонтакте заново.',authorization_expired:'Срок авторизации истёк. Подключите личный аккаунт заново.',storage_unavailable:'Серверное подключение недоступно.',auth_required:'Войдите в ERP.',admin_required:'Только администратор ERP может подключить аккаунт.'};
const diagnosticKey='erp-vk-user-oauth-last-error';
const stages:Record<string,string>={exchange_http:'обмен кода на токен',exchange_json:'ответ VK ID',exchange_state:'проверка состояния входа',exchange_access:'формат ключа доступа',exchange_refresh:'формат ключа обновления',exchange_user:'идентификатор пользователя',exchange_expiry:'срок действия ключа',exchange_type:'тип ключа',exchange_scope:'права VK ID',api_permissions:'разрешения VK API',api_identity:'проверка пользователя VK',api_admin:'проверка администратора сообщества',api_settings:'чтение настроек сообщества',save:'сохранение подключения',refresh_exchange:'обновление авторизации',refresh_state:'проверка состояния обновления',refresh_rotation:'проверка новой пары токенов',refresh_identity:'проверка владельца',refresh_save:'сохранение обновлённой авторизации'};
const codes=new Set(['invalid_request','invalid_grant','invalid_client','unauthorized_client','access_denied','unsupported_grant_type','invalid_scope','server_error','temporarily_unavailable']);
function safeCode(v:unknown){return typeof v==='number'&&Number.isSafeInteger(v)&&v>=1&&v<=99999?String(v):typeof v==='string'&&codes.has(v)?v:''}
function readFailure(){try{const v=sessionStorage.getItem(diagnosticKey);if(!v)return '';const b=JSON.parse(v);return text[b.code]?text[b.code]+(stages[b.stage]?' Этап: '+stages[b.stage]+'.':'')+(safeCode(b.providerCode)?' Код VK: '+safeCode(b.providerCode)+'.':''):''}catch{return ''}}
function clearFailure(){try{sessionStorage.removeItem(diagnosticKey)}catch{}}
function errorFrom(b:any){const code=typeof b?.code==='string'&&text[b.code]?b.code:'unknown',stage=typeof b?.stage==='string'&&stages[b.stage]?b.stage:undefined,providerCode=safeCode(b?.providerCode)?b.providerCode:undefined;return Object.assign(new Error(code),{stage,providerCode})}
type Status={enabled:boolean;textPostEnabled:boolean;managementEnabled:boolean;connection:null|{userId:number;active:boolean;needsRefresh:boolean;refreshState:'available'|'pending'|'reauth_required';expiresAt:string;scopes:string[];settingsRead:'unverified'|'supported'|'unsupported'}};
async function call(body:Record<string,unknown>){const {data,error}=await supabase.functions.invoke(route,{body});if(error){const r=await (error as any).context?.json?.().catch(()=>null);throw errorFrom(r)}if(data?.ok!==true)throw errorFrom(data);return data}
const safeMessage=(e:unknown)=>{const x=e as any,code=e instanceof Error?e.message:'unknown',stage=typeof x?.stage==='string'&&stages[x.stage]?x.stage:undefined,providerCode=safeCode(x?.providerCode)?x.providerCode:undefined;if(text[code]){try{sessionStorage.setItem(diagnosticKey,JSON.stringify({code,stage,providerCode}))}catch{}return text[code]+(stage?' Этап: '+stages[stage]+'.':'')+(providerCode!==undefined?' Код VK: '+safeCode(providerCode)+'.':'')}return 'Подключение не подтверждено. Обновите статус.'};
type PilotPost={intentId:string;message:string;messageHash:string;state:'draft'|'claimed'|'accepted'|'rejected'|'unknown';expiresAt:string;postId:number|null;providerCode:number|null;verified:boolean;url?:string};
function parsePilotPost(p:any):PilotPost|null{
 if(p===null)return null;
 if(!p||!['draft','claimed','accepted','rejected','unknown'].includes(p.state)||typeof p.intentId!=='string'||typeof p.message!=='string'||typeof p.messageHash!=='string'||! /^[a-f0-9]{64}$/.test(p.messageHash)||!Number.isFinite(Date.parse(p.expiresAt))||typeof p.verified!=='boolean'||p.postId!==null&&(!Number.isSafeInteger(p.postId)||p.postId<1))throw Error('unknown');
 return {...p,url:p.postId===null?undefined:'https://vk.ru/wall-'+groupId+'_'+p.postId};
}
function VkTextPostPilot(){
 const [mode,setMode]=useState<'pinned'|'owner_drafts'>('pinned'),[post,setPost]=useState<PilotPost|null>(null),[draft,setDraft]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[failed,setFailed]=useState(false),[uncertain,setUncertain]=useState(false);
 const lock=useRef(false);
 function problem(e:unknown){const code=e instanceof Error?e.message:'unknown';return code==='post_not_enabled'?'Публикация не разрешена для этого аккаунта.':code==='post_text_not_approved'?'Текст отличается от согласованного. Вставьте точный текст.':code==='post_draft_expired'?'Предпросмотр истёк. Подготовьте его заново.':code==='post_result_unknown'?'Результат не подтверждён. Не отправляйте повторно, проверьте статус и стену VK.':safeMessage(e)}
 async function read(initial=false){if(lock.current)return;lock.current=true;setBusy(true);try{const r=await call({action:'post_status'});if(r.textPostEnabled!==true)throw Error('post_not_enabled');const p=parsePilotPost(r.post);setMode(r.textPostMode==='owner_drafts'?'owner_drafts':'pinned');setPost(p);setConfirmed(false);if(initial&&p?.state==='draft')setDraft(p.message)}
 catch(e){setFailed(true);setNotice(problem(e))}finally{lock.current=false;setBusy(false)}}
 useEffect(()=>{void read(true)},[]);
 async function prepare(){if(lock.current||!draft.trim()||uncertain||post&&post.state!=='draft')return;lock.current=true;setBusy(true);setFailed(false);setNotice('');setConfirmed(false);
  try{const r=await call({action:'post_prepare',message:draft});if(r.textPostEnabled!==true)throw Error('post_not_enabled');const p=parsePilotPost(r.post);if(!p||p.message!==draft)throw Error('unknown');setPost(p);setNotice('Предпросмотр готов. Запись ещё не опубликована.')}
  catch(e){setFailed(true);setNotice(problem(e))}finally{setBusy(false);lock.current=false}}
 async function publish(){if(lock.current||post?.state!=='draft'||post.message!==draft||!confirmed||uncertain)return;lock.current=true;setBusy(true);setConfirmed(false);setFailed(false);setNotice('');
  try{const r=await call({action:'post_confirm',confirm:true,intentId:post.intentId,messageHash:post.messageHash});if(r.textPostEnabled!==true)throw Error('post_not_enabled');const p=parsePilotPost(r.post);if(!p||p.intentId!==post.intentId||p.state==='draft')throw Error('post_result_unknown');setPost(p);setNotice('Попытка завершена. Повторная отправка отключена.')}
  catch(e){setUncertain(true);setFailed(true);setNotice(problem(e)+' Повторять отправку не нужно; сначала проверьте статус.')}
  finally{setBusy(false);lock.current=false}}
 const editable=!uncertain&&(!post||post.state==='draft');
 const canNew=mode==='owner_drafts'&&(post?.state==='accepted'||post?.state==='rejected')&&!uncertain;
 return <div className="connection-inner" aria-label="Текстовая публикация ВКонтакте">
  <h3>{mode==='pinned'?'Одна пробная текстовая запись':'Текстовые публикации'}</h3><p>Сообщество СТРИТСТРИМ (vk.ru/streetstream13). Одна попытка на согласованный текст, без фото и закрепления. Автопубликации отключены.</p>
  {canNew&&<button className="connection-button" type="button" disabled={busy} onClick={()=>{setPost(null);setDraft('');setConfirmed(false);setNotice('')}}>Новый черновик</button>}
  {editable&&<><label>Текст записи<textarea aria-label="Текст записи ВКонтакте" value={draft} rows={5} maxLength={4000} style={{width:'100%',boxSizing:'border-box'}} disabled={busy} onChange={e=>{setDraft(e.target.value);setConfirmed(false)}}/></label>
  <button className="connection-button" type="button" disabled={busy||!draft.trim()} onClick={()=>void prepare()}>Подготовить предпросмотр</button></>}
  {post?.state==='draft'&&<><p>Будет опубликовано от имени сообщества:</p><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',margin:0,fontFamily:'inherit'}}>{post.message}</pre>
   {editable&&post.message===draft&&<><label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Подтверждаю публикацию именно этого текста для всех подписчиков сообщества</label>
   <button className="connection-button primary" type="button" disabled={busy||!confirmed} onClick={()=>void publish()}>Подтвердить и опубликовать один раз</button></>}
  </>}
  {post&&post.state!=='draft'&&<div role="status"><small>{post.state==='accepted'?(post.verified?'Запись принята и проверена на стене.':'VK принял запись, чтение стены ещё не подтверждено.'):post.state==='rejected'?'VK отклонил запрос; повторная отправка выключена.':post.state==='claimed'?'Ожидается результат отправки; не повторяйте её.':'Итог не подтверждён. Проверьте стену ВКонтакте; не повторяйте отправку.'}</small>{post.providerCode&&<small> Код VK: {post.providerCode}.</small>}{post.url&&<a href={post.url} target="_blank" rel="noreferrer">Открыть запись ВКонтакте</a>}</div>}
  <button className="connection-button" type="button" disabled={busy} onClick={()=>void read()}>Проверить статус публикации</button>
  {notice&&<small role={failed?'alert':'status'}>{notice}</small>}
 </div>
}
export default function VkUserOAuthConnection(){
 const [probe,setProbe]=useState<{wallRead:string;wallPhotoUploadServer:string}|null>(null),[status,setStatus]=useState<Status|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(readFailure),[error,setError]=useState(()=>!!readFailure());
 const active=useRef<{popup:Window;state:string;channel:BroadcastChannel|null}|null>(null),receiver=useRef<(data:any)=>void>(()=>{}),lock=useRef(false),timer=useRef<number|null>(null);
 function stop(){if(timer.current!==null)window.clearInterval(timer.current);timer.current=null;active.current?.channel?.close();active.current=null;lock.current=false;setBusy(false)}
 async function read(){
  try{const r=await call({action:'status'});if(r.appId!==appId||r.groupId!==groupId||r.publicationEnabled!==false||typeof r.enabled!=='boolean')throw Error('unknown');
   const c=r.connection;if(c!==null&&(!c||!Number.isSafeInteger(c.userId)||typeof c.active!=='boolean'||typeof c.needsRefresh!=='boolean'||!['available','pending','reauth_required'].includes(c.refreshState)||typeof c.expiresAt!=='string'||!Array.isArray(c.scopes)||!['wall','photos','groups'].every(x=>c.scopes.includes(x))||!['unverified','supported','unsupported'].includes(c.settingsRead)))throw Error('unknown');
   setStatus({enabled:r.enabled,textPostEnabled:r.textPostEnabled===true,managementEnabled:r.managementEnabled===true,connection:c===null?null:{userId:c.userId,active:c.active,needsRefresh:c.needsRefresh,refreshState:c.refreshState,expiresAt:c.expiresAt,scopes:['wall','photos','groups'],settingsRead:c.settingsRead}})
  }catch(e){setStatus(null);setError(true);setNotice(safeMessage(e))}
 }
 useEffect(()=>{void read();return()=>{if(timer.current!==null)window.clearInterval(timer.current);active.current?.popup.close();active.current?.channel?.close();active.current=null;lock.current=false}},[]);
 useEffect(()=>{
  function process(d:any){
   const a=active.current;
   if(!a||!d||d.type!=='vk-user-oauth-callback'||d.state!==a.state)return;
   const saved=a;saved.channel?.close();active.current=null;if(timer.current!==null)window.clearInterval(timer.current);timer.current=null;
   void (async()=>{try{
    if(d.error===true){await call({action:'cancel',state:saved.state});setNotice('Вход отменён или не подтверждён.');return}
    if(typeof d.code!=='string'||typeof d.device_id!=='string')throw Error('state_invalid');
    const r=await call({action:'finish',state:saved.state,code:d.code,device_id:d.device_id});
    if(r.connected!==true||r.publicationEnabled!==false)throw Error('unknown');
    clearFailure();setNotice('Личный аккаунт проверен и сохранён. Публикации ещё не включены.');await read();
   }catch(e){setError(true);setNotice(safeMessage(e))}finally{stop()}})();
  }
  receiver.current=process;
  const receive=(event:MessageEvent)=>{const a=active.current;if(a&&event.origin===window.location.origin&&event.source===a.popup)process(event.data)};
  window.addEventListener('message',receive);return()=>{receiver.current=()=>{};window.removeEventListener('message',receive)}
 },[]);
 async function begin(){
  if(lock.current||status?.enabled!==true)return;
  // Open popup synchronously to preserve explicit user gesture. No input or login until server returns gate.
  const popup=window.open('about:blank','vk-user-oauth','width=820,height=760');if(!popup){setError(true);setNotice('Разрешите всплывающее окно для входа VK.');return}
  clearFailure();lock.current=true;setBusy(true);setError(false);setNotice('Откроется официальный VK ID.');
  try{const r=await call({action:'begin'});const u=new URL(r.authorizationUrl);
   const state=u.searchParams.get('state')||'';
   if(u.origin!=='https://id.vk.ru'||u.pathname!=='/authorize'||u.searchParams.get('client_id')!==String(appId)||u.searchParams.get('redirect_uri')!==callback||u.searchParams.get('response_type')!=='code'||u.searchParams.get('scope')!=='wall photos groups'||! /^[A-Za-z0-9_-]{43}$/.test(state)||! /^[A-Za-z0-9_-]{43}$/.test(u.searchParams.get('code_challenge')||'')||u.searchParams.get('code_challenge_method')!=='s256'||r.publicationEnabled!==false)throw Error('state_invalid');
   const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('erp-vk-user-oauth-'+state):null;
   active.current={popup,state,channel};if(channel)channel.onmessage=(event)=>receiver.current(event.data);setNotice("Подтвердите вход в открывшемся окне VK.");popup.location.replace(u.toString());
   const deadline=Date.now()+600000;timer.current=window.setInterval(()=>{const a=active.current;if(!a)return;if(Date.now()>=deadline){if(!a.popup.closed)a.popup.close();void call({action:'cancel',state:a.state}).catch(()=>{});setNotice('Вход не завершён. Начните заново.');stop()}},1000)
  }catch(e){popup.close();setError(true);setNotice(safeMessage(e));stop()}
 }
 async function probePublish(){if(lock.current||status?.connection?.refreshState!=='available')return;lock.current=true;setBusy(true);setError(false);setNotice('Проверяю возможности VK…');setProbe(null);try{const r=await call({action:'probe_publish'});const result=(v:any)=>['supported','unconfirmed','unavailable'].includes(v?.status)?(v.status==='supported'?'Доступно':v.status==='unconfirmed'?'Не подтверждено':'Недоступно'+(safeCode(v.providerCode)?' (код VK '+safeCode(v.providerCode)+')':'')):'Не подтверждено';if(r.publicationEnabled!==false||r.postingVerified!==false)throw Error('unknown');setProbe({wallRead:result(r.wallRead),wallPhotoUploadServer:result(r.wallPhotoUploadServer)});setNotice('Проверка выполнена. Фото и публикации не отправлялись.')}catch(e){setError(true);setNotice(safeMessage(e))}finally{await read();stop()}}
 async function refresh(){
  if(lock.current||status?.connection?.refreshState!=='available'||!status.connection.needsRefresh)return;
  lock.current=true;setBusy(true);setError(false);setNotice('Обновляю авторизацию VK…');setProbe(null);
  try{const r=await call({action:'refresh'});if(r.publicationEnabled!==false||r.connection?.active!==true||r.connection?.refreshState!=='available')throw Error('unknown');clearFailure();setNotice(r.refreshed===true?'Авторизация обновлена. Публикации не включены.':'Авторизация действует.')}
  catch(e){setError(true);setNotice(safeMessage(e))}finally{await read();stop()}
 }
 async function cancel(){
  const a=active.current;if(!a)return;active.current=null;a.channel?.close();if(!a.popup.closed)a.popup.close();
  try{await call({action:'cancel',state:a.state})}catch{}finally{setNotice('Вход отменён.');stop()}
 }
 return <div className="connection-inner" aria-label="Личный аккаунт VK для публикаций">
  <h3>Личный аккаунт ВКонтакте</h3>
  <p>Отдельный вход через приложение StreetStream (VK ID {appId}). Ключ сообщества останется без изменений. Автопубликации не включены.</p>
  <small>{status===null?'Статус не подтверждён':status.connection?.refreshState==='pending'?'Обновление авторизации выполняется':status.connection?.refreshState==='reauth_required'?'Нужен повторный вход в VK':status.connection?.active?'Авторизация проверена':status.connection?.refreshState==='available'?'Срок ключа истёк; доступно обновление':status.enabled?'Личный аккаунт не подключён':'Ожидаем подтверждения прав приложения VK (wall, photos, groups).'}</small>
  {status?.connection?.active&&<small>{status.connection.settingsRead==='unsupported'?'Чтение настроек сообщества недоступно в VK API.':status.connection.settingsRead==='supported'?'Чтение настроек сообщества подтверждено.':'Чтение настроек не проверено.'} Публикации ещё не проверены.</small>}
  <button className="connection-button primary" type="button" disabled={busy||status?.enabled!==true||status.connection?.refreshState==='pending'} onClick={()=>void begin()}>Подключить личный аккаунт ВКонтакте</button>
  <button className="connection-button" type="button" disabled={busy} onClick={()=>void read()}>Проверить статус личного аккаунта</button>
   {status?.connection?.refreshState==='available'&&status.connection.needsRefresh&&<button className="connection-button" type="button" disabled={busy} onClick={()=>void refresh()}>Обновить авторизацию VK</button>}
 {status?.connection?.refreshState==='available'&&<button className="connection-button" type="button" disabled={busy} onClick={()=>void probePublish()}>Проверить стену и загрузку фото</button>}
  {probe&&<div role="status"><small>Чтение стены: {probe.wallRead}</small><br/><small>Сервер загрузки фото: {probe.wallPhotoUploadServer}</small><br/><small>Публикация и закрепление не проверены.</small></div>}
  {busy&&active.current&&<button className="connection-button" type="button" onClick={()=>void cancel()}>Отменить вход</button>}
  {notice&&<small role={error?'alert':'status'}>{notice}</small>}
  {status?.managementEnabled?<VkPostManagement call={call}/>:status?.textPostEnabled&&<VkTextPostPilot/>}
 </div>
}
