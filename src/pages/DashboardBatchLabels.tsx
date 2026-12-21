import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../supabase";
import QRCode from "qrcode";
import { showChzLabelGroups, type ChzLabelGroup, type LabelProductData } from "./production/chzLabelPrint";

type Batch = {
  id: string; batch_number: string; quantity: number | string; product_name: string | null; product_article: string | null;
  chz_gtin: string | null; chz_codes_allocated: number | null; color_name: string | null;
  qr_payload: Record<string, unknown> | null;
  production_orders: { id: string; order_number: string; products: { gtin: string | null; name: string | null; article: string | null } | null } | null;
};
type Code = {
  code?: string; gtin?: string; printed_at?: string | null; brand?: string; label_name?: string;
  product_name?: string; color_name?: string; size_name?: string; composition?: string; barcode?: string;
};
const ready = (row: Batch) => Boolean(row.chz_gtin) && Number(row.quantity) > 0 &&
  Number.isSafeInteger(Number(row.quantity)) && Number(row.chz_codes_allocated) === Number(row.quantity);
const errorText = (cause: unknown) => (cause as { message?: string })?.message || "Возникла ошибка при работе с этикетками.";
const batchLabel = (batch: Batch) => `${batch.batch_number} · ${batch.product_name || batch.product_article || "Изделие"} · ${batch.quantity} шт.`;

