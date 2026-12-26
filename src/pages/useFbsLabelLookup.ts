import {useEffect,useMemo,useState} from 'react';
import {supabase} from '../supabase';
import {verifiedFbsLabelLookup,type PickingLabelRow,type PickingLabelResponse} from './fbsLabelLookup.mjs';
export function useFbsLabelLookup(rows:PickingLabelRow[],enabled:boolean,refreshedAt:string|null|undefined){
 const key=useMemo(()=>[...new Set(rows.filter(r=>r.status==='awaiting_deliver'&&/^\d+(?:-\d+){2}$/.test(r.postingNumber)).map(r=>r.postingNumber))].sort().join('|'),[rows.map(r=>r.postingNumber+':'+r.status).join('|')]);
 const [data,setData]=useState<PickingLabelResponse[]>([]);
 useEffect(()=>{let cancelled=false;setData([]);if(!enabled||!key)return;
  async function load(){const ids=key.split('|'),all:PickingLabelResponse[]=[];
   for(let i=0;i<Math.min(ids.length,96);i+=24){if(cancelled)return;const chunk=ids.slice(i,i+24);try{const r=await supabase.functions.invoke('ozon-fbs-orders',{body:{action:'lookup_label_codes',postingNumbers:chunk}});if(!r.error&&Array.isArray(r.data?.rows))all.push(...r.data.rows.filter((x:PickingLabelResponse)=>chunk.includes(x.postingNumber)));}catch{/* Missing code stays unknown; no guessed suffix. */}}
   if(!cancelled)setData(all);
  }
  void load();return()=>{cancelled=true;};
 },[key,enabled,refreshedAt]);
 return enabled?verifiedFbsLabelLookup(rows,data):{};
}
