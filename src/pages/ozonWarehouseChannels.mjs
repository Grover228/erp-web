// Read-only planning. No marketplace writes and no fallback to PRIMARY.
export const CHANNEL_CODES = ["PRIMARY", "OZON_FBS", "OZON_FBO"];
export function channelTotals(warehouses, rows) {
  const result = {};
  for (const code of CHANNEL_CODES) {
    const matches = warehouses.filter(w => w.code === code && w.is_active);
    const warehouse = matches.length === 1 ? matches[0] : null;
    const relevant = warehouse ? rows.filter(r => r.warehouse_id === warehouse.id && ["product","resale_product"].includes(r.item_type)) : [];
    result[code] = { configured: !!warehouse, warehouseId: warehouse?.id ?? null, onHand: warehouse ? relevant.reduce((n,r) => n + Number(r.quantity_on_hand ?? 0),0) : null, reserved: warehouse ? relevant.reduce((n,r) => n + Number(r.quantity_reserved ?? 0),0) : null };
  }
  return result;
}
export function previewFbsQuantity(fbs, localRows, articleCount, remoteCount) {
  if (!fbs?.configured || articleCount !== 1 || remoteCount !== 1) return null;
  const rows = localRows.filter(r => r.warehouse_id === fbs.warehouseId);
  if (!rows.length) return 0;
  if (rows.length !== 1 || rows[0].quantity_available == null) return null;
  const n = Number(rows[0].quantity_available);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

// Aggregated Ozon present is comparable only without a remote reserve. No publishing.
export function sharedFbsDiscrepancy(target, remote, fetchedAt, now=Date.now()) {
  const ts=Date.parse(fetchedAt||"");
  if (!Number.isFinite(ts)||!Number.isFinite(now)||ts>now+5000||now-ts>120000||!Number.isSafeInteger(target)||target<0||!remote||remote.fbsReserved!==0||!Number.isSafeInteger(remote.fbsPresent)||remote.fbsPresent<0) return null;
  return target===remote.fbsPresent?null:{erp:target,ozon:remote.fbsPresent,delta:target-remote.fbsPresent};
}
