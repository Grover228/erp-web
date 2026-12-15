import { useState } from "react";
import { supabase } from "../supabase";
type Cat={description_category_id:number;type_id:number;label:string};
type Attr={id:number;name:string;is_required:boolean;dictionary_id:number;attribute_complex_id?:number};
type Value={id:number;value:string};
type Entry={id:number;complex_id:number;values:{value:string;dictionary_value_id?:number}[]};
export default function OzonProductCardImport(){
  const [categories,setCategories]=useState<Cat[]>([]),[selected,setSelected]=useState(""),[attrs,setAttrs]=useState<Attr[]>([]),[entries,setEntries]=useState<Record<number,Entry>>({}),[choices,setChoices]=useState<Record<number,Value[]>>({}),[queries,setQueries]=useState<Record<number,string>>({}),[images,setImages]=useState(""),[vat,setVat]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[result,setResult]=useState<unknown>(null),[task,setTask]=useState<number|null>(null),[marking,setMarking]=useState("");
  const [erpArticle,setErpArticle]=useState(""),[ozonOffer,setOzonOffer]=useState("");
  const [photoFiles,setPhotoFiles]=useState<File[]>([]),[photoInputKey,setPhotoInputKey]=useState(0);
  const photoCount=images.split(/\r?\n/).filter(line=>line.trim()).length;
  function uploadPhotos(){
    void run(async()=>{
      if(!photoFiles.length||photoCount+photoFiles.length>15)throw Error("На карточку можно добавить до 15 фотографий.");
      for(const file of photoFiles){
        if(!["image/jpeg","image/png"].includes(file.type)||file.size===0||file.size>5*1024*1024)
          throw Error(`«${file.name}»: нужен JPEG или PNG размером до 5 МБ.`);
      }
      const bucket=supabase.storage.from("product-images");
      let uploaded=0;
      try{
        for(const file of photoFiles){
          const extension=file.type==="image/png"?"png":"jpg";
          const path=`ozon/${crypto.randomUUID()}.${extension}`;
          const {error:uploadError}=await bucket.upload(path,file,{contentType:file.type,cacheControl:"3600",upsert:false});
          if(uploadError)throw Error(uploadError.message);
          const {data:{publicUrl}}=bucket.getPublicUrl(path);
          setImages(previous=>[previous.trim(),publicUrl].filter(Boolean).join("\n"));
          uploaded++;
        }
      }finally{
        setPhotoFiles(photoFiles.slice(uploaded));
        if(uploaded===photoFiles.length)setPhotoInputKey(previous=>previous+1);
      }
    });
  }
  const category=categories.find(c=>c.description_category_id+":"+c.type_id===selected);
  async function call(body:Record<string,unknown>){const {data,error:e}=await supabase.functions.invoke("ozon-product-card-import",{body});if(e){let message=e.message;try{const detail=await (e as {context?:Response}).context?.json();if(detail?.error)message=detail.error+(detail.missing?.length?": "+detail.missing.join(", "):"");}catch{}throw Error(message);}if(data?.error)throw Error(String(data.error));return data;}
  async function run(fn:()=>Promise<void>){setBusy(true);setError("");try{await fn();}catch(e){setError(e instanceof Error?e.message:"Ошибка Ozon");}finally{setBusy(false);}}
  function save(a:Attr,v:string,dictionaryId?:number){setEntries(old=>{const next={...old};if(!v)delete next[a.id];else next[a.id]={id:a.id,complex_id:a.attribute_complex_id||0,values:[{value:v,...(dictionaryId?{dictionary_value_id:dictionaryId}:{})}]};return next;});}
  function load(){void run(async()=>{const d=await call({action:"categories"});setCategories(d.categories||[]);setSelected("");setAttrs([]);setEntries({});setResult(d.draft);});}
  function suggested(a:Attr):string {
    const n=a.name.toLowerCase().trim();
    if(/^(аннотация|описание товара|описание)$/.test(n))return "Комплект из трёх многоразовых марлевых салфеток для кухни и бытовой уборки. Размер каждой — 20×20 см, четыре слоя хлопковой марли, края обработаны чёрным оверлоком. Для протирания столешниц, столов и других бытовых поверхностей. Не предназначены для медицинского применения.";
    if(/^(бренд|торговая марка)$/.test(n))return "СТРИТСТРИМ";
    if(/^(количество в упаковке|количество предметов в упаковке|количество в наборе)(, шт\.?)?$/.test(n))return "3";
    if(/^(количество сло[её]в|число сло[её]в)$/.test(n))return "4";
    if(/^(длина|ширина)( салфетки)?, см$/.test(n))return "20";
    if(/^(длина|ширина)( салфетки)?, мм$/.test(n))return "200";
    if(/^(размер салфетки|размер), см$/.test(n))return "20×20";
    if(/^(материал|состав материала|состав)$/.test(n))return "Хлопок";
    if(/^(комплектация)$/.test(n))return "Марлевые салфетки — 3 шт.";
    return "";
  }
  function loadAttrs(key:string){setSelected(key);setAttrs([]);setEntries({});setChoices({});setQueries({});const c=categories.find(x=>x.description_category_id+":"+x.type_id===key);if(c)void run(async()=>{const d=await call({action:"attributes",...c});const list:Attr[]=d.attributes||[];setAttrs(list);setEntries(Object.fromEntries(list.filter(a=>!a.dictionary_id&&suggested(a)).map(a=>[a.id,{id:a.id,complex_id:a.attribute_complex_id||0,values:[{value:suggested(a)}]}])));});}
  function queryFor(a:Attr){return queries[a.id]??suggested(a);}
  function loadValues(a:Attr,search=false){if(category)void run(async()=>{
    const query=queryFor(a).trim();
    if(search&&query.length<2)throw Error("Введите минимум два символа для поиска");
    const d=await call({action:search?"search_values":"values",...category,attribute_id:a.id,...(search?{value:query}:{})});
    if(!Array.isArray(d.result))throw Error("Неизвестный формат справочника Ozon");
    setChoices(old=>({...old,[a.id]:d.result}));
  });}
  function submit(action:"preview"|"create"){if(!category)return;if(action==="create"&&!window.confirm("Отправить одну новую карточку Ozon? Остатки не устанавливаются."))return;void run(async()=>{const d=await call({action,...category,attributes:Object.values(entries),images:images.split(/\n/).map(s=>s.trim()).filter(Boolean),vat,...(action==="create"?{confirm:"gauze-20x20-4l-3pcs"}:{})});setResult(d);if(d.task_id)setTask(d.task_id);});}
  return <section style={{display:"grid",gap:12,padding:16,border:"1px solid #cbd5e1",borderRadius:12}}>
    <fieldset style={{display:"grid",gap:6,border:"1px solid #cbd5e1",borderRadius:8}}>
      <legend>Сверить одну карточку, даже если артикулы разные</legend>
      <label>Артикул ERP<input disabled={busy} value={erpArticle} onChange={e=>setErpArticle(e.target.value)}/></label>
      <label>Артикул Ozon<input disabled={busy} value={ozonOffer} onChange={e=>setOzonOffer(e.target.value)}/></label>
      <button type="button" disabled={busy||!erpArticle.trim()||!ozonOffer.trim()} onClick={()=>void run(async()=>{
        const data=await call({action:"lookup_exact",erp_article:erpArticle,offer_id:ozonOffer});
        setResult(data);
      })}>Проверить пару без записи</button>
    </fieldset>
    <strong>Пробная карточка Ozon: марлевые салфетки</strong>
    <div>20 × 20 см, 4 слоя, 3 штуки, 299 ₽. Упаковка 300 × 200 × 10 мм, 50 г. Без установки остатков.</div>
    <button disabled={busy} onClick={load}>Получить категории Ozon</button>
    {categories.length>0&&<select disabled={busy} value={selected} onChange={e=>loadAttrs(e.target.value)}><option value="">Выберите подходящий тип</option>{categories.map(c=><option key={c.description_category_id+":"+c.type_id} value={c.description_category_id+":"+c.type_id}>{c.label}</option>)}</select>}
    {attrs.length>0&&<><strong>Обязательные характеристики и описание</strong>{attrs.filter(a=>a.is_required||/бренд|материал|состав|цвет|количество|размер|длин|ширин|сло|аннотац|описан|комплектац/i.test(a.name)).map(a=><div key={a.id} style={{display:"grid",gap:4}}><label>{a.name}{a.is_required?" *":""}</label>{a.id===23536?<select disabled={busy} value={entries[a.id]?.values[0]?.value||""} onChange={e=>save(a,e.target.value)}><option value="">Выбрать</option><option value="false">Нет</option><option value="true">Да</option></select>:a.dictionary_id>0?<><input aria-label={"Поиск: "+a.name} placeholder="Поиск по всему справочнику" disabled={busy} value={queryFor(a)} onChange={e=>setQueries(old=>({...old,[a.id]:e.target.value}))} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();loadValues(a,true);}}}/><button disabled={busy||queryFor(a).trim().length<2} onClick={()=>loadValues(a,true)}>Найти в Ozon</button><button disabled={busy} onClick={()=>loadValues(a)}>Первые 100 значений</button>{choices[a.id]&&choices[a.id].length===0&&<small>Ничего не найдено. Измени поисковый запрос.</small>}<select disabled={busy} value={entries[a.id]?.values[0]?.dictionary_value_id||""} onChange={e=>{const v=choices[a.id]?.find(x=>x.id===Number(e.target.value));if(v)save(a,v.value,v.id);else if(!e.target.value)save(a,"");}}><option value="">Выбрать</option>{entries[a.id]?.values[0]?.dictionary_value_id&&!choices[a.id]?.some(v=>v.id===entries[a.id]?.values[0]?.dictionary_value_id)&&<option value={entries[a.id].values[0].dictionary_value_id}>{entries[a.id].values[0].value}</option>}{(choices[a.id]||[]).map(v=><option key={v.id} value={v.id}>{v.value}</option>)}</select></>:<input disabled={busy} value={entries[a.id]?.values[0]?.value||""} onChange={e=>save(a,e.target.value)} />}</div>)}
    <fieldset style={{display:"grid",gap:6,border:"1px solid #cbd5e1",borderRadius:8}}>
      <legend>Фотографии с телефона или компьютера</legend>
      <label>Файлы JPEG или PNG, до 5 МБ каждый<input key={photoInputKey} type="file" accept="image/jpeg,image/png" multiple disabled={busy} onChange={e=>setPhotoFiles(Array.from(e.target.files||[]))}/></label>
      <small>После загрузки фото доступны по ссылке. На Ozon они пока не отправляются.</small>
      <button type="button" disabled={busy||!photoFiles.length} onClick={uploadPhotos}>Загрузить фото{photoFiles.length>0?` (${photoFiles.length})`:""}</button>
    </fieldset>
    <label>Прямые HTTPS-ссылки на фотографии, по одной на строку<textarea disabled={busy} rows={4} value={images} onChange={e=>setImages(e.target.value)}/></label>
    <label>Подтверждённая ставка НДС<select disabled={busy} value={vat} onChange={e=>setVat(e.target.value)}><option value="">Выберите</option>{["0","0.05","0.07","0.1","0.2","0.22"].map(v=><option key={v} value={v}>{Number(v)*100}% / {v}</option>)}</select></label>
    <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button disabled={busy} onClick={()=>submit("preview")}>Проверить запрос</button><button disabled={busy} onClick={()=>submit("create")}>Создать одну карточку</button></div></>}
    <fieldset style={{display:"grid",gap:8,border:"1px solid #cbd5e1",padding:12}}><legend>Исправить маркировку существующей карточки</legend><div>Только артикул gauze-20x20-4l-3pcs. Другие характеристики, цены и остатки не изменяются.</div><label>Нужен код маркировки<select disabled={busy} value={marking} onChange={e=>setMarking(e.target.value)}><option value="">Выберите подтверждённое значение</option><option value="false">Нет</option><option value="true">Да</option></select></label><button disabled={busy||!marking} onClick={()=>{if(!window.confirm("Изменить только признак маркировки существующего артикула?"))return;void run(async()=>{const d=await call({action:"repair_marking",value:marking,confirm:"gauze-20x20-4l-3pcs"});setResult(d);if(d.task_id)setTask(d.task_id);});}}>Исправить маркировку</button></fieldset>
    {task!==null&&<button disabled={busy} onClick={()=>void run(async()=>setResult(await call({action:"status",task_id:task})))}>Проверить результат импорта</button>}
    {busy&&<div role="status">Запрос Ozon…</div>}{error&&<div role="alert">{error}</div>}{result!==null&&<pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify(result,null,2)}</pre>}
  </section>;
}
