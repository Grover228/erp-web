import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {readYandexDashboardReport} from './yandexDashboardReport.mjs';
export type YandexLine={lineId:string;offerId:string;offerName?:string|null;quantity:number};
export type YandexOrder={orderId:string;remoteStatus:string;remoteSubstatus?:string|null;createdAt:string;updatedAt:string;shipmentDate?:string|null;shipmentTime?:string|null;shipmentId?:string|null;shipmentPlan?:{type:string;address:string|null;until:string|null};lines:YandexLine[]};
type Report={checkedAt:string;period:{from:string;to:string};orders:YandexOrder[]};
const flights=new Map<string,Promise<Report|null>>();
async function read(){
 const owner=await supabase.auth.getSession().then(r=>r.data.session?.user.id??null).catch(()=>null);if(!owner)return null;
 const flight=flights.get(owner);if(flight)return flight;
 const p=(async()=>{try{const {data,error}=await supabase.functions.invoke('yandex-market-readonly',{body:{action:'orders_preview'}});return error?null:readYandexDashboardReport(data) as Report|null}catch{return null}})();
 flights.set(owner,p);try{const result=await p;const current=await supabase.auth.getSession().then(r=>r.data.session?.user.id??null).catch(()=>null);return current===owner?result:null}finally{if(flights.get(owner)===p)flights.delete(owner)}
}
export function useYandexFbsFeed(enabled:boolean){
 const [report,setReport]=useState<Report|null>(null),[state,setState]=useState<'loading'|'ready'|'failed'>(enabled?'loading':'failed'),[request,setRequest]=useState(0);
 const seq=useRef(0);
 useEffect(()=>{if(!enabled){setReport(null);setState('failed');return}
 const refresh=async()=>{if(document.visibilityState!=='visible')return;const id=++seq.current;const result=await read();if(id!==seq.current)return;if(result){setReport(result);setState('ready')}else setState('failed')};
 void refresh();const timer=window.setInterval(refresh,120000);document.addEventListener('visibilitychange',refresh);
 return()=>{++seq.current;clearInterval(timer);document.removeEventListener('visibilitychange',refresh)};
 },[enabled,request]);
 const fresh=state==='ready'&&!!report&&Date.now()-Date.parse(report.checkedAt)<=600000;
 return {report,state,fresh,refresh:()=>setRequest(v=>v+1)};
}
