import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
type Metadata={id:string;communityId:number;screenName:string;name:string;permissionsMask:number;verifiedAt:string};
const friendly:Record<string,string>={vk_rejected:'VK не принял ключ сообщества.',vk_unavailable:'VK не ответил на проверку.',community_mismatch:'Ключ относится к другому сообществу или VK не подтвердил совпадение.',invalid_response:'VK не подтвердил данные сообщества.',storage_unavailable:'Серверное хранилище пока недоступно.',connection_changed:'Настройки изменились. Обновите статус.',invalid_community:'Введите короткий адрес, ID или ссылку на vk.ru / vk.com.',invalid_token:'Формат ключа не распознан. Вставьте только сам ключ доступа.',invalid_request:'Проверьте адрес сообщества и ключ.',admin_required:'Только администратор может управлять ключом.',auth_required:'Войдите в ERP.'};
function parse(r:any):Metadata|null{
 if(r?.ok!==true||r.readOnly!==true||typeof r.configured!=='boolean')throw Error('unknown');
 if(!r.configured&&r.connection===null)return null;
 const m=r.connection;
 if(!r.configured||!m||typeof m.id!=='string'||!Number.isSafeInteger(m.communityId)||m.communityId<=0||typeof m.name!=='string'||typeof m.screenName!=='string'||typeof m.verifiedAt!=='string'||!Number.isSafeInteger(m.permissionsMask)||m.permissionsMask<0)throw Error('unknown');
 return {id:m.id,communityId:m.communityId,name:m.name,screenName:m.screenName,permissionsMask:m.permissionsMask,verifiedAt:m.verifiedAt};
}
const snapshotCounts=['addresses','albums','audios','audio_playlists','docs','market','photos','topics','videos','video_playlists','market_services','podcasts','articles','clips'] as const;
const snapshotNumbers=['wallMode','mainSection','secondarySection','linkCount','ozonLinkCount'] as const;
const snapshotFlags=['marketEnabled','marketApp','hasGroupChannel','messagesEnabled','canCreateTopic','canUploadDoc','canMessage'] as const;
const nonnegative=(n:unknown)=>n===null||typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
function parseSnapshot(v:any){
 if(!v||v.fullAdminSettingsAvailable!==false||!v.counters||Array.isArray(v.counters)||!snapshotCounts.every(k=>nonnegative(v.counters[k]))||!snapshotNumbers.every(k=>nonnegative(v[k]))||!snapshotFlags.every(k=>v[k]===null||typeof v[k]==='boolean'))throw Error('unknown');
 return Object.fromEntries([['counters',Object.fromEntries(snapshotCounts.map(k=>[k,v.counters[k]]))],...snapshotNumbers.map(k=>[k,v[k]]),...snapshotFlags.map(k=>[k,v[k]])]);
}
export default function VkCommunityConnection(){
 const [snapshot,setSnapshot]=useState<any>(null);
 const [metadata,setMetadata]=useState<Metadata|null|undefined>(undefined),[community,setCommunity]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState(false);
 const key=useRef<HTMLInputElement>(null),lock=useRef(false);
 async function action(name:'status'|'check'|'save'|'inspect'){
  if(lock.current)return;
  if(name==='save'&&(metadata===undefined||!community.trim()||!key.current?.value.trim()))return;
  const token=name==='save'?key.current!.value.trim():'';
  if(key.current)key.current.value='';
  const body=name==='save'?{action:name,community:community.trim(),token,expectedId:metadata?.id??null}:{action:name};
  lock.current=true;setBusy(true);setNotice('');setError(false);
  try{
   const {data,error}=await supabase.functions.invoke('ozon-api-connections?route=vk-connection',{body});
   if(error){const d=await (error as any).context?.json?.().catch(()=>null);throw Error(typeof d?.code==='string'?d.code:'unknown')}
   if(data?.ok!==true)throw Error(typeof data?.code==='string'?data.code:'unknown');
   const m=parse(data);setMetadata(m);if(m)setCommunity(m.screenName);
   if(name==='inspect'){setSnapshot(parseSnapshot(data.snapshot))}
   setNotice(name==='inspect'?'Доступные сведения сообщества получены.':name==='save'?'Ключ проверен и сохранён.':name==='check'?(m?'VK подтвердил доступ к сообществу.':'Ключ ещё не настроен.'):'Статус обновлён.');
  }catch(e){setError(true);setNotice(friendly[e instanceof Error?e.message:'']||'Подключение не подтверждено. Обновите статус.');if(name==='status')setMetadata(undefined);if(name==='inspect')setSnapshot(null)}
  finally{if(key.current)key.current.value='';setBusy(false);lock.current=false}
 }
 useEffect(()=>{void action('status')},[]);
 return <div className="connection-inner" aria-label="Подключение ВКонтакте">
  <div className="connection-status-row"><span>Ключ сообщества</span><span className="connection-chip" data-status={metadata===undefined?'unknown':metadata?'yes':'no'}>{metadata===undefined?'Статус не подтверждён':metadata?'Проверен и сохранён':'Не настроен'}</span></div>
  {metadata&&<><small style={{overflowWrap:'anywhere'}}>{metadata.name} · vk.com/{metadata.screenName} · ID {metadata.communityId}</small><small>Последняя проверка при сохранении: {new Date(metadata.verifiedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</small><small>Маска разрешений VK: {metadata.permissionsMask}</small></>}
  <p>Введите ключ доступа сообщества в ERP. Он не отображается после сохранения. Здесь только проверка и хранение; публикации и сообщения не отправляются.</p>
  <label>Адрес или ID сообщества<input aria-label="Адрес или ID сообщества VK" value={community} maxLength={160} placeholder="vk.ru/имя, vk.com/имя или ID" onChange={e=>setCommunity(e.target.value)} disabled={busy}/></label>
  <label>Ключ доступа сообщества<input ref={key} aria-label="Ключ доступа сообщества VK" type="password" autoComplete="off" spellCheck={false} maxLength={512} disabled={busy||metadata===undefined}/></label>
  <div className="connection-actions">
   <button className="connection-button primary" type="button" disabled={busy||metadata===undefined||!community.trim()} onClick={()=>void action('save')}>Проверить и сохранить ключ</button>
   <button className="connection-button" type="button" disabled={busy||!metadata} onClick={()=>void action('check')}>Проверить подключение</button>
   <button className="connection-button" type="button" disabled={busy||!metadata} onClick={()=>void action('inspect')}>Снимок разделов сообщества</button>
   <button className="connection-button" type="button" disabled={busy} onClick={()=>void action('status')}>Обновить статус</button>
  </div>
  {snapshot&&<div className="connection-inner" aria-label="Снимок сообщества VK"><h3>Доступные сведения сообщества</h3><p>Только чтение. Пустое значение означает, что VK не предоставил сведения; нулевой счётчик не означает выключенный раздел. Полные настройки администрации не доступны ключу сообщества.</p>
  <small>Товары: {snapshot.counters.market??'неизвестно'} · Обсуждения: {snapshot.counters.topics??'неизвестно'} · Файлы: {snapshot.counters.docs??'неизвестно'}</small>
  <small>Альбомы: {snapshot.counters.albums??'неизвестно'} · Фото: {snapshot.counters.photos??'неизвестно'} · Видео: {snapshot.counters.videos??'неизвестно'} · Аудио: {snapshot.counters.audios??'неизвестно'} · Статьи: {snapshot.counters.articles??'неизвестно'} · Клипы: {snapshot.counters.clips??'неизвестно'}</small>
  <small>Витрина: {snapshot.marketEnabled===null?'неизвестно':snapshot.marketEnabled?'включена':'выключена'} · Канал: {snapshot.hasGroupChannel===null?'неизвестно':snapshot.hasGroupChannel?'есть':'нет'} · Сообщения: {snapshot.messagesEnabled===null?'неизвестно':snapshot.messagesEnabled?'включены':'выключены'}</small>
  <small>Ссылки на Ozon: {snapshot.ozonLinkCount??'неизвестно'} · Всего ссылок: {snapshot.linkCount??'неизвестно'}</small>
  <small>Режим стены: {snapshot.wallMode??'неизвестно'} · Главный / вторичный раздел: {snapshot.mainSection??'неизвестно'} / {snapshot.secondarySection??'неизвестно'}</small></div>}
  {busy&&<small role="status">Проверяем…</small>}
  {notice&&<small role={error?'alert':'status'}>{notice}</small>}
 </div>
}
