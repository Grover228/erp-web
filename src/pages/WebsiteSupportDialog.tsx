import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {sanitizeDialog} from '../../supabase/functions/website-support-dialog/logic.mjs';
type Message={id:string;sender:'visitor'|'staff';body:string;at:string};
type Dialog={ok:true;eventId:string;hasEarlier:boolean;hasLater:boolean;messages:Message[]};
type State={kind:'loading'|'forbidden'|'missing'|'error'}|{kind:'ready';data:Dialog};
export default function WebsiteSupportDialog({eventId,userId,onClose}:{eventId:string;userId:string;onClose:()=>void}){
 const pane=useRef<HTMLDivElement>(null),chosen=useRef<HTMLElement>(null);
 const [state,setState]=useState<State>({kind:'loading'}),[revision,reload]=useState(0);
 useEffect(()=>{
  let active=true;setState({kind:'loading'});
  void (async()=>{
   try{
    const r=await supabase.functions.invoke('website-support-dialog',{body:{eventId}});
    if(!active)return;
    if(r.error){
     const status=r.error?.context?.status;
     setState({kind:status===403||status===401?'forbidden':status===404?'missing':'error'});return;
    }
    setState({kind:'ready',data:sanitizeDialog(r.data,eventId) as Dialog});
   }catch{if(active)setState({kind:'error'})}
  })();
  return()=>{active=false}
 },[eventId,userId,revision]);
 useEffect(()=>{if(state.kind==='ready'&&pane.current&&chosen.current)pane.current.scrollTop=Math.max(0,chosen.current.offsetTop-Math.floor(pane.current.clientHeight/3))},[state]);
 return <section className="website-support-dialog" aria-label="Диалог покупателя">
 <header><h4>Диалог · сообщение №{eventId}</h4><button type="button" onClick={onClose}>Закрыть</button></header>
 {state.kind==='loading'?<p role="status">Загружаем диалог…</p>:state.kind==='forbidden'?<p role="status">Просмотр текста доступен только владельцу.</p>:state.kind==='missing'?<p role="status">Сообщение не найдено.</p>:state.kind==='error'?<p role="status">Не удалось проверить диалог.</p>:state.kind==='ready'?<>
 {state.data.hasEarlier&&<p className="website-support-limit">Есть более ранние сообщения. Показан участок рядом с выбранным событием.</p>}
 <div className="website-support-dialog-messages" ref={pane}>{state.data.messages.map(m=><article key={m.id} ref={m.id===eventId?chosen:undefined} className="website-support-message" data-sender={m.sender} data-selected={m.id===eventId} aria-label={m.id===eventId?'Выбранное сообщение':undefined}>
 <div className="website-support-message-meta"><strong>{m.sender==='visitor'?'Покупатель':'Сотрудник'}</strong><time dateTime={m.at}>{new Date(m.at).toLocaleString('ru-RU')}</time>{m.id===eventId&&<span>Выбранное</span>}</div>
 <p>{m.body}</p></article>)}</div>
 {state.data.hasLater&&<p className="website-support-limit">Есть более поздние сообщения вне показанного участка.</p>}
 <p className="website-support-limit">Только просмотр. Отправка ответов пока не подключена.</p></>:null}
 {state.kind!=='loading'&&state.kind!=='forbidden'&&<button type="button" onClick={()=>reload(x=>x+1)}>Обновить диалог</button>}
 </section>
}
