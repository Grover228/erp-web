import {getSharedFbsMode} from "./sharedFbsMode";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { supabase } from "../supabase";
import ProductsDirectory from "../directories/ProductsDirectory";
import ResaleProductsDirectory from "../directories/ResaleProductsDirectory";

export type OzonStockDrillRow = {
  article: string;
  name: string;
  productId: string;
  fbsSku: string;
  fbsPresent: number;
  fbsReserved: number;
  fboPresent: number;
  fboReserved: number;
};

export type OzonStockDrillSelection = { row: OzonStockDrillRow; view: "card" | "stock"; fetchedAt: string };
type Match = { id: string; type: "product" | "resale_product" };
type Snapshot = { snapshot_at: string; fbo_present: number; fbo_reserved: number };
type FbsSnapshot = { run_id: string; snapshot_at: string; remote_free: number | null; remote_reserved: number | null };
type Movement = { id: string; created_at: string; quantity: number };
const time = (value: string) => new Date(value).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", dateStyle: "short", timeStyle: "short" });
const btn = { border: "1px solid #cbd5e1", borderRadius: 10, padding: "8px 12px", background: "#fff", cursor: "pointer" } as const;

export function OzonStockRowButton({ view, title, onClick, children }: { view: "card" | "stock"; title: string; onClick: () => void; children: ReactNode }) {
  return <button type="button" aria-label={title} title={title} onClick={onClick} className={view === "card" ? "stock-name-action" : "stock-quantity-action"}
    style={{ display: "inline-flex", gap: 6, alignItems: "center", background: "transparent", border: 0, color: "#005bff", cursor: "pointer", font: "inherit", padding: 0, textAlign: "left" }}>
    {children}<svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" style={{ flexShrink: 0 }}>
      {view === "card" ? <><circle cx="8.5" cy="8.5" r="4.5"/><path d="m12 12 3.5 3.5"/></> : <><circle cx="10" cy="10" r="6.5"/><path d="M10 6.5v4l2.5 1.5"/></>}
    </svg>
  </button>;
}

function StockDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} aria-label={title} onCancel={(event) => { event.preventDefault(); close(); }}
    style={{ boxSizing: "border-box", width: "min(94vw, 630px)", maxHeight: "88vh", padding: 18, border: "1px solid #cbd5e1", borderRadius: 14, color: "#0f172a" }}>
    <header style={{ display: "flex", justifyContent: "space-between", alignItems: "start", gap: 12 }}>
      <strong>{title}</strong><button type="button" style={btn} onClick={close}>Закрыть</button>
    </header>
    {children}
  </dialog>;
}

