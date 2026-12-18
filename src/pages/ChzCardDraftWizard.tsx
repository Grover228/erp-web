import { useState } from "react";
import { supabase } from "../supabase";

const variants = ["42-44", "46-48", "50", "52", "54", "56", "58"];
const pilotArticles = ["cyan", "pink"].flatMap((color) => variants.map((size) => `bini-${color}-${size}`));

type Product = {
  id: string; article: string; name: string; gtin: string | null; tnved: string | null; brand: string | null;
  color_name: string | null; size_name: string | null; composition: string | null;
};
type Draft = {
  id: string; article: string; name: string; gtin: string;
  tnved: string; brand: string; color: string; size: string; composition: string; declaration: string;
};
type Editable = Exclude<keyof Draft, "id" | "article" | "gtin">;
const fields: [Editable, string][] = [
  ["name", "Название"], ["tnved", "ТН ВЭД"], ["brand", "Марка"], ["color", "Цвет"],
  ["size", "Размер"], ["composition", "Состав"], ["declaration", "Декларация"],
];
const fieldStyle = { width: "100%", border: "1px solid #cbd5e1", borderRadius: 6, padding: "6px 8px" };

function toDraft(product: Product): Draft {
  const suffix = product.article.replace(/^bini-(?:cyan|pink)-/, "");
  const color = product.color_name || (product.article.startsWith("bini-cyan-") ? "васильковый" : "пыльная роза");
  return {
    id: product.id, article: product.article,
    name: `Шапка бини, ${color}, размер ${product.size_name || suffix}`,
    gtin: product.gtin || "", tnved: product.tnved || "", brand: product.brand || "СТРИТСТРИМ",
    color, size: product.size_name || suffix, composition: product.composition || "",
    declaration: "ЕАЭС N RU Д-RU.РА05.В.09571/26",
  };
}

export default function ChzCardDraftWizard({ mappedProductIds }: { mappedProductIds?: string[] }) {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const mapped = new Set(mappedProductIds || []);
  const rows = drafts.filter((row) => !mapped.has(row.id));
  const withGtin = rows.filter((row) => row.gtin).length;
  const fieldsMissing = rows.filter((row) => fields.some(([key]) => !row[key].trim())).length;

  async function prepare() {
    setPending(true);
    setError("");
    try {
      const { data, error: queryError } = await supabase.from("products")
        .select("id,article,name,gtin,tnved,brand,color_name,size_name,composition")
        .eq("is_active", true)
        .in("article", pilotArticles);
      if (queryError) throw queryError;
      const byArticle = new Map<string, Product>();
      for (const item of (data || []) as Product[]) {
        if (!pilotArticles.includes(item.article)) continue;
        if (byArticle.has(item.article)) throw new Error(`В ERP найден дубль артикула ${item.article}.`);
        byArticle.set(item.article, item);
      }
      setMissing(pilotArticles.filter((article) => !byArticle.has(article)));
      setDrafts(pilotArticles.flatMap((article) => {
        const product = byArticle.get(article);
        return product ? [toDraft(product)] : [];
      }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось прочитать товары ERP.");
    } finally {
      setPending(false);
    }
  }

  return (
    <details style={{border: "1px solid #e2e8f0", borderRadius: 10, padding: 12}}>
      <summary style={{cursor: "pointer", fontWeight: 800}}>Черновики карточек · цветные бини</summary>
      <p style={{color: "#475569", margin: "8px 0"}}>
        Проверка данных перед регистрацией. Здесь ничего не отправляется и не сохраняется в каталоге.
        Техкарты, партии и складские остатки не используются. Розовые 36–40 исключены.
      </p>
      {!drafts.length && <button type="button" onClick={() => void prepare()} disabled={pending} style={{ ...fieldStyle, width: "auto" }}>
        {pending ? "Читаю товары ERP…" : "Подготовить 14 артикулов"}
      </button>}
      {error && <p role="alert">{error}</p>}
      {!!missing.length && <p role="status">Не найдены среди активных товаров ERP: {missing.join(", ")}.</p>}
      {!!drafts.length && <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
        <p role="status" style={{ margin: 0 }}>
          Черновиков: {rows.length}. Без записанного GTIN: {rows.length - withGtin}. Не заполнены поля: {fieldsMissing}.
          {mappedProductIds ? ` Уже привязано и исключено: ${drafts.length - rows.length}.` : " Для проверки существующих связей загрузи Национальный каталог ниже."}
        </p>
        {rows.map((row) => <details key={row.id} style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 8 }}>
          <summary style={{ cursor: "pointer" }}>{row.article} · {row.color}, {row.size} · {row.gtin ? `GTIN в ERP: ${row.gtin}` : "GTIN не записан"}</summary>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))", gap: 9, marginTop: 8 }}>
            {fields.map(([key, label]) => (
              <label key={key} style={{ fontSize: 13 }}>
                {label}
                <input style={fieldStyle} value={row[key]} onChange={(event) => {
                  const value = event.currentTarget.value;
                  setDrafts((previous) => previous.map((item) => item.id === row.id ? { ...item, [key]: value } : item));
                }} />
              </label>
            ))}
          </div>
        </details>)}
      </div>}
    </details>
  );
}
