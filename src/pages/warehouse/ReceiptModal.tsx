import { useEffect, useState } from "react";
import { supabase } from "../../supabase";
import LinkedDocumentsModal from "../purchases/LinkedDocumentsModal";
import { makeReceiptSupplierPatch, type ReceiptSupplierChoice } from "./receiptSupplier";

export type PurchaseItemType = "material" | "consumable" | "product" | "resale_product";

export type SupplierReceipt = {
  id: string;
  supplier_order_id: string | null;
  receipt_number: string | null;
  receipt_date: string;
  supplier_id: string | null;
  supplier_name: string | null;
  status: string;
  comment: string | null;
  total_amount: number;
  delivery_cost?: number | null;
  delivery_distribution?: "amount" | "quantity" | null;
  landed_total_amount?: number | null;
  created_at: string | null;
};

export type SupplierReceiptItem = {
  id: string;
  item_type: PurchaseItemType;
  item_id: string | null;
  material_id: string | null;
  consumable_id: string | null;
  product_id: string | null;
  quantity: number;
  price: number;
  amount: number;
  allocated_delivery_cost?: number | null;
  landed_unit_cost?: number | null;
  landed_amount?: number | null;
  thread_gross_sample_g?: number | null;
  thread_net_quantity_g?: number | null;
  thread_avg_price_after?: number | null;
  materials?: {
    name: string | null;
    article: string | null;
    color_id: string | null;
  } | null;
  consumables?: {
    name: string | null;
    article: string | null;
  } | null;
  products?: {
    name: string | null;
    article: string | null;
  } | null;
  items?: {
    name: string | null;
    article: string | null;
  } | null;
};

export type Color = {
  id: string;
  name: string;
  hex: string | null;
};

type DocumentType = "supplier_order" | "supplier_receipt" | "supplier_payment";

type ReceiptItemDraft = {
  id: string;
  item_type: PurchaseItemType;
  item_id: string;
  material_id: string;
  consumable_id: string;
  product_id: string;
  quantity: string;
  price: string;
};

type ReceiptModalProps = {
  receipt: SupplierReceipt;
  colors: Color[];
  onClose: () => void;
  onSaved: () => void;
  onOpenDocument?: (type: DocumentType, id: string) => void;
};

function receiptItemToDraft(item: SupplierReceiptItem): ReceiptItemDraft {
  return {
    id: item.id,
    item_type: item.item_type,
    item_id: item.item_id || "",
    material_id: item.material_id || "",
    consumable_id: item.consumable_id || "",
    product_id: item.product_id || "",
    quantity: String(item.quantity ?? 0),
    price: String(item.price ?? 0),
  };
}

