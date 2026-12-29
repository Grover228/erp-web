import { useEffect, useState } from "react";
import {readFbsBackground,subscribeFbsBackground,invalidateFbsBackground} from "../integrations/fbsBackgroundRefresh";

type Status = "awaiting_packaging" | "awaiting_deliver";
type Product = {article: string; name: string; quantity: number};
type Group = {shipments: number; incomplete: number; products: Product[]};
type Picking = {groups: Record<Status, Group> | null; complete: boolean; fresh: boolean; refreshedAt: string | null};

export default function DashboardFbsPicking({ refreshed }: { refreshed: string | null }) {
  const [open, setOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const [pickedStatus, setPickedStatus] = useState<Status | null>(null);
  const [data, setData] = useState<Picking | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setFailed(false);
      try {
        const { data: value, error } = await readFbsBackground("ozon-order-sync", { action: "dashboard_fbs_picking" });
        if (error || typeof value?.complete !== "boolean" || (value.complete && !value.groups)) throw new Error("picking_unavailable");
        if (!cancelled) setData(value as Picking);
      } catch {
        if (!cancelled) { setData(null); setFailed(true); }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    const unsubscribe=subscribeFbsBackground(()=>void load());
    return () => { cancelled = true; unsubscribe(); };
  }, [open, retry, refreshed]);

  const groups = data?.groups;
  const status = pickedStatus ?? (groups?.awaiting_packaging.shipments ? "awaiting_packaging" : "awaiting_deliver");
  const group = groups?.[status];
  const checkedAt = data?.refreshedAt && Number.isFinite(Date.parse(data.refreshedAt))
    ? new Date(data.refreshedAt).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", dateStyle: "short", timeStyle: "short" }) : "";

  return <details className="production-fbs-picking" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Лист подбора Ozon</summary>
    {loading && !data && <p role="status">Загружаю список…</p>}
    {failed && <p role="alert">Не удалось получить список. <button type="button" onClick={() => {invalidateFbsBackground("ozon-order-sync:{\"action\":\"dashboard_fbs_picking\"}");setRetry(x=>x+1)}}>Повторить</button></p>}
    {data && !data.complete && <p role="alert">Полный список не поместился. Сверьте товары во вкладке «Заказы».</p>}
    {data && groups && group && <>
      <div className="production-fbs-picking-controls" aria-label="Статус отправлений">
        <button type="button" aria-pressed={status==="awaiting_packaging"} onClick={() => setPickedStatus("awaiting_packaging")}>
          К сборке · {groups.awaiting_packaging.shipments}
        </button>
        <button type="button" aria-pressed={status==="awaiting_deliver"} onClick={() => setPickedStatus("awaiting_deliver")}>
          К отгрузке · {groups.awaiting_deliver.shipments}
        </button>
      </div>
      {!data.fresh && <p role="alert">Данные устарели. Перед подбором проверь актуальные заказы Ozon.</p>}
      {group.incomplete > 0 && <p role="alert">Не у всех отправлений есть полный состав. Сверь их в заказах.</p>}
      {!group.shipments && <p>Нет отправлений в этом статусе.</p>}
      {group.products.length > 0 && <ul className="production-fbs-picking-list">
        {group.products.map(product => <li key={product.article}>
          <div className="production-fbs-picking-name"><strong>{product.article}</strong>
            {product.name && product.name !== product.article && <small title={product.name}>{product.name}</small>}
          </div>
          <strong className="production-fbs-picking-count">{product.quantity} шт.</strong>
        </li>)}
      </ul>}
      {checkedAt && <small className="production-fbs-meta">Данные Ozon: {checkedAt} МСК</small>}
    </>}
  </details>;
}
