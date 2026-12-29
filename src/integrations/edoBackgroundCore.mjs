// EDO source reads: outgoing on demand; incoming notification metadata at most every 30 min.
export const EDO_INCOMING_INTERVAL_MS=30*60_000;
export function dueIncomingRead(lastAttempt,now=Date.now(),visible=true){return visible&&(!lastAttempt||now-lastAttempt>=EDO_INCOMING_INTERVAL_MS);}
export function createEdoSnapshot({now=Date.now}={}){
 let owner=null,pending=null,generation=0,state={result:null,error:"",checkedAt:null};const subscribers=new Set();
 const publish=next=>{state=next;for(const listener of subscribers)listener(state)};
 return {
  scope(next){if(next!==owner){owner=next;++generation;pending=null;publish({result:null,error:"",checkedAt:null})}},
  get(){return state},
  subscribe(fn){subscribers.add(fn);fn(state);return()=>subscribers.delete(fn)},
  read(run,{force=false}={}){
   if(pending&&!force)return pending;
   const current=++generation;
   const promise=Promise.resolve().then(run).then(result=>{
    if(current===generation)publish({result,error:"",checkedAt:now()});
    return current===generation?result:null;
   },error=>{if(current===generation)publish({...state,error:error instanceof Error?error.message:"ЭДО недоступен"});return null;})
   .finally(()=>{if(current===generation)pending=null});pending=promise;return promise;
  }
 };
}

// Collapse repeated real-document events during a modal into one refresh after close.
export function deferUntilNoDialog(run,{isOpen,observe}){
 let stop=null;
 function check(){if(isOpen())return;if(stop){stop();stop=null}run()}
 return {request(){if(!isOpen()){check();return}if(!stop)stop=observe(check)},cancel(){if(stop){stop();stop=null}}};
}
