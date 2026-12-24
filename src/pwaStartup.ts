export function withDeadline<T>(work:PromiseLike<T>,ms=12000):Promise<T>{
 return new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("Не удалось подключиться вовремя.")),ms);Promise.resolve(work).then(v=>{clearTimeout(timer);resolve(v);},e=>{clearTimeout(timer);reject(e);});});
}
export function startupReady(authLoading:boolean,authError:string,userId:string|null,loadedProfileId:string|null,profileError:string){
 return !authLoading&&(!!authError||!userId||loadedProfileId===userId||!!profileError);
}
export function dismissStartupSplash(){
 const splash=document.getElementById("app-splash");if(!splash||splash.classList.contains("app-splash--hide"))return;
 requestAnimationFrame(()=>{splash.classList.add("app-splash--hide");setTimeout(()=>splash.remove(),260);});
}

export function controllerAction(hadController:boolean,accepted:boolean,reloading:boolean):"reload"|"offer"|"none"{return accepted&&!reloading?"reload":hadController&&!reloading?"offer":"none";}
