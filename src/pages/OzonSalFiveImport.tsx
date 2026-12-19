import { useState } from "react";
import { supabase } from "../supabase";

type Preview = { fingerprint: string; item: { primary_image: string; name: string; price: string }; needsSourceGrouping: boolean };

export default function OzonSalFiveImport({productId}: {productId:string}) {
  const [file,setFile] = useState<File>();
  const [preview,setPreview] = useState<Preview>();
  const [task,setTask] = useState<number>();
  const [busy,setBusy] = useState(false);
  const [attempted,setAttempted] = useState(false);
  const [error,setError] = useState("");
  const [status,setStatus] = useState("");
  async function invoke(body:Record<string,unknown>){
    const {data,error}=await supabase.functions.invoke("ozon-product-card-import",{body});
    if(error){
      const x = await (error.context as Response|undefined)?.json().catch(()=>null);
      throw Error(x?.error ? x.error+(x.missing?.length ? ": "+x.missing.join(", ") : "") : error.message);
    }
    return data;
  }
  async function run(cb:()=>Promise<void>){setBusy(true);setError("");try{await cb();}catch(e){setError(e instanceof Error?e.message:"Не удалось завершить операцию");}finally{setBusy(false);}}
  function prepare(){
    if(!file||busy||attempted)return;
    setPreview(undefined);
    void run(async()=>{
      if(file.type!=="image/png"||file.size>5*1024*1024||file.size===0)throw Error("Нужна зелёная обложка PNG до 5 МБ");
      const bucket=supabase.storage.from("product-images"),path="ozon/sal-005/"+crypto.randomUUID()+".png";
      const {error}=await bucket.upload(path,file,{contentType:"image/png",upsert:false});
      if(error)throw error;
      const {data:{publicUrl}}=bucket.getPublicUrl(path);
      setPreview(await invoke({action:"sal5_preview",productId,cover:publicUrl}));
    });
  }
  function submit(){
    if(!preview||busy||attempted)return;
    if(!window.confirm("Отправить на модерацию новый sal-005: 5 салфеток, 500 ₽, остатки в Ozon не выставляются?"))return;
    setAttempted(true);
    void run(async()=>{
      const data=await invoke({action:"sal5_submit",productId,cover:preview.item.primary_image,confirm:"sal-005",fingerprint:preview.fingerprint});
      if(!data?.task_id)throw Error("Задание не подтверждено. Сначала проверьте список товаров Ozon.");
      setTask(data.task_id);
      setStatus("Ozon принял задание: "+data.task_id+(data.link_queued ? ". Привязка поставлена в очередь." : ". Автопривязка не поставлена в очередь; не отправляйте товар повторно."));
    });
  }
  return <details className="erp-product-disclosure">
    <summary>Создать вариант на Ozon: 5 салфеток</summary>
    <p>sal-005 · 500 ₽ · 60 г · упаковка 30 × 20 × 1 см. Существующая тройка не изменится.</p>
    <label>Зелёная обложка <input type="file" accept="image/png" disabled={busy||attempted} onChange={e=>{setFile(e.target.files?.[0]);setPreview(undefined);}} /></label>
    <button type="button" disabled={busy||!file||attempted} onClick={prepare}>Проверить черновик Ozon</button>
    {preview&&<div aria-label="Предпросмотр sal-005">
      <img src={preview.item.primary_image} alt="Обложка: зелёная, 5 штук" width={110}/>
      <p>{preview.item.name} · {preview.item.price} ₽</p>
      <small>{preview.needsSourceGrouping?"После создания надо отдельно объединить с sal-001.":"Используется название действующей модели."} Документ и остатки не передаются этой кнопкой.</small>
      <button type="button" disabled={busy||attempted} onClick={submit}>Отправить sal-005 на модерацию</button>
    </div>}
    {task&&<button type="button" disabled={busy} onClick={()=>void run(async()=>{
      const r=await invoke({action:"status",task_id:task});
      const rows=r?.status?.result?.items;
      const item=Array.isArray(rows)?rows.find((x:any)=>x.offer_id==="sal-005"):undefined;
      setStatus(item?"Задание "+task+": "+String(item.status||"нет статуса")+(item.errors?.length?" · "+JSON.stringify(item.errors):""):"Задание "+task+": состояние пока не получено");
    })}>Проверить модерацию</button>}
    {busy&&<p role="status">Проверяю…</p>}{status&&<p role="status">{status}</p>}{error&&<p role="alert">{error}</p>}
  </details>;
}
