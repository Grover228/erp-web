import { useEffect, useMemo, useState } from "react";
import type { ProductItem, TechCardItem } from "../../Production";
import FabricSourcePicker from "./FabricSourcePicker";
import ProductionAvailabilityPreview from "./ProductionAvailabilityPreview";
import ProductionRecoveryNotice from "./ProductionRecoveryNotice";
import type {StockPreviewRow} from "./createProductionOrder";
import type { FabricSource } from "./createProductionOrder";

type ProductionCreateOrderModalProps = {
  products: ProductItem[];
  techCards: TechCardItem[];
  selectedProductId: string;
  quantity: string;
  comment: string;
  fabricSource: FabricSource;
  onFabricSourceChange: (value: FabricSource) => void;
  creating: boolean;
  serverRows?: StockPreviewRow[]|null;
  onClearServerRows?:()=>void;
  chzOrderEnabled: boolean;
  chzMappingLoading: boolean;
  chzMapping: {
    gtin: string;
    good_name?: string | null;
    good_status?: string | null;
  } | null;
  onClose: () => void;
  onSubmit: (event: React.FormEvent) => void;
  onProductChange: (productId: string) => void;
  onQuantityChange: (value: string) => void;
  onCommentChange: (value: string) => void;
  onChzOrderEnabledChange: (value: boolean) => void;
};

