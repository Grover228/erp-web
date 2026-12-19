import { useEffect, useState } from "react";
import { supabase } from "../supabase";

type Posting = { postingNumber: string; status: string; substatus: string; shipmentDate: string; products: { name: string; offerId: string; quantity: number }[] };
type List = { postings: Posting[]; hasNext: boolean; fetchedAt: string };
const format = (value: string) => Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Moscow" }) : "срок не указан";
const deadline = (posting: Posting) => Date.parse(posting.shipmentDate) || Infinity;

export default function DashboardFbsTasks({ openOrders, refreshed }: { openOrders: () => void; refreshed: string | null }) {
  const [state, setState] = useState<{ lists: List[] | null; loading: boolean; failed: boolean }>({ lists: null, loading: true, failed: false });

  useEffect(() => {
    let cancelled = false;
    if (!refreshed) return;
    setState((previous) => ({ ...previous, loading: true, failed: false }));
    const to = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
    void Promise.all(["awaiting_packaging", "awaiting_deliver"].map(async status => {
      const result = await supabase.functions.invoke("ozon-fbs-orders", {
        body: { action: "list", from, to, status, limit: 50 },
      });
      if (result.error || !Array.isArray(result.data?.postings)) throw new Error("Не удалось обновить заказы ФБС.");
      return result.data as List;
    })).then(lists => {
      if (!cancelled) setState({ lists, loading: false, failed: false });
    }).catch(() => {
      if (!cancelled) setState(previous => ({ ...previous, loading: false, failed: true }));
    });
    return () => { cancelled = true; };
  }, [refreshed]);

  const byPosting = new Map<string, Posting>();
  for (const list of state.lists || []) for (const row of list.postings) {
    if (row.status === "awaiting_packaging" || row.status === "awaiting_deliver") byPosting.set(row.postingNumber, row);
  }
  const rows = [...byPosting.values()].sort((a, b) => deadline(a) - deadline(b));
  const incomplete = state.lists?.some(list => list.hasNext);
  const fetched = state.lists?.map(list => list.fetchedAt).sort()[0];
  return <section className="production-fbs-tasks" aria-label="Текущие дела Ozon ФБС">
    <header className="production-dashboard-panel-header">
      <h2>К сборке и отгрузке · Ozon ФБС</h2>
      <button type="button" className="production-fbs-open" onClick={openOrders}>Открыть заказы</button>
    </header>
    {state.failed ? <p role="status">Не удалось обновить заказы. {state.lists ? "Ниже последние полученные данные." : "Откройте список заказов для проверки."}</p> : state.loading ? <p role="status">Обновляю заказы…</p> : null}
    {state.lists && <p className="production-fbs-meta">
      {fetched ? `Проверено: ${format(fetched)} МСК · ` : ""}
      {incomplete ? "Список неполный. Все заказы по кнопке выше." : "Заказы за последние 30 дней"}
    </p>}
    {!state.loading && !state.failed && state.lists && !rows.length && <p>Нет заказов к сборке и передаче.</p>}
    {rows.length > 0 && <ul className="production-fbs-list">
      {rows.slice(0, 6).map(row => <li key={row.postingNumber}>
        <div><strong>{row.products.map(p => `${p.name || p.offerId} × ${p.quantity}`).join(", ") || row.postingNumber}</strong><small>{row.postingNumber}</small></div>
        <div>
          <strong>{row.status === "awaiting_packaging" ? "Собрать" : row.substatus === "posting_transferring_to_delivery" ? "Передача ещё не подтверждена" : "Передать в доставку"}</strong>
          <small>{Number.isFinite(deadline(row)) ? `Срок: ${format(row.shipmentDate)} МСК` : "Срок не указан"}</small>
        </div>
      </li>)}
    </ul>}
    {rows.length > 6 && <p className="production-fbs-meta">Показано 6 из {incomplete ? "не менее " : ""}{rows.length}.</p>}
  </section>;
}