export default function ReceiptModal({
  receipt,
  colors,
  onClose,
  onSaved,
  onOpenDocument,
}: ReceiptModalProps) {
  const [items, setItems] = useState<SupplierReceiptItem[]>([]);
  const [draftItems, setDraftItems] = useState<ReceiptItemDraft[]>([]);
  const [receiptDate, setReceiptDate] = useState(receipt.receipt_date || "");
  const [supplierChoice, setSupplierChoice] = useState<ReceiptSupplierChoice>({ mode: "unchanged" });
  const [counterparties, setCounterparties] = useState<{ id: string; name: string }[]>([]);
  const [supplierListStatus, setSupplierListStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [comment, setComment] = useState(receipt.comment || "");
  const [deliveryCost, setDeliveryCost] = useState(String(receipt.delivery_cost || 0));
  const [deliveryDistribution, setDeliveryDistribution] = useState<"amount" | "quantity">(
    receipt.delivery_distribution === "quantity" ? "quantity" : "amount",
  );

  const [threadMode, setThreadMode] = useState<"checking"|"active"|"inactive"|"error">("checking");
  const [threadSamples,setThreadSamples] = useState<Record<string,string>>({});
  const blackThreadId="b5212790-b36c-4a0c-b07f-8a502b4e4e95";
  const gramThreadId="aa5a0264-1dd0-4e41-a93b-084766ce910d";
  const threadRows=items.filter(item=>item.consumable_id===blackThreadId);
  const hasThreadRows=threadRows.length>0;
  useEffect(()=>{
    let cancelled=false;
    setThreadMode("checking");
    setThreadSamples({});
    void (async()=>{
      try {
        const {data,error}=await supabase.from("consumables").select("id").eq("id",gramThreadId).eq("is_active",true).maybeSingle();
        if(!cancelled) setThreadMode(error?"error":data?"active":"inactive");
      } catch { if(!cancelled) setThreadMode("error"); }
    })();
    return ()=>{cancelled=true;};
  },[receipt.id]);
  const threadSamplesValid=threadRows.every(item=>{
    const n=Number(threadSamples[item.id]?.trim().replace(",","."));
    return Number.isInteger(Number(item.quantity)) && Number(item.quantity)>0 && Number.isFinite(n)&&n>14&&n<=10000;
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [posting, setPosting] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [currentReceipt, setCurrentReceipt] = useState(receipt);
  const [isLinkedDocumentsModalOpen, setIsLinkedDocumentsModalOpen] =
    useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setCurrentReceipt(receipt);
    setReceiptDate(receipt.receipt_date || "");
    setSupplierChoice({ mode: "unchanged" });
    setComment(receipt.comment || "");
    setDeliveryCost(String(receipt.delivery_cost || 0));
    setDeliveryDistribution(
      receipt.delivery_distribution === "quantity" ? "quantity" : "amount",
    );
    loadItems();
  }, [receipt.id]);

  // Linked receipts inherit their supplier from the original order. A standalone
  // draft can pick an active counterparty or retain its historical free-text name.
  useEffect(() => {
    if (!isEditing || currentReceipt.supplier_order_id) return;
    let ignored = false;
    setSupplierListStatus("loading");
    void (async () => {
      try {
        const { data, error } = await supabase.from("counterparties")
          .select("id,name,group_name,type")
          .eq("is_active", true)
          .order("name");
        if (error) throw error;
        if (!ignored) {
          const all = (data || []).filter((item) => item.name?.trim());
          const supplierRoles = new Set(["supplier", "поставщик"]);
          const rank = (item: { group_name: string | null; type: string | null }) =>
            supplierRoles.has((item.group_name || item.type || "").trim().toLowerCase()) ? 0 : 1;
          setCounterparties(all.sort((a, b) => rank(a) - rank(b)
            || a.name.localeCompare(b.name, "ru", { sensitivity: "base" })));
          setSupplierListStatus("ready");
        }
      } catch {
        if (!ignored) setSupplierListStatus("error");
      }
    })();
    return () => { ignored = true; };
  }, [isEditing, currentReceipt.id, currentReceipt.supplier_order_id]);

  async function loadItems() {
    try {
      setLoading(true);
      setError("");

      const { data, error } = await supabase
        .from("supplier_receipt_items")
        .select(
          `
          *,
          materials(name, article, color_id),
          consumables(name, article),
          products(name, article),
          items(name, article)
        `,
        )
        .eq("supplier_receipt_id", receipt.id)
        .order("created_at", { ascending: true });

      if (error) throw error;

      const loadedItems = (data as SupplierReceiptItem[]) || [];

      setItems(loadedItems);
      setDraftItems(loadedItems.map(receiptItemToDraft));
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Ошибка загрузки позиций приёмки",
      );
    } finally {
      setLoading(false);
    }
  }

  function startEdit() {
    setReceiptDate(currentReceipt.receipt_date || "");
    setSupplierChoice({ mode: "unchanged" });
    setComment(currentReceipt.comment || "");
    setDeliveryCost(String(currentReceipt.delivery_cost || 0));
    setDeliveryDistribution(
      currentReceipt.delivery_distribution === "quantity" ? "quantity" : "amount",
    );
    setDraftItems(items.map(receiptItemToDraft));
    setIsEditing(true);
    setError("");
  }

  function cancelEdit() {
    setIsEditing(false);
    setError("");
  }

  function updateDraftItem(id: string, patch: Partial<ReceiptItemDraft>) {
    setDraftItems((current) =>
      current.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  }

  function getDraftItemAmount(item: ReceiptItemDraft) {
    const quantity = Number(item.quantity) || 0;
    const price = Number(item.price) || 0;
    return quantity * price;
  }

  function getDraftTotalAmount() {
    return draftItems.reduce((sum, item) => sum + getDraftItemAmount(item), 0);
  }

  function getDeliveryCostValue() {
    const value = Number(String(deliveryCost || "0").replace(",", "."));
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  async function saveChanges() {
    try {
      setSaving(true);
      setError("");

      // A posted receipt must never be edited without a stock-safe reversal.
      const { data: latestReceipt, error: statusError } = await supabase
        .from("supplier_receipts")
        .select("status,supplier_order_id")
        .eq("id", receipt.id)
        .single();
      if (statusError) throw statusError;
      if (latestReceipt.status !== "draft") {
        throw new Error("Проведённую приёмку нельзя редактировать. Для исправления требуется безопасное сторнирование.");
      }

      const linkedOrderId = latestReceipt.supplier_order_id as string | null;
      if (supplierChoice.mode !== "unchanged" && linkedOrderId !== currentReceipt.supplier_order_id) {
        throw new Error("Связь приёмки с заказом изменилась. Откройте приёмку заново.");
      }
      let supplierPatch: ReturnType<typeof makeReceiptSupplierPatch>;
      if (supplierChoice.mode === "order" && linkedOrderId) {
        const { data: sourceOrder, error } = await supabase.from("supplier_orders")
          .select("supplier_id,supplier_name").eq("id", linkedOrderId).single();
        if (error) throw error;
        supplierPatch = makeReceiptSupplierPatch(supplierChoice, linkedOrderId, sourceOrder);
      } else if (supplierChoice.mode === "counterparty" && !linkedOrderId) {
        const { data: supplier, error } = await supabase.from("counterparties")
          .select("id,name").eq("id", supplierChoice.id).eq("is_active", true).maybeSingle();
        if (error) throw error;
        supplierPatch = makeReceiptSupplierPatch(supplierChoice, linkedOrderId, undefined, supplier ?? undefined);
      } else {
        supplierPatch = makeReceiptSupplierPatch(supplierChoice, linkedOrderId);
      }

      for (const item of draftItems) {
        const quantity = Number(item.quantity);
        const price = Number(item.price);
        if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(price) || price < 0) {
          throw new Error("У каждой позиции должны быть положительное количество и неотрицательная цена.");
        }
      }

      const totalAmount = getDraftTotalAmount();
      const deliveryCostValue = getDeliveryCostValue();

      let updateReceipt = supabase
        .from("supplier_receipts")
        .update({
          receipt_date: receiptDate,
          ...supplierPatch,
          comment: comment.trim() || null,
          total_amount: totalAmount,
          delivery_cost: deliveryCostValue,
          delivery_distribution: deliveryDistribution,
          landed_total_amount: totalAmount + deliveryCostValue,
          updated_at: new Date().toISOString(),
        })
        .eq("id", receipt.id)
        .eq("status", "draft");
      if (supplierChoice.mode !== "unchanged") {
        updateReceipt = linkedOrderId
          ? updateReceipt.eq("supplier_order_id", linkedOrderId)
          : updateReceipt.is("supplier_order_id", null);
      }
      const { data: savedReceipt, error: receiptError } = await updateReceipt.select("id").maybeSingle();
      if (receiptError) throw receiptError;
      if (!savedReceipt) throw new Error("Черновик приёмки изменился или недоступен. Откройте его заново.");

      for (const item of draftItems) {
        const { error: itemError } = await supabase
          .from("supplier_receipt_items")
          .update({
            quantity: Number(item.quantity),
            price: Number(item.price),
          })
          .eq("id", item.id);
        if (itemError) throw itemError;
      }

      setCurrentReceipt((prev) => ({
        ...prev,
        receipt_date: receiptDate,
        ...supplierPatch,
        comment: comment.trim() || null,
        total_amount: totalAmount,
        delivery_cost: deliveryCostValue,
        delivery_distribution: deliveryDistribution,
        landed_total_amount: totalAmount + deliveryCostValue,
      }));
      setIsEditing(false);
      await loadItems();
      onSaved();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Ошибка сохранения приёмки");
    } finally {
      setSaving(false);
    }
  }

  async function deleteReceipt() {
    if (currentReceipt.status !== "draft") {
      setError("Удалять проведённую приёмку нельзя: она уже повлияла на склад.");
      return;
    }

    const confirmed = window.confirm(
      `Удалить черновик приёмки ${receipt.receipt_number || "без номера"}?`,
    );
    if (!confirmed) return;

    try {
      setDeleting(true);
      setError("");
      const { data: latestReceipt, error: statusError } = await supabase
        .from("supplier_receipts")
        .select("status")
        .eq("id", receipt.id)
        .single();
      if (statusError) throw statusError;
      if (latestReceipt.status !== "draft") {
        throw new Error("Приёмка уже проведена. Удаление запрещено.");
      }
      const { data: existingMovements, error: movementsError } = await supabase
        .from("stock_movements")
        .select("id")
        .eq("source_document_type", "supplier_receipt")
        .eq("source_document_id", receipt.id)
        .limit(1);
      if (movementsError) throw movementsError;
      if (existingMovements && existingMovements.length > 0) {
        throw new Error("У приёмки есть складские движения. Для удаления нужен безопасный откат.");
      }

      // The server-side guard also prevents deleting a receipt with movements.
      const { error } = await supabase
        .from("supplier_receipts")
        .delete()
        .eq("id", receipt.id)
        .eq("status", "draft");
      if (error) throw error;

      onSaved();
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Ошибка удаления приёмки");
    } finally {
      setDeleting(false);
    }
  }

  async function postReceipt() {
    if (posting || currentReceipt.status !== "draft") return;
    if(hasThreadRows&&(threadMode==="checking"||threadMode==="error"||(threadMode==="active"&&!threadSamplesValid))){
      setError("Проверьте режим ниток и укажите вес образца каждой партии.");
      return;
    }

    const confirmed = window.confirm(
      "Провести приёмку? Склад и закупочные цены изменятся только при успешном проведении всех позиций.",
    );
    if (!confirmed) return;

    try {
      setPosting(true);
      setError("");

      // This RPC locks the receipt and performs validation, cost allocation,
      // stock movements and posting in one DB transaction.
      const threadPayload=hasThreadRows&&threadMode==="active"
        ? {p_thread_samples:Object.fromEntries(threadRows.map(item=>[item.id,Number(threadSamples[item.id].trim().replace(",","."))]))}
        : {};
      const { error: postError } = await supabase.rpc("post_supplier_receipt_safe", {
        p_receipt_id: currentReceipt.id,...threadPayload
      });
      if (postError) throw postError;

      setCurrentReceipt((prev) => ({
        ...prev,
        status: "posted",
        landed_total_amount:
          Number(prev.total_amount || 0) + Number(prev.delivery_cost || 0),
      }));
      await loadItems();
      onSaved();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Ошибка проведения приёмки");
    } finally {
      setPosting(false);
    }
  }

  function handleOpenLinkedDocument(type: DocumentType, id: string) {
    if (type === "supplier_receipt" && id === receipt.id) return;

    onOpenDocument?.(type, id);
  }

  function getStatusLabel(status: string) {
    if (status === "draft") return "Черновик";
    if (status === "posted") return "Проведена";
    if (status === "cancelled") return "Отменена";
    return status || "—";
  }

  function getItemName(item: SupplierReceiptItem) {
    if (item.item_type === "material") {
      return item.materials?.name || "Материал";
    }

    if (item.item_type === "consumable") {
      return item.consumables?.name || "Расходник";
    }

    if (item.item_type === "resale_product") {
      return item.items?.name || "Товар для перепродажи";
    }

    return item.products?.name || "Товар";
  }

  function getItemArticle(item: SupplierReceiptItem) {
    if (item.item_type === "material") {
      return item.materials?.article || "";
    }

    if (item.item_type === "consumable") {
      return item.consumables?.article || "";
    }

    if (item.item_type === "resale_product") {
      return item.items?.article || "";
    }

    return item.products?.article || "";
  }

  function getColorById(colorId: string | null | undefined) {
    if (!colorId) return null;
    return colors.find((color) => color.id === colorId) || null;
  }

  function getItemColor(item: SupplierReceiptItem) {
    if (item.item_type !== "material") return null;
    return getColorById(item.materials?.color_id || null);
  }

  function renderColorChip(color: Color | null) {
    if (!color) {
      return <span style={emptyColorChipStyle}>—</span>;
    }

    return (
      <span style={colorChipStyle}>
        <span data-erp-color-swatch=""
          style={{
            ...colorDotStyle,
            background: color.hex || "#e2e8f0",
          }}
        />
        {color.name}
      </span>
    );
  }

  return (
    <div onClick={onClose} style={modalOverlayStyle}>
      <div onClick={(event) => event.stopPropagation()} style={modalStyle}>
        <div style={modalHeaderStyle}>
          <div>
            <div style={modalTitleStyle}>
              Приёмка {currentReceipt.receipt_number || "Черновик"}
            </div>

            <div style={modalSubtitleStyle}>
              Дата: {currentReceipt.receipt_date || "—"} · Поставщик:{" "}
              {currentReceipt.supplier_name || "—"}
            </div>
          </div>

          <div style={modalActionsStyle}>
            {!isEditing && (
              <>
                <button
                  type="button"
                  onClick={() => setIsLinkedDocumentsModalOpen(true)}
                  style={linkedDocumentsButtonStyle}
                >
                  🔗 Связанные документы
                </button>

                {currentReceipt.status !== "posted" && (
                  <button
                    type="button"
                    onClick={postReceipt}
                    disabled={posting || (hasThreadRows&&(threadMode==="checking"||threadMode==="error"||(threadMode==="active"&&!threadSamplesValid)))}
                    style={{
                      ...postReceiptButtonStyle,
                      opacity: posting ? 0.65 : 1,
                      cursor: posting ? "not-allowed" : "pointer",
                    }}
                  >
                    {posting ? "Провожу..." : "✓ Провести приёмку"}
                  </button>
                )}

                {currentReceipt.status === "draft" && (
                  <>
                    <button
                      type="button"
                      onClick={startEdit}
                      style={editButtonStyle}
                    >
                      ✏️ Редактировать
                    </button>

                    <button
                      type="button"
                      onClick={deleteReceipt}
                      disabled={deleting}
                      style={{
                        ...deleteButtonStyle,
                        opacity: deleting ? 0.65 : 1,
                        cursor: deleting ? "not-allowed" : "pointer",
                      }}
                    >
                      {deleting ? "Удаляю..." : "Удалить"}
                    </button>
                  </>
                )}
              </>
            )}

            <button type="button" onClick={onClose} style={closeButtonStyle}>
              ×
            </button>
          </div>
        </div>

        {hasThreadRows && !isEditing && currentReceipt.status==="draft" && threadMode==="active" && (
          <section style={{padding:12,display:"grid",gridTemplateColumns:"minmax(0,1fr)",minWidth:0,gap:8,border:"1px solid #64748b",borderRadius:10,margin:"8px 0"}}>
            <strong>Чёрные нитки: вес одного образца каждой партии</strong>
            <small>Количество в документе остаётся в бобинах. Склад получает нетто: бобины × (брутто − 14 г втулка). Разные партии — отдельные строки.</small>
            {threadRows.map(row=>{
              const gross=Number(threadSamples[row.id]?.trim().replace(",","."));
              return <label key={row.id} style={{display:"grid",gap:4}}>
                <span>{getItemName(row)} · {row.quantity} боб. · {row.price} ₽/боб.</span>
                <input style={{width:"100%",minWidth:0,boxSizing:"border-box"}} inputMode="decimal" value={threadSamples[row.id]||""} onChange={e=>setThreadSamples(prev=>({...prev,[row.id]:e.target.value}))} placeholder="Вес бобины брутто, г (например 108)" />
                {gross>14&&gross<=10000&&Number.isInteger(Number(row.quantity))&&<small>Нетто партии: {Math.round(Number(row.quantity)*(gross-14)*1000)/1000} г</small>}
              </label>;
            })}
          </section>
        )}
        {currentReceipt.status==="posted" && threadRows.some(row=>row.thread_net_quantity_g!=null) && (
          <section style={{padding:10,border:"1px solid #64748b",borderRadius:10}}>
            <strong>Проведённые партии ниток</strong>
            {threadRows.filter(row=>row.thread_net_quantity_g!=null).map(row=><div key={row.id}>{row.quantity} боб. × ({row.thread_gross_sample_g} − 14 г) = {row.thread_net_quantity_g} г; средняя цена после прихода {row.thread_avg_price_after} ₽/г</div>)}
          </section>
        )}
        {error && <div style={errorStyle}>{error}</div>}

        {isEditing ? (
          <div style={formCardStyle}>
            <div style={grid2Style}>
              <label style={labelStyle}>
                <span style={labelTextStyle}>Дата приёмки</span>
                <input
                  type="date"
                  value={receiptDate}
                  onChange={(event) => setReceiptDate(event.target.value)}
                  style={inputStyle}
                />
              </label>

              <div style={labelStyle}>
                <span style={labelTextStyle}>Поставщик</span>
                {currentReceipt.supplier_order_id ? (
                  <>
                    <input aria-label="Поставщик в приёмке" value={currentReceipt.supplier_name || ""} placeholder="Не указан" readOnly style={inputStyle} />
                    <small style={{ color: "#475569" }}>
                      {supplierChoice.mode === "order"
                        ? "При сохранении возьмём поставщика из связанного заказа."
                        : "В связанной приёмке поставщик берётся из заказа. Без выбора прежняя запись сохранится."}
                    </small>
                    <button type="button" disabled={saving}
                      onClick={() => setSupplierChoice(supplierChoice.mode === "order" ? { mode: "unchanged" } : { mode: "order" })}
                      style={{ ...inputStyle, cursor: "pointer", justifySelf: "start" }}>
                      {supplierChoice.mode === "order" ? "Не менять поставщика" : "Взять поставщика из заказа"}
                    </button>
                  </>
                ) : (
                  <>
                    <select aria-label="Выбрать поставщика из контрагентов"
                      value={supplierChoice.mode === "counterparty" ? supplierChoice.id : ""}
                      disabled={saving || supplierListStatus !== "ready"}
                      onChange={(event) => {
                        const supplier = counterparties.find((item) => item.id === event.target.value);
                        setSupplierChoice(supplier ? { mode: "counterparty", ...supplier } : { mode: "unchanged" });
                      }} style={inputStyle}>
                      <option value="">{supplierListStatus === "loading" ? "Загружаю контрагентов…" : "Выбрать из контрагентов"}</option>
                      {counterparties.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                    {supplierListStatus === "error" && <small role="status">Не удалось загрузить контрагентов. Доступен ручной ввод.</small>}
                    <input aria-label="Название поставщика"
                      value={supplierChoice.mode === "manual" || supplierChoice.mode === "counterparty" ? supplierChoice.name : currentReceipt.supplier_name || ""}
                      readOnly={supplierChoice.mode === "counterparty" || (supplierChoice.mode === "unchanged" && !!currentReceipt.supplier_id)}
                      onChange={(event) => setSupplierChoice({ mode: "manual", name: event.target.value })}
                      placeholder="Не указан" style={inputStyle} />
                    {(supplierChoice.mode === "counterparty" || (supplierChoice.mode === "unchanged" && currentReceipt.supplier_id)) && (
                      <button type="button" disabled={saving}
                        onClick={() => setSupplierChoice({ mode: "manual", name: supplierChoice.mode === "counterparty" ? supplierChoice.name : currentReceipt.supplier_name || "" })}
                        style={{ ...inputStyle, cursor: "pointer", justifySelf: "start" }}>Ввести вручную без связи</button>
                    )}
                    {supplierChoice.mode !== "unchanged" && <button type="button" disabled={saving}
                      onClick={() => setSupplierChoice({ mode: "unchanged" })} style={{ ...inputStyle, cursor: "pointer", justifySelf: "start" }}>Не менять поставщика</button>}
                  </>
                )}
              </div>
            </div>

            <div style={itemsBlockStyle}>
              <div style={sectionTitleStyle}>Позиции приёмки</div>

              {draftItems.length === 0 ? (
                <div style={emptyStyle}>В приёмке нет позиций.</div>
              ) : (
                <div style={{ display: "grid", gap: 8 }}>
                  {draftItems.map((draftItem, index) => {
                    const sourceItem = items.find(
                      (item) => item.id === draftItem.id,
                    );

                    return (
                      <div key={draftItem.id} style={editItemRowStyle}>
                        <div style={{ fontWeight: 900, color: "#64748b" }}>
                          #{index + 1}
                        </div>

                        <div style={itemNameBoxStyle}>
                          <div style={itemNameStyle}>
                            {sourceItem ? getItemName(sourceItem) : "Позиция"}
                          </div>
                          <div style={itemMetaStyle}>
                            {draftItem.item_type === "material"
                              ? "Материал"
                              : "Расходник"}
                            {sourceItem && getItemArticle(sourceItem)
                              ? ` · ${getItemArticle(sourceItem)}`
                              : ""}
                          </div>
                        </div>

                        <label style={labelStyle}>
                          <span style={labelTextStyle}>Количество</span>
                          <input
                            type="number"
                            min="0"
                            step="0.001"
                            value={draftItem.quantity}
                            onChange={(event) =>
                              updateDraftItem(draftItem.id, {
                                quantity: event.target.value,
                              })
                            }
                            style={inputStyle}
                          />
                        </label>

                        <label style={labelStyle}>
                          <span style={labelTextStyle}>Цена товара</span>
                          <input
                            type="number"
                            min="0"
                            step="0.0001"
                            value={draftItem.price}
                            onChange={(event) =>
                              updateDraftItem(draftItem.id, {
                                price: event.target.value,
                              })
                            }
                            style={inputStyle}
                          />
                        </label>

                        <div style={{ display: "grid", gap: 4 }}>
                          <span style={labelTextStyle}>Сумма</span>
                          <div style={amountBoxStyle}>
                            {getDraftItemAmount(draftItem).toLocaleString(
                              "ru-RU",
                              {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              },
                            )}{" "}
                            ₽
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div style={totalStyle}>
                Товары:{" "}
                {getDraftTotalAmount().toLocaleString("ru-RU", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}{" "}
                ₽
              </div>

              <div style={grid2Style}>
                <label style={labelStyle}>
                  <span style={labelTextStyle}>Доставка и доп. расходы</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={deliveryCost}
                    onChange={(event) => setDeliveryCost(event.target.value)}
                    placeholder="0,00"
                    style={inputStyle}
                  />
                </label>

                <label style={labelStyle}>
                  <span style={labelTextStyle}>Распределить доставку</span>
                  <select
                    value={deliveryDistribution}
                    onChange={(event) =>
                      setDeliveryDistribution(event.target.value === "quantity" ? "quantity" : "amount")
                    }
                    style={inputStyle}
                  >
                    <option value="amount">Пропорционально стоимости товаров</option>
                    <option value="quantity">Пропорционально количеству</option>
                  </select>
                </label>
              </div>

              <div style={totalStyle}>
                Фактическая стоимость партии:{" "}
                {(getDraftTotalAmount() + getDeliveryCostValue()).toLocaleString("ru-RU", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}{" "}
                ₽
              </div>
            </div>

            <label style={labelStyle}>
              <span style={labelTextStyle}>Комментарий</span>
              <textarea
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                rows={3}
                placeholder="Комментарий к приёмке"
                style={{ ...inputStyle, resize: "vertical", minHeight: 76 }}
              />
            </label>

            <div style={footerActionsStyle}>
              <button
                type="button"
                onClick={saveChanges}
                disabled={saving}
                style={saveButtonStyle(saving)}
              >
                {saving ? "Сохраняю..." : "Сохранить изменения"}
              </button>

              <button
                type="button"
                onClick={cancelEdit}
                disabled={saving}
                style={cancelButtonStyle}
              >
                Отмена
              </button>
            </div>
          </div>
        ) : (
          <>
            <div style={modalInfoGridStyle}>
              <div style={modalInfoCardStyle}>
                <div style={modalInfoLabelStyle}>Статус</div>
                <div style={modalInfoValueStyle}>
                  {getStatusLabel(currentReceipt.status)}
                </div>
              </div>

              <div style={modalInfoCardStyle}>
                <div style={modalInfoLabelStyle}>Товары</div>
                <div style={modalInfoValueStyle}>
                  {Number(currentReceipt.total_amount || 0).toLocaleString("ru-RU", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}{" "}
                  ₽
                </div>
              </div>

              <div style={modalInfoCardStyle}>
                <div style={modalInfoLabelStyle}>Доставка</div>
                <div style={modalInfoValueStyle}>
                  {Number(currentReceipt.delivery_cost || 0).toLocaleString("ru-RU", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}{" "}
                  ₽
                </div>
              </div>

              <div style={modalInfoCardStyle}>
                <div style={modalInfoLabelStyle}>Фактическая стоимость партии</div>
                <div style={modalInfoValueStyle}>
                  {Number(
                    currentReceipt.landed_total_amount ||
                      Number(currentReceipt.total_amount || 0) + Number(currentReceipt.delivery_cost || 0),
                  ).toLocaleString("ru-RU", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}{" "}
                  ₽
                </div>
              </div>
            </div>

            {currentReceipt.status !== "posted" && (
              <div style={statusHintStyle}>
                Укажи фактическую стоимость доставки и дополнительных расходов, затем нажми
                <strong> «Провести приёмку»</strong>. ERP распределит доставку по позициям,
                рассчитает фактическую себестоимость и только после этого увеличит складские остатки.
              </div>
            )}

            {currentReceipt.comment && (
              <div style={commentBoxStyle}>{currentReceipt.comment}</div>
            )}

            <div>
              <div style={sectionTitleStyle}>Позиции приёмки</div>

              {loading ? (
                <div style={emptyStyle}>Загружаю позиции...</div>
              ) : items.length === 0 ? (
                <div style={emptyStyle}>В приёмке нет позиций.</div>
              ) : (
                <div style={tableWrapStyle}>
                  <table style={tableStyle}>
                    <thead>
                      <tr>
                        <th style={thStyle}>Тип</th>
                        <th style={thStyle}>Номенклатура</th>
                        <th style={thStyle}>Артикул</th>
                        <th style={thStyle}>Цвет</th>
                        <th style={thStyle}>Кол-во</th>
                        <th style={thStyle}>Цена товара</th>
                        <th style={thStyle}>Доставка</th>
                        <th style={thStyle}>Себестоимость/ед.</th>
                        <th style={thStyle}>Итого</th>
                      </tr>
                    </thead>

                    <tbody>
                      {items.map((item) => (
                        <tr key={item.id}>
                          <td style={tdStyle}>
                            {item.item_type === "material"
                              ? "Материал"
                              : "Расходник"}
                          </td>
                          <td style={tdStyle}>{getItemName(item)}</td>
                          <td style={tdStyle}>{getItemArticle(item) || "—"}</td>
                          <td style={tdStyle}>
                            {item.item_type === "material"
                              ? renderColorChip(getItemColor(item))
                              : "—"}
                          </td>
                          <td style={tdStyle}>{item.quantity}</td>
                          <td style={tdStyle}>
                            {Number(item.price || 0).toLocaleString("ru-RU", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 4,
                            })}{" "}
                            ₽
                          </td>
                          <td style={tdStyle}>
                            {Number(item.allocated_delivery_cost || 0).toLocaleString("ru-RU", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}{" "}
                            ₽
                          </td>
                          <td style={tdStyle}>
                            {Number(item.landed_unit_cost || item.price || 0).toLocaleString("ru-RU", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 4,
                            })}{" "}
                            ₽
                          </td>
                          <td style={tdStyle}>
                            {Number(item.landed_amount || item.amount || 0).toLocaleString("ru-RU", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}{" "}
                            ₽
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
        {isLinkedDocumentsModalOpen && (
          <LinkedDocumentsModal
            sourceType="supplier_receipt"
            sourceId={currentReceipt.id}
            supplierOrderId={currentReceipt.supplier_order_id}
            onClose={() => setIsLinkedDocumentsModalOpen(false)}
            onOpenDocument={handleOpenLinkedDocument}
          />
        )}

      </div>
    </div>
  );
}

const modalOverlayStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(15, 23, 42, 0.45)",
  zIndex: 10000,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 16,
};

const modalStyle: React.CSSProperties = {
  width: "min(1120px, 100%)",
  minWidth: 0,
  boxSizing: "border-box",
  gridTemplateColumns: "minmax(0, 1fr)",
  overflowX: "hidden",
  maxHeight: "86vh",
  overflowY: "auto",
  background: "#ffffff",
  borderRadius: 18,
  padding: 18,
  border: "1px solid #dbe4f0",
  boxShadow: "0 24px 60px rgba(15, 23, 42, 0.32)",
  display: "grid",
  gap: 14,
};

const modalHeaderStyle: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  minWidth: 0,
  justifyContent: "space-between",
  gap: 12,
  alignItems: "flex-start",
};

const modalTitleStyle: React.CSSProperties = {
  fontSize: 22,
  fontWeight: 900,
  color: "#0f172a",
};

const modalSubtitleStyle: React.CSSProperties = {
  color: "#64748b",
  marginTop: 4,
  fontSize: 16,
};

const modalActionsStyle: React.CSSProperties = {
  display: "flex",
  minWidth: 0,
  maxWidth: "100%",
  gap: 8,
  alignItems: "center",
  justifyContent: "flex-end",
  flexWrap: "wrap",
};

const closeButtonStyle: React.CSSProperties = {
  width: 42,
  height: 42,
  borderRadius: 14,
  border: "1px solid #cbd5e1",
  background: "#ffffff",
  cursor: "pointer",
  fontSize: 24,
  fontWeight: 800,
  color: "#0f172a",
};

const postReceiptButtonStyle: React.CSSProperties = {
  border: "1px solid #86efac",
  background: "#dcfce7",
  color: "#15803d",
  borderRadius: 12,
  padding: "10px 13px",
  cursor: "pointer",
  fontWeight: 900,
  fontSize: 13,
  whiteSpace: "nowrap",
};

const statusHintStyle: React.CSSProperties = {
  border: "1px solid #bfdbfe",
  background: "#eff6ff",
  color: "#1e3a8a",
  borderRadius: 14,
  padding: 12,
  lineHeight: 1.5,
};

const linkedDocumentsButtonStyle: React.CSSProperties = {
  border: "1px solid #dbe4f0",
  background: "#ffffff",
  color: "#334155",
  borderRadius: 12,
  padding: "10px 13px",
  cursor: "pointer",
  fontWeight: 900,
  fontSize: 13,
  whiteSpace: "nowrap",
};

const editButtonStyle: React.CSSProperties = {
  border: "1px solid #bfdbfe",
  background: "#eff6ff",
  color: "#1d4ed8",
  borderRadius: 12,
  padding: "10px 13px",
  cursor: "pointer",
  fontWeight: 900,
  fontSize: 13,
  whiteSpace: "nowrap",
};

const deleteButtonStyle: React.CSSProperties = {
  border: "1px solid #fecaca",
  background: "#fff1f2",
  color: "#991b1b",
  borderRadius: 12,
  padding: "10px 13px",
  cursor: "pointer",
  fontWeight: 900,
  fontSize: 13,
  whiteSpace: "nowrap",
};

const errorStyle: React.CSSProperties = {
  background: "#fef2f2",
  border: "1px solid #fecaca",
  color: "#991b1b",
  borderRadius: 14,
  padding: 14,
  fontWeight: 700,
};

const formCardStyle: React.CSSProperties = {
  border: "1px solid #bfdbfe",
  background: "#f8fbff",
  borderRadius: 14,
  padding: 12,
  display: "grid",
  gap: 12,
};

const grid2Style: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
  gap: 10,
};

const labelStyle: React.CSSProperties = {
  display: "grid",
  gap: 4,
};

const labelTextStyle: React.CSSProperties = {
  fontWeight: 800,
  color: "#334155",
  fontSize: 13,
};

const inputStyle: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  border: "1px solid #cbd5e1",
  borderRadius: 10,
  padding: "9px 11px",
  fontSize: 14,
  outline: "none",
  background: "#ffffff",
};

const itemsBlockStyle: React.CSSProperties = {
  border: "1px solid #dbe4f0",
  borderRadius: 14,
  padding: 12,
  background: "#ffffff",
  display: "grid",
  gap: 10,
};

const sectionTitleStyle: React.CSSProperties = {
  fontSize: 18,
  fontWeight: 900,
  color: "#0f172a",
  marginBottom: 10,
};

const editItemRowStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "42px minmax(220px, 1fr) 130px 120px 140px",
  gap: 8,
  alignItems: "center",
  border: "1px solid #e2e8f0",
  borderRadius: 12,
  padding: 10,
  background: "#f8fafc",
  overflowX: "auto",
};

const itemNameBoxStyle: React.CSSProperties = {
  minHeight: 42,
  border: "1px solid #cbd5e1",
  borderRadius: 10,
  background: "#ffffff",
  padding: "8px 12px",
  display: "grid",
  gap: 2,
  boxSizing: "border-box",
};

const itemNameStyle: React.CSSProperties = {
  color: "#0f172a",
  fontSize: 14,
  fontWeight: 900,
};

const itemMetaStyle: React.CSSProperties = {
  color: "#64748b",
  fontSize: 12,
  fontWeight: 600,
};

const amountBoxStyle: React.CSSProperties = {
  border: "1px solid #cbd5e1",
  borderRadius: 10,
  padding: "9px 10px",
  background: "#ffffff",
  fontWeight: 900,
  color: "#0f172a",
  minHeight: 38,
  boxSizing: "border-box",
  fontSize: 14,
};

const totalStyle: React.CSSProperties = {
  textAlign: "right",
  fontSize: 18,
  fontWeight: 900,
  color: "#0f172a",
};

const saveButtonStyle = (saving: boolean): React.CSSProperties => ({
  border: "none",
  background: saving ? "#94a3b8" : "#16a34a",
  color: "#ffffff",
  borderRadius: 10,
  padding: "10px 15px",
  cursor: saving ? "not-allowed" : "pointer",
  fontWeight: 900,
});

const cancelButtonStyle: React.CSSProperties = {
  border: "1px solid #cbd5e1",
  background: "#ffffff",
  color: "#0f172a",
  borderRadius: 10,
  padding: "10px 15px",
  cursor: "pointer",
  fontWeight: 900,
};

const footerActionsStyle: React.CSSProperties = {
  display: "flex",
  gap: 10,
  flexWrap: "wrap",
};

const modalInfoGridStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
  gap: 12,
};

const modalInfoCardStyle: React.CSSProperties = {
  border: "1px solid #dbe4f0",
  borderRadius: 16,
  padding: 14,
  background: "#f8fafc",
};

const modalInfoLabelStyle: React.CSSProperties = {
  color: "#64748b",
  fontSize: 13,
  fontWeight: 800,
  marginBottom: 4,
};

const modalInfoValueStyle: React.CSSProperties = {
  color: "#0f172a",
  fontSize: 18,
  fontWeight: 900,
};

const commentBoxStyle: React.CSSProperties = {
  border: "1px solid #dbe4f0",
  borderRadius: 16,
  padding: 14,
  background: "#ffffff",
  color: "#334155",
  lineHeight: 1.5,
};

const emptyStyle: React.CSSProperties = {
  border: "1px dashed #cbd5e1",
  borderRadius: 16,
  padding: 22,
  textAlign: "center",
  color: "#64748b",
};

const tableWrapStyle: React.CSSProperties = {
  width: "100%",
  overflowX: "auto",
  border: "1px solid #dbe4f0",
  borderRadius: 16,
};

const tableStyle: React.CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  background: "#ffffff",
  minWidth: 760,
};

const thStyle: React.CSSProperties = {
  textAlign: "left",
  padding: "14px 12px",
  background: "#f8fafc",
  color: "#334155",
  fontSize: 14,
  fontWeight: 900,
  borderBottom: "1px solid #e2e8f0",
};

const tdStyle: React.CSSProperties = {
  padding: "13px 12px",
  color: "#334155",
  borderBottom: "1px solid #eef2f7",
  fontSize: 14,
  verticalAlign: "middle",
};

const colorChipStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 7,
  width: "fit-content",
  border: "1px solid #dbe4f0",
  background: "#ffffff",
  color: "#334155",
  borderRadius: 999,
  padding: "5px 9px",
  fontSize: 12,
  fontWeight: 800,
};

const emptyColorChipStyle: React.CSSProperties = {
  display: "inline-flex",
  width: "fit-content",
  border: "1px solid #e2e8f0",
  background: "#f8fafc",
  color: "#94a3b8",
  borderRadius: 999,
  padding: "5px 9px",
  fontSize: 12,
  fontWeight: 800,
};

const colorDotStyle: React.CSSProperties = {
  width: 14,
  height: 14,
  borderRadius: 999,
  border: "1px solid #cbd5e1",
  flexShrink: 0,
};
