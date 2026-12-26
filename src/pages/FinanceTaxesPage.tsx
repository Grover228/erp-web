import {lazy,Suspense,useEffect,useRef,useState} from "react";
const TaxFundPanel=lazy(()=>import("./TaxFundPanel"));
const OzonTaxEvidenceReview=lazy(()=>import("./OzonTaxEvidenceReview"));
import {supabase} from "../supabase";
import OzonApiConnections from "./OzonApiConnections";
import {RULES_2027,DEADLINES_2027,periodWindow,taxCalc,validateRegister} from "../../supabase/functions/_shared/usnTaxCore.mjs";
import "./finance-taxes.css";

type Quarter=1|2|3|4;
type OzonDay={day:string;rowCount:number;saleRows:number;provisionalRevenue:number;buyer:number;partner:number;returns:number;legacyPoints:number;bonusReview:number;otherReview:number;netAccrual:number;refreshedAt:string;issues:{code:string;id:string}[]};
type BankEvidence={id:string;date:string;amount:number;kind:string;account:string;category:string;description:string;documentType:string;documentId:string;hasDocument:boolean};
type Snapshot={month:number;state:string;window:{days:string[];from:string;to:string|null;closed:boolean};ozon:null|{days:OzonDay[];missingDays:string[];issues:number;accrualIds:string[]};bank:BankEvidence[]};
type RegisterRow={date:string;source:string;doc:string;line:string;operation:string;kind:string;amount:number};
type RawRegister={date:string;source:string;doc:string;line:string;operation:string;kind:string;amount:string|number};
const qLabels=["I квартал","Полугодие","9 месяцев","Год"];
const rub=(c:number)=>new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB",maximumFractionDigits:2}).format(c/100);
const intRub=(r:number)=>rub(r*100);
const toDate=(s:string)=>s.split("-").reverse().join(".");
const headers=["Дата","Источник","Документ","Строка документа","Содержание","Вид","Сумма, руб."];
const bankLabel:Record<string,string>={direct_candidate:"Прямой доход · проверить",marketplace_payout_review:"Выплата площадки · не прибавлять к выручке",supplier_refund_review:"Возврат поставщика · проверить",income_review:"Разобрать поступление",tax_payment_review:"Платёж налога/взноса · подтвердить по ЕНС",amount_review:"Проверить знак суммы"};
const issueLabel:Record<string,string>={other_positive_needs_classification:"Положительное начисление — проверить вид",posting_positive_needs_classification:"Начисление без продажи — проверить вид",sign_conflict:"Противоречивый знак",legacy_price_identity_mismatch:"Не сходится старый формат",modern_price_identity_mismatch:"Не сходится новый формат",unknown_sale_format:"Неизвестный формат",bonus_money_or_discount:"Бонус: проверить деньги или скидка",commission_amount_conflict:"Комиссия различается",incomplete_price_components:"Неполные поля выручки"};
const exportName="УСН-6-2027";
export default function FinanceTaxesPage(){
 const [quarter,setQuarter]=useState<Quarter>(1),[snapshots,setSnapshots]=useState<Snapshot[]>([]);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [refresh,setRefresh]=useState(0),[additional,setAdditional]=useState(true);
 const [register,setRegister]=useState<RegisterRow[]|null>(null),[registerCoverage,setRegisterCoverage]=useState(false);
 const [fileName,setFileName]=useState(""),[importError,setImportError]=useState(""),[exporting,setExporting]=useState(false),[keysOpen,setKeysOpen]=useState(false);
 const requestId=useRef(0),fileRef=useRef<HTMLInputElement>(null),importId=useRef(0);
 const period=periodWindow(quarter);
 useEffect(()=>{
  let alive=true;const rid=++requestId.current;
  setSnapshots([]);setError("");setNotice("");setBusy(true);
  if(!period.days.length){setBusy(false);return ()=>{alive=false;};}
  const months=Array.from(new Set<number>(period.days.map((d:string)=>Number(d.slice(5,7)))));
  void(async()=>{
   const results:Snapshot[]=[];
   try{
    // One month per request to avoid exhausting the read-only finance service during year-to-date reports.
    for(const month of months){
     const {data,error}=await supabase.functions.invoke("finance-tax-preview",{body:{month}});
     if(!alive||rid!==requestId.current)return;
     if(error||!data||data.month!==month||!data.window||!Array.isArray(data.bank))throw Error("Не удалось получить данные за месяц "+month+". Проверьте подключение к ERP.");
     results.push(data as Snapshot);
     setSnapshots([...results]);
    }
   }catch(e){if(alive)setError(e instanceof Error?e.message:"Не удалось загрузить данные.");}
   finally{if(alive)setBusy(false);}
  })();
  return ()=>{alive=false;};
 // Re-evaluate on quarter / explicit refresh: date is server-validated as well.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[quarter,refresh]);
 function choose(q:Quarter){
  if(q===quarter)return;
  importId.current++;
  setQuarter(q);setRegister(null);setRegisterCoverage(false);setFileName("");setImportError("");if(fileRef.current)fileRef.current.value="";
 }
 const ozonDays=snapshots.flatMap(s=>s.ozon?.days||[]).sort((a,b)=>a.day.localeCompare(b.day));
 const bank=snapshots.flatMap(s=>s.bank);
 const expectedDays=period.days.length,seenDays=new Set(ozonDays.map(d=>d.day)),seenIds=new Set<string>();let duplicate=false;
 for(const s of snapshots)for(const id of s.ozon?.accrualIds||[]){if(seenIds.has(id))duplicate=true;seenIds.add(id);}
 const missingDays=period.days.filter((d:string)=>!seenDays.has(d));
 const partial=!!error||missingDays.length>0||duplicate||!period.closed||busy;
 const observed=ozonDays.length>0;
 const money=(field:keyof OzonDay)=>ozonDays.reduce((n,d)=>n+Number(d[field]||0),0);
 const direct=bank.filter(x=>x.kind==="direct_candidate");
 const issues=ozonDays.reduce((n,d)=>n+d.issues.length,0);
 const payments=bank.filter(r=>r.kind==="tax_payment_review");
 const draftRows=[...ozonDays.map(d=>({date:d.day,amount:d.provisionalRevenue})),...direct.map(r=>({date:r.date,amount:r.amount}))];
 const basisRows=register!==null?register:draftRows;
 const hasBasis=register!==null||observed||direct.length>0;
 const calcQuarter=period.to?Math.min(quarter,Math.ceil(Number(period.to.slice(5,7))/3)):quarter;
 const calc=hasBasis?taxCalc(basisRows,calcQuarter,additional):null,last=calc?.quarters.at(-1);
 const registerEmptyConflict=register!==null&&register.length===0&&(draftRows.some(r=>r.amount!==0)||money("bonusReview")!==0||money("otherReview")!==0);
 const confirmed=register!==null&&registerCoverage&&period.closed&&!registerEmptyConflict;
 const status=confirmed?"Реестр сверён пользователем; проект налогового расчёта":register!==null?"Реестр загружен, сверка ещё не подтверждена":"Предварительный расчёт по датам начислений Ozon";
 async function importRegister(file:File){
  const thisImport=++importId.current;
  setImportError("");setRegister(null);setRegisterCoverage(false);setFileName("");
  try{
   if(!/\.xlsx$/i.test(file.name)||file.size>8_000_000)throw Error("Выберите XLSX до 8 МБ по шаблону.");
   const X=await import("xlsx"),wb=X.read(await file.arrayBuffer(),{type:"array",cellDates:false});
   const sheet=wb.Sheets["Реестр"];if(!sheet)throw Error("Нужен лист «Реестр» по шаблону.");
   if(Object.keys(sheet).some(k=>!k.startsWith("!")&&sheet[k]?.f))throw Error("В реестре должны быть значения, а не формулы.");
   const grid=X.utils.sheet_to_json<unknown[]>(sheet,{header:1,raw:true,defval:""});
   if(grid.length>30001||grid[0]?.length!==headers.length||headers.some((h,i)=>grid[0]?.[i]!==h))throw Error("Заголовки не совпадают с шаблоном.");
   const input:RawRegister[]=grid.slice(1).filter(r=>r.some(v=>v!=="")).map((r,i)=>{
    if(r.length>headers.length&&r.slice(headers.length).some(v=>v!==""))throw Error("Лишний столбец, строка "+(i+2));
    let date=String(r[0]??"");
    if(typeof r[0]==="number"){const p=X.SSF.parse_date_code(r[0]);if(!p)throw Error("Неверная дата, строка "+(i+2));date=p.y+"-"+String(p.m).padStart(2,"0")+"-"+String(p.d).padStart(2,"0");}
    if(typeof r[6]!=="number"&&typeof r[6]!=="string")throw Error("Неверная сумма, строка "+(i+2));
    return {date,source:String(r[1]??""),doc:String(r[2]??""),line:String(r[3]??""),operation:String(r[4]??""),kind:String(r[5]??""),amount:r[6]};
   });
   const parsed=validateRegister(input,period) as RegisterRow[];
   if(thisImport!==importId.current)return;
   setRegister(parsed);setFileName(file.name);
  }catch(e){
   const messages:Record<string,string>={period_not_started:"Период ещё не начался.",bad_date:"Неверная дата.",date_outside_period:"В реестре дата за пределами выбранного периода или незавершённый день.",missing_evidence:"Укажите источник, документ, строку и содержание операции.",duplicate_evidence:"Один документ и строка повторяются.",bad_amount:"Некорректная сумма.",sign_inconsistent:"Доход должен быть положительным, возврат — отрицательным.",zero_receipt:"Нулевая сумма в строке.",payout_or_transfer:"Выплата площадки или перевод своих денег не может повторно учитываться как доход."};
   if(thisImport!==importId.current)return;
   const msg=e instanceof Error?e.message:"Ошибка файла";setImportError(messages[msg]||msg);
  }
 }
 async function download(kind:"template"|"report"|"kudir"){
  if(exporting)return;
  setExporting(true);setNotice("");
  try{
   const X=await import("xlsx"),wb=X.utils.book_new();
   const sheet=(name:string,rows:(string|number)[][],widths?:number[])=>{
    const ws=X.utils.aoa_to_sheet(rows);
    // Strings remain explicit text, never formula cells (including imported document references).
    for(const k of Object.keys(ws))if(!k.startsWith("!")&&typeof ws[k].v==="string"){ws[k].t="s";delete ws[k].f;}
    if(widths)ws["!cols"]=widths.map(wch=>({wch}));
    X.utils.book_append_sheet(wb,ws,name);
   };
   const instructions=[
    ["Стритстрим · УСН «Доходы» 6%, ИП без работников, 2027"],
    ["Ставка и взносы — план на 2027. Фактическая дата перехода и отсутствие сотрудников проверяются отдельно."],
    ["Автоматические начисления Ozon не являются кассовыми датами УСН. Доход — фактическая цена покупателя после скидок, до удержаний комиссии, плюс денежные компенсации, за вычетом возвратов."],
    ["Баллы, уменьшающие стоимость услуг, не являются доходом. Не включать выплаты площадки повторно."],
    ["Реестр: каждый документ и строка уникальны. Дата фактического получения денег/погашения обязательства, возврат — со знаком минус. Не вводить начисленные баллы; включать подтверждённые денежные премии."],
    ["Допустимые источники: Озон, Яндекс Маркет, Банк, Касса, Прочее. Вид: Доход или Возврат. Сумма — в рублях."],
    ["Сверить весь период с первичными документами и ЕНС; Excel не является электронной декларацией ФНС."]
   ];
   if(kind==="template"){
    sheet("Реестр",[headers],[14,20,28,18,60,14,18]);sheet("Инструкция",instructions,[115]);X.writeFile(wb,exportName+"-шаблон-реестра.xlsx");return;
   }
   if(kind==="kudir"){
    if(!confirmed||!register)throw Error("Для книги доходов нужен полный сверенный кассовый реестр закрытого периода.");
    let n=0;sheet("Раздел I — доходы",[["Проект КУДиР · УСН «Доходы» · "+qLabels[quarter-1]+" 2027"],["№","Дата и номер первичного документа","Содержание операции","Доходы, руб.","Расходы, руб."],...register.map(r=>[++n,toDate(r.date)+" · "+r.doc+" / "+r.line,r.source+" · "+r.operation,r.amount/100,""]),["Итого","","",register.reduce((s,r)=>s+r.amount,0)/100,""]],[10,40,70,18,18]);
    sheet("Инструкция",instructions,[115]);X.writeFile(wb,exportName+"-КУДиР-проект.xlsx");return;
   }
   sheet("Уведомления и расчёт",[
    ["Стритстрим · проект налогового отчёта",qLabels[quarter-1]+" 2027"],["Статус",status],["Не для подачи без проверки"],["Период",period.from+" — "+(period.to||"не начался")],["Завершён",period.closed?"да":"нет"],["Дни Ozon",seenDays.size+" / "+expectedDays],["Непроверенные начисления",issues],["Дубликаты между месяцами",duplicate?"есть":"нет"],["Фиксированные взносы, руб.",RULES_2027.fixed/100],["Платежи налога/взносов в ERP · к сверке с ЕНС",payments.length?payments.reduce((s,r)=>s+r.amount,0)/100:"нет записей"],["Дополнительный 1%, руб.",calc?calc.additional/100:"нет данных"],["1% используется в этом году",additional?"да":"нет"],
    ["Период","Доход с начала года","УСН начислено","Уменьшение на взносы","УСН после вычета","К доплате по расчёту","К уменьшению"],
    ...(calc?.quarters||[]).map((r:{quarter:number;base:number;grossRub:number;deductionRub:number;netRub:number;payRub:number;reduceRub:number})=>[qLabels[r.quarter-1],r.base/100,r.grossRub,r.deductionRub,r.netRub,r.payRub,r.reduceRub]),
    ["Форму КНД 1110355, ранее начисленные авансы и остаток ЕНС сверить перед уведомлением."],["Годовая декларация — данные для подготовки, не утверждённый бланк ФНС."]
   ],[42,27,20,25,22,22,22]);
   sheet("Ozon начисления",[["Дата начисления","Покупатели","Партнёры · проверить","Возвраты (включены)","Баллы старого формата","Бонус к проверке","Прочее к проверке","Предварительный доход","Чистые начисления (не доход)","Обновлено","Ошибки"],...ozonDays.map(d=>[d.day,d.buyer/100,d.partner/100,d.returns/100,d.legacyPoints/100,d.bonusReview/100,d.otherReview/100,d.provisionalRevenue/100,d.netAccrual/100,d.refreshedAt,d.issues.length])],[16,16,18,20,20,20,20,22,26,26,14]);
   sheet("Проверить Ozon",[["Дата начисления","ID начисления","Проверка"],...ozonDays.flatMap(d=>d.issues.map(x=>[d.day,x.id,issueLabel[x.code]||x.code])),...missingDays.map((d:string)=>[d,"","Нет снимка Ozon"])],[18,24,65]);
   sheet("Банк ERP — сверка",[["Дата","Счёт","Сумма, руб.","Назначение","Категория","Проверка","Документ","ID записи"],...bank.map(r=>[r.date,r.account,r.amount/100,r.description,r.category,bankLabel[r.kind]||r.kind,r.hasDocument?r.documentType+" "+r.documentId:"не указан",r.id])],[16,16,16,60,26,65,45,40]);
   if(register)sheet("Кассовый реестр",[headers,...register.map(r=>[r.date,r.source,r.doc,r.line,r.operation,r.kind,r.amount/100])],[14,20,28,18,60,14,18]);
   sheet("Календарь",[["Обязательство","Срок","Примечание"],...DEADLINES_2027.map(r=>[r.label,r.date,r.note])],[48,18,60]);
   sheet("Инструкция",instructions,[115]);
   X.writeFile(wb,exportName+"-"+quarter+"-квартал-черновик.xlsx");
  }catch(e){setNotice(e instanceof Error?e.message:"Не удалось выгрузить Excel.");}
  finally{setExporting(false);}
 }
 return <section className="tax-page" aria-label="Налоги УСН">
  <header className="tax-card"><h2>Налоги · УСН 6%</h2><p>Плановый режим с 2027 года для ИП без наёмных сотрудников. Текущий режим не меняется.</p><div className="tax-actions" aria-label="Налоговый период">{qLabels.map((label,i)=><button type="button" key={label} aria-pressed={quarter===i+1} onClick={()=>choose((i+1) as Quarter)}>{label}</button>)}<button type="button" onClick={()=>setRefresh(v=>v+1)} disabled={busy}>Обновить данные</button></div></header>
  <Suspense fallback={<div className="tax-card">Загрузка налогового фонда…</div>}><TaxFundPanel sourceStatus={!period.to?"2027 ещё не начался":error?"Снимки Озона недоступны; проверьте подключение":busy?"Снимки Озона обновляются":missingDays.length||duplicate||issues?"Начисления Озона требуют сверки":"Снимки начислений Озона получены; нужны кассовые даты"} registerStatus={registerCoverage&&register?"Кассовый реестр проверен в текущем окне; пока не сохранён в фонде":"Кассовый реестр не подтверждён"} /></Suspense>
  <Suspense fallback={<div className="tax-card">Загрузка сверки Озона…</div>}><OzonTaxEvidenceReview/></Suspense>
  <div className="tax-card" aria-live="polite"><strong>{period.to?status:"Период 2027 ещё не начался"}</strong><p>{period.to?toDate(period.from)+" — "+toDate(period.to):"Данные появятся после начала периода."}</p>{busy&&<p>Получаем данные ERP по месяцам…</p>}{error&&<p role="alert">{error}</p>}{period.to&&<p>Снимки Ozon: {seenDays.size} / {expectedDays} дней · начислений к проверке: {issues+(duplicate?1:0)}.</p>}{duplicate&&<p role="alert">Обнаружены повторяющиеся ID начислений между месяцами. Расчёт по начислениям требует исправления.</p>}{period.to&&partial&&<p>Период не закрыт или не все источники доступны. Нулевые и отсутствующие значения различаются.</p>}<div className="tax-grid"><article><small>Озон: начисления до комиссий (к сверке)</small><b>{observed?rub(money("provisionalRevenue")):"—"}</b></article><article><small>Озон: чистые начисления, не налоговая база</small><b>{observed?rub(money("netAccrual")):"—"}</b></article><article><small>Банк: прямые поступления в ERP</small><b>{direct.length?rub(direct.reduce((s,r)=>s+r.amount,0)):"—"}</b></article><article><small>Неденежные баллы старого формата</small><b>{observed?rub(money("legacyPoints")):"—"}</b></article><article><small>Бонусы / другие поступления к сверке</small><b>{observed?rub(money("bonusReview")+money("otherReview")):"—"}</b></article><article><small>Фиксированные взносы за год</small><b>{rub(RULES_2027.fixed)}</b></article><article><small>Налоговые платежи из ERP · к сверке с ЕНС</small><b>{payments.length?rub(payments.reduce((s,r)=>s+r.amount,0)):"—"}</b></article></div></div>
  <div className="tax-card"><h3>Расчёт налога</h3><p>Нарастающим итогом. Фиксированные взносы уменьшают УСН, а 1% с дохода свыше 300 000 ₽ можно учитывать в этом или следующем году. Не использовать дважды.</p><label className="tax-check"><input type="checkbox" checked={additional} onChange={e=>setAdditional(e.target.checked)}/> Уменьшать налог на 1% за 2027 год в этом же расчёте</label>
   {last&&!(duplicate&&!register)?<><div className="tax-grid"><article><small>{register?"Доход из кассового реестра":"Предварительный доход"}</small><b>{rub(last.base)}</b></article><article><small>Дополнительный 1%</small><b>{rub(last.additional)}</b></article><article><small>УСН после уменьшения взносами</small><b>{intRub(last.netRub)}</b></article></div><div className="tax-table"><table><thead><tr>{["Период","Доход с начала года","УСН 6%","Вычет","После вычета","К доплате","К уменьшению"].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{calc?.quarters.map((r:{quarter:number;base:number;grossRub:number;deductionRub:number;netRub:number;payRub:number;reduceRub:number})=><tr key={r.quarter}><td>{qLabels[r.quarter-1]}</td><td>{rub(r.base)}</td><td>{intRub(r.grossRub)}</td><td>{intRub(r.deductionRub)}</td><td>{intRub(r.netRub)}</td><td>{intRub(r.payRub)}</td><td>{intRub(r.reduceRub)}</td></tr>)}</tbody></table></div><p>Авансы в таблице — разница расчётных начислений, не подтверждённый долг. Суммы уже поданных уведомлений и платежей сверяются с ЕНС вручную. Платёж на ЕНС не означает, что взносы или конкретный налог уже зачтены.</p></>:<p>Нет подтверждённой базы для расчёта.</p>}
  </div>
  <div className="tax-card"><h3>Календарь платежей и отчётов</h3><div className="tax-calendar">{DEADLINES_2027.map(r=><div key={r.label}><time dateTime={r.date}>{toDate(r.date)}</time><div>{r.label}{r.note&&<small>{r.note}</small>}</div></div>)}</div><p>Даты с переносами на рабочие дни; календарь 2028 уточняется. При нулевом авансе уведомление не требуется.</p></div>
  <div className="tax-card"><h3>Сверка кассовых дат и Excel</h3><p>Система читает начисления Озона и записи банка из ERP автоматически. Даты получения выручки и взаимозачётов нужно сверить с первичкой; выплата маркетплейса не прибавляется к доходу повторно. Импорт проверенного реестра не меняет финансовый журнал ERP и хранится в текущем окне до обновления страницы.</p><div className="tax-actions"><button type="button" onClick={()=>void download("template")} disabled={exporting}>Шаблон реестра Excel</button><label className="tax-file">Загрузить сверенный XLSX<input ref={fileRef} type="file" accept=".xlsx" onChange={e=>{const f=e.target.files?.[0];if(f)void importRegister(f);}}/></label></div>
   {importError&&<p role="alert">{importError}</p>}{register&&<><p>{fileName} · строк: {register.length}</p>{registerEmptyConflict&&<p role="alert">Пустой реестр противоречит имеющимся начислениям или прямым поступлениям. Сверьте их перед подготовкой книги.</p>}<label className="tax-check"><input type="checkbox" checked={registerCoverage} onChange={e=>setRegisterCoverage(e.target.checked)}/> Все фактические доходы, возвраты, денежные премии и кассовые даты за выбранный период проверены по первичным документам.</label></>}
   <div className="tax-actions"><button type="button" onClick={()=>void download("report")} disabled={exporting||busy||!period.to||(duplicate&&!register)}>Сформировать {qLabels[quarter-1].toLowerCase()} · Excel</button><button type="button" onClick={()=>choose(4)} disabled={quarter===4}>Годовой отчёт</button><button type="button" onClick={()=>void download("kudir")} disabled={exporting||!confirmed}>Книга доходов · Excel</button></div>
   <p>Excel содержит расчёт, календарь, сверку банка и исходных начислений. Книга доходов доступна после загрузки и подтверждения сверенного реестра закрытого периода; это проект для проверки, не электронная декларация ФНС.</p>{notice&&<p role="status">{notice}</p>}
  </div>
  <details className="tax-card"><summary>Начисления Ozon и банковские операции к проверке</summary><p>Доходы не формируются по чистым выплатам. Неопределённые бонусы и реальные денежные премии проверяются отдельно.</p>{bank.length?<div className="tax-table"><table><thead><tr><th>Дата</th><th>Назначение</th><th>Сумма</th><th>Статус</th></tr></thead><tbody>{bank.slice(0,150).map(r=><tr key={r.id}><td>{toDate(r.date)}</td><td>{r.description}</td><td>{rub(r.amount)}</td><td>{bankLabel[r.kind]||r.kind}</td></tr>)}</tbody></table></div>:<p>Нет доступных записей за период.</p>}{bank.length>150&&<p>Все строки доступны в Excel.</p>}</details>
  <div className="tax-card"><h3>Подключение Озона</h3><p>Используется действующее подключение Seller API; новый ключ нужен только при смене или истечении срока старого.</p><button type="button" aria-expanded={keysOpen} onClick={()=>setKeysOpen(v=>!v)}>{keysOpen?"Скрыть настройки":"＋ Добавить / обновить ключ Озона"}</button>{keysOpen&&<OzonApiConnections/>}</div>
 </section>;
}