export default function OzonStockRowDrill({ selection, close }: { selection: OzonStockDrillSelection; close: () => void }) {
  const { row, view, fetchedAt } = selection;
  const [match, setMatch] = useState<Match | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [snapshots, setSnapshots] = useState<{ fbo: Snapshot[]; fbs: FbsSnapshot[] } | null>(null);
  const [movements, setMovements] = useState<Movement[] | null>(null);
  const [snapshotError, setSnapshotError] = useState(false);
  const [movementError, setMovementError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const article = row.article.trim();
        if (!article) return;
        // Escape ILIKE wildcards; never match a partial article or guess among duplicates.
        const pattern = article.replace(/[\\%_]/g, "\\$&");
        const [p, i] = await Promise.all([
          supabase.from("products").select("id,article").ilike("article", pattern).limit(2),
          supabase.from("items").select("id,article").eq("item_type", "resale_product").ilike("article", pattern).limit(2),
        ]);
        if (p.error || i.error) throw new Error("Не удалось найти карточку ERP.");
        if (cancelled) return;
        const matches: Match[] = [
          ...(p.data || []).map(x => ({ id: x.id, type: "product" as const })),
          ...(i.data || []).map(x => ({ id: x.id, type: "resale_product" as const })),
        ];
        if (matches.length > 1) { setError("В ERP несколько товаров с этим артикулом."); return; }
        const found = matches[0];
        if (!found) return;
        setMatch(found);
        if (view !== "stock") return;
        try {
          const mode=await getSharedFbsMode();
          const w = await supabase.from("warehouses").select("id").eq("code", mode.shared?"PRIMARY":"OZON_FBS").eq("is_active", true).maybeSingle();
          if (w.error) throw w.error;
          if (!w.data) { if (!cancelled) setMovements([]); return; }
          const m = await supabase.from("stock_movements").select("id,created_at,quantity")
            .eq("warehouse_id", w.data.id).eq("item_type", found.type).eq(found.type === "product" ? "product_id" : "item_id", found.id)
            .order("created_at", { ascending: false }).limit(10);
          if (m.error) throw m.error;
          if (!cancelled) setMovements(m.data || []);
        } catch { if (!cancelled) setMovementError(true); }
      } catch { if (!cancelled) setError("Не удалось загрузить карточку ERP."); }
      finally { if (!cancelled) setLoading(false); }
    }
    void load();
    return () => { cancelled = true; };
  }, [row.article, view]);

  useEffect(() => {
    if (view !== "stock") return;
    if (!row.productId || !row.article) { setSnapshots({ fbo: [], fbs: [] }); return; }
    let cancelled = false;
    void (async () => {
      try {
        const result = await supabase.functions.invoke("ozon-stocks", {
          body: { action: "product_history", article: row.article, productId: row.productId, fbsSku: row.fbsSku },
        });
        if (result.error || !Array.isArray(result.data?.fbo) || !Array.isArray(result.data?.fbs)) throw new Error("История недоступна");
        if (!cancelled) setSnapshots(result.data);
      } catch { if (!cancelled) setSnapshotError(true); }
    })();
    return () => { cancelled = true; };
  }, [row.article, row.productId, row.fbsSku, view]);

  if (view === "card" && match?.type === "product") return <ProductsDirectory standaloneId={match.id} onStandaloneClose={close} />;
  if (view === "card" && match?.type === "resale_product") return <ResaleProductsDirectory standaloneId={match.id} onStandaloneClose={close} />;
  if (view === "card") return <StockDialog title={row.name} close={close}><p>{loading ? "Ищем карточку ERP…" : error || "У товара нет совпадающей карточки в ERP."}</p><small>{row.article}</small></StockDialog>;
  return <StockDialog title={row.name} close={close}>
    <p style={{ color: "#475569" }}>{row.article}{fetchedAt ? ` · Ozon: ${time(fetchedAt)} МСК` : ""}</p>
    <table style={{ width: "100%", textAlign: "left" }}>
      <thead><tr><th>Схема</th><th>В наличии</th><th>Резерв Ozon</th></tr></thead>
      <tbody><tr><th scope="row">ФБС</th><td>{row.fbsPresent}</td><td>{row.fbsReserved}</td></tr>
      <tr><th scope="row">ФБО</th><td>{row.fboPresent}</td><td>{row.fboReserved}</td></tr></tbody>
    </table>
    <section aria-label="История ФБС">
      <h4>ФБС: сохранённые остатки Ozon</h4>
      {snapshotError ? <p>Не удалось загрузить историю ФБС.</p> : snapshots === null ? <p>Загрузка…</p> : snapshots.fbs.length
        ? <ul>{snapshots.fbs.map(s => <li key={s.run_id}>{time(s.snapshot_at)} МСК: доступно {s.remote_free ?? "—"}, резерв {s.remote_reserved ?? "—"}</li>)}</ul>
        : <p>Для товара нет сохранённых замеров ФБС.</p>}
    </section>
    <section aria-label="История ФБО">
      <h4>ФБО: сохранённые остатки Ozon</h4>
      {snapshotError ? <p>Не удалось загрузить историю ФБО.</p> : snapshots === null ? <p>Загрузка…</p> : snapshots.fbo.length
        ? <ul>{snapshots.fbo.map((s, i) => <li key={s.snapshot_at + i}>{time(s.snapshot_at)} МСК: в наличии {s.fbo_present}, резерв {s.fbo_reserved}</li>)}</ul>
        : <p>Для товара нет сохранённых замеров ФБО.</p>}
    </section>
    <section aria-label="Движения ФБС">
      <h4>ФБС: движения на нашем складе в ERP</h4>
      {error || movementError || loading || !movements?.length
        ? <p>{error || (movementError ? "Не удалось загрузить движения ФБС." : loading ? "Загрузка…" : !match ? "Карточка ERP не найдена." : "Складских движений нет.")}</p>
        : <ul>{movements.map(m => <li key={m.id}>{time(m.created_at)} МСК: {m.quantity > 0 ? "+" : ""}{m.quantity} шт.</li>)}</ul>}
      <small>Резервы не входят в список складских движений.</small>
    </section>
  </StockDialog>;
}
