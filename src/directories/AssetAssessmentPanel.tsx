import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { parseAssetAssessment, type AssetAssessmentInput } from "./assetAssessment.mjs";

type Assessment = {
  asset_id: string;
  assessed_resale_value: number;
  assessment_date: string;
  assessment_note: string | null;
};

const empty: AssetAssessmentInput = { value: "", date: "", note: "" };
const currency = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
const fields = "asset_id,assessed_resale_value,assessment_date,assessment_note";
const inputStyle = { width: "100%", minHeight: 40, padding: "8px 10px", border: "1px solid #cbd5e1", borderRadius: 8, boxSizing: "border-box" } as const;
const secondary = { background: "white", border: "1px solid #cbd5e1", borderRadius: 8, padding: "8px 12px", cursor: "pointer", color: "#1e3a8a" };
const labelStyle = { display: "grid", gap: 6, fontSize: 13, color: "#475569", minWidth: 0 };
const fromRow = (row: Assessment | null): AssetAssessmentInput => row ? {
  value: String(row.assessed_resale_value), date: row.assessment_date, note: row.assessment_note || "",
} : empty;

export default function AssetAssessmentPanel({ assetId }: { assetId: string }) {
  const [row, setRow] = useState<Assessment | null>(null);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [input, setInput] = useState(empty);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let current = true;
    async function load() {
      try {
        const [value, role] = await Promise.all([
          supabase.from("asset_assessments").select(fields).eq("asset_id", assetId).maybeSingle(),
          supabase.rpc("erp_is_admin"),
        ]);
        if (value.error) throw value.error;
        if (!current) return;
        setRow(value.data as Assessment | null);
        setCanEdit(!role.error && role.data === true);
        setLoaded(true);
      } catch {
        if (current) setError("Не удалось загрузить текущую оценку.");
      } finally {
        if (current) setLoading(false);
      }
    }
    void load();
    return () => { current = false; };
  }, [assetId]);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canEdit || !loaded || saving) return;
    setError("");
    setMessage("");
    let data;
    try {
      data = parseAssetAssessment(input);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Проверь данные оценки.");
      return;
    }
    setSaving(true);
    try {
      if (data.assessed_resale_value === null) {
        if (row && !window.confirm("Удалить текущую оценку? Цена и дата покупки останутся без изменений.")) return;
        if (row) {
          const result = await supabase.from("asset_assessments").delete().eq("asset_id", assetId).select("asset_id").single();
          if (result.error) throw result.error;
        }
        setRow(null);
        setMessage(row ? "Текущая оценка удалена." : "");
      } else {
        const result = await supabase.from("asset_assessments")
          .upsert({ asset_id: assetId, ...data }, { onConflict: "asset_id" }).select(fields).single();
        if (result.error) throw result.error;
        setRow(result.data as Assessment);
        setMessage("Текущая оценка сохранена.");
      }
      setEditing(false);
    } catch {
      setError("Не удалось сохранить оценку. Проверь доступ и попробуй снова.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="Текущая оценка для продажи" style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 12, padding: 14, marginTop: 14, color: "#0f172a" }}>
      <div style={{ fontWeight: 800, marginBottom: 6 }}>Текущая оценка для продажи</div>
      {loading && <div role="status">Загружаю оценку…</div>}
      {loaded && !editing && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div>
            {row ? (
              <>
                <div>{currency.format(row.assessed_resale_value)} · на {row.assessment_date.split("-").reverse().join(".")}</div>
                {row.assessment_note && <div style={{ marginTop: 6, overflowWrap: "anywhere" }}>{row.assessment_note}</div>}
              </>
            ) : <div>Не указана</div>}
          </div>
          {canEdit && <button type="button" style={secondary} onClick={() => { setError(""); setMessage(""); setInput(fromRow(row)); setEditing(true); }}>
            {row ? "Изменить оценку" : "Указать оценку"}
          </button>}
        </div>
      )}
      {editing && (
        <form onSubmit={save}>
          <div style={{ fontSize: 13, color: "#475569", marginBottom: 10 }}>
            Оценка не меняет цену покупки и не создаёт финансовых операций.
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 170px), 1fr))", gap: 10 }}>
            <label style={labelStyle}>
              Оценка, ₽
              <input style={inputStyle} value={input.value} inputMode="decimal" maxLength={15} disabled={saving} onChange={e => setInput({ ...input, value: e.target.value })} />
            </label>
            <label style={labelStyle}>
              Дата оценки
              <input style={inputStyle} value={input.date} type="date" disabled={saving} onChange={e => setInput({ ...input, date: e.target.value })} />
            </label>
            <label style={{ ...labelStyle, gridColumn: "1 / -1" }}>
              Основание оценки или состояние
              <input style={inputStyle} value={input.note} maxLength={300} disabled={saving} onChange={e => setInput({ ...input, note: e.target.value })} />
            </label>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
            <button type="submit" style={secondary} disabled={saving}>{saving ? "Сохраняю…" : "Сохранить оценку"}</button>
            <button type="button" style={secondary} disabled={saving} onClick={() => { setError(""); setEditing(false); }}>Отмена</button>
            {row && <button type="button" style={secondary} disabled={saving} onClick={() => setInput(empty)}>Очистить поля</button>}
          </div>
        </form>
      )}
      {error && <p role="alert" style={{ margin: "8px 0 0", color: "#b91c1c" }}>{error}</p>}
      {message && <p role="status" style={{ margin: "8px 0 0", color: "#166534" }}>{message}</p>}
    </section>
  );
}
