import {useEffect,useState} from "react";
import {supabase} from "../../supabase";
import {HEIGHTS,MAX_BUNDLE_BYTES,validateBundle,verifyBundleBytes,type Bundle,type Part} from "./constructorData.mjs";
import ClothViewer from "./ClothViewer";
import "./constructor.css";
const labels=[["front","Перед"],["back","Спинка"],["sleeve","Рукав"]] as const;
function PatternPart({part,title}:{part:Part;title:string}){
  const points=part.cut,all=[...points,...part.seam],xs=all.map(x=>x[0]),ys=all.map(x=>x[1]);
  const x=Math.min(...xs)-2,y=Math.min(...ys)-2,w=Math.max(...xs)-x+2,h=Math.max(...ys)-y+2;
  const path=(p:number[][])=>p.map((v,i)=>(i?"L":"M")+v[0]+","+v[1]).join(" ")+"Z";
  return <figure><svg viewBox={`${x} ${y} ${w} ${h}`} role="img" aria-label={title+" — черновой контур"}><path d={path(part.cut)} fill="#b8d3e6" stroke="#1e5175" strokeWidth=".25"/><path d={path(part.seam)} fill="none" stroke="#293d50" strokeWidth=".18" strokeDasharray=".4 .4"/></svg><figcaption>{title}</figcaption></figure>;
}
export default function GarmentConstructor(){
  const [height,setHeight]=useState("122"),[garment,setGarment]=useState("tshirt"),[tab,setTab]=useState("patterns");
  const [bundle,setBundle]=useState<Bundle|null>(null),[source,setSource]=useState(""),[status,setStatus]=useState("Проверяем доступ к закрытым файлам…"),[error,setError]=useState("");
  const [retry,setRetry]=useState(0),[bootstrapAvailable,setBootstrapAvailable]=useState(false),[installing,setInstalling]=useState(false);
  useEffect(()=>{let alive=true;setBootstrapAvailable(false);setStatus("Проверяем доступ к закрытым файлам…");
    supabase.functions.invoke("garment-constructor-readonly",{body:{action:"read_v1"}}).then(({data,error})=>{if(!alive)return;if(error){setStatus("Закрытое хранилище пока недоступно. Можно открыть восстановленный файл на этом устройстве.");return;}if(data?.bootstrapAvailable===true&&data?.version==="122-v1"){setBootstrapAvailable(true);setStatus("Проверенный набор V1 готов к однократному закрытому подключению.");return;}try{setBundle(old=>old||validateBundle(data));setSource(old=>old||"Закрытое хранилище ERP");setStatus("");}catch{setStatus("Файл ERP не прошёл проверку. Данные не показаны.");}}).catch(()=>{if(alive)setStatus("Закрытое хранилище недоступно.");});return()=>{alive=false;};
  },[retry]);
  async function installPrivateBundle(){
    if(!bootstrapAvailable||installing)return;
    if(!window.confirm("Создать одно закрытое хранилище ERP и загрузить только проверенный набор лекал V1? Существующие данные не меняются."))return;
    setInstalling(true);setError("");
    try{const {data,error}=await supabase.functions.invoke("garment-constructor-readonly",{body:{action:"install_v1",confirmation:"CONFIRM-PRIVATE-BUCKET-V1"}});
      if(error||data?.installed!==true||data?.sha256!=="a887a60ea6f50fac7f050de0a45151d1fadf58061db1414b808f2ec74f2f9be7")throw Error("Установка пока не подтверждена. Обновите статус перед повтором.");
      setBootstrapAvailable(false);setStatus("Закрытый набор сохранён и проверен.");setRetry(x=>x+1);
    }catch(e){setError(e instanceof Error?e.message:"Не удалось подтвердить установку.");setBootstrapAvailable(false);setRetry(x=>x+1);}finally{setInstalling(false);}
  }
  async function open(file:File|undefined){if(!file)return;setError("");try{if(file.size>MAX_BUNDLE_BYTES)throw Error("Файл слишком большой.");setBundle(await verifyBundleBytes(await file.arrayBuffer()));setSource("Локальный файл · только эта вкладка");setStatus("");}catch(e){setError(e instanceof Error?e.message:"Не удалось открыть файл.");}}
  const shirt=garment==="tshirt",p=bundle?.patterns[height],v1=shirt&&height==="122";
  return <section className="gc" aria-label="Конструктор одежды">
    <header><h2>Конструктор одежды</h2><span className="gc-pill">Опытная разработка</span></header>
    <p>Детский комплект · просмотр лекал, физической примерки и раскладки. Не утверждение на серийный пошив.</p>
    <div className="gc-controls"><label>Изделие<select value={garment} onChange={e=>setGarment(e.target.value)}><option value="tshirt">Футболка</option><option value="shorts">Шорты</option></select></label><label>Рост, см<select value={height} onChange={e=>setHeight(e.target.value)}>{HEIGHTS.map(h=><option key={h}>{h}</option>)}</select></label></div>
    <div className="gc-tabs" aria-label="Раздел конструктора">{[["patterns","Лекала"],["fit","3D-примерка"],["layout","Раскладка стола"]].map(([k,t])=><button key={k} aria-pressed={tab===k} onClick={()=>setTab(k)}>{t}</button>)}</div>
    {bundle?<div className="gc-source">Набор данных: {source} · V1 <button onClick={()=>{setBundle(null);setSource("");setRetry(x=>x+1);}}>Закрыть файл</button></div>:<p role="status" className="gc-note">{status}</p>}
    {bootstrapAvailable&&<div className="gc-controls"><button disabled={installing} onClick={()=>void installPrivateBundle()}>{installing?"Подключение…":"Подключить закрытый набор V1"}</button></div>}
    {!bundle&&<div className="gc-controls"><label className="gc-file">Открыть файл конструктора (.json)<input type="file" accept=".json,application/json" onChange={e=>{void open(e.target.files?.[0]);e.currentTarget.value="";}}/></label><button onClick={()=>setRetry(x=>x+1)}>Повторить</button></div>}
    {error&&<p role="alert" className="gc-warn">{error}</p>}
    {!shirt?<p className="gc-note">Шорты: черновик. Контуры и подтверждённая раскладка в восстановленном наборе отсутствуют. Физическая примерка не выполнена.</p>:
    tab==="patterns"?<>{p?<><div className="gc-stats"><div>Грудь <strong>{p.chest} см</strong></div><div>Длина <strong>{p.length} см</strong></div></div><p>Восстановленные черновые контуры {height}. Сплошная линия — рез, пунктир — шов. Не для печати 1:1. {v1?"Исходные контуры до широкого рукава V1; не считать идентичными 3D-результату.":""}</p><div className="gc-parts">{labels.map(([key,title])=><PatternPart key={key} part={p[key]} title={title}/>)}</div></>:<p>Контуры появятся после открытия проверенного пакета.</p>}</>:
    tab==="fit"?<>{v1?<><div className="gc-stats"><div>FashionCraft <strong>V1</strong></div><div>Швы <strong>10 из 10</strong></div><div>Рост <strong>122 см</strong></div><div>Кулирка <strong>150 г/м²</strong></div></div><p>Ранее рассчитанная физическая модель с широким рукавом. Растяжение: вдоль 1%, поперёк 10%. Расчёт стабилизировался; локальное натяжение горловины и складки у проймы требуют проверки пробным пошивом.</p>{bundle?<ClothViewer meshes={bundle.model.meshes}/>:<p>3D-файл ещё не открыт.</p>}</>:<p className="gc-note">Рост {height}: физическая симуляция ещё не подтверждена; модель 122 не подставляется вместо неё.</p>}<p className="gc-note">Запуск нового физического расчёта из ERP пока не подключён.</p></>:
    <>{v1?<><div className="gc-stats"><div>Расход на раскладку <strong>238,8 см</strong></div><div>Лимит стола <strong>230 см</strong></div><div>Изделий <strong>8</strong></div><div>На изделие <strong>29,85 см</strong></div></div><p className="gc-warn">Превышение 8,8 см без технологического запаса. Четыре основные полосы по 52 см, рукава — отдельно 30,8 см. Черновая схема, не утверждена пробным раскроем.</p>{bundle&&<img className="gc-layout" alt="Фактическая схема раскладки 122 V1" src={bundle.layouts.wide122}/>}</>:<><div className="gc-stats"><div>Расход (черновик)<strong>{height==="110"?"208":"216"} см</strong></div><div>На футболку<strong>{height==="110"?"26":"27"} см</strong></div><div>Лимит стола<strong>230 см</strong></div><div>Изделий<strong>8</strong></div></div><p>Предыдущая черновая схема ростовок 110/116; не переносить расход на новую версию рукава V1 без перерасчёта.</p>{bundle&&<img className="gc-layout" alt="Черновые полосы футболок по ростовкам" src={bundle.layouts.drafts}/>}</>}</>}
  </section>;
}
