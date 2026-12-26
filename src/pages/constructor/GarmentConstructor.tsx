import {useEffect,useState} from "react";
import {supabase} from "../../supabase";
import {HEIGHTS,MAX_BUNDLE_BYTES,validateBundle,verifyBundleBytes,type Bundle,type Part,type Pattern} from "./constructorData.mjs";
import {PDF_PARTS,buildPatternPdf,patternBounds,deriveCollar} from "./patternPrint.mjs";
import ClothViewer from "./ClothViewer";
import "./constructor.css";

const cm=(v:number)=>v.toLocaleString("ru-RU",{minimumFractionDigits:1,maximumFractionDigits:1});
const draftVersion=(height:string)=>height==="122"?"узкий рукав V2":"исходные лекала";
type CommonView={width:number;height:number};
function PatternPart({part,title,qty,common,showSeam}:{part:Part;title:string;qty:string;common:CommonView;showSeam:boolean}){
  const b=patternBounds(part),margin=2,rulerY=common.height+5;
  const path=(p:number[][])=>p.map((v,i)=>(i?"L":"M")+(v[0]-b.view.minX+margin)+","+(v[1]-b.view.minY+margin)).join(" ")+"Z";
  return <figure className="gc-pattern-part">
    <svg viewBox={`0 0 ${common.width+4} ${common.height+8}`} role="img" aria-label={title+" — черновой контур, общий масштаб"}>
      <path d={path(part.cut)} fill="#b8d3e6" stroke="#1e5175" strokeWidth=".25"/>
      {showSeam&&<path d={path(part.seam)} fill="none" stroke="#293d50" strokeWidth=".18" strokeDasharray=".4 .4"/>}
      <path d={`M2 ${rulerY} h10 M2 ${rulerY-0.7} v1.4 M12 ${rulerY-0.7} v1.4`} stroke="currentColor" strokeWidth=".2" fill="none"/>
      <text x="2" y={rulerY+2} fontSize="1.8" fill="currentColor">10 см</text>
    </svg>
    <figcaption><strong>{title} · {qty} шт.</strong><span>{cm(b.width)} × {cm(b.height)} см</span></figcaption>
  </figure>;
}
function PatternView({pattern,height,onError}:{pattern:Pattern;height:string;onError:(s:string)=>void}){
  const [showSeam,setShowSeam]=useState(true);
  const collar=deriveCollar(pattern),parts={...pattern,collar:collar.part};
  const bounds=PDF_PARTS.map(([key])=>patternBounds(parts[key]).view);
  const common={width:Math.max(...bounds.map(b=>b.maxX-b.minX)),height:Math.max(...bounds.map(b=>b.maxY-b.minY))};
  function download(){
    try{
      onError("");
      const pdf=buildPatternPdf(pattern,height);
      const a=document.createElement("a"),url=URL.createObjectURL(new Blob([pdf.bytes],{type:"application/pdf"}));
      a.href=url;a.download=`streetstream-tshirt-${height}-${height==="122"?"v2-":""}draft-A4-1to1.pdf`;document.body.appendChild(a);a.click();a.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),30_000);
    }catch{onError("Не удалось подготовить лекала для печати. Попробуйте обновить страницу.");}
  }
  return <>
    <div className="gc-stats"><div>Грудь изделия по чертежу<strong>{pattern.chest} см</strong></div><div>Длина изделия по чертежу<strong>{pattern.length} см</strong></div></div>
    <p className="gc-note">Лекала {height}: {draftVersion(height)}. Контуры совпадают с исходными векторными PDF 1:1. Это расчётный черновик для пробного пошива, не утверждённые серийные лекала.</p>
    {height==="122"&&<p className="gc-warn">В печати используется узкий рукав V2. Это не широкая версия V1, показанная в 3D-примерке и новой раскладке.</p>}
    <div className="gc-controls gc-pattern-controls"><label className="gc-checkbox"><input type="checkbox" checked={showSeam} onChange={e=>setShowSeam(e.target.checked)}/> Показывать линию шва</label><button className="gc-primary" onClick={download}>Скачать лекала А4 · 1:1</button></div>
    <div className="gc-parts">{PDF_PARTS.map(([key,,title,qty])=><PatternPart key={key} part={parts[key]} title={title} qty={qty} common={common} showSeam={showSeam}/>)}</div>
    <p>Габариты деталей по линии реза, ширина × высота. Общий масштаб на экране относительный; сплошная линия — рез, пунктир — шов. Не обводить прямо с экрана.</p>
    <details className="gc-print-note"><summary>Как печатать и собирать лекала 1:1</summary><ol><li>Распечатайте первую страницу А4 в масштабе 100% («Фактический размер»), отключите подгонку.</li><li>Проверьте линейкой квадрат 100 × 100 мм по обеим сторонам. При расхождении не раскраивайте.</li><li>Обрежьте поля по рамке, совместите координаты R (ряд) / C (столбец) и серые метки. Нахлёст 10 мм.</li><li>Перед — 1, спинка — 1, рукава — 2 зеркально, рибана — 1. Полоса рибаны восстановлена по исходной методике чертежа (85% горловины + 1,4 см, ширина кроя 5,4 см). Проверьте её растяжимость на пробном пошиве.</li></ol><p>Проверьте посадку, усадку и реальные припуски на пробном изделии.</p></details>
  </>;
}
function LayoutImage({src,alt}:{src:string;alt:string}){
  const [zoom,setZoom]=useState(false);
  return <div className="gc-layout-view"><button aria-pressed={zoom} onClick={()=>setZoom(v=>!v)}>{zoom?"Свернуть схему":"Увеличить схему"}</button><div className={"gc-layout-scroll"+(zoom?" gc-layout-zoom":"")} tabIndex={zoom?0:undefined} aria-label={alt} role="region"><img className="gc-layout" alt={alt} src={src}/></div>{zoom&&<p className="gc-note">Сдвигайте схему горизонтально, чтобы рассмотреть детали.</p>}</div>;
}
function ShortsView({height,tab}:{height:string;tab:string}){
  return <>
    <p className="gc-warn">Шорты {height}: черновик. Точные исходные контуры не восстановлены; не использовать размеры другой ростовки или взрослой модели.</p>
    {tab==="patterns"?<div className="gc-short-info"><h3>Данные, необходимые для лекал</h3><ul><li>Обхваты талии и бёдер (фигура и изделие).</li><li>Длина по боку, высота посадки, шаговый шов и ширина низа.</li><li>Форма переднего и заднего срезов, пояс, припуски, резинка и направление долевой.</li></ul><p>После восстановления исходного чертежа можно проверить швы и сделать печать 1:1.</p></div>:tab==="fit"?<p className="gc-note">Физическая симуляция шорт не подтверждена. Нужны исходные детали, соединения, манекен и свойства ткани.</p>:<p className="gc-note">Подтверждённой раскладки шорт нет. Число деталей и расход ткани не подставляются по аналогии с футболкой.</p>}
  </>;
}
export default function GarmentConstructor(){
  const [height,setHeight]=useState("122"),[garment,setGarment]=useState("tshirt"),[tab,setTab]=useState("patterns");
  const [bundle,setBundle]=useState<Bundle|null>(null),[source,setSource]=useState(""),[status,setStatus]=useState("Проверяем доступ к закрытым файлам…"),[error,setError]=useState("");
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    let alive=true;setStatus("Проверяем доступ к закрытым файлам…");
    supabase.functions.invoke("garment-constructor-readonly",{body:{action:"read_v1"}}).then(({data,error})=>{
      if(!alive)return;
      if(error){setStatus("Закрытое хранилище пока недоступно. Можно открыть восстановленный файл на этом устройстве.");return;}
      try{const verified=validateBundle(data);setBundle(old=>old||verified);setSource(old=>old||"Закрытое хранилище ERP");setStatus("");}
      catch{setStatus("Файл ERP не прошёл проверку. Данные не показаны.");}
    }).catch(()=>{if(alive)setStatus("Закрытое хранилище недоступно.");});
    return()=>{alive=false;};
  },[retry]);
  async function open(file:File|undefined){if(!file)return;setError("");try{if(file.size>MAX_BUNDLE_BYTES)throw Error("Файл слишком большой.");setBundle(await verifyBundleBytes(await file.arrayBuffer()));setSource("Локальный файл · только эта вкладка");setStatus("");}catch(e){setError(e instanceof Error?e.message:"Не удалось открыть файл.");}}
  const shirt=garment==="tshirt",p=bundle?.patterns[height],v1=shirt&&height==="122";
  return <section className="gc" aria-label="Конструктор одежды">
    <header><h2>Конструктор одежды</h2><span className="gc-pill">Опытная разработка</span></header>
    <p>Детский комплект · лекала, физическая примерка и раскладка. Не утверждение на серийный пошив.</p>
    <div className="gc-controls"><label>Изделие<select value={garment} onChange={e=>{setGarment(e.target.value);setError("");}}><option value="tshirt">Футболка</option><option value="shorts">Шорты</option></select></label><label>Рост, см<select value={height} onChange={e=>{setHeight(e.target.value);setError("");}}>{HEIGHTS.map(h=><option key={h}>{h}</option>)}</select></label></div>
    <div className="gc-tabs" aria-label="Раздел конструктора">{[["patterns","Лекала"],["fit","3D-примерка"],["layout","Раскладка стола"]].map(([k,t])=><button key={k} aria-pressed={tab===k} onClick={()=>{setTab(k);setError("");}}>{t}</button>)}</div>
    {bundle?<div className="gc-source">Набор данных: {source} · V1 <button onClick={()=>{setBundle(null);setSource("");setRetry(x=>x+1);}}>Закрыть файл</button></div>:<p role="status" className="gc-note">{status}</p>}
    {!bundle&&<div className="gc-controls"><label className="gc-file">Открыть файл конструктора (.json)<input type="file" accept=".json,application/json" onChange={e=>{void open(e.target.files?.[0]);e.currentTarget.value="";}}/></label><button onClick={()=>setRetry(x=>x+1)}>Повторить</button></div>}
    {error&&<p role="alert" className="gc-warn">{error}</p>}
    {!shirt?<ShortsView height={height} tab={tab}/>:
    tab==="patterns"?(p?<PatternView key={height} pattern={p} height={height} onError={setError}/>:<p>Контуры появятся после открытия проверенного пакета.</p>):
    tab==="fit"?<>{v1?<><div className="gc-stats"><div>FashionCraft <strong>V1</strong></div><div>Швы <strong>10 из 10</strong></div><div>Рост <strong>122 см</strong></div><div>Кулирка <strong>150 г/м²</strong></div></div><p>Ранее рассчитанная физическая модель с широким рукавом. Растяжение: вдоль 1%, поперёк 10%. Расчёт стабилизировался; локальное натяжение горловины и складки у проймы требуют проверки пробным пошивом.</p><p className="gc-note">3D-модель V1 не равна черновым лекалам узкого рукава V2. Печатный контур широкого рукава ещё не восстановлен.</p>{bundle?<ClothViewer meshes={bundle.model.meshes}/>:<p>3D-файл ещё не открыт.</p>}</>:<p className="gc-note">Рост {height}: физическая симуляция ещё не подтверждена; модель 122 не подставляется вместо неё.</p>}<p className="gc-note">Запуск нового физического расчёта из ERP пока не подключён.</p></>:
    <>{v1?<><div className="gc-stats"><div>Расход на раскладку <strong>238,8 см</strong></div><div>Лимит стола <strong>230 см</strong></div><div>Изделий <strong>8</strong></div><div>На изделие <strong>29,85 см</strong></div></div><p className="gc-warn">Широкий рукав V1: превышение 8,8 см без технологического запаса. Четыре основные полосы по 52 см, рукава — отдельно 30,8 см. Черновая схема, не утверждена пробным раскроем.</p>{bundle&&<LayoutImage key={height} alt="Фактическая схема раскладки 122 V1" src={bundle.layouts.wide122}/>}</>:<><div className="gc-stats"><div>Расход (черновик)<strong>{height==="110"?"208":"216"} см</strong></div><div>На футболку<strong>{height==="110"?"26":"27"} см</strong></div><div>Лимит стола<strong>230 см</strong></div><div>Изделий<strong>8</strong></div></div><p>Предыдущая черновая схема ростовок 110/116; не переносить расход на новую версию рукава V1 без перерасчёта.</p>{bundle&&<LayoutImage key={height} alt="Черновые полосы футболок по ростовкам" src={bundle.layouts.drafts}/>}</>}</>}
  </section>;
}
