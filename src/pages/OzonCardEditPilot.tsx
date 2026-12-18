import { useState } from "react";
import { supabase } from "../supabase";
type Field={id:number;name:string;type:string;value:string};
type Gallery={primary:string;images:string[];color:string};
type Base={fields:Field[];gallery:Gallery|null};
type Preview={fields:(Field&{after:string})[];gallery:(Gallery&{after:string[]})|null};
type Receipt={state:string;task_id:number|null;photo_attempted:boolean;photo_received:boolean;retry_started_at?:string;retry_offer_started_at?:string;issue?:string|null};
type Status={metadata?:{status?:string;errors?:{message?:string;field?:string}[]}[];photos?:unknown[]};
export default function OzonCardEditPilot({localId}:{localId:string}){
 const [base,setBase]=useState<Base|null>(null),[values,setValues]=useState<Record<number,string>>({}),
 [newImage,setNewImage]=useState(""),[preview,setPreview]=useState<Preview|null>(null),
 [prior,setPrior]=useState<Receipt|null>(null),[status,setStatus]=useState<Status|null>(null),
 [busy,setBusy]=useState(false),[error,setError]=useState("");
 const changes=base?.fields.filter(f=>values[f.id]!==undefined&&values[f.id]!==f.value).map(f=>({id:f.id,value:values[f.id]}))??[];
 const run=async(fn:()=>Promise<void>)=>{if(busy)return;setBusy(true);setError("");try{await fn();}catch(e){setError(e instanceof Error?e.message:"Операция не выполнена");}finally{setBusy(false);}};
 async function call(action:string, payload:Record<string,unknown>={}){
   const {data,error:e}=await supabase.functions.invoke("ozon-card-edit-pilot",{body:{offer:"sal-001",localId,action,...payload}});
   if(e){let message=e.message;try{const j=await (e as {context?:Response}).context?.json();if(j?.error)message=j.error;}catch{/* preserve original error */}throw Error(message);}
   return data;
 }
 async function upload(file:File){
   if(!["image/jpeg","image/png"].includes(file.type)||!file.size||file.size>5*1024*1024)throw Error("Нужен JPEG или PNG до 5 МБ.");
   const bucket=supabase.storage.from("product-images");
   const ext=file.type==="image/png"?"png":"jpg";
   const path=`ozon/${crypto.randomUUID()}.${ext}`;
   const {error:e}=await bucket.upload(path,file,{contentType:file.type,cacheControl:"3600",upsert:false});
   if(e)throw Error(e.message);
   setNewImage(bucket.getPublicUrl(path).data.publicUrl);
   setPreview(null);
 }
 return <details className="erp-product-disclosure">
  <summary>Отдельные правки для Ozon · пилот</summary>
  <div style={{display:"grid",gap:10,padding:"6px 0"}}>
   <small>Только карточка sal-001. Не меняет ERP, цены и остатки. Отправляются только правки из этого блока.</small>
   {!base&&<button type="button" disabled={busy} onClick={()=>void run(async()=>{const r=await call("load");setBase(r.base);setPrior(r.prior);})}>Загрузить карточку Ozon</button>}
   {base&&!prior&&<>
    <fieldset disabled={busy} style={{display:"grid",gap:10,minWidth:0}}>
      <legend>Характеристики Ozon</legend>
      {base.fields.map(f=><label key={f.id} style={{display:"grid",gap:4}}>{f.name}
       {f.id===4191?<textarea rows={7} value={values[f.id]??f.value} onChange={e=>{setValues({...values,[f.id]:e.target.value});setPreview(null);}}/>:
       <input inputMode={f.type==="Integer"?"numeric":undefined} value={values[f.id]??f.value} onChange={e=>{setValues({...values,[f.id]:e.target.value});setPreview(null);}}/>}
      </label>)}
    </fieldset>
    {base.gallery&&<div style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
     <label>Добавить фото <input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(f)void run(()=>upload(f));}}/></label>
     {newImage&&<><img width={65} src={newImage} alt="Новое дополнительное фото"/><button type="button" disabled={busy} onClick={()=>{setNewImage("");setPreview(null);}}>Убрать из черновика</button></>}
    </div>}
    <button type="button" disabled={busy||(!changes.length&&!newImage)} onClick={()=>void run(async()=>{const r=await call("preview",{changes,newImage});setPreview(r.preview);})}>Посмотреть изменения</button>
    {preview&&<div style={{display:"grid",gap:10}}>
     <b>Что уйдёт в Ozon</b>
     {preview.fields.map(f=><div key={f.id} style={{overflowWrap:"anywhere"}}><strong>{f.name}</strong><div>Было: {f.value||"не заполнено"}</div><div>Станет: {f.after}</div></div>)}
     {preview.gallery&&<div>Добавится одно фото в конец галереи. Обложка и текущие {preview.gallery.images.length} дополнительных фото останутся.</div>}
     <button type="button" disabled={busy} onClick={()=>void run(async()=>{const r=await call("submit",{changes,newImage,preview});setPrior(r.prior);if(!r.recorded)setError("Результат не сохранился. Не повторяйте отправку до сверки.");})}>Отправить изменения на Ozon</button>
    </div>}
   </>}
   {prior&&<div style={{display:"grid",gap:6}}>
    <b>{prior.state==="submitted"?"Запрос принят Ozon; публикация ещё не подтверждена.":"Отправку нужно сверить; повтор заблокирован."}</b>
    {prior.task_id&&<span>Характеристики: задание {prior.task_id}</span>}
    {prior.photo_received&&<span>Фото: запрос получен, публикация ещё не подтверждена.</span>}
    {prior.issue&&<span>{prior.issue}</span>}
    {prior.state==="requires_check"&&!prior.retry_offer_started_at&&prior.photo_attempted&&!prior.photo_received&&(
      (!prior.retry_started_at&&prior.issue?.startsWith("Ozon HTTP 400: Request validation error: invalid ProductImportPicturesV2Request.Items"))||
      (prior.retry_started_at&&prior.issue?.startsWith("Ozon HTTP 400: Request validation error:")&&prior.issue.includes("ProductImportPicturesV2Request_Item.OfferId"))) &&
     <button type="button" disabled={busy} onClick={()=>void run(async()=>{const r=await call("retry_photo");setPrior(r.prior);setStatus(null);if(!r.recorded)setError("Результат не сохранился. Не повторяйте до сверки.");})}>Повторить только фото</button>}
    <button type="button" disabled={busy} onClick={()=>void run(async()=>setStatus(await call("status")))}>Проверить статус Ozon</button>
    {status?.metadata?.map((x,i)=><div key={i}>Характеристики: {x.status||"нет статуса"}{x.errors?.map((e,k)=><p key={k}>{e.field}: {e.message}</p>)}</div>)}
    {status?.photos?.length?<details><summary>Ответ Ozon по галерее</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify(status.photos,null,2)}</pre></details>:null}
   </div>}
   {error&&<p role="alert">{error}</p>}
  </div>
 </details>;
}
