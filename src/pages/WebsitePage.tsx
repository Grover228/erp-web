import {useEffect,useState} from 'react';
import {useWebsiteSupport} from '../components/useWebsiteSupport';
import WebsiteSupportDialog from './WebsiteSupportDialog';
import WebsiteOrdersReadOnly from './warehouse/WebsiteOrdersReadOnly';
import './websitePage.css';
type Tab='orders'|'messages'|'carts';
const tabs:{id:Tab;label:string}[]=[{id:'orders',label:'Заказы'},{id:'messages',label:'Сообщения'},{id:'carts',label:'Корзины'}];
function TabIcon({id}:{id:Tab}){return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{id==='orders'?<><rect x="4" y="4" width="16" height="17" rx="2"/><path d="M9 4V3h6v1M8 10h8M8 14h8M8 18h5"/></>:id==='messages'?<path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.6-3.5A7.5 7.5 0 1 1 20 11.5Z"/>:<><path d="M3 4h2l2 10h11l2-7H6"/><circle cx="9" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/></>}</svg>}
export default function WebsitePage({request,userId}:{request:{tab:'orders'|'messages';event:string|null;seq:number};userId:string|null}){
 const [tab,setTab]=useState<Tab>(request.tab),[event,setEvent]=useState<string|null>(request.event);
 const support=useWebsiteSupport(userId);
 useEffect(()=>{setTab(request.tab);setEvent(request.event)},[request]);
 const selected=support.summary?.events.find(e=>e.id===event);
 return <section className="website-page" aria-label="Интернет-магазин">
 <nav className="website-page-tabs" aria-label="Разделы сайта">{tabs.map(t=><button key={t.id} type="button" aria-pressed={tab===t.id} onClick={()=>{setTab(t.id);if(t.id!=='messages')setEvent(null)}}><TabIcon id={t.id}/><span>{t.label}</span></button>)}</nav>
 {tab==='orders'?<WebsiteOrdersReadOnly/>:tab==='messages'?<section className="website-page-placeholder" aria-label="Сообщения">
 <h3>Сообщения</h3><p>{support.summary===null?'Статус сообщений не подтверждён':`Ждут ответа: ${support.summary.waitingDialogs}`}</p>
 {selected&&<p>{selected.waiting?'Выбранный диалог ждёт ответа.':'После выбранного сообщения есть более новые сообщения.'}</p>}
 {event&&userId&&<WebsiteSupportDialog key={userId+':'+event} eventId={event} userId={userId} onClose={()=>setEvent(null)}/>}
 <div className="website-support-events">{support.summary?.events.filter(e=>e.waiting&&e.id!==event).slice(0,100).map(e=><button key={e.id} type="button" onClick={()=>setEvent(e.id)}><strong>Сообщение №{e.id}</strong><time dateTime={e.at}>{new Date(e.at).toLocaleString('ru-RU')}</time><span>Открыть диалог</span></button>)}</div>
 {!event&&support.summary?.waitingDialogs===0&&<p>Нет диалогов, ожидающих ответа.</p>}
 </section>:<section className="website-page-placeholder" aria-label="Корзины"><h3>Корзины</h3><p>Сводка количества корзин пока не подключена. Личные данные покупателей здесь отображаться не будут.</p></section>}
 </section>
}
