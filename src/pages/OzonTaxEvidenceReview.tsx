import {useState} from "react";
import {inspectAdvanceGrid,inspectRealizationGrid,reconcileMonth,B2C_SOURCE,B2B_SOURCE} from "../../supabase/functions/_shared/ozonTaxEvidence.mjs";
const rub=(n:number|null|undefined)=>Number.isSafeInteger(n)?new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB"}).format(Number(n)/100):"—";
type DocumentPreview={kind:"realization"|"b2c"|"b2b";reportMonth:string;digest:string;rowCount:number;verified:false;totals?:{received:number;realized:number;returned:number};buyerSales?:string;buyerReturns?:string;partnerSales?:string;partnerReturns?:string};
export default function OzonTaxEvidenceReview(){
 const [period,setPeriod]=useState("2027-01"),[docs,setDocs]=useState<DocumentPreview[]>([]),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[b2bNone,setB2bNone]=useState(false);
 async function inspect(files:FileList|null){
  if(!files||busy)return;setBusy(true);setNotice("");setDocs([]);setB2bNone(false);
  try{
   if(files.length<1||files.length>3)throw Error("file_count");
   const X=await import("xlsx"),next:DocumentPreview[]=[];
   for(const f of Array.from(files)){
    if(!/\.xlsx$/i.test(f.name)||f.size>8_000_000||f.size<=0)throw Error("file_type");
    const bytes=await f.arrayBuffer(),digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
    if(next.some(x=>x.digest===digest))throw Error("duplicate_file");
    const wb=X.read(bytes,{type:"array",cellDates:false});const options:DocumentPreview[]=[];
    for(const name of wb.SheetNames){
     const ws=wb.Sheets[name];if(!ws||Object.keys(ws).some(k=>!k.startsWith("!")&&ws[k]?.f))continue;
     const range=ws["!ref"]?X.utils.decode_range(ws["!ref"]):null;
     if(!range||range.e.r>30010||range.e.c>100)continue;
     const grid=X.utils.sheet_to_json<unknown[]>(ws,{header:1,raw:true,defval:""});
     const excelDate=(v:number)=>{const p=X.SSF.parse_date_code(v);return p?p.y+"-"+String(p.m).padStart(2,"0")+"-"+String(p.d).padStart(2,"0"):null;};
     for(const kind of ["b2c","b2b","realization"] as const){
      try{const val=kind==="realization"?inspectRealizationGrid(grid,{reportMonth:period}):inspectAdvanceGrid(grid,{kind,reportMonth:period,excelDate});
       // Keep only totals/digest, never product/customer/raw workbook rows in React state.
       const {flows:_private,...summary}=val as any;options.push({...summary,digest});
      }catch{/* Unknown or invalid schema never accepted. */}
     }
    }
    if(options.length!==1)throw Error("unknown_layout");
    if(next.some(x=>x.kind===options[0].kind))throw Error("duplicate_document_kind");
    next.push(options[0]);
   }
   setDocs(next);setNotice("Формат распознан. Период выбран вручную: проверьте его по названию готового отчёта Ozon.");
  }catch{setNotice("Файл не принят: неизвестная структура, повторный отчёт, несходящиеся итоги или превышен лимит. Ничего не записано.")}
  finally{setBusy(false);}
 }
 const preview=/^2027-(0[1-9]|1[0-2])$/.test(period)?reconcileMonth({month:period,realization:docs.find(d=>d.kind==="realization"),advanceB2C:docs.find(d=>d.kind==="b2c"),advanceB2B:docs.find(d=>d.kind==="b2b"),coverage:{b2bNoneConfirmed:b2bNone}}):{realizationBuyerNet:null,partnerNet:null,buyerCashCandidate:null};
 return <details className="tax-card"><summary>Озон: сверка первичных отчётов</summary>
 <p>Выберите существующие XLSX из Финансы → Документы: закрывающий отчёт реализации и аналитический отчёт предоплат (B2C, при наличии B2B). Загрузка только для предварительного сравнения, без записи в базу и без Premium. Пока реальный образец нового формата не проверен, неизвестный формат отклоняется.</p>
 <label>Месяц отчёта <input type="month" min="2027-01" max="2027-12" value={period} onChange={e=>{setPeriod(e.target.value);setDocs([]);setNotice("");setB2bNone(false)}}/></label>
 <label className="tax-file">Выбрать готовые XLSX <input type="file" multiple accept=".xlsx" disabled={busy||!/^2027-(0[1-9]|1[0-2])$/.test(period)} onChange={e=>void inspect(e.target.files)}/></label>
 {notice&&<p role="status">{notice}</p>}
 {docs.map(d=><p key={d.kind}>{d.kind==="realization"?"Реализация":d.kind==="b2c"?"Предоплаты физлиц":"Предоплаты юрлиц"} — строк {d.rowCount}. {d.totals&&<>Получено {rub(d.totals.received)} · Реализовано из аванса {rub(d.totals.realized)} · Возвращено {rub(d.totals.returned)}</>}</p>)}
 <label className="tax-check"><input type="checkbox" checked={b2bNone} onChange={e=>setB2bNone(e.target.checked)}/> Проверено: в этом месяце нет предоплат юрлиц</label>
 <div className="tax-grid"><article><small>Реализация покупателю после скидок и возвратов</small><b>{rub(preview.realizationBuyerNet)}</b></article><article><small>Денежная лояльность партнёров по реализации</small><b>{rub(preview.partnerNet)}</b></article><article><small>Оценка покупательских денег с поправкой на авансы</small><b>{rub(preview.buyerCashCandidate)}</b></article></div>
 <p>Месячная оценка не является дневной кассовой книгой: нужен контроль фактических возвратов, постоплаты, денежного получения партнёрских сумм, выкупов, компенсаций и перехода режима. Резерв по неполным данным не изменяется.</p>
 <p><a href={B2C_SOURCE} target="_blank" rel="noreferrer">Форма отчёта B2C</a> · <a href={B2B_SOURCE} target="_blank" rel="noreferrer">Форма отчёта B2B</a> · <a href="https://seller.ozon.ru/app/finances/documents" target="_blank" rel="noreferrer">Готовые документы Ozon</a></p>
 </details>
}
