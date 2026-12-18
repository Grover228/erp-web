import { useState } from "react";
import { supabase } from "../supabase";
import "./ozon-card-edit.css";

type Field = { id:number; name:string; type:string; value:string };
type Gallery = { primary:string; images:string[]; color:string };
type Base = { fields:Field[]; gallery:Gallery|null };
type Preview = { fields:(Field & {after:string})[]; gallery:(Gallery & {after:string[]})|null };
type Receipt = {
  state:string; task_id?:number|null; photo_attempted?:boolean; photo_received?:boolean;
  retry_started_at?:string; retry_offer_started_at?:string; issue?:string|null; preview?:Preview;
};
type PictureResult = { product_id?:number; photo?:string[]; primary_photo?:string[]; errors?:unknown[] };
type Status = { metadata?:{status?:string; errors?:{message?:string;field?:string}[]}[]; photos?:PictureResult[] };

function statusLabel(status?:string) {
  if(status==="imported")return "Обработано Ozon";
  if(status==="moderating")return "На модерации";
  if(status==="failed"||status==="error"||status==="rejected")return "Отклонено Ozon";
  return "Отправлено, ждём ответа";
}
function errorText(error:unknown) {
  return error instanceof Error ? error.message : "Не удалось выполнить действие";
}

export default function OzonCardEditPilot({ localId }:{localId:string}) {
  const [base,setBase]=useState<Base|null>(null);
  const [values,setValues]=useState<Record<number,string>>({});
  const [newImage,setNewImage]=useState("");
  const [preview,setPreview]=useState<Preview|null>(null);
  const [prior,setPrior]=useState<Receipt|null>(null);
  const [status,setStatus]=useState<Status|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<{message:string;detail:string}|null>(null);
  const changes=base?.fields.filter(f=>values[f.id]!==undefined&&values[f.id]!==f.value).map(f=>({id:f.id,value:values[f.id]}))??[];
  const draftCount=changes.length+(newImage?1:0);
  const gallery=status?.photos?.find(x=>Number(x.product_id)===7376136612);
  const expectedPhoto=prior?.preview?.gallery?.after.at(-1);
  const plannedGallery=prior?.preview?.gallery;
  const seenPhoto=expectedPhoto&&gallery?.photo?.includes(expectedPhoto);
  // Ozon replaces the original URL after ingest. The approved cover and
  // every earlier link must still match before we report the new slot.
  const receivedAdditional=(gallery?.photo??[]).filter(url=>url!==plannedGallery?.primary);
  const confirmedNewSlot=Boolean(prior?.photo_received&&plannedGallery&&
    gallery?.primary_photo?.[0]===plannedGallery.primary&&receivedAdditional.length===plannedGallery.after.length&&
    plannedGallery.images.every((url,i)=>receivedAdditional[i]===url)&&
    /^https:\/\/ir\.ozone\.ru\//i.test(receivedAdditional.at(-1)??""));
  const photoInGallery=Boolean(seenPhoto||confirmedNewSlot);
  const photoLabel=gallery?.errors?.length?"Ozon вернул замечания":
    photoInGallery?"Добавлено в галерею Ozon":
    prior?.photo_received?"Отправлено, ждём появления в галерее":"Не добавлено";
  const characteristicStatus=status?.metadata?.[0];
  const canRetry=prior?.state==="requires_check"&&prior.photo_attempted&&!prior.photo_received&&!prior.retry_offer_started_at&&(
    (!prior.retry_started_at&&prior.issue?.startsWith("Ozon HTTP 400: Request validation error: invalid ProductImportPicturesV2Request.Items"))||
    (prior.retry_started_at&&prior.issue?.startsWith("Ozon HTTP 400: Request validation error:")&&prior.issue.includes("ProductImportPicturesV2Request_Item.OfferId"))
  );
  const run=async(message:string,fn:()=>Promise<void>)=>{
    if(busy)return;
    setBusy(true);setError(null);
    try{await fn();}catch(e){setError({message,detail:errorText(e)});}
    finally{setBusy(false);}
  };
  async function call(action:string,payload:Record<string,unknown>={}){
    const {data,error:e}=await supabase.functions.invoke("ozon-card-edit-pilot",{body:{offer:"sal-001",localId,action,...payload}});
    if(e){
      let message=e.message;
      try{const j=await (e as {context?:Response}).context?.json();if(j?.error)message=j.error;}catch{/* Preserve original error. */}
      throw Error(message);
    }
    return data;
  }
  async function load(){
    const r=await call("load");
    setBase(r.base);setPrior(r.prior);
    if(r.prior) {
      try{setStatus(await call("status"));}
      catch(e){setError({message:"Не удалось обновить статус Ozon. Можно проверить ещё раз.",detail:errorText(e)});}
    }
  }
  async function upload(file:File){
    if(!["image/jpeg","image/png"].includes(file.type)||!file.size||file.size>5*1024*1024)throw Error("Нужен JPEG или PNG до 5 МБ.");
    const bucket=supabase.storage.from("product-images");
    const ext=file.type==="image/png"?"png":"jpg";
    const path=`ozon/${crypto.randomUUID()}.${ext}`;
    const {error:e}=await bucket.upload(path,file,{contentType:file.type,cacheControl:"3600",upsert:false});
    if(e)throw Error(e.message);
    setNewImage(bucket.getPublicUrl(path).data.publicUrl);setPreview(null);
  }
  async function submit(action:"submit"|"retry_photo"){
    const r=await call(action,action==="submit"?{changes,newImage,preview}:{});
    setPrior(r.prior);setStatus(null);
    if(!r.recorded)throw Error("Результат не сохранился. Не повторяйте до сверки.");
    try{setStatus(await call("status"));}
    catch(e){setError({message:"Запрос отправлен. Не удалось сразу уточнить статус.",detail:errorText(e)});}
  }
  function setField(id:number,value:string){
    setValues(previous=>({...previous,[id]:value}));
    setPreview(null);
  }

  return <section className="oz-card-edit" aria-label="Карточка на Ozon" aria-busy={busy}>
    <header className="oz-card-edit__header">
      <div><small>Витрина</small><h3>Карточка на Ozon</h3><p>Правки здесь не меняют цены, остатки и данные в ERP.</p></div>
      {!base&&<button type="button" className="oz-card-edit__button" disabled={busy} onClick={()=>void run("Не удалось загрузить карточку Ozon.",load)}>{busy?"Загружаю…":"Открыть карточку Ozon"}</button>}
    </header>
    {base&&!prior&&!preview&&<>
      <fieldset disabled={busy} className="oz-card-edit__fields">
        <legend>Характеристики</legend>
        {base.fields.map(f=><label key={f.id} className={f.id===4191||f.id===4180?"oz-card-edit__wide":undefined}>{f.id===4191?"Описание":f.name}
          {f.id===4191?<textarea rows={5} value={values[f.id]??f.value} onChange={e=>setField(f.id,e.target.value)}/>:
           <input inputMode={f.type==="Integer"?"numeric":undefined} value={values[f.id]??f.value} onChange={e=>setField(f.id,e.target.value)}/>}
        </label>)}
      </fieldset>
      {base.gallery&&<section className="oz-card-edit__gallery" aria-label="Фотографии">
        <div><strong>Фотографии</strong><p>Новое фото добавится последним. Обложка останется прежней.</p></div>
        <label className="oz-card-edit__picker">Добавить фото
         <input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(f)void run("Не удалось добавить фото. Нужен JPEG или PNG до 5 МБ.",()=>upload(f));}}/>
        </label>
        {newImage&&<div className="oz-card-edit__new"><img src={newImage} alt="Новое дополнительное фото"/><button type="button" className="oz-card-edit__button" disabled={busy} onClick={()=>setNewImage("")}>Убрать фото</button></div>}
      </section>}
      <div className="oz-card-edit__actions"><button type="button" className="oz-card-edit__button oz-card-edit__button--primary" disabled={busy||!draftCount} onClick={()=>void run("Не удалось подготовить предпросмотр. Проверьте заполненные поля.",async()=>{const r=await call("preview",{changes,newImage});setPreview(r.preview);})}>Посмотреть изменения</button></div>
    </>}
    {preview&&!prior&&<section className="oz-card-edit__preview" aria-label="Предпросмотр изменений">
      <h4>Что изменится на Ozon</h4>
      {preview.fields.map(f=><div className="oz-card-edit__change" key={f.id}><strong>{f.id===4191?"Описание":f.name}</strong>
        <div><span>Было</span><p>{f.value||"Не заполнено"}</p></div><div><span>Станет</span><p>{f.after}</p></div>
      </div>)}
      {preview.gallery&&<div className="oz-card-edit__new"><img src={newImage} alt="Фото для отправки"/><p>Одно фото в конец галереи. Все прежние снимки и обложка останутся на месте.</p></div>}
      <div className="oz-card-edit__actions">
        <button type="button" className="oz-card-edit__button" disabled={busy} onClick={()=>setPreview(null)}>Вернуться к правкам</button>
        <button type="button" className="oz-card-edit__button oz-card-edit__button--primary" disabled={busy} onClick={()=>void run("Не удалось подтвердить отправку. Проверьте статус перед повтором.",()=>submit("submit"))}>Отправить на Ozon</button>
      </div>
    </section>}
    {prior&&<section className="oz-card-edit__result" aria-label="Статус отправки">
      <h4>Последняя отправка</h4>
      <ul>
        {prior.task_id&&<li><span>{prior.preview?.fields?.length===1&&prior.preview.fields[0]?.id===4191?"Описание":"Характеристики"}</span><strong>{statusLabel(characteristicStatus?.status)}</strong></li>}
        {prior.photo_attempted&&<li><span>Фото</span><strong>{photoLabel}</strong></li>}
      </ul>
      {prior.state!=="submitted"&&!canRetry&&<p>Не все изменения подтверждены. Сначала проверьте статус на Ozon.</p>}
      <div className="oz-card-edit__actions">
        <button type="button" className="oz-card-edit__button" disabled={busy} onClick={()=>void run("Не удалось обновить статус Ozon. Можно проверить ещё раз.",async()=>{const r=await call("status");setStatus(r);setPrior(r.prior);})}>Обновить статус</button>
        {canRetry&&<button type="button" className="oz-card-edit__button oz-card-edit__button--primary" disabled={busy} onClick={()=>void run("Не удалось подтвердить результат по фото.",()=>submit("retry_photo"))}>Повторить только фото</button>}
      </div>
      <details className="oz-card-edit__technical"><summary>Подробности</summary>
        {prior.task_id&&<p>Задание Ozon: {prior.task_id}</p>}
        {prior.issue&&<p>{prior.issue}</p>}
        {characteristicStatus?.errors?.map((e,i)=><p key={i}>{e.field&&e.field+": "}{e.message}</p>)}
        {gallery&&<pre>{JSON.stringify(gallery,null,2)}</pre>}
      </details>
    </section>}
    {error&&<div className="oz-card-edit__error" role="alert">{error.message}<details className="oz-card-edit__technical"><summary>Подробности</summary><p>{error.detail}</p></details></div>}
  </section>;
}
