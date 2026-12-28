import {useEffect,useMemo,useState} from "react";
import {supabase} from "../../supabase";
import {HEIGHTS,MAX_BUNDLE_BYTES,validateBundle,verifyBundleBytes,type Bundle,type Part,type Pattern} from "./constructorData.mjs";
import {PDF_PARTS,buildPatternPdf,patternBounds,deriveCollar} from "./patternPrint.mjs";
import ClothViewer from "./ClothViewer";
import JacketConstructor from "./JacketConstructor";
import {ShirtTechCardDraft,ShortsTechCardDraft} from "./TechCardDraftPanel";
import {prepareTrialPattern,gradeAudit,planMarker,markerSvg,MIN_GAP_CM,type Marker} from "./markerGeometry.mjs";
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
  const checked=prepareTrialPattern(pattern),trial=checked.pattern,audit=gradeAudit(pattern);
  const collar=deriveCollar(trial),parts={...trial,collar:collar.part};
  const bounds=PDF_PARTS.map(([key])=>patternBounds(parts[key]).view);
  const common={width:Math.max(...bounds.map(b=>b.maxX-b.minX)),height:Math.max(...bounds.map(b=>b.maxY-b.minY))};
  function download(){
    try{
      onError("");
      const pdf=buildPatternPdf(trial,height,checked.revision);
      const a=document.createElement("a"),url=URL.createObjectURL(new Blob([pdf.bytes],{type:"application/pdf"}));
      a.href=url;a.download=`streetstream-tshirt-${height}-${height==="122"?"v2-":""}draft-v3-A4-1to1.pdf`;document.body.appendChild(a);a.click();a.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),30_000);
    }catch{onError("Не удалось подготовить лекала для печати. Попробуйте обновить страницу.");}
  }
  return <>
    <div className="gc-stats"><div>Грудь изделия по чертежу<strong>{pattern.chest} см</strong></div><div>Длина изделия по чертежу<strong>{pattern.length} см</strong></div></div>
    <p className="gc-note">Лекала {height}: {draftVersion(height)}. Исходные векторы сверены с PDF 1:1. В печати V3 исправлены две микропетли припуска спинки у горловины; линия шва и габариты не менялись. Это черновик для пробного пошива.</p>
    {height==="122"&&<p className="gc-warn">В печати используется узкий рукав V2. Это не широкая версия V1, показанная в 3D-примерке и новой раскладке.</p>}
    <details className="gc-print-note"><summary>Проверка геометрии по чертежу</summary><div className="gc-stats"><div>Пройма / окат<strong>{cm(audit.armFront+audit.armBack)} / {cm(audit.capR+audit.capL)} см</strong></div><div>Разница проймы и оката<strong>{(audit.armMismatch*10).toFixed(2).replace(".",",")} мм</strong></div><div>Плечевые / боковые швы<strong>{(Math.max(audit.shoulderMismatch,audit.sideMismatch)*10).toFixed(2).replace(".",",")} мм</strong></div><div>Парные швы рукава<strong>{(audit.sleeveSideMismatch*10).toFixed(2).replace(".",",")} мм</strong></div></div><p>Оптическая/цифровая проверка не заменяет примерку. {height==="122"?"Узкий V2 не является продолжением единой прибавки ширины рукава: нужен отдельный пробный пошив.":""}</p></details>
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
function MarkerDrawing({marker}:{marker:Marker}){
  const [zoom,setZoom]=useState(false);
  const fill={front:"#b8d3e6",back:"#c7e5c6",sleeve:"#f1d29b"};
  return <div className="gc-layout-view">
    <button aria-pressed={zoom} onClick={()=>setZoom(v=>!v)}>{zoom?"Свернуть схему":"Увеличить схему"}</button>
    <div className={"gc-layout-scroll"+(zoom?" gc-layout-zoom":"")} aria-label="Проверенная схема полос по контурам" role="region" tabIndex={zoom?0:undefined}>
      <svg className="gc-layout gc-marker" viewBox={`-3 -7 ${marker.tableLength+6} ${marker.widthCm+13}`} role="img" aria-label="Раскладка четырёх полос, долевая вдоль стола">
        <rect x="0" y="0" width={marker.tableLength} height={marker.widthCm} fill="#f8fafc" stroke="#64748b" strokeWidth=".25" />
        {Array.from({length:marker.blocks},(_,i)=><g key={i}>
          {i>0&&<path d={`M${i*marker.strip} 0V${marker.widthCm}`} stroke="#789" strokeWidth=".24" strokeDasharray="1 1"/>}
          {marker.pieces.map((piece,j)=><polygon key={j} points={piece.points.map(([x,y])=>`${x+i*marker.strip},${y}`).join(" ")} fill={fill[piece.key]} stroke="#30465a" strokeWidth=".23"/>)}
          <text x={(i+.5)*marker.strip} y="-2" fontSize="3" textAnchor="middle" fill="currentColor">{i+1} · {marker.strip} см</text>
        </g>)}
        <path d={`M0 ${marker.widthCm+3}H20m-3 -1 3 1-3 1`} stroke="currentColor" strokeWidth=".35" fill="none" />
        <text x="22" y={marker.widthCm+4} fontSize="3" fill="currentColor">Долевая вдоль длины</text>
      </svg>
    </div>
    <div className="gc-marker-legend"><span>■ Перед</span><span>■ Спинка</span><span>■ Рукава ×2</span></div>
    {zoom&&<p className="gc-note">Сдвигайте схему внутри рамки. На экране масштаб относительный.</p>}
  </div>;
}
function MarkerPlanView({pattern,height}:{pattern:Pattern;height:string}){
  const [width,setWidth]=useState("100"),[error,setError]=useState("");
  const marker=useMemo(()=>{try{return planMarker(pattern,height,Number(width.replace(",",".")));}catch{return null;}},[pattern,height,width]);
  function download(){try{if(!marker||marker.status!=="verified-draft")return;const url=URL.createObjectURL(new Blob([markerSvg(marker)],{type:"image/svg+xml"})),a=document.createElement("a");a.href=url;a.download=`streetstream-marker-${height}-trial-v3-1to1.svg`;document.body.appendChild(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30_000);setError("");}catch{setError("Не удалось создать схему для плоттера.");}}
  return <>
    <p className="gc-note">Расчёт по точным черновым контурам {height}; исправлены микропетли спинки. Длина рабочего участка 230 см, полотно-рукав 1 м в плоском виде, два слоя. Рибана раскраивается отдельно.</p>
    <label className="gc-width-label">Фактически доступная ширина полотна, см<input type="number" inputMode="decimal" min="90" max="100" step=".1" value={width} onChange={e=>{setWidth(e.target.value);setError("");}}/></label>
    {!marker?<p className="gc-warn">Введите измеренную ширину от 90 до 100 см. Расчёт не выполнен.</p>:marker.status!=="verified-draft"?<p className="gc-warn">При этой ширине выбранная схема не обеспечивает зазор и отступ не менее {MIN_GAP_CM*10} мм. Расход и выпуск не подтверждены; не раскраивать по ней. Нужен отдельный перерасчёт или дополнительная полоса рукавов.</p>:<>
      <div className="gc-stats"><div>Расход на раскладку<strong>{marker.used} см</strong></div><div>Остаток длины<strong>{marker.remainder} см</strong></div><div>На футболку<strong>{cm(marker.perShirt)} см</strong></div><div>Изделий (2 слоя)<strong>{marker.count}</strong></div><div>Мин. зазор деталей<strong>{cm(marker.minimumGap*10)} мм</strong></div><div>Мин. отступ от края<strong>{cm(marker.edgeGap*10)} мм</strong></div></div>
      <p className="gc-note">Проверено по цифровой геометрии: контуры не пересекаются, поворот только 0°/180°, без поворота долевой на 90°. Допустимо для однотонной ткани без направленного рисунка/ворса. Физический раскрой ещё не подтверждён.</p>
      <MarkerDrawing key={width} marker={marker}/>
      <div className="gc-controls"><button onClick={download}>Скачать схему 1:1 для плоттера (SVG)</button></div>
      <p>SVG в сантиметрах с отдельным квадратом 100 × 100 мм за пределами ткани. Не А4; для печати только фактический размер 100% и проверка линейкой.</p>
      <details className="gc-print-note"><summary>Порядок пробного раскроя · {marker.count} футболок</summary><ol><li>Дайте ткани отлежаться, измерьте реальную рабочую ширину и длину без натяжения. Проверьте усадку на отрезе.</li><li>Разложите рукав двумя ровными слоями, долевая вдоль длины. Отметьте границы {marker.blocks} полос по {marker.strip} см и запас до 230 см.</li><li>В каждой полосе: 1 перед, 1 спинка, 2 рукава на каждом слое. Проверьте отступы и зазоры, затем выкраивайте по линии реза.</li><li>Проверьте выход: {marker.count} передов, {marker.count} спинок, {marker.count*2} рукавов. Рибана — отдельно {marker.count} полос. Промаркируйте пачку по ростовке и версии лекал.</li><li>Сшейте один образец, проверьте посадку и стирку; до этого не утверждать серийное производство.</li></ol></details>
    </>}
    {error&&<p role="alert" className="gc-warn">{error}</p>}
  </>;
}
function WideLayoutView({bundle}:{bundle:Bundle|null}){
  return <><div className="gc-stats"><div>Расход на раскладку<strong>238,8 см</strong></div><div>Лимит стола<strong>230 см</strong></div><div>Изделий<strong>8</strong></div><div>На изделие<strong>29,85 см</strong></div></div><p className="gc-warn">Архивный расчёт широкого рукава V1: превышение 8,8 см без технологического запаса. Четыре основные полосы по 52 см и отдельная полоса рукавов 30,8 см. Точные широкие контуры не восстановлены; цифровая проверка этой схемы невозможна.</p>{bundle&&<LayoutImage alt="Архивная схема раскладки 122 V1" src={bundle.layouts.wide122}/>}</>;
}
function LayoutView({bundle,height}:{bundle:Bundle|null;height:string}){
 const [wide,setWide]=useState(false);
 return <>{height==="122"&&<div className="gc-controls gc-layout-version"><button aria-pressed={!wide} onClick={()=>setWide(false)}>Узкий V2 + правка</button><button aria-pressed={wide} onClick={()=>setWide(true)}>Широкий V1 · архив</button></div>}
 {height==="122"&&wide?<WideLayoutView bundle={bundle}/>:bundle?<MarkerPlanView pattern={bundle.patterns[height]} height={height}/>:<p>Для проверки раскладки нужен закрытый набор лекал.</p>}
 </>;
}
function ShortsView({height,tab}:{height:string;tab:string}){
  return <>
    <p className="gc-warn">Шорты {height}: черновик. Точные исходные контуры не восстановлены; не использовать размеры другой ростовки или взрослой модели.</p>
    {tab==="patterns"?<div className="gc-short-info"><h3>Данные, необходимые для лекал</h3><ul><li>На фигуре каждой ростовки: обхват талии в месте резинки, максимальный обхват бёдер, окружность бедра одной ноги.</li><li>Высота сидения (сидя от талии до плоскости), длина по боку от талии, желаемый шаговый шов.</li><li>На готовом образце: пояс в покое и растянутый, бёдра, высота передней/задней посадки по шву, шаговая/боковая длины, ширина низа одной штанины.</li></ul><p>Нужны также прибавки на свободу, вид пояса/резинки, наличие карманов, припуски и свойства ткани. Один рост не определяет полноту; не переносить пропорции взрослой модели. После восстановления исходного чертежа можно проверить швы и сделать печать 1:1.</p></div>:tab==="fit"?<p className="gc-note">Физическая симуляция шорт не подтверждена. Нужны исходные детали, соединения, манекен и свойства ткани.</p>:<p className="gc-note">Подтверждённой раскладки шорт нет. Число деталей и расход ткани не подставляются по аналогии с футболкой.</p>}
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
  const shirt=garment==="tshirt",jacket=garment==="jacket",p=bundle?.patterns[height],v1=shirt&&height==="122";
  return <section className="gc" aria-label="Конструктор одежды">
    <header><h2>Конструктор одежды</h2><span className="gc-pill">Опытная разработка</span></header>
    <p>{jacket?"Куртка · параметрический взрослый черновик, реальные контуры, раскладка и оценка затрат.":"Детский комплект · лекала, физическая примерка и раскладка."} Не утверждение на серийный пошив.</p>
    <div className="gc-controls"><label>Изделие<select value={garment} onChange={e=>{setGarment(e.target.value);if(e.target.value!=="jacket"&&tab==="cost")setTab("patterns");setError("");}}><option value="tshirt">Футболка</option><option value="shorts">Шорты</option><option value="jacket">Демисезонная куртка</option></select></label>{!jacket&&<label>Рост, см<select value={height} onChange={e=>{setHeight(e.target.value);setError("");}}>{HEIGHTS.map(h=><option key={h}>{h}</option>)}</select></label>}</div>
    <div className="gc-tabs" aria-label="Раздел конструктора">{[["patterns","Лекала"],["fit","3D-примерка"],["layout","Раскладка стола"],...(jacket?[["cost","Расход и себестоимость"]]:[]),...[ ["tech","Техкарта"] ]].map(([k,t])=><button key={k} aria-pressed={tab===k} onClick={()=>{setTab(k);setError("");}}>{t}</button>)}</div>
    {!jacket&&(bundle?<div className="gc-source">Набор данных: {source} · V1 <button onClick={()=>{setBundle(null);setSource("");setRetry(x=>x+1);}}>Закрыть файл</button></div>:<p role="status" className="gc-note">{status}</p>)}
    {!jacket&&!bundle&&<div className="gc-controls"><label className="gc-file">Открыть файл конструктора (.json)<input type="file" accept=".json,application/json" onChange={e=>{void open(e.target.files?.[0]);e.currentTarget.value="";}}/></label><button onClick={()=>setRetry(x=>x+1)}>Повторить</button></div>}
    {error&&<p role="alert" className="gc-warn">{error}</p>}
    {jacket?<JacketConstructor tab={tab}/>:!shirt?(tab==="tech"?<ShortsTechCardDraft key={height} height={height}/>:<ShortsView height={height} tab={tab}/>):
    tab==="tech"?<ShirtTechCardDraft key={height} height={height} pattern={p}/>:tab==="patterns"?(p?<PatternView key={height} pattern={p} height={height} onError={setError}/>:<p>Контуры появятся после открытия проверенного пакета.</p>):
    tab==="fit"?<>{v1?<><div className="gc-stats"><div>FashionCraft <strong>V1</strong></div><div>Швы <strong>10 из 10</strong></div><div>Рост <strong>122 см</strong></div><div>Кулирка <strong>150 г/м²</strong></div></div><p>Ранее рассчитанная физическая модель с широким рукавом. Растяжение: вдоль 1%, поперёк 10%. Расчёт стабилизировался; локальное натяжение горловины и складки у проймы требуют проверки пробным пошивом.</p><p className="gc-note">3D-модель V1 не равна черновым лекалам узкого рукава V2. Печатный контур широкого рукава ещё не восстановлен.</p>{bundle?<ClothViewer meshes={bundle.model.meshes}/>:<p>3D-файл ещё не открыт.</p>}</>:<p className="gc-note">Рост {height}: физическая симуляция ещё не подтверждена; модель 122 не подставляется вместо неё.</p>}<p className="gc-note">Запуск нового физического расчёта из ERP пока не подключён.</p></>:
    <LayoutView key={height} bundle={bundle} height={height}/>}
  </section>;
}
