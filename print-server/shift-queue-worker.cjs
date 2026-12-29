"use strict";
const ACTIVE_MS=10_000,IDLE_MS=60_000;
function createShiftQueueWorker({getStatus,processQueueOnce,setTimer=setTimeout,clearTimer=clearTimeout,onError=console.error}) {
 let timer=null,running=false,generation=0,active=false;
 async function tick(g) {
  if(!running||generation!==g)return;
  try{
   if(!active){
    const s=await getStatus();
    if(!running||generation!==g)return;
    if(typeof s?.shiftOpen!=="boolean"||typeof s?.pending!=="boolean")throw Error("Invalid printer wake status");
    if(!s.shiftOpen&&!s.pending)return;
   }
   const result=await processQueueOnce();
   if(!running||generation!==g)return;
   if(typeof result?.shiftOpen!=="boolean")throw Error("Invalid shift-aware printer reply");
   active=result.shiftOpen;
  }catch(e){active=false;onError(e);}
  finally{if(running&&generation===g)timer=setTimer(()=>void tick(g),active?ACTIVE_MS:IDLE_MS);}
 }
 return {start(){if(running)return;running=true;active=false;void tick(++generation)},stop(){running=false;active=false;++generation;if(timer!==null)clearTimer(timer);timer=null}};
}
module.exports={createShiftQueueWorker,ACTIVE_MS,IDLE_MS};
