import { useEffect, useState } from "react";
import {useFbsMarkingTasks,taskLabel,type FbsMarkingTask} from "./useFbsMarkingTasks";
import OzonFbsMarkingPanel from "./OzonFbsMarkingPanel";
import {useTaskDisclosure} from "./useTaskDisclosure";
import { supabase } from "../supabase";
import DashboardFbsPicking from "./DashboardFbsPicking";
import { openFbsLabelPreview, readFbsArticlePreference, saveFbsArticlePreference } from "./ozonFbsLabelPreview";
import {useFbsLabelLookup} from "./useFbsLabelLookup";
import {fbsPackDescription} from "./fbsLabelLookup.mjs";

type Posting = { postingNumber: string; status: string; substatus: string; shipmentDate: string; products: { name: string; offerId: string; quantity: number }[] };
type Mirror = { rows: { posting_number: string; status: string; substatus: string; shipment_at: string; products: { name?: string; offer_id?: string; quantity?: number }[] }[]; total: number; refreshedAt: string | null; fresh: boolean };
const format = (value: string) => Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Moscow" }) : "срок не указан";
const deadline = (posting: Posting) => Date.parse(posting.shipmentDate) || Infinity;

export default function DashboardFbsTasks({ openOrders, refreshed }: { openOrders: () => void; refreshed: string | null }) {
  const [state, setState] = useState<{ data: Mirror | null; loading: boolean; failed: boolean }>({ data: null, loading: true, failed: false });
  const [selected, setSelected] = useState<string[]>([]);
  const [markingOpen,setMarkingOpen]=useState("");
  const [sessionProof,setSessionProof]=useState<Record<string,FbsMarkingTask>>({});
  const [printing, setPrinting] = useState(false);
  const [includeArticle,setIncludeArticle]=useState(readFbsArticlePreference);
  const [printNotice, setPrintNotice] = useState("");
  const [printError, setPrintError] = useState("");


  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      setState(previous => ({ ...previous, loading: true, failed: false }));
      try {
        const result = await supabase.functions.invoke("ozon-order-sync", { body: { action: "dashboard_fbs" } });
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
    const interval = window.setInterval(() => void refresh(), 120_000);
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [refreshed]);

  const known=!!state.data?.fresh&&!state.loading&&!state.failed;
  const count=known?state.data!.total:null;
  const {open,toggle}=useTaskDisclosure((state.data?.total??0)>0||state.failed||!!state.data&&!state.data.fresh);
  const rows: Posting[] = (state.data?.rows || []).map(row => ({
    postingNumber: row.posting_number, status: row.status, substatus: row.substatus, shipmentDate: row.shipment_at,
    products: (row.products || []).map(p => ({ name: p.name ?? "", offerId: p.offer_id ?? "", quantity: Number(p.quantity || 0) })),
  }));
  const labelLookup=useFbsLabelLookup(rows,known&&open,state.data?.refreshedAt);
  const {tasks,loading:markingLoading,refresh:refreshMarking}=useFbsMarkingTasks(rows.map(row=>row.postingNumber),known);
  const currentTasks={...tasks,...sessionProof};
  for(const [id,task] of Object.entries(tasks))if(task.state==="required"||task.state==="ordinary")currentTasks[id]=task;
  const scanCount=rows.filter(row=>currentTasks[row.postingNumber]?.state==="required").length;
  const unchecked=rows.filter(row=>!["required","ready","ordinary"].includes(currentTasks[row.postingNumber]?.state??"unknown")).length;
  const exactScanCount=known&&state.data?.total===rows.length&&!markingLoading&&unchecked===0?scanCount:null;
  useEffect(()=>{if(!known)return;const link=new URL(window.location.href);const n=link.searchParams.get("fbs_marking_posting");if(n&&rows.some(r=>r.postingNumber===n)){setMarkingOpen(n);link.searchParams.delete("fbs_marking_posting");window.history.replaceState(null,"",link.toString());}},[known,rows.map(r=>r.postingNumber).join("|")]);
  const fetched = state.data?.refreshedAt;
  const stale = !!state.data && !state.data.fresh;
  const eligible = rows.filter(row => row.status === "awaiting_deliver"&&sessionProof[row.postingNumber]?.state!=="ready");
  const numbers = eligible.filter(row => selected.includes(row.postingNumber)).map(row => row.postingNumber);
  const allSelected = eligible.length > 0 && numbers.length === eligible.length;
  const canPrint = !!state.data?.fresh && !state.loading && !state.failed && !printing && state.data.total === rows.length;
  async function printLabels() {
    if (!canPrint || numbers.length === 0) return;
    setPrinting(true);
    setPrintError("");
    setPrintNotice("");
    try {
      setPrintNotice(await openFbsLabelPreview(numbers,includeArticle));
    } catch (cause) {
      setPrintError(cause instanceof Error ? cause.message : "Не удалось подготовить комплект.");
    } finally { setPrinting(false); }
  }

  return <section className="production-fbs-tasks" aria-label="Текущие дела Ozon ФБС" style={{padding:open?undefined:0}}>
    <button type="button" aria-expanded={open} onClick={toggle} style={{display:"flex",justifyContent:"space-between",gap:8,width:"100%",alignItems:"center",textAlign:"left",padding:"8px 12px",borderRadius:9,border:"1px solid #cbd5e1",background:"#fff",fontWeight:700}}><span>Ozon ФБС: {count??"—"}{known&&count!==0?` · сканировать ${exactScanCount??(scanCount>0?scanCount+" подтвержд.":"—")}`:""}</span><span>{open?"⌃":"⌄"}</span></button>
    {open&&<>
    <header className="production-dashboard-panel-header">
      <h2>К сборке и отгрузке · Ozon ФБС</h2>
      <button type="button" className="production-fbs-open" onClick={openOrders}>Открыть заказы</button>
    </header>
    {state.failed ? <p role="status">Не удалось обновить заказы. {state.data ? "Ниже последние полученные данные." : "Откройте список заказов для проверки."}</p> : state.loading ? <p role="status">Обновляю заказы…</p> : null}
    {state.data && <p className="production-fbs-meta">
      {fetched ? `Проверено: ${format(fetched)} МСК · ` : ""}
      {stale ? "Данные могут быть устаревшими. Проверьте заказы перед отгрузкой." : "По последней синхронизации Ozon"}
    </p>}
    <DashboardFbsPicking refreshed={refreshed} />
    {known&&unchecked>0&&<small>Маркировка ещё не подтверждена для {unchecked} отправлений. Проверьте их в списке.</small>}
    {!state.loading && !state.failed && state.data?.fresh && !rows.length && <p>Нет заказов к сборке и передаче.</p>}
    {eligible.length > 0 && <div className="production-fbs-print">
      <label><input type="checkbox" checked={includeArticle} disabled={printing} onChange={e=>{setIncludeArticle(e.target.checked);saveFbsArticlePreference(e.target.checked);}}/> Артикул на транспортном ярлыке (1 товар)</label>
      <button type="button" className="production-fbs-open" disabled={!canPrint}
        onClick={() => setSelected(allSelected ? [] : eligible.map(row => row.postingNumber))}>
        {allSelected ? "Снять выбор" : `Выбрать все к отгрузке · ${eligible.length}`}
      </button>
      <button type="button" className="production-fbs-open" disabled={!canPrint || numbers.length === 0} onClick={() => void printLabels()}>
        {printing ? "Готовлю комплект…" : `Печать комплекта 58×40${numbers.length ? ` · ${numbers.length}` : ""}`}
      </button>
      {!numbers.length && <small>Отметь отправления, для которых нужны штрихкоды и QR Ozon.</small>}
    </div>}
    {printNotice && <p role="status">{printNotice}</p>}
    {printError && <p role="alert">{printError}</p>}
    {rows.length > 0 && <ul className="production-fbs-list">
      {rows.map(row => <li key={row.postingNumber}>
        <div className="production-fbs-task-product">
          {row.status === "awaiting_deliver" && sessionProof[row.postingNumber]?.state!=="ready" && <input type="checkbox" aria-label={`Выбрать для печати ${row.postingNumber}`}
            checked={selected.includes(row.postingNumber)} disabled={!canPrint}
            onChange={event => {
              const checked = event.target.checked;
              setSelected(previous => checked ? [...previous, row.postingNumber] : previous.filter(number => number !== row.postingNumber));
            }} />}
          <div>
            {labelLookup[row.postingNumber]?.labelCode&&<strong style={{fontSize:24,lineHeight:1.1,fontVariantNumeric:"tabular-nums"}} aria-label={`Короткий номер этикетки Ozon ${labelLookup[row.postingNumber].labelCode}`}>{labelLookup[row.postingNumber].labelCode}</strong>}
            {labelLookup[row.postingNumber]?.collision&&<small style={{color:"#9a3412",fontWeight:800}}>Номер совпадает · сверить полный номер</small>}
            {labelLookup[row.postingNumber]?.status==="changed"&&<small style={{color:"#9a3412"}}>Состав изменился · открыть заказ</small>}
            <strong>{row.products.map(p => fbsPackDescription(p.offerId,p.name,p.quantity)).join(", ") || row.postingNumber}</strong><small>{row.postingNumber}</small>{labelLookup[row.postingNumber]?.products&&<small>SKU: {labelLookup[row.postingNumber].products!.map(p=>`${p.sku} × ${p.quantity}`).join(", ")}</small>}
          </div>
        </div>
        <div>
          <strong>{row.status === "awaiting_packaging" ? "Собрать" : row.substatus === "posting_transferring_to_delivery" ? "Передаётся в доставку" : "Передать в доставку"}</strong>
          <small>{Number.isFinite(deadline(row)) ? `Срок: ${format(row.shipmentDate)} МСК` : "Срок не указан"}</small>
          {known&&<small style={{fontWeight:750}}>{taskLabel(currentTasks[row.postingNumber])}</small>}
          {known&&row.status==="awaiting_deliver"&&["required","check"].includes(currentTasks[row.postingNumber]?.state??"")&&<button type="button" className="production-fbs-open" onClick={()=>setMarkingOpen(row.postingNumber)}>{currentTasks[row.postingNumber]?.state==="required"?"Сканировать":"Проверить КИЗ"}</button>}
        </div>
      </li>)}
    </ul>}
    {markingOpen&&rows.some(row=>row.postingNumber===markingOpen)&&<OzonFbsMarkingPanel key={markingOpen} postingNumber={markingOpen} confirmed={sessionProof[markingOpen]?.state==="ready"} onConfirmed={yes=>{if(!yes)setSessionProof(old=>{const next={...old};delete next[markingOpen];return next;});}} onTaskResult={next=>{setSessionProof(old=>({...old,[markingOpen]:next}));if(next.state==="ready")setSelected(old=>old.filter(id=>id!==markingOpen));refreshMarking();}} onClose={()=>{setMarkingOpen("");refreshMarking();}} />}
    {state.data && state.data.total > rows.length && <p className="production-fbs-meta">Показано {rows.length} из {state.data.total}.</p>}
    </>}
  </section>;
}
