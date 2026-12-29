import { useRef, useState } from "react";
import { supabase } from "../supabase";
import { METHODS, buildProbePayloads } from "./ozonProbePayloads.mjs";

type ProbeResult = { httpStatus?: number | null; outcome: string; elapsedMs?: number; responseShape?: unknown; gatewayStatus?: number };
const labels: Record<string, string> = {
  success: "Доступен", invalid_request: "Ozon отклонил параметры", upstream_authentication: "Ошибка авторизации Ozon",
  upstream_access_denied: "Доступ Ozon запрещён", endpoint_unavailable: "Метод недоступен", rate_limited: "Лимит запросов",
  upstream_error: "Ошибка сервера Ozon", unexpected_status: "Неожиданный статус", invalid_response: "Некорректный ответ",
  transport_error: "Ошибка соединения", gateway_error: "Ошибка вызова функции ERP", invalid_probe_response: "Некорректный ответ функции ERP",
};
const control: React.CSSProperties = { border: "1px solid #cbd5e1", borderRadius: 8, padding: "9px 10px", width: "100%", boxSizing: "border-box", minWidth: 0 };
export default function OzonApiDiagnostics({ from, to }: { from: string; to: string }) {
  const [open, setOpen] = useState(false);
  const [sku, setSku] = useState("2686526088");
  const [cluster, setCluster] = useState("4036");
  const [results, setResults] = useState<Record<string, ProbeResult>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [finished, setFinished] = useState("");
  const running = useRef(false);
  const lastTurnover = useRef(0);

  async function run(ids: string[]) {
    if (running.current) return;
    setError("");
    let payloads: Record<string, unknown>;
    try { payloads = buildProbePayloads(from, to, sku.trim(), cluster.trim()); }
    catch (e) { setError(e instanceof Error ? e.message : "Проверьте параметры"); return; }
    running.current = true;
    setBusy(ids[0]);
    setFinished("");
    setResults(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => !ids.includes(id))));
    try {
      for (const id of ids) {
        setBusy(id);
        let result: ProbeResult;
        if (id === "turnover" && Date.now() - lastTurnover.current < 61000) {
          setError("Оборачиваемость: повторная проверка возможна через 61 секунду.");
          result = { outcome: "rate_limited", httpStatus: null };
        } else {
          if (id === "turnover") lastTurnover.current = Date.now();
          try {
            const { data, error: invokeError } = await supabase.functions.invoke("ozon-api-connections?route=api-probe", {
              body: { method: id, payload: payloads[id] },
            });
            if (invokeError) {
              const status = (invokeError as { context?: { status?: number } }).context?.status;
              result = { outcome: "gateway_error", gatewayStatus: typeof status === "number" ? status : undefined };
            } else if (data && data.method === id && typeof data.outcome === "string" && Object.prototype.hasOwnProperty.call(labels, data.outcome)) {
              result = { outcome: data.outcome, httpStatus: data.httpStatus, elapsedMs: data.elapsedMs, responseShape: data.responseShape };
            } else { result = { outcome: "invalid_probe_response" }; }
          } catch { result = { outcome: "gateway_error" }; }
        }
        setResults(previous => ({ ...previous, [id]: result }));
        if (result.gatewayStatus === 401 || result.gatewayStatus === 403) {
          setError("Требуется действующая сессия администратора ERP.");
          break;
        }
      }
      setFinished(new Date().toLocaleString("ru-RU"));
    } finally { running.current = false; setBusy(""); }
  }
  const report = JSON.stringify({ checkedAt: finished, results: METHODS.filter(m => results[m[0]]).map(([id, label, path]) => ({ method: id, label, path, ...results[id] })) }, null, 2);
  function download() {
    const url = URL.createObjectURL(new Blob([report], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url; a.download = "ozon-api-diagnostics.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 14, padding: 16 }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
      <div><h3 style={{ margin: 0 }}>Диагностика API Ozon</h3><p style={{ margin: "6px 0", color: "#64748b", fontSize: 13 }}>Проверка доступа к отчётам. Только чтение, без изменений Ozon и ERP.</p></div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)} style={{ ...control, width: "auto", background: "#f1f5f9", cursor: "pointer" }}>{open ? "Свернуть" : "Диагностика API"}</button>
    </div>
    {open && <div style={{ display: "grid", gap: 12, marginTop: 12 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10 }}>
        <label>SKU Ozon (чёрная бини 54 по умолчанию)<input inputMode="numeric" style={control} value={sku} disabled={!!busy} maxLength={20} onChange={e => setSku(e.target.value)} /></label>
        <label>ID кластера доставки (из прежних поставок)<input inputMode="numeric" style={control} value={cluster} disabled={!!busy} maxLength={20} onChange={e => setCluster(e.target.value)} /></label>
      </div>
      <div style={{ color: "#64748b", fontSize: 13 }}>Период — до 30 дней из выбранного диапазона аудита; запросы по одному. HTTP 400 означает необходимость проверки параметров, а не отсутствие Premium. Успех запроса не гарантирует полноту отчёта.</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <button type="button" disabled={!!busy} onClick={() => void run(METHODS.map(m => m[0]))} style={{ ...control, width: "auto", background: "#005bff", color: "#fff", fontWeight: 700 }}>{busy ? "Проверяем…" : "Проверить все 9 методов"}</button>
        <button type="button" disabled={!!busy || !Object.keys(results).length} onClick={download} style={{ ...control, width: "auto", background: "#f1f5f9" }}>Скачать результаты JSON</button>
      </div>
      {error && <div role="alert" style={{ color: "#b91c1c" }}>{error}</div>}
      <div aria-live="polite" style={{ display: "grid", gap: 8 }}>
        {METHODS.map(([id, label, path]) => {
          const result = results[id];
          return <div key={id} style={{ borderTop: "1px solid #e2e8f0", paddingTop: 8, display: "grid", gap: 4 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <strong>{label}</strong>
              <button type="button" disabled={!!busy} onClick={() => void run([id])} style={{ ...control, width: "auto" }}>Проверить</button>
            </div>
            <code style={{ overflowWrap: "anywhere", fontSize: 12 }}>{path}</code>
            <div style={{ fontSize: 13, color: result?.outcome === "success" ? "#15803d" : "#475569" }}>
              {busy === id ? "Выполняется…" : result ? (result.gatewayStatus ? "ERP HTTP " + result.gatewayStatus + " · " : result.httpStatus ? "Ozon HTTP " + result.httpStatus + " · " : "") + (labels[result.outcome] || "Неизвестный результат") + (typeof result.elapsedMs === "number" ? " · " + result.elapsedMs + " мс" : "") : "Не проверен"}
            </div>
            {result?.responseShape != null && <details><summary>Структура ответа</summary><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 12 }}>{JSON.stringify(result.responseShape, null, 2)}</pre></details>}
          </div>;
        })}
      </div>
      {finished && <div style={{ color: "#64748b", fontSize: 12 }}>Последняя проверка: {finished}</div>}
    </div>}
  </div>;
}
