import {useState} from 'react';import Black229ReadonlyReview from './Black229ReadonlyReview';import GreyBuyoutRevisionReadonly from './GreyBuyoutRevisionReadonly';
export default function HistoricalReadonlyChecks(){
 const [active,setActive]=useState<'black'|'grey'|null>(null);
 return <><Black229ReadonlyReview disabled={active==='grey'} onBusyChange={b=>setActive(b?'black':null)}/><GreyBuyoutRevisionReadonly disabled={active==='black'} onBusyChange={b=>setActive(b?'grey':null)}/></>;
}