export default function ProductionCreateOrderModal({
  products,
  techCards,
  selectedProductId,
  quantity,
  comment,
  fabricSource,
  onFabricSourceChange,
  creating,
  serverRows,
  onClearServerRows,
  chzOrderEnabled,
  chzMappingLoading,
  chzMapping,
  onClose,
  onSubmit,
  onProductChange,
  onQuantityChange,
  onCommentChange,
  onChzOrderEnabledChange,
}: ProductionCreateOrderModalProps) {
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const isMobile = useIsMobile();

  const activeTechCardProductIds = useMemo(() => {
    return new Set(
      techCards
        .filter((card) => card.is_active)
        .map((card) => card.product_id),
    );
  }, [techCards]);

  const productsWithActiveTechCards = useMemo(() => {
    return products.filter((product) => activeTechCardProductIds.has(product.id));
  }, [products, activeTechCardProductIds]);

  const productCategories = useMemo(() => {
    const categories = new Set<string>();

    productsWithActiveTechCards.forEach((product) => {
      const name = product.name.trim();
      const firstWord = name.split(/\\s+/)[0];
      if (firstWord) categories.add(firstWord);
    });

    return Array.from(categories).sort((a, b) => a.localeCompare(b, "ru"));
  }, [productsWithActiveTechCards]);

  const filteredProducts = useMemo(() => {
    const query = search.trim().toLowerCase();

    return productsWithActiveTechCards.filter((product) => {
      const matchesCategory =
        categoryFilter === "all" ||
        product.name.toLowerCase().startsWith(categoryFilter.toLowerCase());

      if (!matchesCategory) return false;
      if (!query) return true;

      return [product.name, product.article || ""]
        .join(" ")
        .toLowerCase()
        .includes(query);
    });
  }, [productsWithActiveTechCards, search, categoryFilter]);

  const selectedProduct =
    productsWithActiveTechCards.find((item) => item.id === selectedProductId) ||
    null;

  const selectedTechCard =
    techCards.find(
      (item) => item.product_id === selectedProductId && item.is_active,
    ) || null;

  const visibleProducts = filteredProducts.slice(0, 12);


  return (
    <div onClick={onClose} style={modalOverlayStyleFor(isMobile)}>
      <div onClick={(event) => event.stopPropagation()} style={modalBoxStyleFor(isMobile)}>
        <div style={modalHeaderStyleFor(isMobile)}>
          <div>
            <div style={modalTitleStyleFor(isMobile)}>Создать производственное задание</div>
            <div style={{ marginTop: 4, color: "#64748b", fontSize: isMobile ? 13 : 16, lineHeight: 1.45 }}>
              Выбери изделие с активной техкартой и укажи количество.
            </div>
          </div>

          <button type="button" onClick={onClose} style={closeButtonStyle}>
            ×
          </button>
        </div>

        <form onSubmit={onSubmit} style={{ display: "grid", gap: isMobile ? 11 : 14 }}>
          <ProductionRecoveryNotice
            canRestore={p=>p.planId===null&&techCards.some(c=>c.id===p.cardId&&c.is_active)}
            legend={p=>techCards.find(c=>c.id===p.cardId)?.name||"Предыдущая техкарта"}
            onRestore={p=>{const c=techCards.find(x=>x.id===p.cardId&&x.is_active);if(c){onProductChange(c.product_id);onQuantityChange(String(p.quantity));onFabricSourceChange(p.source);onCommentChange(p.comment)}}}
          />
          <Field label="Изделие">
            <div style={{ position: "relative" }}>
              <span style={searchIconStyle}>⌕</span>
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Название, артикул, цвет или размер..."
                autoFocus
                style={{ ...inputStyle, width: "100%", boxSizing: "border-box", paddingLeft: 38 }}
              />
            </div>
          </Field>

          {productCategories.length > 1 && (
            <div style={categoryRowStyleFor(isMobile)}>
              <button
                type="button"
                onClick={() => setCategoryFilter("all")}
                style={categoryButtonStyle(categoryFilter === "all")}
              >
                Все
              </button>
              {productCategories.slice(0, 7).map((category) => (
                <button
                  key={category}
                  type="button"
                  onClick={() => setCategoryFilter(category)}
                  style={categoryButtonStyle(categoryFilter === category)}
                >
                  {category}
                </button>
              ))}
            </div>
          )}

          <div style={productListStyleFor(isMobile)}>
            <div style={productListHeaderStyle}>
              <span>Изделия с активной техкартой</span>
              <span>{filteredProducts.length}</span>
            </div>

            {visibleProducts.length === 0 ? (
              <div style={emptyProductStyle}>
                По этому запросу изделий с активной техкартой не найдено.
              </div>
            ) : (
              <div style={{ display: "grid", gap: 6 }}>
                {visibleProducts.map((product) => {
                  const active = product.id === selectedProductId;
                  const techCard =
                    techCards.find(
                      (card) => card.product_id === product.id && card.is_active,
                    ) || null;

                  return (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() => onProductChange(product.id)}
                      style={productRowStyle(active, isMobile)}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={productNameStyle}>{product.name}</div>
                        <div style={productMetaStyle}>
                          {product.article || "Без артикула"}
                          {techCard ? ` · ${techCard.name}` : ""}
                        </div>
                      </div>
                      {!isMobile && (
                        <div style={active ? selectedMarkStyle : chooseMarkStyle}>
                          {active ? "✓ Выбрано" : "Выбрать"}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {filteredProducts.length > visibleProducts.length && (
              <div style={moreHintStyle}>
                Показаны первые {visibleProducts.length}. Уточни поиск, чтобы быстрее найти изделие.
              </div>
            )}
          </div>

          {selectedProduct && (
            <div style={selectedProductStyleFor(isMobile)}>
              <div>
                <div style={{ fontSize: 12, color: "#64748b", fontWeight: 700 }}>
                  Выбрано
                </div>
                <div style={{ marginTop: 3, fontWeight: 850, color: "#0f172a" }}>
                  {selectedProduct.name}
                </div>
                <div style={{ marginTop: 3, color: "#64748b", fontSize: 13 }}>
                  {selectedProduct.article || "Без артикула"}
                </div>
              </div>
              <div style={techCardBadgeStyleFor(isMobile)}>
                ✓ {isMobile
                  ? "Активная техкарта"
                  : selectedTechCard
                    ? selectedTechCard.name
                    : "Активная техкарта"}
              </div>
            </div>
          )}

          {selectedProduct && (
            <div
              style={{
                border: chzMapping ? "1px solid #bbf7d0" : "1px solid #fed7aa",
                background: chzMapping ? "#f0fdf4" : "#fff7ed",
                borderRadius: 14,
                padding: isMobile ? 11 : 13,
                display: "grid",
                gap: 9,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 900, color: "#0f172a" }}>
                    Честный ЗНАК
                  </div>
                  <div style={{ marginTop: 3, fontSize: 12, color: "#64748b" }}>
                    Производственное задание будет связано с заказом кодов маркировки.
                  </div>
                </div>
                {chzMapping && (
                  <div style={{ borderRadius: 999, padding: "5px 9px", background: "#dcfce7", color: "#166534", fontSize: 12, fontWeight: 850 }}>
                    GTIN найден
                  </div>
                )}
              </div>

              {chzMappingLoading ? (
                <div style={{ color: "#64748b", fontSize: 13 }}>Проверяю связь изделия с Национальным каталогом…</div>
              ) : chzMapping ? (
                <>
                  <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "minmax(140px,0.55fr) minmax(220px,1.45fr)", gap: 8 }}>
                    <div>
                      <div style={{ color: "#64748b", fontSize: 11, fontWeight: 750 }}>GTIN</div>
                      <div style={{ marginTop: 2, fontFamily: "monospace", fontWeight: 850, color: "#0f172a" }}>{chzMapping.gtin}</div>
                    </div>
                    <div>
                      <div style={{ color: "#64748b", fontSize: 11, fontWeight: 750 }}>Карточка ЧЗ</div>
                      <div style={{ marginTop: 2, fontWeight: 800, color: "#0f172a" }}>{chzMapping.good_name || "Связанная карточка"}</div>
                    </div>
                  </div>

                  <label style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={chzOrderEnabled}
                      onChange={(event) => onChzOrderEnabledChange(event.target.checked)}
                      style={{ width: 18, height: 18, marginTop: 1 }}
                    />
                    <span style={{ display: "grid", gap: 2 }}>
                      <strong style={{ color: "#0f172a", fontSize: 13 }}>
                        Подготовить заказ ЧЗ вместе с производственным заданием
                      </strong>
                      <span style={{ color: "#64748b", fontSize: 12 }}>
                        Изделий: <b>{Math.max(0, Number(quantity || 0))}</b> шт. ERP учтёт свободные коды и текущие партии; черновик создаётся только на недостающее количество. Подпись и отправка отдельно.
                      </span>
                    </span>
                  </label>
                </>
              ) : (
                <div style={{ color: "#9a3412", fontSize: 13, lineHeight: 1.45 }}>
                  Для этого изделия GTIN пока не связан. Производственное задание создать можно, но заказ ЧЗ автоматически подготовлен не будет.
                </div>
              )}
            </div>
          )}

          <div
            style={{
              display: "grid",
              gridTemplateColumns: isMobile ? "1fr" : "minmax(180px, 0.7fr) minmax(240px, 1.3fr)",
              gap: isMobile ? 10 : 12,
            }}
          >
            <Field label="Количество изделий">
              <input
                value={quantity}
                onChange={(event) => onQuantityChange(event.target.value)}
                type="number"
                min="1"
                step="1"
                placeholder="Например: 50"
                style={{ ...inputStyle, width: "100%", boxSizing: "border-box" }}
              />
            </Field>

            <Field label="Комментарий">
              <input
                value={comment}
                onChange={(event) => onCommentChange(event.target.value)}
                placeholder="Необязательно"
                style={{ ...inputStyle, width: "100%", boxSizing: "border-box" }}
              />
            </Field>
          </div>

          <FabricSourcePicker
            product={selectedProduct}
            source={fabricSource}
            onSourceChange={onFabricSourceChange}
          />
          <ProductionAvailabilityPreview card={selectedTechCard?.id||null} source={fabricSource} quantity={quantity} serverRows={serverRows} onClearServerRows={onClearServerRows}/>

          <div style={footerStyleFor(isMobile)}>
            <div style={{ color: "#64748b", fontSize: 12 }}>
              Показаны только изделия с активной техкартой: {productsWithActiveTechCards.length}
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 10,
                width: isMobile ? "100%" : "auto",
              }}
            >
              <button
                type="button"
                onClick={onClose}
                style={{
                  ...secondaryBlueButtonStyle(),
                  flex: isMobile ? 1 : undefined,
                }}
              >
                Отмена
              </button>

              <button
                type="submit"
                disabled={creating || !selectedProductId || !quantity}
                style={{
                  ...primaryBlueButtonStyle,
                  flex: isMobile ? 1.4 : undefined,
                  opacity: creating || !selectedProductId || !quantity ? 0.55 : 1,
                  cursor: creating || !selectedProductId || !quantity ? "not-allowed" : "pointer",
                }}
              >
                {creating ? "Создание..." : "Создать задание"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}


function useIsMobile() {
  const getMatches = () =>
    typeof window !== "undefined" && window.matchMedia("(max-width: 700px)").matches;

  const [isMobile, setIsMobile] = useState(getMatches);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const media = window.matchMedia("(max-width: 700px)");
    const handleChange = () => setIsMobile(media.matches);

    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  });

  return isMobile;
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label style={{ display: "grid", gap: 6 }}>
      <span style={{ fontSize: 13, fontWeight: 700, color: "#334155" }}>
        {label}
      </span>
      {children}
    </label>
  );
}

function secondaryBlueButtonStyle(): React.CSSProperties {
  return {
    background: "#eff6ff",
    color: "#1d4ed8",
    border: "1px solid #bfdbfe",
    borderRadius: 10,
    padding: "12px 14px",
    cursor: "pointer",
    fontWeight: 700,
  };
}

const primaryBlueButtonStyle: React.CSSProperties = {
  background: "#2563eb",
  color: "#fff",
  border: "none",
  borderRadius: 10,
  padding: "12px 16px",
  cursor: "pointer",
  fontWeight: 700,
};

function modalOverlayStyleFor(isMobile: boolean): React.CSSProperties {
  return {
    position: "fixed",
    inset: 0,
    background: "rgba(15, 23, 42, 0.45)",
    zIndex: 10000,
    display: "flex",
    alignItems: isMobile ? "stretch" : "center",
    justifyContent: "center",
    padding: isMobile ? 0 : 20,
  };
}

function modalBoxStyleFor(isMobile: boolean): React.CSSProperties {
  return {
    width: "100%",
    maxWidth: isMobile ? "none" : 760,
    maxHeight: isMobile ? "100dvh" : "calc(100vh - 40px)",
    overflowY: "auto",
    background: "#ffffff",
    borderRadius: isMobile ? 0 : 20,
    border: isMobile ? "none" : "1px solid #dbeafe",
    boxShadow: isMobile ? "none" : "0 20px 40px rgba(15, 23, 42, 0.18)",
    padding: isMobile ? "14px 14px 20px" : 20,
    boxSizing: "border-box",
  };
}

function modalHeaderStyleFor(isMobile: boolean): React.CSSProperties {
  return {
    display: "flex",
    justifyContent: "space-between",
    gap: 12,
    alignItems: "flex-start",
    marginBottom: isMobile ? 12 : 16,
  };
}

function modalTitleStyleFor(isMobile: boolean): React.CSSProperties {
  return {
    fontSize: isMobile ? 21 : 24,
    lineHeight: 1.15,
    fontWeight: 700,
    color: "#111827",
  };
}

const closeButtonStyle: React.CSSProperties = {
  width: 42,
  height: 42,
  borderRadius: 12,
  border: "1px solid #cbd5e1",
  background: "#ffffff",
  cursor: "pointer",
  fontSize: 20,
  color: "#0f172a",
};

const searchIconStyle: React.CSSProperties = {
  position: "absolute",
  left: 13,
  top: "50%",
  transform: "translateY(-50%)",
  color: "#94a3b8",
  pointerEvents: "none",
};

function categoryRowStyleFor(isMobile: boolean): React.CSSProperties {
  return {
    display: "flex",
    gap: 7,
    flexWrap: isMobile ? "nowrap" : "wrap",
    overflowX: isMobile ? "auto" : "visible",
    paddingBottom: isMobile ? 3 : 0,
    scrollbarWidth: "none",
  };
}

function categoryButtonStyle(active: boolean): React.CSSProperties {
  return {
    border: active ? "1px solid #93c5fd" : "1px solid #dbe3ef",
    borderRadius: 999,
    background: active ? "#eff6ff" : "#ffffff",
    color: active ? "#1d4ed8" : "#475569",
    padding: "7px 11px",
    cursor: "pointer",
    fontSize: 12,
    fontWeight: 750,
  };
}

function productListStyleFor(isMobile: boolean): React.CSSProperties {
  return {
    border: "1px solid #dbeafe",
    borderRadius: 14,
    background: "#f8fbff",
    padding: isMobile ? 8 : 10,
    maxHeight: isMobile ? 245 : 330,
    overflowY: "auto",
  };
}

const productListHeaderStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 12,
  color: "#64748b",
  fontSize: 12,
  fontWeight: 750,
  padding: "2px 3px 8px",
};

function productRowStyle(active: boolean, isMobile: boolean): React.CSSProperties {
  return {
    width: "100%",
    display: "flex",
    justifyContent: "space-between",
    gap: 12,
    alignItems: "center",
    textAlign: "left",
    border: active ? "1px solid #60a5fa" : "1px solid #e2e8f0",
    borderRadius: 11,
    background: active ? "#eff6ff" : "#ffffff",
    padding: isMobile ? "9px 10px" : "10px 12px",
    cursor: "pointer",
    boxShadow: active ? "0 0 0 2px rgba(96, 165, 250, 0.10)" : "none",
  };
}

const productNameStyle: React.CSSProperties = {
  color: "#0f172a",
  fontWeight: 800,
  fontSize: 14,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const productMetaStyle: React.CSSProperties = {
  color: "#64748b",
  fontSize: 12,
  marginTop: 3,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const chooseMarkStyle: React.CSSProperties = {
  color: "#2563eb",
  fontSize: 12,
  fontWeight: 750,
  whiteSpace: "nowrap",
};

const selectedMarkStyle: React.CSSProperties = {
  color: "#15803d",
  fontSize: 12,
  fontWeight: 800,
  whiteSpace: "nowrap",
};

const emptyProductStyle: React.CSSProperties = {
  padding: 18,
  textAlign: "center",
  color: "#64748b",
  fontSize: 13,
};

const moreHintStyle: React.CSSProperties = {
  padding: "9px 4px 2px",
  color: "#64748b",
  fontSize: 12,
};

function selectedProductStyleFor(isMobile: boolean): React.CSSProperties {
  return {
    display: "flex",
    justifyContent: "space-between",
    alignItems: isMobile ? "flex-start" : "center",
    gap: isMobile ? 8 : 12,
    flexDirection: isMobile ? "column" : "row",
    flexWrap: "wrap",
    padding: isMobile ? 10 : 12,
    border: "1px solid #bbf7d0",
    borderRadius: 12,
    background: "#f0fdf4",
  };
}

function techCardBadgeStyleFor(isMobile: boolean): React.CSSProperties {
  return {
    borderRadius: 999,
    padding: isMobile ? "5px 8px" : "7px 10px",
    background: "#dcfce7",
    color: "#166534",
    fontSize: 12,
    fontWeight: 800,
    maxWidth: "100%",
    boxSizing: "border-box",
  };
}

function footerStyleFor(isMobile: boolean): React.CSSProperties {
  return {
    display: "flex",
    flexDirection: isMobile ? "column" : "row",
    justifyContent: "space-between",
    alignItems: isMobile ? "stretch" : "center",
    gap: isMobile ? 10 : 12,
    flexWrap: "wrap",
    borderTop: "1px solid #e2e8f0",
    paddingTop: isMobile ? 11 : 14,
  };
}

const inputStyle: React.CSSProperties = {
  height: 44,
  borderRadius: 10,
  border: "1px solid #cbd5e1",
  padding: "0 12px",
  fontSize: 15,
  background: "#ffffff",
  color: "#0f172a",
  outline: "none",
};

const hintStyle: React.CSSProperties = {
  marginTop: 6,
  color: "#64748b",
  fontSize: 13,
};
