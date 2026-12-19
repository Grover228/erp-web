import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "../supabase";
import "./product-documents.css";

const labels = { declaration: "Декларация", certificate: "Сертификат", other: "Другой документ" } as const;
type Kind = keyof typeof labels;
type ProductDocument = {
  id: string; kind: Kind; document_number: string; title: string | null;
  issued_on: string | null; valid_until: string | null; source_url: string | null;
};
type Draft = {
  kind: Kind; number: string; title: string; issued: string; expires: string; source: string;
};
const emptyDraft: Draft = { kind: "declaration", number: "", title: "", issued: "", expires: "", source: "" };
function secureUrl(value: string | null) {
  if (!value || value.includes("\\")) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
function displayDate(value: string) { return value.split("-").reverse().join("."); }
function label(doc: ProductDocument) {
  return `${labels[doc.kind]} № ${doc.document_number}`;
}
function errorMessage(error: unknown) {
  const code = (error as { code?: string } | null)?.code;
  if (code === "23505") return "Такой документ или связь уже есть. Найдите документ через «Привязать существующий».";
  if (code === "42501") return "Недостаточно прав для изменения документов.";
  return "Не удалось сохранить изменение. Попробуйте ещё раз.";
}

export default function ProductDocuments({ productId }: { productId: string }) {
  const [open, setOpen] = useState(false);
  const [docs, setDocs] = useState<ProductDocument[] | null>(null);
  const [canWrite, setCanWrite] = useState(false);
  const [mode, setMode] = useState<"create" | "link" | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<ProductDocument[]>([]);
  const [searching, setSearching] = useState(false);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setLoadFailed(false);
    void Promise.all([
      supabase.from("erp_product_document_links")
        .select("erp_product_documents(id,kind,document_number,title,issued_on,valid_until,source_url)")
        .eq("product_id", productId).order("created_at").abortSignal(controller.signal),
      supabase.rpc("erp_is_admin").abortSignal(controller.signal),
    ]).then(([links, admin]) => {
      if (controller.signal.aborted) return;
      setLoading(false);
      setCanWrite(!admin.error && admin.data === true);
      if (links.error) { setLoadFailed(true); return; }
      const records = (links.data ?? []) as unknown as { erp_product_documents: ProductDocument | null }[];
      setDocs(records.flatMap(record => record.erp_product_documents ? [record.erp_product_documents] : []));
    }).catch(() => { if (!controller.signal.aborted) { setLoading(false); setLoadFailed(true); } });
    return () => controller.abort();
  }, [open, productId, reload]);

  useEffect(() => {
    const number = query.trim();
    if (mode !== "link" || number.length < 2) return;
    const controller = new AbortController();
    setSearching(true);
    const timer = window.setTimeout(() => {
      const term = number.replace(/[\\%_*]/g, character => "\\" + character);
      void supabase.from("erp_product_documents")
        .select("id,kind,document_number,title,issued_on,valid_until,source_url")
        .ilike("document_number", `%${term}%`).order("document_number").limit(12).abortSignal(controller.signal)
        .then(result => {
          if (controller.signal.aborted) return;
          setSearching(false);
          if (result.error) { setError("Не удалось найти документы. Попробуйте ещё раз."); return; }
          setMatches((result.data ?? []) as ProductDocument[]);
        });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [mode, query]);

  function chooseMode(value: typeof mode) {
    setMode(value); setError(""); setNote(""); setQuery(""); setMatches([]); setSearching(false);
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy || !canWrite) return;
    setError(""); setNote("");
    if (!draft.number.trim()) { setError("Укажите номер документа."); return; }
    const url = secureUrl(draft.source.trim());
    if (draft.source.trim() && !url) { setError("Укажите действующую HTTPS-ссылку без логина и пароля."); return; }
    if (draft.issued && draft.expires && draft.issued > draft.expires) { setError("Дата окончания не может быть раньше даты выдачи."); return; }
    setBusy(true);
    try {
      const { error: resultError } = await supabase.rpc("erp_add_product_document", {
        p_product_id: productId, p_kind: draft.kind, p_number: draft.number.trim(),
        p_title: draft.title.trim() || null, p_issued_on: draft.issued || null,
        p_valid_until: draft.expires || null, p_source_url: url,
      });
      if (resultError) throw resultError;
      setDraft(emptyDraft);
      chooseMode(null);
      setNote("Документ добавлен к изделию.");
      setReload(value => value + 1);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  async function changeLink(doc: ProductDocument, unlink: boolean) {
    if (busy || !canWrite) return;
    if (unlink && !window.confirm("Убрать связь с этим изделием? Сам документ останется в ERP.")) return;
    setBusy(true); setError(""); setNote("");
    try {
      const result = unlink
        ? await supabase.from("erp_product_document_links").delete().eq("product_id", productId).eq("document_id", doc.id)
        : await supabase.from("erp_product_document_links").insert({ product_id: productId, document_id: doc.id });
      if (result.error) throw result.error;
      chooseMode(null);
      setNote(unlink ? "Связь с изделием убрана." : "Документ привязан к изделию.");
      setReload(value => value + 1);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  function field(key: keyof Draft, title: string, type: "text" | "date" | "url" = "text", maxLength?: number, required = false) {
    return <label>{title}<input type={type} maxLength={maxLength} required={required}
      value={draft[key]} onChange={e => setDraft(value => ({ ...value, [key]: e.target.value }))} /></label>;
  }

  return <details className="erp-product-disclosure erp-product-docs" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Документы{docs !== null ? ` · ${docs.length}` : ""}</summary>
    {loading && docs === null && <p role="status">Загружаю документы…</p>}
    {loadFailed && <p role="alert">Не удалось загрузить документы. <button type="button" onClick={() => setReload(value => value + 1)}>Повторить</button></p>}
    {!loadFailed && docs?.length === 0 && <p>К изделию пока не привязано документов.</p>}
    {!loadFailed && !!docs?.length && <ul className="erp-product-docs-list">
      {docs.map(doc => {
        const source = secureUrl(doc.source_url);
        return <li key={doc.id}>
          <div><strong>{label(doc)}</strong>{doc.title && <span>{doc.title}</span>}
            {(doc.issued_on || doc.valid_until) && <small>
              {doc.issued_on && `Выдан: ${displayDate(doc.issued_on)}`}
              {doc.issued_on && doc.valid_until && " · "}
              {doc.valid_until && `Действует до: ${displayDate(doc.valid_until)}`}
            </small>}
          </div>
          <div className="erp-product-docs-actions">
            {source && <a href={source} target="_blank" rel="noopener noreferrer">Открыть источник</a>}
            {canWrite && <button type="button" disabled={busy} onClick={() => void changeLink(doc, true)}>Убрать связь</button>}
          </div>
        </li>;
      })}
    </ul>}
    {canWrite && !loadFailed && docs !== null && <>
      <div className="erp-product-docs-actions">
        <button type="button" aria-pressed={mode === "create"} disabled={busy} onClick={() => chooseMode(mode === "create" ? null : "create")}>Добавить документ</button>
        <button type="button" aria-pressed={mode === "link"} disabled={busy} onClick={() => chooseMode(mode === "link" ? null : "link")}>Привязать существующий</button>
      </div>
      {mode === "create" && <form className="erp-product-docs-form" onSubmit={event => void create(event)}>
        <label>Вид документа<select value={draft.kind} onChange={e => setDraft(value => ({ ...value, kind: e.target.value as Kind }))}>
          {Object.entries(labels).map(([kind, title]) => <option key={kind} value={kind}>{title}</option>)}
        </select></label>
        {field("number", "Номер документа", "text", 140, true)}
        {field("title", "Название", "text", 160)}
        {field("issued", "Дата выдачи", "date")}
        {field("expires", "Действует до", "date")}
        {field("source", "Ссылка на документ", "url", 2048)}
        <div><button type="submit" disabled={busy}>Сохранить и привязать</button></div>
      </form>}
      {mode === "link" && <div className="erp-product-docs-lookup">
        <label>Поиск по номеру документа<input type="search" value={query} maxLength={140}
          onChange={event => { setQuery(event.target.value); setMatches([]); setError(""); setSearching(event.target.value.trim().length >= 2); }} /></label>
        {query.trim().length < 2 ? <small>Введите хотя бы два символа номера.</small>
          : searching ? <small role="status">Ищу…</small> : !matches.length && !error && <small>Документы не найдены.</small>}
        {!!matches.length && <ul className="erp-product-docs-list">{matches.map(doc => {
          const linked = docs.some(existing => existing.id === doc.id);
          return <li key={doc.id}><div><strong>{label(doc)}</strong>{doc.title && <span>{doc.title}</span>}</div>
            <button type="button" disabled={linked || busy} onClick={() => void changeLink(doc, false)}>{linked ? "Уже привязан" : "Привязать"}</button>
          </li>;
        })}</ul>}
      </div>}
    </>}
    {error && <p role="alert">{error}</p>}
    {note && <p role="status">{note}</p>}
  </details>;
}
