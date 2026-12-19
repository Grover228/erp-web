import { useEffect, useState } from "react";
import { supabase } from "../supabase";

type Posting = { postingNumber: string; status: string; substatus: string; shipmentDate: string; products: { name: string; offerId: string; quantity: number }[] };
type Mirror = { rows: { posting_number: string; status: string; substatus: string; shipment_at: string; products: { name?: string; offer_id?: string; quantity?: number }[] }[]; total: number; refreshedAt: string | null; fresh: boolean };
const format = (value: string) => Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Moscow" }) : "срок не указан";
const deadline = (posting: Posting) => Date.parse(posting.shipmentDate) || Infinity;

export default function DashboardFbsTasks({ openOrders, refreshed }: { openOrders: () => void; refreshed: string | null }) {
  const [state, setState] = useState<{ data: Mirror | null; loading: boolean; failed: boolean }>({ data: null, loading: true, failed: false });

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      setState(previous => ({ ...previous, loading: true, failed: false }));
      try {
        const result = await supabase.functions.invoke("ozon-order-sync", { body: { action: "dashboard_fbs" } });
        if (result.error || !Array.isArray(result.data?.rows) || !Number.isInteger(result.data?.total)) throw new Error("Не удалось обновить заказы ФБС.");
        if (!cancelled) setState({ data: result.data as Mirror, loading: false, failed: false });
      } catch {
        if (!cancelled) setState(previous => ({ ...previous, loading: false, failed: true }));
      }
    };
    void refresh();
    const interval = window.setInterval(() => void refresh(), 120_000);
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [refreshed]);

  const rows: Posting[] = (state.data?.rows || []).map(row => ({
    postingNumber: row.posting_number, status: row.status, substatus: row.substatus, shipmentDate: row.shipment_at,
    products: (row.products || []).map(p => ({ name: p.name ?? "", offerId: p.offer_id ?? "", quantity: Number(p.quantity || 0) })),
  }));
  const fetched = state.data?.refreshedAt;
  const stale = !!state.data && !state.data.fresh;
  return <section className="production-fbs-tasks" aria-label="Текущие дела Ozon ФБС">
    <header className="production-dashboard-panel-header">
      <h2>К сборке и отгрузке · Ozon ФБС</h2>
      <button type="button" className="production-fbs-open" onClick={openOrders}>Открыть заказы</button>
    </header>
    {state.failed ? <p role="status">Не удалось обновить заказы. {state.data ? "Ниже последние полученные данные." : "Откройте список заказов для проверки."}</p> : state.loading ? <p role="status">Обновляю заказы…</p> : null}
    {state.data && <p className="production-fbs-meta">
      {fetched ? `Проверено: ${format(fetched)} МСК · ` : ""}
      {stale ? "Данные могут быть устаревшими. Проверьте заказы перед отгрузкой." : "По последней синхронизации Ozon"}
    </p>}
    {!state.loading && !state.failed && state.data?.fresh && !rows.length && <p>Нет заказов к сборке и передаче.</p>}
    {rows.length > 0 && <ul className="production-fbs-list">
      {rows.slice(0, 6).map(row => <li key={row.postingNumber}>
        <div><strong>{row.products.map(p => `${p.name || p.offerId} × ${p.quantity}`).join(", ") || row.postingNumber}</strong><small>{row.postingNumber}</small></div>
        <div>
          <strong>{row.status === "awaiting_packaging" ? "Собрать" : row.substatus === "posting_transferring_to_delivery" ? "Передаётся в доставку" : "Передать в доставку"}</strong>
          <small>{Number.isFinite(deadline(row)) ? `Срок: ${format(row.shipmentDate)} МСК` : "Срок не указан"}</small>
        </div>
      </li>)}
    </ul>}
    {state.data && state.data.total > rows.length && <p className="production-fbs-meta">Показано {rows.length} из {state.data.total}.</p>}
  </section>;
}
