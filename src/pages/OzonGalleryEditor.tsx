import {useRef,useState} from "react";
import {supabase} from "../supabase";
import "./ozon-card-edit.css";

type Gallery={before:string[];color:string};
type Plan=Gallery&{after:string[];mode?:"replace"};
type Receipt={state:"sending"|"accepted"|"verified"|"rejected"|"uncertain";issue?:string};
type Meta={description:string;length:string};
type MetaReceipt={state:string;task_id?:number;issue?:string};
type Props={offer:string;localId:string;kind:"product"|"resale";onGallery?:(urls:string[])=>void};
const labels={sending:"Отправка началась. Сначала проверьте результат.",accepted:"Ozon принял запрос. Проверяем, появились ли фото.",verified:"Фотографии подтверждены в галерее Ozon.",rejected:"Ozon отклонил фотографии.",uncertain:"Ответ неясен. Не повторяйте отправку до сверки."};
const button="oz-card-edit__button";
export default function OzonGalleryEditor({offer,localId,kind,onGallery}:Props){
 const [gallery,setGallery]=useState<Gallery>();
 const [received,setReceived]=useState<Receipt>();
 const [coverFix,setCoverFix]=useState(false);
 const [meta,setMeta]=useState<Meta>();
 const [metaBase,setMetaBase]=useState<Meta>();
 const [metaPlan,setMetaPlan]=useState<{before:Meta;after:Meta}>();
 const [metaReceipt,setMetaReceipt]=useState<MetaReceipt>();
 const badge=kind==="resale"&&/^led-/i.test(offer);
 function acceptMeta(r:{before:Meta;receipt?:MetaReceipt}){setMeta(r.before);setMetaBase(r.before);setMetaReceipt(r.receipt);setMetaPlan(undefined);}
 
 const [images,setImages]=useState<string[]>([]);
 const [mode,setMode]=useState<"append"|"replace">("append");
 const [plan,setPlan]=useState<Plan>();
 const [error,setError]=useState("");
 const [busy,setBusy]=useState(false);
 const lock=useRef(false);
 const unresolved=received&&["sending","accepted","uncertain"].includes(received.state);
 async function call(action:string,details:Record<string,unknown>={}){
   const {data,error}=await supabase.functions.invoke("ozon-gallery-editor",{body:{action,offer,localId,kind,...details}});
   if(error){
     let message=error.message;
     try{message=(await (error as {context?:Response}).context?.json())?.error||message;}catch{/* preserve transport message */}
     throw Error(message);
   }
   return data;
 }
 async function execute(fn:()=>Promise<void>){
   if(lock.current)return;
   lock.current=true;setBusy(true);setError("");
   try{await fn();}catch(e){setError(e instanceof Error?e.message:"Не удалось выполнить действие");}
   finally{lock.current=false;setBusy(false);}
 }
 function acceptState(r:{gallery:Gallery;receipt?:Receipt;coverFixAvailable?:boolean}){
   setGallery(r.gallery);setReceived(r.receipt);setCoverFix(Boolean(r.coverFixAvailable));
   onGallery?.(r.gallery.before);
 }
 async function upload(files:File[]){
   if(!gallery)return;
   if(files.length+images.length+(mode==="append"?gallery.before.length:0)>30)throw Error("В галерее может быть до 30 фотографий.");
   if(files.some(f=>!["image/jpeg","image/png"].includes(f.type)||!f.size||f.size>5*1024*1024))
     throw Error("Каждое фото должно быть JPEG или PNG до 5 МБ.");
   const storage=supabase.storage.from("product-images");
   for(const file of files){
     const name="ozon/"+crypto.randomUUID()+(file.type==="image/png"?".png":".jpg");
     const {error}=await storage.upload(name,file,{contentType:file.type,cacheControl:"3600",upsert:false});
     if(error)throw error;
     const publicUrl=storage.getPublicUrl(name).data.publicUrl;
     setImages(previous=>[...previous,publicUrl]);
   }
 }
 function move(index:number,offset:number){
   setImages(old=>{const next=[...old];[next[index],next[index+offset]]=[next[index+offset],next[index]];return next;});
 }
 return <section className="oz-card-edit" aria-label="Галерея на Ozon" aria-busy={busy}>
   <header className="oz-card-edit__header">
     <div><h3>Фото на Ozon</h3><p>Добавьте фото или замените галерею целиком. Перед отправкой проверьте порядок и обложку.</p></div>
     {!gallery&&<button type="button" className={button} disabled={busy} onClick={()=>void execute(async()=>{acceptState(await call("load"));})}>{busy?"Загружаю…":"Открыть галерею"}</button>}
   </header>
   {gallery&&!plan&&!unresolved&&<>
     <p>Сейчас на Ozon: {gallery.before.length}. Новых фото: {images.length}.</p>
     <label><input type="radio" checked={mode==="append"} onChange={()=>setMode("append")} disabled={busy}/> Добавить к текущим</label>
     <label><input type="radio" checked={mode==="replace"} onChange={()=>setMode("replace")} disabled={busy}/> Заменить всю галерею и обложку</label>
     {mode==="replace"&&<p>Текущие фотографии будут заменены; первая новая станет обложкой. Старый порядок сохраняется в записи операции.</p>}
     <label className="oz-card-edit__picker">Добавить фотографии
       <input type="file" accept="image/jpeg,image/png" multiple disabled={busy} onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value="";if(files.length)void execute(()=>upload(files));}}/>
     </label>
     {images.map((url,i)=><div key={url} className="oz-card-edit__new"><img src={url} alt={"Новое фото "+(i+1)}/>
       <button type="button" className={button} disabled={busy||i===0} onClick={()=>move(i,-1)} aria-label="Передвинуть фото раньше">↑</button>
       <button type="button" className={button} disabled={busy||i===images.length-1} onClick={()=>move(i,1)} aria-label="Передвинуть фото позже">↓</button>
       <button type="button" className={button} disabled={busy} onClick={()=>setImages(old=>old.filter(v=>v!==url))}>Убрать</button></div>)}
     <div className="oz-card-edit__actions"><button type="button" className={button+" oz-card-edit__button--primary"} disabled={busy||!images.length} onClick={()=>void execute(async()=>{setPlan((await call("preview",{images,mode})).plan);})}>Посмотреть изменения</button></div>
   </>}
   {plan&&<div className="oz-card-edit__preview">
     <h4>Было {plan.before.length}, станет {plan.after.length}</h4>
     <p>{plan.mode==="replace"?"Все текущие фото будут заменены; первое новое станет обложкой.":plan.before.length?"Обложка и текущие фото останутся в том же порядке.":"Первое фото станет обложкой."} Цена и остатки не изменятся.</p>
     <div className="erp-product-thumbs" aria-label="Порядок фотографий">{plan.after.map((url,i)=><img key={url} src={url} alt={i===0?"Обложка":"Фото "+(i+1)} width={72} loading="lazy"/>)}</div>
     <div className="oz-card-edit__actions">
       <button type="button" className={button} disabled={busy} onClick={()=>setPlan(undefined)}>Назад</button>
       <button type="button" className={button+" oz-card-edit__button--primary"} disabled={busy} onClick={()=>void execute(async()=>{
         try{const r=await call("submit",{images,...plan});acceptState(r);if(r.receipt?.state!=="rejected")setImages([]);}
         finally{setPlan(undefined);}
       })}>{plan.mode==="replace"?"Заменить галерею на Ozon":"Отправить фото на Ozon"}</button>
     </div>
   </div>}
   {received&&<div className="oz-card-edit__result" role="status">
     <p>{labels[received.state]}</p>
     {received.issue&&<details><summary>Подробности</summary>{received.issue}</details>}
   </div>}
   {coverFix&&<button type="button" className={button+" oz-card-edit__button--primary"} disabled={busy} onClick={()=>void execute(async()=>{acceptState(await call("fix_cover"));})}>Подтвердить новую обложку через API</button>}
   {gallery&&<button type="button" className={button} disabled={busy} onClick={()=>void execute(async()=>{acceptState(await call("status"));})}>Проверить статус фото</button>}
   {badge&&<section aria-label="Аннотация и размер шильдика">
      <h4>Описание и длина на Ozon</h4>
      <p>Меняются только аннотация и длина шильдика. Цвет, группа, цена, остатки и габариты упаковки не затрагиваются.</p>
      {!meta&&<button type="button" className={button} disabled={busy} onClick={()=>void execute(async()=>{acceptMeta(await call("meta_load"));})}>Открыть описание и длину</button>}
      {meta&&<>
        <label>Аннотация<textarea aria-label="Аннотация Ozon" rows={6} style={{width:"100%"}} value={meta.description} disabled={busy||!!metaPlan||!!(metaReceipt&&!["verified","rejected"].includes(metaReceipt.state))} onChange={e=>setMeta({...meta,description:e.target.value})}/></label>
        <label>Длина, см<input aria-label="Длина шильдика, см" type="number" min="0.1" max="200" step="0.1" value={meta.length} disabled={busy||!!metaPlan||!!(metaReceipt&&!["verified","rejected"].includes(metaReceipt.state))} onChange={e=>setMeta({...meta,length:e.target.value})}/></label>
        {metaPlan?<div><p>Длина: {metaPlan.before.length} → {metaPlan.after.length} см. Новая аннотация:</p><p style={{whiteSpace:"pre-wrap"}}>{metaPlan.after.description}</p>
          <button type="button" className={button} disabled={busy} onClick={()=>setMetaPlan(undefined)}>Отменить предпросмотр текста</button>
          <button type="button" className={button+" oz-card-edit__button--primary"} disabled={busy} onClick={()=>void execute(async()=>{const r=await call("meta_submit",{description:metaPlan.after.description,length:metaPlan.after.length,...metaPlan});acceptMeta(r);})}>Отправить аннотацию и длину на Ozon</button>
        </div>:<button type="button" className={button} disabled={busy||!!(metaReceipt&&!["verified","rejected"].includes(metaReceipt.state))||JSON.stringify(meta)===JSON.stringify(metaBase)} onClick={()=>void execute(async()=>{setMetaPlan((await call("meta_preview",meta)).plan);})}>Предпросмотр текста и длины</button>}
        {metaReceipt&&<p role="status">Текст: {metaReceipt.state==="verified"?"подтверждён Ozon":metaReceipt.state==="submitted"?"запрос принят Ozon":metaReceipt.state==="rejected"?"отклонён": "требуется проверка"}{metaReceipt.task_id?" · "+metaReceipt.task_id:""}{metaReceipt.issue?" · "+metaReceipt.issue:""}</p>}
        <button type="button" className={button} disabled={busy} onClick={()=>void execute(async()=>{acceptMeta(await call("meta_status"));})}>Проверить статус текста</button>
      </>}
   </section>}
   {error&&<p className="oz-card-edit__error" role="alert">{error}</p>}
 </section>;
}
