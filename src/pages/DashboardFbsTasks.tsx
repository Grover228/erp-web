import { useEffect, useState } from "react";
import {useFbsMarkingTasks,taskLabel,type FbsMarkingTask} from "./useFbsMarkingTasks";
import OzonFbsMarkingPanel from "./OzonFbsMarkingPanel";
import {useTaskDisclosure} from "./useTaskDisclosure";
import {readFbsBackground,subscribeFbsBackground,invalidateFbsBackground} from "../integrations/fbsBackgroundRefresh";
import DashboardFbsPicking from "./DashboardFbsPicking";
import { openFbsLabelPreview,openYandexLabelPreview } from "./ozonFbsLabelPreview";
import {useYandexFbsFeed,type YandexOrder} from "./useYandexFbsFeed";
import {mergeFbsOrders,combineFbsCounts,marketReady} from "./unifiedFbsOrders.mjs";
import {fbsPackDescription} from "./fbsLabelLookup.mjs";
import {HAT_PILOT_ARTICLE,HAT_PILOT_SKU,pilotTaskLabel} from "./fbsHatPilot.mjs";
import {PilotHatModal,callPilotTaskList,type PilotReply} from "./FbsHatPilotTask";
import "./fbs-hat-pilot.css";

type Posting = { postingNumber: string; status: string; substatus: string; shipmentDate: string; products: { name: string; offerId: string; sku: string; quantity: number }[] };
type Mirror = { rows: { posting_number: string; status: string; substatus: string; shipment_at: string; products: { name?: string; offer_id?: string; sku?: string|number; quantity?: number }[] }[]; total: number; refreshedAt: string | null; fresh: boolean };
const format = (value: string) => Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Moscow" }) : "срок не указан";
const deadline = (posting: Posting) => Date.parse(posting.shipmentDate) || Infinity;
const legacyPilot=(row:Posting)=>["awaiting_packaging","awaiting_deliver"].includes(row.status)&&row.products.length===1&&row.products[0].offerId===HAT_PILOT_ARTICLE&&row.products[0].sku===HAT_PILOT_SKU&&row.products[0].quantity===1;

