import { useEffect, useState } from "react";
import { supabase } from "../supabase";
type Provider = "seller"|"performance";
type Version={id:string;provider:Provider;expiry:string|null;status:string;verified_at:string};
export default function OzonApiConnections(){
 const [versions,setVersions]=useState<Version[]>([]),[legacy,setLegacy]=useState<{configured:boolean;expiry:string|null}|null>(null);
 const [statusKnown,setStatusKnown]=useState(false);
 const [provider,setProvider]=useState<Provider>("seller"),[clientId,setClientId]=useState(""),[secret,setSecret]=useState(""),[expiry,setExpiry]=useState("");
 const [pending,setPending]=useState(false),[notice,setNotice]=useState(""),[failed,setFailed]=useState(false);
 async function status(){
  const {data,error}=await supabase.functions.invoke("ozon-api-connections",{body:{action:"status"}});
  if(error||!data?.connections||!Array.isArray(data.connections.versions)){setStatusKnown(false);setFailed(true);setNotice("Не удалось получить состояние подключений.");return;}
  setVersions(data.connections.versions||[]);setLegacy({configured:data.connections.legacySellerConfigured===true,expiry:typeof data.connections.legacySellerExpiry==="string"?data.connections.legacySellerExpiry:null});setStatusKnown(true);
 }
 useEffect(()=>{void status()},[]);
 async function submit(action:"test"|"stage"|"connect-performance"){
  setPending(true);setFailed(false);setNotice("");
  try{
   const {data,error}=await supabase.functions.invoke("ozon-api-connections",{body:{action,provider,clientId,secret,expiry}});
   if(error||!data?.ok){setFailed(true);setNotice(data?.httpStatus?"Ozon не подтвердил подключение (HTTP "+data.httpStatus+").":"Не удалось проверить подключение.");return;}
   setNotice(action==="connect-performance"?"Рекламный API подключён и проверен.":action==="stage"?"Ключ проверен и сохранён в резерв. Рабочее подключение пока не изменилось.":"Ozon подтвердил доступ. Рабочий ключ не менялся.");
   if(action!=="test"){setSecret("");setClientId("");setExpiry("");await status();}
  }catch{setFailed(true);setNotice("Не удалось проверить подключение.");}
  finally{setPending(false)}
 }
 async function rotate(id:string,action:"check-seller"|"activate-seller"){
  setPending(true);setFailed(false);setNotice("");
  try{
   const {data,error}=await supabase.functions.invoke("ozon-api-connections",{body:{action,id}});
   if(error||!data?.ok){setFailed(true);const code=data?.error;const checks=Array.isArray(data?.checks)?data.checks.filter((x:{ok:boolean})=>!x.ok).map((x:{path:string,status:number})=>x.path+" ("+x.status+")").join(", "):"";setNotice(code==="seller_roles_mismatch"?"Не удалось подтвердить все разрешения: действующий "+(data.currentRoleCount??"не получено")+", новый "+(data.candidateRoleCount??"не получено")+".":code==="seller_activation_rolled_back"?"Проверка после переключения не прошла, прежний ключ восстановлен.":checks?"Проверки не прошли: "+checks:"Не удалось подтвердить новый ключ. Рабочий ключ не менялся.");return;}
   setNotice((action==="activate-seller"?"Новый ключ активен, рабочие запросы проверены.":"Новый ключ успешно проверен, рабочее подключение не изменилось.")+" Прав: "+data.candidateRoleCount+". Срок до "+data.expiry+".");
   await status();
  }catch{setFailed(true);setNotice("Не удалось подтвердить результат переключения. Обновите статус.");}finally{setPending(false)}
 }
 const cls="w-full rounded-lg border border-slate-300 p-2";
 return <section className="space-y-4"><div className="rounded-xl border bg-white p-4"><h2 className="text-xl font-semibold">Подключения Ozon</h2><p className="text-sm text-slate-600">Управление доступом к магазину и рекламе. Ключи хранятся в защищённом хранилище и не отображаются после сохранения.</p></div>
 <div className="grid gap-3 md:grid-cols-2">{(["seller","performance"] as const).map(p=><article key={p} className="rounded-xl border bg-white p-4"><h3 className="font-semibold">{p==="seller"?"Seller API — магазин":"Performance API — реклама"}</h3>{!statusKnown?<p className="text-sm text-slate-500">Статус не подтверждён</p>:p==="seller"&&legacy?.configured&&!versions.some(v=>v.provider==="seller"&&v.status==="active")?<p className="text-sm text-green-700">Действующее подключение · срок до {legacy.expiry?legacy.expiry.split("-").reverse().join("."):"не указан"}</p>:<p className="text-sm text-slate-500">{versions.some(v=>v.provider===p&&v.status==="active")?"Подключено":"Не подключено"}</p>}{statusKnown&&versions.filter(v=>v.provider===p).map(v=><div key={v.id} className="mt-2 text-sm">{v.status==="staged"?"Резервный ключ — проверен":v.status==="active"?"Активный ключ":"Предыдущий ключ"} · срок {v.expiry||"не указан"}{p==="seller"&&v.status==="staged"&&<div className="mt-2 flex flex-wrap gap-2"><button type="button" disabled={pending} className="rounded-lg border px-3 py-2 disabled:opacity-50" onClick={()=>void rotate(v.id,"check-seller")}>Проверить резерв</button><button type="button" disabled={pending} className="rounded-lg bg-emerald-600 px-3 py-2 text-white disabled:opacity-50" onClick={()=>void rotate(v.id,"activate-seller")}>Переключить на новый ключ</button></div>}</div>)}</article>)}</div>
 <div className="space-y-3 rounded-xl border bg-white p-4"><h3 className="font-semibold">Проверить и сохранить новый ключ</h3><form onSubmit={e=>{e.preventDefault();void submit("test")}} className="space-y-3"><label className="block text-sm">Тип подключения<select className={cls} value={provider} disabled={pending} onChange={e=>{setProvider(e.target.value as Provider);setClientId("");setSecret("");setNotice("")}}><option value="seller">Seller API</option><option value="performance">Performance API</option></select></label><label className="block text-sm">Client ID<input className={cls} autoComplete="off" value={clientId} disabled={pending} onChange={e=>setClientId(e.target.value)} required/></label><label className="block text-sm">Секретный ключ<input className={cls} type="password" autoComplete="new-password" value={secret} disabled={pending} onChange={e=>setSecret(e.target.value)} required/></label><label className="block text-sm">Дата окончания действия (если указана Ozon)<input className={cls} type="date" value={expiry} disabled={pending} onChange={e=>setExpiry(e.target.value)}/></label><div className="flex flex-wrap gap-2"><button disabled={pending||!clientId||!secret} type="submit" className="rounded-lg bg-blue-600 px-4 py-2 text-white disabled:opacity-50">Проверить</button><button disabled={pending||!clientId||!secret} type="button" className="rounded-lg border px-4 py-2 disabled:opacity-50" onClick={()=>void submit("stage")}>Проверить и сохранить в резерв</button>{provider==="performance"&&<button type="button" disabled={pending||!clientId||!secret} className="rounded-lg bg-emerald-600 px-4 py-2 text-white disabled:opacity-50" onClick={()=>void submit("connect-performance")}>Подключить рекламу</button>}</div></form><p role="status" className={failed?"text-red-700":"text-green-700"}>{pending?"Проверяем…":notice}</p></div>
 </section>
}
