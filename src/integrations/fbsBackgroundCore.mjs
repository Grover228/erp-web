// Identical background requests share one result/in-flight operation per authenticated session.
export const FBS_BACKGROUND_INTERVAL_MS=600_000;
export function createFbsReadCache({now=Date.now,ttl=FBS_BACKGROUND_INTERVAL_MS}={}){
 const entries=new Map();
 let scope=null;
 return {
  useScope(next){if(next!==scope){scope=next;entries.clear();}},
  expire(){for(const entry of entries.values())if(!entry.pending)entry.at=-Infinity;},
  clear(prefix=''){for(const key of entries.keys())if(key.startsWith(prefix))entries.delete(key);},
  read(key,run,{force=false}={}){
   const prior=entries.get(key);
   if(prior?.pending)return prior.pending;
   if(!force&&prior&&now()-prior.at<ttl)return Promise.resolve(prior.value);
   const entry={pending:null,at:now(),value:null};
   const promise=Promise.resolve().then(run).then(value=>{
    if(entries.get(key)===entry){entry.pending=null;entry.value=value;}
    return value;
   },error=>{
    if(entries.get(key)===entry)entries.delete(key);
    throw error;
   });
   entry.pending=promise;entries.set(key,entry);return promise;
  }
 };
}
export function requestKey(p){return JSON.stringify({...p,...(Array.isArray(p.postingNumbers)?{postingNumbers:[...new Set(p.postingNumbers)].sort()}: {})});}
// A single timer for all FBS components; focus/visibility check uses the same cache.
export function createFbsRefreshClock({visible=()=>true,setTimer=setInterval,clearTimer=clearInterval,addListeners=()=>{},removeListeners=()=>{},onInterval=()=>{}}={}){
 const subscribers=new Set();let timer=null;
 const tick=()=>{if(visible())for(const fn of [...subscribers])fn()};
 return {subscribe(fn){subscribers.add(fn);if(timer===null){timer=setTimer(()=>{if(visible())onInterval();tick()},FBS_BACKGROUND_INTERVAL_MS);addListeners(tick);}return()=>{subscribers.delete(fn);if(!subscribers.size&&timer!==null){clearTimer(timer);timer=null;removeListeners(tick);}}},tick};
}

// Never let cached 'fresh:true' outlive the backend's 30 minute mirror validity.
export function withMirrorFreshness(value,now=Date.now()){
 const d=value?.data;if(d?.fresh!==true)return value;
 const age=now-Date.parse(d.refreshedAt??'');
 return Number.isFinite(age)&&age>=0&&age<=30*60_000?value:{...value,data:{...d,fresh:false}};
}
