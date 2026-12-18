const MAX_SNAPSHOT_AGE = 15 * 60_000;
const MAX_CLOCK_SKEW = 60_000;
const HARD_REASONS = {
  pilot_other_open_order: ["Есть другое незавершённое отправление с этим артикулом.", "Сверьте открытые отправления. Один остаток Ozon нельзя считать доказательством резерва сразу для двух заказов."],
  pilot_other_reservation: ["В ERP найден другой активный резерв.", "Сверьте резервы по артикулу и складу FBS."],
  pilot_local_evidence_changed: ["Остаток ERP изменился после снимка.", "Дождитесь следующей синхронизации и сверьте остатки до повторной проверки."],
  insufficient_channel_stock: ["На складе FBS в ERP недостаточно доступного товара.", "Сверьте остаток по этому артикулу, не на основном складе."],
  sku_mapping_invalid: ["Артикул и SKU Ozon не сопоставлены однозначно.", "Проверьте привязку SKU к товару."],
  catalog_mapping_invalid: ["Артикул не найден в ERP или найден несколько раз.", "Проверьте карточку товара в ERP."],
};
const res = (kind, summary, next = "", lines = []) => ({ kind, summary, next, lines });
const key = (v) => String(v ?? "").trim().toLowerCase();
const amount = (v) => typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? Number(v) : NaN;
const fresh = (v, now) => typeof v === "string" && Date.parse(v) >= now - MAX_SNAPSHOT_AGE && Date.parse(v) <= now + MAX_CLOCK_SKEW;
const notFresh = () => res("stale", "Нет свежей сверки заказов или остатков FBS.", "Дождитесь очередной синхронизации и нажмите «Обновить пилот».");

export function describeFbsReserve(pilot, orderStatus, publication, now = Date.now()) {
  if (!pilot) return res("idle", "Пилот не разрешён.");
  if (pilot.state === "waiting") return res("idle", "Ждём первый новый заказ FBS.");
  if (pilot.state === "expired") return res("closed", "Разрешение на пилот истекло.");
  if (pilot.state === "completed") return res("closed", ({
    debit: "Заказ списан со склада FBS.",
    release: "Резерв снят без списания товара.",
    cancelled_without_reserve: "Заказ отменён до создания резерва.",
  })[pilot.last_result] || "Пилот завершён.");
  if (!pilot.posting_number) return res("missing", "Нет номера отправления для проверки.");

  const sync = orderStatus?.states?.find?.(x => x.scheme === "FBS");
  if (sync?.status !== "completed" || !fresh(sync.refreshed_at, now)) return notFresh();
  const order = orderStatus?.recent?.find?.(x => x.scheme === "FBS" && x.posting_number === pilot.posting_number);
  if (!order) return res("missing", "Отправление не найдено среди последних заказов FBS.", "По этому списку нельзя сделать вывод о резерве.");
  if (pilot.state === "reserved" && ["awaiting_packaging", "awaiting_deliver"].includes(order.status))
    return res("reserved", "Резерв проведён. Ждём отгрузку или отмену.");
  if (!["awaiting_packaging", "awaiting_deliver"].includes(order.status))
    return res("other", "Заказ уже не на этапе создания резерва.", "Смотрите последнюю проводку и статус отправления.");
  if (pilot.state === "blocked" && Object.hasOwn(HARD_REASONS, pilot.last_result)) return res("blocked", ...HARD_REASONS[pilot.last_result]);
  if (!fresh(publication?.latest?.fetched_at, now)) return notFresh();
  const products = order.products;
  if (!Array.isArray(products) || products.length === 0 || !Array.isArray(publication?.rows))
    return res("missing", "Нет данных по позициям отправления для сверки.");
  const lines = [];
  for (const line of products) {
    const qty = amount(line?.quantity);
    const sku = key(line?.sku);
    const article = key(line?.offer_id);
    const matches = publication.rows.filter(r => key(r.article) === article && key(r.sku) === sku);
    if (!article || !sku || !Number.isSafeInteger(qty) || qty < 1 || matches.length !== 1 || lines.some(r => r.article === article))
      return res("missing", "Не удалось однозначно сверить позиции заказа с остатками FBS.");
    const row = matches[0];
    const [ozonFree, ozonReserve, erpFree, erpReserve] = [row.remote_free, row.remote_reserved, row.local_free, row.local_reserved].map(amount);
    if (![ozonFree, ozonReserve, erpFree, erpReserve].every(n => Number.isSafeInteger(n) && n >= 0))
      return res("missing", "В снимке FBS не хватает чисел для сверки.", "Пустое значение не считается нулём.");
    lines.push({ article, qty, ozonFree, ozonReserve, erpFree, erpReserve });
  }
  if (lines.some(x => x.erpFree < x.qty || x.erpReserve !== 0))
    return res("mismatch", "Доступный остаток или резерв ERP требует сверки.", "Проверьте движения по этому артикулу на складе FBS.", lines);
  if (lines.some(x => x.ozonReserve === 0 && ![x.erpFree, x.erpFree - x.qty].includes(x.ozonFree)) ||
      lines.some(x => x.ozonReserve > 0 && (x.ozonReserve !== x.qty || x.ozonFree !== x.erpFree - x.qty)))
    return res("mismatch", "Остатки Ozon и ERP расходятся.", "Сверьте доступное количество и резерв по каждой позиции.", lines);
  if (lines.some(x => x.ozonReserve === 0))
    return res("awaiting", "На последнем снимке Ozon ещё не показал резерв по всем позициям заказа.", "Дождитесь свежего снимка. По одному снижению доступного остатка резерв не создаётся.", lines);
  return res("matched", "По последнему снимку количества сходятся.", pilot.state === "blocked" ?
    "Пилот остановлен: совпадение чисел не снимает блокировку и не создаёт резерв." :
    "Резерв появится только после проверки исполнителем. Эта диагностика не проводит операций.", lines);
}
