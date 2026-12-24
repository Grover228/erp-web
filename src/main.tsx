import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import {controllerAction} from "./pwaStartup";

ReactDOM.createRoot(document.getElementById("root")!).render(
 <React.StrictMode><App /></React.StrictMode>
);
let registration:ServiceWorkerRegistration|undefined;
let acceptedUpdate=false,externalUpdate=false,alreadyReloading=false;
let hadController=!!navigator.serviceWorker?.controller;
async function updateServiceWorker(){
 if(!registration)throw Error("Обновление ещё не готово.");
 if(registration.waiting){acceptedUpdate=true;registration.waiting.postMessage({type:"SKIP_WAITING"});return;}
 if(externalUpdate&&!alreadyReloading){alreadyReloading=true;window.location.reload();return;}
 throw Error("Обновление ещё не готово.");
}
let banner:HTMLElement|null=null;
function offerUpdate(){
 if(banner)return;
 const box=document.createElement("aside");banner=box;
 box.setAttribute("role","status");
 box.style.cssText="position:fixed;bottom:12px;left:12px;right:12px;max-width:420px;margin:auto;z-index:9980;background:#111827;color:white;padding:12px;border-radius:10px;box-shadow:0 4px 20px #0003;display:flex;align-items:center;gap:8px;flex-wrap:wrap;font:14px system-ui";
 const message=document.createElement("span");message.textContent="Доступна новая версия. Обнови после завершения работы.";message.style.flex="1 1 180px";
 const update=document.createElement("button");update.type="button";update.textContent="Обновить";update.onclick=()=>{if(!window.confirm("Обновить приложение сейчас? Незавершённые действия на экране могут не сохраниться."))return;update.disabled=true;void updateServiceWorker().then(()=>{window.setTimeout(()=>{if(!alreadyReloading){acceptedUpdate=false;update.disabled=false;message.textContent="Обновление ещё готовится. Можно продолжить работу."; }},8000);}).catch(()=>{update.disabled=false;message.textContent="Не удалось обновить. Попробуй позже.";});};
 const later=document.createElement("button");later.type="button";later.textContent="Позже";later.onclick=()=>{box.hidden=true;window.setTimeout(()=>{if(banner===box){box.hidden=false;box.style.display="flex";}},600000);box.style.display="none";};
 box.append(message,update,later);document.body.append(box);
}
// Explicitly scope reload to this tab's accepted update. Never reload on initial
// service-worker control or another tab's activation.
if("serviceWorker" in navigator){
 navigator.serviceWorker.addEventListener("controllerchange",()=>{
  const action=controllerAction(hadController,acceptedUpdate,alreadyReloading);
  if(action==="reload"){alreadyReloading=true;window.location.reload();return;}
  if(action==="offer"){externalUpdate=true;offerUpdate();}
  hadController=!!navigator.serviceWorker.controller;
 });
 void navigator.serviceWorker.register("/sw.js",{scope:"/"}).then(reg=>{
  registration=reg;
  const waiting=()=>{if(reg.waiting&&navigator.serviceWorker.controller)offerUpdate();};
  const watch=()=>{const worker=reg.installing;worker?.addEventListener("statechange",()=>{if(worker.state==="installed")waiting();});};
  reg.addEventListener("updatefound",watch);watch();waiting();
  const check=()=>{if(navigator.onLine&&!reg.installing)void reg.update().catch(()=>{});};
  window.setInterval(check,60000);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)check();});
 }).catch(()=>{});
}
