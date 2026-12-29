import {supabase} from "../supabase";
import {createFbsReadCache,createFbsRefreshClock,requestKey,withMirrorFreshness} from "./fbsBackgroundCore.mjs";
const cache=createFbsReadCache();
const clock=createFbsRefreshClock({
 onInterval:()=>cache.expire(),
 visible:()=>typeof document!=="undefined"&&document.visibilityState==="visible",
 addListeners:fn=>{window.addEventListener("focus",fn);document.addEventListener("visibilitychange",fn)},
 removeListeners:fn=>{window.removeEventListener("focus",fn);document.removeEventListener("visibilitychange",fn)}
});
supabase.auth.onAuthStateChange((event,session)=>{if(event==="SIGNED_OUT")cache.useScope(null);else if(session?.user.id)cache.useScope(session.user.id)});
export function subscribeFbsBackground(fn:()=>void){return clock.subscribe(fn);}
export function invalidateFbsBackground(functionName=""){cache.clear(functionName);}
const allow=new Set(["ozon-order-sync:dashboard_fbs","ozon-order-sync:dashboard_fbs_picking","ozon-fbs-marking-readonly:marking_tasks","ozon-fbs-marking-readonly:pilot_order_tasks","ozon-fbs-marking-readonly:pilot_order_status"]);
export async function readFbsBackground(functionName:string,body:Record<string,unknown>,force=false){
 if(!allow.has(functionName+":"+body.action))throw Error("Not a background FBS read");
 const {data,error}=await supabase.auth.getSession();
 if(error||!data.session?.user.id)throw Error("No FBS session");
 cache.useScope(data.session.user.id);
 const result=await cache.read(functionName+":"+requestKey(body),()=>supabase.functions.invoke(functionName,{body}),{force});
 return functionName==="ozon-order-sync"?withMirrorFreshness(result):result;
}