export default function DashboardBatchLabels() {
  const [rows, setRows] = useState<Batch[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [prepared, setPrepared] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const running = useRef(false);
  const mounted = useRef(false);
  const load = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      const pageSize = 200, found: Batch[] = [];
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await supabase.from("production_batches")
          .select("id,batch_number,quantity,product_name,product_article,chz_gtin,chz_codes_allocated,qr_payload,color_name,production_orders!inner(id,order_number,products(gtin,name,article))")
          .is("chz_labels_printed_at", null).not("status", "in", "(cancelled,archived)")
          .not("production_orders.status", "in", "(done,cancelled,archived)")
          .order("created_at", { ascending: false }).order("id", { ascending: true })
          .range(offset, offset + pageSize - 1);
        if (error) throw error;
        const part = (data || []) as unknown as Batch[];
        found.push(...part.filter(row => row.chz_gtin || row.production_orders?.products?.gtin));
        if (part.length < pageSize) break;
      }
      if (!mounted.current) return;
      setRows(found);
      setSelected(previous => previous.filter(id => found.some(row => row.id === id && ready(row))));
      setPrepared(previous => previous.filter(id => found.some(row => row.id === id)));
      setLoadError("");
    } catch (cause) { if (mounted.current) setLoadError(errorText(cause)); }
    finally { running.current = false; if (mounted.current) setLoading(false); }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    const timer = window.setInterval(() => void load(), 20_000);
    const refreshOnFocus = () => void load();
    window.addEventListener("focus", refreshOnFocus);
    return () => { mounted.current = false; window.clearInterval(timer); window.removeEventListener("focus", refreshOnFocus); };
  }, [load]);

  const chosen = rows.filter(row => ready(row) && selected.includes(row.id));
  const preparedRows = rows.filter(row => prepared.includes(row.id));
  const total = chosen.reduce((n, row) => n + Number(row.quantity), 0);

  async function preview() {
    if (busy || loadError || !chosen.length) return;
    const popup = window.open("", "_blank", "width=900,height=750");
    if (!popup) { setActionError("Браузер заблокировал окно предпросмотра."); return; }
    popup.document.body.textContent = "Готовлю этикетки…";
    setBusy(true);
    setActionError("");
    setNotice("");
    setPrepared([]);
    try {
      const groups: ChzLabelGroup[] = [], across = new Set<string>();
      // Read already assigned codes only. Preview must never allocate or mark codes.
      for (const batch of chosen) {
        const { data: pending, error: pendingError } = await supabase.from("print_jobs").select("id")
          .eq("job_type", "chz_labels").contains("payload", { batchId: batch.id }).in("status", ["pending", "claimed"]).limit(1);
        if (pendingError) throw pendingError;
        if (pending?.length) throw new Error(`${batch.batch_number}: этикетки уже в очереди принтера.`);
        const { data, error } = await supabase.rpc("get_chz_batch_label_payloads", { p_batch_id: batch.id });
        if (error) throw error;
        const codes = (Array.isArray(data) ? data : []) as Code[];
        if (codes.length !== Number(batch.quantity) || codes.some(c => !c.code || c.gtin !== batch.chz_gtin || c.printed_at)) {
          throw new Error(`${batch.batch_number}: коды не совпадают с пачкой либо печать уже отмечена. Проверьте её в производстве.`);
        }
        const fields = (r: Code): LabelProductData => ({
          brand: r.brand || "СТРИТСТРИМ", productName: r.label_name || r.product_name || "Изделие", color: r.color_name || "",
          size: r.size_name || "", composition: r.composition || "", barcode: r.barcode || "",
        });
        const product = fields(codes[0]);
        if (codes.some(c => JSON.stringify(fields(c)) !== JSON.stringify(product))) throw new Error(`${batch.batch_number}: разные данные этикеток.`);
        const values = codes.map(code => code.code!);
        for (const value of values) {
          if (across.has(value)) throw new Error("В выбранных пачках повторяется код. Печать остановлена.");
          across.add(value);
        }
        const order = batch.production_orders;
        if (!order) throw new Error(`${batch.batch_number}: не найден производственный заказ.`);
        const payload = batch.qr_payload || {
          batch_number: batch.batch_number,
          order_number: order.order_number || order.id.slice(0, 8),
          product_name: batch.product_name || order.products?.name || "Без названия",
          product_article: batch.product_article || order.products?.article || null,
          color_name: batch.color_name || null,
          quantity: Number(batch.quantity),
        };
        if (payload.batch_number !== batch.batch_number) throw new Error(`${batch.batch_number}: QR не совпадает с пачкой.`);
        const batchQr = await QRCode.toDataURL(JSON.stringify(payload), { width: 600, margin: 2 });
        groups.push({ codes: values, product, batchNumber: batch.batch_number, batchQr, batchArticle: batch.product_article || order.products?.article || undefined });
      }
      const count = showChzLabelGroups(popup, groups);
      setPrepared(chosen.map(row => row.id));
      setNotice(`Предпросмотр: ${chosen.length} пачек, ${count} этикеток ЧЗ и ${chosen.length} QR пачек. После печати подтверди только те пачки, которые вышли полностью.`);
    } catch (cause) { if (!popup.closed) popup.close(); setActionError(errorText(cause)); }
    finally { setBusy(false); }
  }

  async function confirm(batches: Batch[], source: "preview" | "historical") {
    if (busy || !batches.length || !window.confirm(`Подтвердить, что полностью напечатаны QR пачек и этикетки ЧЗ: ${batches.map(b => b.batch_number).join(", ")}?`)) return;
    setBusy(true);
    setNotice("");
    setActionError("");
    const confirmed = new Set<string>(), failures: string[] = [];
    try {
      for (const batch of batches) {
        try {
          const { data, error } = await supabase.rpc("confirm_chz_batch_print", { p_batch_id: batch.id, p_source: source });
          if (error) throw error;
          if (!data?.confirmed_at || Number(data.count) !== Number(batch.quantity)) throw new Error("Подтверждение не совпало с пачкой.");
          confirmed.add(batch.id);
        } catch (cause) { failures.push(`${batch.batch_number}: ${errorText(cause)}`); }
      }
      setRows(previous => previous.filter(row => !confirmed.has(row.id)));
      setSelected(previous => previous.filter(id => !confirmed.has(id)));
      setPrepared(previous => previous.filter(id => !confirmed.has(id)));
      if (confirmed.size) setNotice(`Печать подтверждена для пачек: ${confirmed.size}.`);
      if (failures.length) setActionError(failures.join(" "));
    } finally { setBusy(false); void load(); }
  }

  return <section className="production-fbs-tasks" aria-label="Пачки на печать">
    <header className="production-dashboard-panel-header"><h2>Пачки на печать</h2>
      <button type="button" className="production-fbs-open" disabled={busy} onClick={() => void load()}>Обновить</button>
    </header>
    {loading && <p role="status">Загружаю пачки…</p>}
    {loadError && <p role="alert">Не удалось обновить очередь: {loadError}</p>}
    {actionError && <p role="alert">{actionError}</p>}
    {notice && <p role="status">{notice}</p>}
    {!loading && !loadError && rows.length === 0 && <p>Нет пачек на печать.</p>}
    {rows.length > 0 && <>
      <p className="production-fbs-meta">Пачек: {rows.length}. Если этикетки уже напечатаны, можно подтвердить без повторной печати.</p>
      <div className="production-fbs-print">
        <button type="button" className="production-fbs-open" disabled={busy || !!loadError || !chosen.length} onClick={() => void preview()}>
          {busy ? "Обрабатываю…" : `Предпросмотр 58×40${total ? ` · ${chosen.length} QR + ${total} ЧЗ` : ""}`}
        </button>
        {preparedRows.length > 1 && <button type="button" className="production-fbs-open" disabled={busy} onClick={() => void confirm(preparedRows, "preview")}>Подтвердить все пачки из предпросмотра</button>}
      </div>
      <ul className="production-fbs-list">{rows.map(row => (
        <li key={row.id}>
          <div className="production-fbs-task-product">
            <input type="checkbox" aria-label={`Выбрать пачку ${row.batch_number}`} checked={selected.includes(row.id)}
              disabled={busy || !!loadError || !ready(row)}
              onChange={event => { const checked = event.target.checked; setSelected(previous => checked ? [...previous, row.id] : previous.filter(id => id !== row.id)); }} />
            <div><strong>{batchLabel(row)}</strong><small>{row.production_orders?.order_number || ""}{ready(row) ? "" : ` · Кодов закреплено: ${row.chz_codes_allocated || 0} из ${row.quantity}`}</small></div>
          </div>
          {ready(row) && <button type="button" className="production-fbs-open" disabled={busy || !!loadError}
            onClick={() => void confirm([row], prepared.includes(row.id) ? "preview" : "historical")}>
            {prepared.includes(row.id) ? "Подтвердить печать" : "Уже напечатано"}
          </button>}
        </li>
      ))}</ul>
    </>}
  </section>;
}
