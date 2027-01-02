import {useEffect,useRef,useState} from 'react';

type Call=(body:Record<string,unknown>)=>Promise<any>;
type Media={type:string;thumb:string|null};
type WallPost={id:number;text:string;baseHash:string;editable:boolean;attachments:Media[];date:number|null;likes:number|null;url:string};
type PhotoSpec={sha256:string;mime:string;bytes:number};
type Photo={file:File;spec:PhotoSpec;preview:string};
type Queue={intentId:string;manifestHash:string;kind:'create'|'edit';targetPostId:number|null;text:string;retainedCount:number;photos:PhotoSpec[];state:'draft'|'claimed'|'accepted'|'rejected'|'unknown';expiresAt:string;postId:number|null;providerCode:number|null;verified:boolean;savedCount:number;finished?:boolean;superseded?:boolean;retryOf?:string|null;url?:string};
type Diagnosis={baselineUnchanged:boolean;uploadReady:boolean;hostClass:string|null;wallCallExcluded:boolean};
const stageLabels:Record<string,string>={photo_upload_server:'Получение адреса загрузки',photo_upload:'Загрузка фото',photo_save:'Сохранение фото',wall_read:'Чтение записи',wall_post:'Публикация',wall_edit:'Редактирование записи'};
const reasonLabels:Record<string,string>={timeout:'Время ожидания истекло',transport:'Ошибка соединения',redirect_refused:'Перенаправление от сервера',missing_body:'Пустой ответ',response_too_large:'Слишком большой ответ',response_read:'Ошибка чтения ответа',invalid_json:'Ответ не JSON',provider_error:'Ошибка VK',http_error:'Ошибка HTTP',invalid_upload_url:'Не подтверждён адрес загрузки',invalid_server:'Не подтверждён номер сервера',invalid_photo_parameter:'Не подтверждён параметр фото',invalid_hash:'Не подтверждён хеш загрузки',saved_photo_identity:'Не подтверждена принадлежность фото сообществу',saved_photo_shape:'Не подтверждён формат ответа сохранения',saved_photo_owner_missing:'Ответ не содержит корректного владельца фото',saved_photo_owner_foreign:'Фото принадлежит другому аккаунту или сообществу',saved_photo_id_missing:'Ответ не содержит идентификатора фотографии',saved_photo_ref:'Не подтверждена ссылка на фото',photo_receipt:'Не удалось записать идентификатор фото',wall_response:'Не подтверждён идентификатор записи'};
const statuses=new Set(['draft','claimed','accepted','rejected','unknown']),sha=/^[a-f0-9]{64}$/;
const urlFor=(id:number)=>'https://vk.ru/wall-235899081_'+id;
const messageFor=(e:unknown)=>({post_changed:'Запись во ВКонтакте изменилась или её нельзя править без потери вложений. Обновите список.',duplicate_post:'На стене уже есть запись с таким текстом. Повторная отправка не нужна.',photo_mismatch:'Фотография отличается от предпросмотра. Выберите согласованные файлы заново.',post_draft_expired:'Предпросмотр истёк. Создайте его заново.',post_key_near_expiry:'Ключ ВКонтакте скоро истечёт. Сначала проверьте подключение.',reauth_required:'Не удалось обновить вход ВКонтакте. Подключите аккаунт заново.',authorization_expired:'Подключите аккаунт ВКонтакте.',post_result_unknown:'Итог не подтверждён. Не отправляйте повторно: проверьте статус.',connection_changed:'Настройки или очередь изменились. Обновите статус.',post_not_enabled:'Управление постами не включено для этого владельца.',invalid_request:'Проверьте текст и выбранные изображения.',provider_unavailable:'ВКонтакте не ответил. Сверьте состояние перед повторным действием.',provider_rejected:'ВКонтакте не подтвердил запрос.'} as Record<string,string>)[e instanceof Error?e.message:'']??'Не удалось выполнить действие. Проверьте статус.';
function isWall(p:any):p is WallPost{return p&&Number.isSafeInteger(p.id)&&p.id>0&&typeof p.text==='string'&&typeof p.editable==='boolean'&&sha.test(p.baseHash)&&Array.isArray(p.attachments)&&p.attachments.every((a:any)=>typeof a.type==='string'&&(a.thumb===null||typeof a.thumb==='string'&&/^https:\/\//.test(a.thumb)))}
function isSpec(p:any):p is PhotoSpec{return p&&sha.test(p.sha256)&&['image/jpeg','image/png'].includes(p.mime)&&Number.isSafeInteger(p.bytes)&&p.bytes>0&&p.bytes<=1048576}
function parseQueue(p:any):Queue|null{
 if(p===null)return null;
 if(!p||typeof p.intentId!=='string'||!sha.test(p.manifestHash)||!['create','edit'].includes(p.kind)||typeof p.text!=='string'||!Number.isSafeInteger(p.retainedCount)||!Array.isArray(p.photos)||!p.photos.every(isSpec)||!statuses.has(p.state)||!Number.isFinite(Date.parse(p.expiresAt))||typeof p.verified!=='boolean'||!Number.isSafeInteger(p.savedCount)||p.savedCount<0||p.savedCount>p.photos.length||(p.postId!==null&&(!Number.isSafeInteger(p.postId)||p.postId<1)))throw Error('unknown');
 return {...p,url:p.postId?urlFor(p.postId):undefined};
}
function sameFiles(photos:Photo[],specs:PhotoSpec[]){return photos.length===specs.length&&photos.every((x,i)=>x.spec.sha256===specs[i].sha256&&x.spec.mime===specs[i].mime&&x.spec.bytes===specs[i].bytes)}
async function makePhoto(file:File):Promise<Photo>{
 if(!['image/jpeg','image/png'].includes(file.type)||file.size<=0||file.size>1048576)throw Error('photo_size');
 const bytes=await file.arrayBuffer(),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 return {file,spec:{sha256:hash,mime:file.type,bytes:file.size},preview:URL.createObjectURL(file)};
}
async function encodeFile(file:File){const a=new Uint8Array(await file.arrayBuffer());let s='';for(let i=0;i<a.length;i+=8192)s+=String.fromCharCode(...a.subarray(i,i+8192));return btoa(s)}
export default function VkPostManagement({call}:{call:Call}){
 const [posts,setPosts]=useState<WallPost[]>([]),[count,setCount]=useState(0),[offset,setOffset]=useState(0),[listLoaded,setListLoaded]=useState(false);
 const [kind,setKind]=useState<'create'|'edit'>('create'),[selected,setSelected]=useState<WallPost|null>(null),[changeText,setChangeText]=useState(true),[text,setText]=useState(''),[photos,setPhotos]=useState<Photo[]>([]);
 const [queue,setQueue]=useState<Queue|null>(null),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState(false),[uncertain,setUncertain]=useState(false),[diagnosis,setDiagnosis]=useState<Diagnosis|null>(null),[diagnosticNote,setDiagnosticNote]=useState('');
 const lock=useRef(false),photoRef=useRef<Photo[]>([]);
 const clearPhotos=()=>{for(const p of photoRef.current)URL.revokeObjectURL(p.preview);photoRef.current=[];setPhotos([])};
 useEffect(()=>{void status();return()=>{for(const p of photoRef.current)URL.revokeObjectURL(p.preview)}},[]);
 function invalidate(){setDiagnosis(null);setDiagnosticNote('');setQueue(null);setConfirmed(false);setNotice('');setError(false)}
 function newDraft(){if(busy||uncertain)return;clearPhotos();setSelected(null);setKind('create');setText('');setChangeText(true);invalidate()}
 function editPost(p:WallPost){if(busy||uncertain||!p.editable)return;clearPhotos();setSelected(p);setKind('edit');setText(p.text);setChangeText(false);invalidate()}
 async function run(fn:()=>Promise<void>,ambiguous=false){if(lock.current)return;lock.current=true;setBusy(true);setError(false);setNotice('');try{await fn()}catch(e){if(ambiguous)setUncertain(true);setError(true);setNotice(messageFor(e)+(ambiguous?' Не повторяйте отправку; проверьте статус.':''))}finally{lock.current=false;setBusy(false)}}
 async function load(page=0){await run(async()=>{const r=await call({action:'manage_list',offset:page});if(r.managementEnabled!==true||!Array.isArray(r.items)||!r.items.every(isWall)||!Number.isSafeInteger(r.count))throw Error('unknown');setPosts(r.items);setCount(r.count);setOffset(page);setListLoaded(true)})}
 async function status(){await run(async()=>{const r=await call({action:'manage_status'});if(r.managementEnabled!==true)throw Error('unknown');const q=parseQueue(r.post);setQueue(q);setConfirmed(false);setUncertain(q?.state==='claimed'||q?.state==='unknown');setDiagnosis(null);setNotice('Статус обновлён.')})}
 async function diagnose(){await run(async()=>{const r=await call({action:'manage_diagnose'});const q=parseQueue(r.post),d=r.diagnose;if(!q||q.state!=='unknown'||!d||typeof d.baselineUnchanged!=='boolean'||typeof d.uploadReady!=='boolean'||typeof d.wallCallExcluded!=='boolean'||d.hostClass!==null&&!['vk.ru','vk.com','userapi.com','vkuserphoto.ru'].includes(d.hostClass))throw Error('unknown');setQueue(q);setDiagnosis(d);setConfirmed(false);setNotice('Сверка выполнена; записи и фото не менялись.')})}
 async function recover(){if(!queue||queue.state!=='unknown'||!diagnosis?.wallCallExcluded||!diagnosis.baselineUnchanged||!diagnosis.uploadReady||!confirmed)return;setConfirmed(false);await run(async()=>{const r=await call({action:'manage_recover',confirm:true,intentId:queue.intentId,manifestHash:queue.manifestHash});const q=parseQueue(r.post);if(!q||q.state!=='draft'||q.retryOf!==queue.intentId||q.manifestHash!==queue.manifestHash||q.intentId===queue.intentId)throw Error('unknown');setQueue(q);setUncertain(false);setDiagnosis(null);setDiagnosticNote('');setNotice('История прежней попытки сохранена. Новый черновик: отдельно подтвердите отправку.')})}
 async function selectFiles(files:FileList|null){
  if(!files||busy||uncertain)return;
  const input=Array.from(files);if(input.length>3||input.some(x=>x.size>1048576||!['image/jpeg','image/png'].includes(x.type))){setError(true);setNotice('До 3 фотографий JPEG/PNG, каждая не более 1 МБ.');return}
  await run(async()=>{const next=await Promise.all(input.map(makePhoto));if(new Set(next.map(x=>x.spec.sha256)).size!==next.length){next.forEach(x=>URL.revokeObjectURL(x.preview));throw Error('photo_mismatch')}
   clearPhotos();photoRef.current=next;setPhotos(next);setConfirmed(false);
   if(queue?.state==='draft'&&sameFiles(next,queue.photos)){setNotice('Согласованные фотографии повторно выбраны.')}
   else invalidate();
  })
 }
 async function prepare(){if(uncertain)return;await run(async()=>{
  const r=await call({action:'manage_prepare',kind,targetPostId:kind==='edit'?selected?.id:null,baselineHash:kind==='edit'?selected?.baseHash:null,text:kind==='edit'&&!changeText?null:text,photos:photos.map(x=>x.spec)});
  if(r.managementEnabled!==true)throw Error('unknown');const q=parseQueue(r.post);if(!q||!sameFiles(photos,q.photos))throw Error('photo_mismatch');setQueue(q);setConfirmed(false);setNotice(q.state==='draft'?'Предпросмотр готов, ничего ещё не отправлено.':'Эта операция уже зарегистрирована; повторная отправка отключена.');
 })}
 async function publish(){if(!queue||queue.state!=='draft'||!confirmed||uncertain||!sameFiles(photos,queue.photos))return;setConfirmed(false);
  await run(async()=>{const r=await call({action:'manage_confirm',confirm:true,intentId:queue.intentId,manifestHash:queue.manifestHash,photos:await Promise.all(photos.map(x=>encodeFile(x.file)))});
   if(r.managementEnabled!==true)throw Error('unknown');const q=parseQueue(r.post);if(!q||q.intentId!==queue.intentId||q.state==='draft')throw Error('post_result_unknown');setQueue(q);setUncertain(q.state==='claimed'||q.state==='unknown');const d=r.diagnostic;setDiagnosticNote(d?[stageLabels[d.stage],reasonLabels[d.reason],Number.isSafeInteger(d.providerCode)?'Код VK '+d.providerCode:null].filter(Boolean).join(' · '):'');setNotice('Попытка обработана. Повторная отправка этой операции отключена.');
  },true)
 }
 const activePreview=queue?.state==='draft',canPrepare=!busy&&!uncertain&&(kind==='create'?(!!text.trim()||photos.length>0):!!selected&&(changeText||photos.length>0));
 return <div className="connection-inner" aria-label="Управление постами ВКонтакте" style={{minWidth:0,overflowWrap:'anywhere'}}>
  <h3>Публикации СТРИТСТРИМ</h3><p>Обновляйте стену, готовьте черновики, добавляйте фото или меняйте текст. Только после вашего подтверждения. Прежние вложения при правке сохраняются.</p>
  <div className="connection-actions"><button className="connection-button" disabled={busy} onClick={()=>void load(0)}>Обновить список постов</button><button className="connection-button" disabled={busy} onClick={()=>void status()}>Проверить статус черновика</button></div>
  {listLoaded&&<div aria-label="Записи сообщества">{posts.length===0&&<small>Записей на этой странице нет.</small>}{posts.map(p=><div key={p.id} className="connection-inner" style={{minWidth:0}}><small>Запись №{p.id}{p.date?' · '+new Date(p.date*1000).toLocaleDateString('ru-RU'):''}{p.likes!==null?' · Нравится '+p.likes:''}</small><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{p.text}</p>
    {p.attachments.length>0&&<div style={{display:'flex',flexWrap:'wrap',gap:6}}>{p.attachments.map((a,i)=><div key={i}>{a.thumb?<img src={a.thumb} alt="Фото записи" style={{width:72,height:72,objectFit:'cover',borderRadius:5}}/>:<small>{a.type==='link'?'Ссылка':a.type}</small>}</div>)}</div>}
    <div className="connection-actions"><a href={urlFor(p.id)} target="_blank" rel="noreferrer">Открыть VK</a>{p.editable?<button className="connection-button" disabled={busy||uncertain} onClick={()=>editPost(p)}>Редактировать</button>:<small>Правка недоступна: нет подтверждения сохранности вложений или прав.</small>}</div></div>)}
    <div className="connection-actions">{offset>0&&<button className="connection-button" disabled={busy} onClick={()=>void load(Math.max(0,offset-20))}>Назад</button>}{offset+20<count&&<button className="connection-button" disabled={busy} onClick={()=>void load(offset+20)}>Далее</button>}</div></div>}
  <button type="button" className="connection-button primary" disabled={busy||uncertain} onClick={newDraft}>Новый черновик</button>
  <div className="connection-inner" aria-label="Редактор черновика VK">
   <h4>{kind==='edit'&&selected?'Редактирование записи №'+selected.id:'Новая запись'}</h4>
   {kind==='edit'&&selected&&<><p>Сохранятся прежние вложения: {selected.attachments.length}.</p><label><input type="checkbox" checked={changeText} disabled={busy||uncertain} onChange={e=>{setChangeText(e.target.checked);invalidate()}}/> Изменить текст</label></>}
   <label>{kind==='edit'&&!changeText?'Прежний текст сохраняется':'Текст записи'}<textarea aria-label="Текст новой записи VK" rows={5} value={text} onChange={e=>{setText(e.target.value);invalidate()}} disabled={busy||uncertain||kind==='edit'&&!changeText} maxLength={2000} style={{width:'100%',boxSizing:'border-box'}}/></label>
   <label>{kind==='edit'?'Добавить фотографии':'Фотографии'} (до 3 JPG/PNG, 1 МБ каждая)<input type="file" accept="image/jpeg,image/png" multiple disabled={busy||uncertain} onChange={e=>void selectFiles(e.target.files)} aria-label="Фотографии VK" style={{maxWidth:'100%'}}/></label>
   {photos.length>0&&<div style={{display:'flex',gap:6,flexWrap:'wrap'}}>{photos.map(p=><img key={p.spec.sha256} src={p.preview} alt="Выбранное фото" style={{width:90,height:90,objectFit:'cover',borderRadius:5}}/>)}</div>}
   <button type="button" className="connection-button" disabled={!canPrepare} onClick={()=>void prepare()}>Подготовить предпросмотр</button>
  </div>
  {queue&&<div className="connection-inner" aria-label="Предпросмотр и результат VK">
   <h4>{queue.kind==='edit'?'Правка записи №'+queue.targetPostId:'Предпросмотр публикации'}</h4>
   <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontFamily:'inherit',margin:0}}>{queue.text}</pre>
   <small>Прежних вложений сохраняется: {queue.retainedCount}; новых фото: {queue.photos.length}.</small>
   {activePreview&&<>{!sameFiles(photos,queue.photos)&&<small>Повторно выберите те же фотографии для отправки; данные черновика сохранены.</small>}
     <label><input type="checkbox" checked={confirmed} disabled={busy||!sameFiles(photos,queue.photos)||uncertain} onChange={e=>setConfirmed(e.target.checked)}/> Подтверждаю именно этот текст и фотографии{queue.kind==='edit'?' для указанной записи':''}.</label>
     <button type="button" className="connection-button primary" disabled={busy||!confirmed||!sameFiles(photos,queue.photos)||uncertain} onClick={()=>void publish()}>{queue.kind==='edit'?'Подтвердить и сохранить изменения':'Подтвердить и опубликовать'}</button></>}
   {!activePreview&&<div role="status"><p>{queue.state==='accepted'?(queue.verified?'Запись сохранена и сверена со стеной.':'ВКонтакте принял изменение, итоговое содержимое не подтверждено.'):queue.state==='rejected'?'Действие отклонено. Повторная отправка этого черновика отключена.':'Итог не подтверждён. Сначала нужна сверка, не отправляйте повторно.'}</p>
    <small>Сохранено фотографий: {queue.savedCount}/{queue.photos.length}{queue.providerCode?' · Код VK '+queue.providerCode:''}</small>{diagnosticNote&&<p>{diagnosticNote}</p>}{queue.state==='unknown'&&<><button className="connection-button" disabled={busy} onClick={()=>void diagnose()}>Сверить причину остановки</button>{diagnosis&&<div><p>{diagnosis.wallCallExcluded?'Запрос на запись на стене не мог быть отправлен.':'Отправку на стену исключить нельзя.'} {diagnosis.baselineUnchanged?'Исходное состояние записи совпадает.':'Исходное состояние изменилось.'} {diagnosis.uploadReady?'Адрес загрузки доступен.':'Адрес загрузки не подтверждён.'}</p>{diagnosis.wallCallExcluded&&diagnosis.baselineUnchanged&&diagnosis.uploadReady&&<><label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Согласен восстановить тот же черновик с сохранением истории. Это ещё не отправка.</label><button className="connection-button" disabled={busy||!confirmed} onClick={()=>void recover()}>Восстановить черновик</button></>}</div>}</>}{queue.url&&<p><a href={queue.url} target="_blank" rel="noreferrer">Открыть публикацию</a></p>}</div>}
  </div>}
  {busy&&<small role="status">Выполняю запрос…</small>}{notice&&<small role={error?'alert':'status'}>{notice}</small>}
 </div>
}