export default function DashboardFbsTasks({ openOrders, openYandex, refreshed }: { openOrders: () => void; openYandex?:()=>void; refreshed: string | null }) {
  const [state, setState] = useState<{ data: Mirror | null; loading: boolean; failed: boolean }>({ data: null, loading: true, failed: false });
  const [retry,setRetry]=useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [markingOpen,setMarkingOpen]=useState("");
  const [sessionProof,setSessionProof]=useState<Record<string,FbsMarkingTask>>({});
  const [pilotOpen,setPilotOpen]=useState(""),[pilotProof,setPilotProof]=useState<Record<string,PilotReply|null>>({}),[pilotLoaded,setPilotLoaded]=useState(false);
  const [printing, setPrinting] = useState(false);
  const ym=useYandexFbsFeed(!!openYandex);
  const [yandexPrinting,setYandexPrinting]=useState("");
  const [printNotice, setPrintNotice] = useState("");
  const [printError, setPrintError] = useState("");


  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      setState(previous => ({ ...previous, loading: true, failed: false }));
      try {
        const result = await readFbsBackground("ozon-order-sync", { action: "dashboard_fbs" });
        if (result.error || !Array.isArray(result.data?.rows) || !Number.isInteger(result.data?.total)) throw new Error("Не удалось обновить заказы ФБС.");
        if (!cancelled) {
          const data = result.data as Mirror;
          setState({ data, loading: false, failed: false });
          const eligibleNumbers = new Set(data.rows.filter(row => row.status === "awaiting_deliver").map(row => row.posting_number));
          setSelected(previous => previous.filter(number => eligibleNumbers.has(number)));
        }
      } catch {
        if (!cancelled) setState(previous => ({ ...previous, loading: false, failed: true }));
      }
    };
    void refresh();
    const unsubscribe=subscribeFbsBackground(()=>void refresh());
    return () => { cancelled = true; unsubscribe(); };
  }, [refreshed,retry]);

  const known=!!state.data?.fresh&&!state.loading&&!state.failed;
  const count=known?state.data!.total:null;
  const ymCount=ym.fresh?ym.report!.orders.length:null;
  const total=combineFbsCounts(count,ymCount,!!openYandex);
  const displayedCount=total.exact?String(total.count):total.count>0?"≥"+total.count:"—";
  const {open,toggle}=useTaskDisclosure((state.data?.total??0)>0||state.failed||!!state.data&&!state.data.fresh||!!ym.report?.orders.length||!!openYandex&&ym.state==="failed");
  const rows: Posting[] = (state.data?.rows || []).map(row => ({
    postingNumber: row.posting_number, status: row.status, substatus: row.substatus, shipmentDate: row.shipment_at,
    products: (row.products || []).map(p => ({ name: p.name ?? "", offerId: p.offer_id ?? "", sku:String(p.sku??""), quantity: Number(p.quantity || 0) })),
  }));
  const isHatPilot=(row:Posting)=>{const s=pilotProof[row.postingNumber];return s?s.stage!=="ordinary_marked":legacyPilot(row)};
  const pilotNumbers=rows.filter(r=>["awaiting_packaging","awaiting_deliver"].includes(r.status)).map(row=>row.postingNumber);
  const pilotKey=pilotNumbers.join("|");
  useEffect(()=>{setPilotLoaded(false);if(!known||!pilotKey)return;let ignore=false;const numbers=pilotKey.split("|");void callPilotTaskList(numbers).then(next=>{if(!ignore){setPilotProof(next);setPilotLoaded(true)}}).catch(()=>{if(!ignore)setPilotProof(old=>({...old,...Object.fromEntries(numbers.map(n=>[n,null]))}))});return()=>{ignore=true}},[known,pilotKey,state.data?.refreshedAt]);
  const {tasks,loading:markingLoading,refresh:refreshMarking}=useFbsMarkingTasks(rows.map(row=>row.postingNumber),known);
  const currentTasks={...tasks,...sessionProof};
  for(const [id,task] of Object.entries(tasks))if(task.state==="required"||task.state==="ordinary")currentTasks[id]=task;
  const scanCount=rows.filter(row=>isHatPilot(row)?pilotProof[row.postingNumber]?.stage==="scan":currentTasks[row.postingNumber]?.state==="required").length;
  const unchecked=rows.filter(row=>isHatPilot(row)?!pilotProof[row.postingNumber]:!["required","ready","ordinary"].includes(currentTasks[row.postingNumber]?.state??"unknown")).length;
  const exactScanCount=known&&state.data?.total===rows.length&&!markingLoading&&unchecked===0?scanCount:null;
  useEffect(()=>{if(!known||!pilotLoaded)return;const link=new URL(window.location.href);const n=link.searchParams.get("fbs_marking_posting");if(n&&rows.some(r=>r.postingNumber===n)){if(rows.some(r=>r.postingNumber===n&&isHatPilot(r)))setPilotOpen(n);else setMarkingOpen(n);link.searchParams.delete("fbs_marking_posting");window.history.replaceState(null,"",link.toString());}},[known,rows.map(r=>r.postingNumber).join("|"),pilotLoaded]);
  const fetched = state.data?.refreshedAt;
  const stale = !!state.data && !state.data.fresh;
  const eligible = rows.filter(row => row.status === "awaiting_deliver"&&sessionProof[row.postingNumber]?.state!=="ready"&&pilotProof[row.postingNumber]?.noLabelConfirmed!==true);
  const numbers = eligible.filter(row => selected.includes(row.postingNumber)).map(row => row.postingNumber);
  const allSelected = eligible.length > 0 && numbers.length === eligible.length;
  const canPrint = !!state.data?.fresh && !state.loading && !state.failed && !printing && state.data.total === rows.length;
  async function printLabels() {
    if (!canPrint || numbers.length === 0) return;
    setPrinting(true);
    setPrintError("");
    setPrintNotice("");
    try {
      setPrintNotice(await openFbsLabelPreview(numbers,true,true));
    } catch (cause) {
      setPrintError(cause instanceof Error ? cause.message : "Не удалось подготовить комплект.");
    } finally { setPrinting(false); }
  }

  async function printYandex(order:YandexOrder){
    if(!ym.fresh||!marketReady(order)||yandexPrinting||!window.confirm("Заказ упакован? Подготовить транспортный ярлык Яндекс Маркета?"))return;
    setYandexPrinting(order.orderId);setPrintError("");setPrintNotice("");
    try{setPrintNotice(await openYandexLabelPreview(order.orderId));}catch(cause){setPrintError(cause instanceof Error?cause.message:"Не удалось получить ярлык.");}finally{setYandexPrinting("")}
  }
  const combined=mergeFbsOrders(rows,openYandex?(ym.report?.orders??[]):[]);
  return <section className="production-fbs-tasks" aria-label="Заказы FBS" style={{padding:open?undefined:0}}>
    <button type="button" aria-expanded={open} onClick={toggle} style={{display:"flex",justifyContent:"space-between",gap:8,width:"100%",alignItems:"center",textAlign:"left",padding:"8px 12px",borderRadius:9,border:"1px solid #cbd5e1",background:"#fff",fontWeight:700}}><span>Заказы FBS: {displayedCount}{known&&count!==0?` · сканировать ${exactScanCount??(scanCount>0?scanCount+" подтвержд.":"—")}`:""}</span><span>{open?"−":"+"}</span></button>
    {open&&<>
    <header className="production-dashboard-panel-header">
      <h2>Заказы FBS</h2>
      <div><button type="button" className="production-fbs-open" onClick={()=>{invalidateFbsBackground();setRetry(n=>n+1);window.dispatchEvent(new Event("erp:fbs-manual-refresh"))}}>Обновить Ozon</button><button type="button" className="production-fbs-open" onClick={openOrders}>Ozon</button>{openYandex&&<button type="button" className="production-fbs-open" onClick={openYandex}>Яндекс Маркет</button>}</div>
    </header>
    {state.failed ? <p role="status">Не удалось обновить заказы. {state.data ? "Ниже последние полученные данные." : "Откройте список заказов для проверки."}</p> : state.loading ? <p role="status">Обновляю заказы…</p> : null}
    {state.data && <p className="production-fbs-meta">
      {fetched ? `Проверено: ${format(fetched)} МСК · ` : ""}
      {stale ? "Данные могут быть устаревшими. Проверьте заказы перед отгрузкой." : "По последней синхронизации Ozon"}
    </p>}
    <DashboardFbsPicking refreshed={refreshed} />
    {openYandex&&!ym.fresh&&<p role="status">Яндекс: {ym.state==="loading"?"обновляю заказы…":"новые данные не подтверждены."} <button type="button" onClick={ym.refresh}>Обновить</button></p>}
    {known&&unchecked>0&&<small>Маркировка ещё не подтверждена для {unchecked} отправлений. Проверьте их в списке.</small>}
    {!state.loading && !state.failed && state.data?.fresh && !rows.length && (!openYandex||ym.fresh&&ymCount===0) && <p>Нет заказов к сборке и передаче.</p>}
    {eligible.length > 0 && <div className="production-fbs-print">
      <button type="button" className="production-fbs-open" disabled={!canPrint}
        onClick={() => setSelected(allSelected ? [] : eligible.map(row => row.postingNumber))}>
        {allSelected ? "Снять выбор" : `Выбрать все Ozon · ${eligible.length}`}
      </button>
      <button type="button" className="production-fbs-open" disabled={!canPrint || numbers.length === 0} onClick={() => void printLabels()}>
        {printing ? "Готовлю комплект…" : `Печать Ozon 58×40${numbers.length ? ` · ${numbers.length}` : ""}`}
      </button>
      {!numbers.length && <small>Отметь отправления, для которых нужен транспортный ярлык Ozon.</small>}
    </div>}
    {printNotice && <p role="status">{printNotice}</p>}
    {printError && <p role="alert">{printError}</p>}
    {combined.length > 0 && <ul className="production-fbs-list">
      {combined.map(entry => {if(entry.channel==='yandex'){
       const order=entry.row as YandexOrder;
       return <li key={entry.key}><div className="production-fbs-task-product"><div><small style={{fontWeight:800,color:"#906000"}}>Яндекс Маркет</small><strong>Заказ {order.orderId}</strong>{order.lines.map(l=><div key={l.lineId}><strong>{l.offerId} × {l.quantity} шт.</strong>{l.offerName&&l.offerName!==l.offerId&&<small>{l.offerName}</small>}</div>)}</div></div><div><strong>{order.remoteSubstatus==="READY_TO_SHIP"?"Передать в доставку":order.remoteStatus==="PROCESSING"?"Собрать":order.remoteStatus==="PENDING"?"Проверить заказ":"Ожидает подтверждения"}</strong><small>{order.shipmentPlan?.until?"Срок: "+format(order.shipmentPlan.until)+" МСК":order.shipmentDate?"Срок: "+order.shipmentDate+(order.shipmentTime?" "+order.shipmentTime.slice(0,5)+" МСК":""):"Срок пока не подтверждён"}</small><small>{order.shipmentPlan?.address?(order.shipmentPlan.type==="WITHDRAW"?"Заберёт курьер: ":"Куда сдавать: ")+order.shipmentPlan.address:order.shipmentId?"Отгрузка Маркета № "+order.shipmentId+" · адрес в заказе":"Куда сдавать: проверить в Маркете"}</small>{marketReady(order)&&<button type="button" className="production-fbs-open" disabled={!ym.fresh||!!yandexPrinting} onClick={()=>void printYandex(order)}>{yandexPrinting===order.orderId?"Готовлю ярлык…":"Печать Яндекс 58×40"}</button>}</div></li>
      }
      const row=entry.row as Posting;
      return <li key={entry.key} className={isHatPilot(row)&&pilotProof[row.postingNumber]?.stage!=="bound"?"fbs-hat-pilot-order":undefined}>
        <div className="production-fbs-task-product">
          {row.status === "awaiting_deliver" && sessionProof[row.postingNumber]?.state!=="ready" && pilotProof[row.postingNumber]?.noLabelConfirmed!==true && <input type="checkbox" aria-label={`Выбрать для печати ${row.postingNumber}`}
            checked={selected.includes(row.postingNumber)} disabled={!canPrint}
            onChange={event => {
              const checked = event.target.checked;
              setSelected(previous => checked ? [...previous, row.postingNumber] : previous.filter(number => number !== row.postingNumber));
            }} />}
          <div>
            <small style={{fontWeight:800,color:"#235bde"}}>Ozon</small>
            <strong>{row.products.map(p => fbsPackDescription(p.offerId,p.name,p.quantity)).join(", ") || row.postingNumber}</strong><small>{row.postingNumber}</small>
          </div>
        </div>
        <div>
          <strong>{row.status === "awaiting_packaging" ? "Собрать" : row.substatus === "posting_transferring_to_delivery" ? "Передаётся в доставку" : "Передать в доставку"}</strong>
          <small>{Number.isFinite(deadline(row)) ? `Срок: ${format(row.shipmentDate)} МСК` : "Срок не указан"}</small><small>Место сдачи: проверить в заказе Ozon</small>
          {isHatPilot(row)?<button type="button" className={"fbs-hat-pilot-order__action"+(pilotProof[row.postingNumber]?.stage==="bound"?" fbs-hat-pilot-order__action--done":"")} disabled={!known} onClick={()=>setPilotOpen(row.postingNumber)}>{pilotTaskLabel(pilotProof[row.postingNumber])}</button>:known&&<small style={{fontWeight:750}}>{taskLabel(currentTasks[row.postingNumber])}</small>}
          {!isHatPilot(row)&&known&&pilotLoaded&&row.status==="awaiting_deliver"&&["required","check"].includes(currentTasks[row.postingNumber]?.state??"")&&<button type="button" className="production-fbs-open" onClick={()=>setMarkingOpen(row.postingNumber)}>{currentTasks[row.postingNumber]?.state==="required"?"Сканировать":"Проверить КИЗ"}</button>}
        </div>
      </li>})}
    </ul>}
    {pilotOpen&&rows.some(row=>row.postingNumber===pilotOpen&&isHatPilot(row))&&<PilotHatModal key={pilotOpen} postingNumber={pilotOpen} onClose={()=>setPilotOpen("")} onState={next=>{setPilotProof(old=>({...old,[pilotOpen]:next}));if(next?.noLabelConfirmed)setSelected(old=>old.filter(n=>n!==pilotOpen));}}/>}
    {markingOpen&&rows.some(row=>row.postingNumber===markingOpen&&!isHatPilot(row))&&<OzonFbsMarkingPanel key={markingOpen} postingNumber={markingOpen} confirmed={sessionProof[markingOpen]?.state==="ready"} onConfirmed={yes=>{if(!yes)setSessionProof(old=>{const next={...old};delete next[markingOpen];return next;});}} onTaskResult={next=>{setSessionProof(old=>({...old,[markingOpen]:next}));if(next.state==="ready")setSelected(old=>old.filter(id=>id!==markingOpen));refreshMarking();}} onClose={()=>{setMarkingOpen("");refreshMarking();}} />}
    {state.data && state.data.total > rows.length && <p className="production-fbs-meta">Показано {rows.length} из {state.data.total}.</p>}
    </>}
  </section>;
}
