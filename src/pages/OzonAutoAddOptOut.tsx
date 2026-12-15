import { useState } from "react";
import { supabase } from "../supabase";

type Result = { total:number; disabled:number; enabled:number; unknown:number; attempted:number; stopped:boolean; prices_changed:string[]; errors:{product_id?:number; offer_id?:string; error:string}[] };
export default function OzonAutoAddOptOut() {
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<Result|null>(null);
  const [error,setError]=useState("");
  async function run(action:"status"|"disable_all"){
    if(busy)return;
    if(action==="disable_all"&&!window.confirm("Запретить автоматическое добавление всех товаров Ozon в акции? Цены и действующие акции не редактируются."))return;
    setBusy(true);setError("");setResult(null);
    try{
      const {data,error:invokeError}=await supabase.functions.invoke("ozon-auto-add-opt-out",{body:{action,...(action==="disable_all"?{confirm:"DISABLE_AUTO_ADD_ONLY"}:{})}});
      if(invokeError)throw invokeError;
      if(data?.error)throw Error(String(data.error));
      if(typeof data?.total!=="number"||!Array.isArray(data?.errors))throw Error("Некорректный ответ Ozon");
      setResult(data as Result);
    }catch(e){setError(e instanceof Error?e.message:"Ошибка запроса Ozon");}
    finally{setBusy(false);}
  }
  return <section style={{border:"1px solid #cbd5e1",borderRadius:12,padding:14,display:"grid",gap:10}}>
    <strong>Постоянный запрет автодобавления в акции</strong>
    <div>Настройка каждого существующего товара. Ручное участие доступно; текущие акции, очередь автодобавления и новые товары проверяйте отдельно.</div>
    <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
      <button type="button" disabled={busy} onClick={()=>void run("status")}>Проверить запреты</button>
      <button type="button" disabled={busy} onClick={()=>void run("disable_all")}>Запретить автодобавление всех товаров</button>
    </div>
    {busy&&<div role="status">Запрос к Ozon…</div>}
    {error&&<div role="alert">{error}. Проверьте текущие статусы перед повтором.</div>}
    {result&&<div role="status">
      Всего: {result.total}. Запрещено: {result.disabled}. Разрешено: {result.enabled}. Не проверено: {result.unknown}. Запрошено изменений: {result.attempted}.
      {result.stopped&&<p>Обработка остановлена для безопасности; проверьте итоговые статусы.</p>}
      {result.prices_changed.length>0&&<p>При проверке обнаружено изменение ценовых настроек: {result.prices_changed.join(", ")}.</p>}
      {result.errors.length>0&&<ul>{result.errors.map((e,i)=><li key={i}>{e.offer_id||e.product_id||""} {e.error}</li>)}</ul>}
    </div>}
  </section>;
}
