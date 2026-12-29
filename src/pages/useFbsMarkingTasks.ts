import {useEffect,useMemo,useState,useCallback} from "react";
import {readFbsBackground,subscribeFbsBackground,invalidateFbsBackground} from "../integrations/fbsBackgroundRefresh";
export type FbsMarkingTask={postingNumber:string;state:"ordinary"|"required"|"ready"|"check"|"unknown";requiresMark:boolean|null;verifiedAt?:string};
const states=new Set(["ordinary","required","ready","check","unknown"]);
const number=(v:string)=>/^\d+(?:-\d+){2}$/.test(v);
export function taskLabel(task?:FbsMarkingTask){
 return task?.state==="required"?"Нужно отсканировать маркировку":task?.state==="ready"?"Готово":task?.state==="ordinary"?"Обычная упаковка":task?.state==="check"?"Проверить маркировку":"Маркировка не подтверждена";
}
export function useFbsMarkingTasks(numbers:string[],enabled=true){
 const key=useMemo(()=>[...new Set(numbers.filter(number))].sort().join("|"),[numbers.join("|")]);
 const [state,setState]=useState<Record<string,FbsMarkingTask>>({}),[loading,setLoading]=useState(false),[attempt,setAttempt]=useState(0);
 const refresh=useCallback(()=>{invalidateFbsBackground("ozon-fbs-marking-readonly");setAttempt(n=>n+1)},[]);
 useEffect(()=>{
  let dead=false,seq=0;
  setState({});setLoading(!!key&&enabled);
  async function check(){
   if(!key||!enabled)return;
   const id=++seq;setLoading(true);
   const ids=key.split("|");
   // Bound traffic and leave the rest explicitly unconfirmed, never zero.
   for(let i=0;i<Math.min(ids.length,24);i+=8){
    const chunk=ids.slice(i,i+8);
    try{
     const r=await readFbsBackground("ozon-fbs-marking-readonly",{action:"marking_tasks",postingNumbers:chunk});
     if(r.error||!Array.isArray(r.data?.tasks))throw Error("unconfirmed");
     const valid=(r.data.tasks as FbsMarkingTask[]).filter(t=>chunk.includes(t.postingNumber)&&states.has(t.state));
     if(!dead&&id===seq)setState(old=>({...Object.fromEntries(Object.entries(old).filter(([n])=>!chunk.includes(n))),...Object.fromEntries(valid.map(t=>[t.postingNumber,t]))}));
    }catch{if(!dead&&id===seq)setState(old=>Object.fromEntries(Object.entries(old).filter(([n])=>!chunk.includes(n))))}
   }
   if(!dead&&id===seq)setLoading(false);
  }
  void check();
  const unsubscribe=enabled&&key?subscribeFbsBackground(()=>void check()):()=>{};
  return()=>{dead=true;unsubscribe();};
 },[key,enabled,attempt]);
 return {tasks:state,loading,refresh};
}
