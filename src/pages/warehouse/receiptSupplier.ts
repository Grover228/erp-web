export type SupplierFields = {
  supplier_id: string | null;
  supplier_name: string | null;
};

export type ReceiptSupplierChoice =
  | { mode: "unchanged" }
  | { mode: "order" }
  | { mode: "counterparty"; id: string; name: string }
  | { mode: "manual"; name: string };

export function makeReceiptSupplierPatch(
  choice: ReceiptSupplierChoice,
  orderId: string | null,
  order?: SupplierFields,
  counterparty?: { id: string; name: string },
): Partial<SupplierFields> {
  if (choice.mode === "unchanged") return {};
  if (orderId) {
    if (choice.mode !== "order" || !order) {
      throw new Error("Для связанной приёмки поставщик берётся из заказа.");
    }
    return { supplier_id: order.supplier_id, supplier_name: order.supplier_name };
  }
  if (choice.mode === "order") throw new Error("Приёмка больше не связана с заказом.");
  if (choice.mode === "manual") {
    return { supplier_id: null, supplier_name: choice.name.trim() || null };
  }
  if (!counterparty || counterparty.id !== choice.id || !counterparty.name.trim()) {
    throw new Error("Выбранный контрагент недоступен. Выберите поставщика заново.");
  }
  return { supplier_id: counterparty.id, supplier_name: counterparty.name };
}
