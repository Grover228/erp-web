// Pure stock collector. Only read-only Ozon endpoints are called.
export class StockError extends Error {
  constructor(code) { super(code); this.code = code; }
}
const fail = code => { throw new StockError(code); };
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const list = (v, code) => { if (!Array.isArray(v)) fail(code); return v; };
const id = v => {
  if (typeof v === "number" && !Number.isSafeInteger(v)) fail("unsafe_numeric_id");
  const s = typeof v === "number" || typeof v === "string" ? String(v) : "";
  if (!/^[1-9][0-9]{0,19}$/.test(s)) fail("invalid_id");
  return s;
};
const optionalId = v => v == null || v === "" || v === 0 || v === "0" ? null : id(v);
const string = v => v == null ? null : typeof v === "string" ? v : fail("invalid_text");
function number(v, integer = false, nonnegative = false) {
  if (v == null) return null;
  if (typeof v !== "number" && (typeof v !== "string" || !/^-?\d+(?:\.\d+)?$/.test(v))) fail("invalid_measure");
  const n = Number(v);
  if (!Number.isFinite(n) || (integer && !Number.isSafeInteger(n)) || (nonnegative && n < 0)) fail("invalid_measure");
  return n;
}
export const batches = (items, size) => Array.from({length: Math.ceil(items.length / size)}, (_, i) => items.slice(i * size, (i + 1) * size));
export function moscowDay(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone:"Europe/Moscow", year:"numeric", month:"2-digit", day:"2-digit" }).formatToParts(now);
  const get = k => parts.find(p => p.type === k).value;
  return get("year") + "-" + get("month") + "-" + get("day");
}
export async function catalogSkus(ozon) {
  const products = new Map();
  for (const visibility of ["ALL", "ARCHIVED"]) {
    let cursor = "", total = null;
    const seen = new Set(), cursors = new Set();
    for (let page = 0; ; page++) {
      if (page >= 100) fail("catalog_page_limit");
      const response = await ozon("/v3/product/list", { filter: { visibility }, last_id: cursor, limit: 1000 });
      const result = response?.result;
      const items = list(result?.items, "catalog_shape");
      const reported = number(result.total_items ?? result.total, true, true);
      if (reported != null) {
        if (total != null && reported !== total) fail("catalog_changed");
        total = reported;
      }
      for (const item of items) {
        if (!object(item)) fail("catalog_shape");
        const productId = id(item.product_id);
        if (seen.has(productId)) fail("catalog_duplicate");
        seen.add(productId);
        const previous = products.get(productId);
        products.set(productId, { sku: optionalId(item.sku) ?? previous?.sku ?? null, hasStock: item.has_fbo_stocks === true || previous?.hasStock === true });
      }
      if (total != null && seen.size > total) fail("catalog_count_mismatch");
      if (total != null && seen.size === total) break;
      if (!items.length) {
        if (total != null && seen.size !== total) fail("catalog_count_mismatch");
        break;
      }
      const next = result.last_id;
      if (typeof next !== "string") fail("catalog_cursor_shape");
      if (!next) {
        if (total != null && seen.size !== total) fail("catalog_count_mismatch");
        break;
      }
      if (next === cursor || cursors.has(next)) fail("catalog_cursor_loop");
      cursors.add(next);
      cursor = next;
    }
  }
  if (!products.size) fail("catalog_empty");
  const skus = new Set(), mustReturn = [];
  let noFboSku = 0;
  for (const group of batches([...products.keys()], 100)) {
    const response = await ozon("/v3/product/info/list", { product_id: group });
    const items = list(response?.items, "product_info_shape");
    const requested = new Set(group), seen = new Set();
    for (const item of items) {
      if (!object(item)) fail("product_info_shape");
      const productId = id(item.id);
      if (!requested.has(productId) || seen.has(productId)) fail("product_info_mismatch");
      seen.add(productId);
      const product = products.get(productId);
      const sources = item.sources == null ? [] : list(item.sources, "product_sources_shape");
      const selected = new Set();
      let knownFbsOnly = sources.length > 0;
      for (const source of sources) {
        if (!object(source)) fail("product_sources_shape");
        const kind = String(source.source ?? "").toUpperCase();
        if (kind !== "FBS") knownFbsOnly = false;
        if (kind === "FBO" || kind === "SDS") selected.add(id(source.sku));
      }
      if (!selected.size && !knownFbsOnly) {
        const fallback = optionalId(item.sku) ?? product.sku;
        if (fallback) selected.add(fallback);
      }
      if (product.hasStock && !selected.size) fail("fbo_stock_without_sku");
      if (product.hasStock) mustReturn.push([...selected]);
      if (!selected.size) noFboSku++;
      for (const sku of selected) skus.add(sku);
    }
    if (seen.size !== requested.size) fail("product_info_incomplete");
  }
  if (!skus.size) fail("fbo_catalog_empty");
  return { skus: [...skus].sort(), mustReturn, catalogProducts: products.size, noFboSku };
}

function stockId(field, value, parse) {
  try { return parse(value); }
  catch (error) {
    if (!(error instanceof StockError)) throw error;
    const kind = value == null ? "missing" : value === 0 || value === "0" ? "zero" :
      (typeof value === "number" || typeof value === "string") && /^-[0-9]+$/.test(String(value)) ? "negative" :
      typeof value === "number" && !Number.isSafeInteger(value) ? "unsafe_number" : "format";
    fail("stock_"+field+"_"+kind);
  }
}
function warehouseId(value) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) fail("unsafe_numeric_id");
  const s=typeof value === "number" || typeof value === "string" ? String(value) : "";
  if (!/^-?[1-9][0-9]{0,19}$/.test(s)) fail("invalid_id");
  const n=BigInt(s);
  if (n < -9223372036854775808n || n > 9223372036854775807n) fail("invalid_id");
  return s;
}

const quantities = ["available_stock_count","valid_stock_count","transit_stock_count","inbound_replenishment","outbound_pending_delivery","return_from_customer_stock_count","excess_stock_count","waiting_docs_stock_count"];
export function normalizeStock(item, runId, allowed) {
  if (!object(item)) fail("stock_row_shape");
  const sku = stockId("sku",item.sku,id), warehouse_id = stockId("warehouse_id",item.warehouse_id,warehouseId);
  if (!allowed.has(sku)) fail("unexpected_stock_sku");
  return {
    run_id:runId,sku,warehouse_id,
    offer_id:string(item.offer_id),product_name:string(item.name),warehouse_name:string(item.warehouse_name),
    cluster_id:stockId("cluster_id",item.cluster_id,optionalId),cluster_name:string(item.cluster_name),macrolocal_cluster_id:stockId("macrolocal_cluster_id",item.macrolocal_cluster_id,optionalId),
    ...Object.fromEntries(quantities.map(k => [k,number(item[k],true,true)])),
    ...Object.fromEntries(["days_without_sales_cluster","days_without_sales"].map(k => [k,number(item[k],true)])),
    ...Object.fromEntries(["ads_cluster","idc_cluster","ads","idc"].map(k => [k,number(item[k])])),
    turnover_grade_cluster:string(item.turnover_grade_cluster),turnover_grade:string(item.turnover_grade),
    raw_item:item,
  };
}
export async function collectStock(ozon, db, runId) {
  const catalog = await catalogSkus(ozon);
  // Use <= 100 SKU per request, without restricting warehouses or clusters.
  const groups = batches(catalog.skus, 100);
  let completed = 0, written = 0;
  const returned = new Set(), keys = new Set();
  const progress = () => ({requested_skus:catalog.skus.length,returned_skus:returned.size,expected_batches:groups.length,completed_batches:completed,row_count:written});
  await db.progress(runId, progress());
  for (const group of groups) {
    const response = await ozon("/v1/analytics/stocks", { skus:group });
    const rows = list(response?.items,"stock_response_shape").map(item => normalizeStock(item,runId,new Set(group)));
    for (const row of rows) {
      const key = row.sku + ":" + row.warehouse_id;
      if (keys.has(key)) fail("duplicate_stock_row");
      keys.add(key);
      returned.add(row.sku);
    }
    for (const chunk of batches(rows, 200)) {
      await db.insertRows(chunk);
      written += chunk.length;
    }
    completed++;
    await db.progress(runId,progress());
  }
  if (catalog.mustReturn.some(group => !group.some(sku => returned.has(sku)))) fail("known_fbo_stock_missing");
  if (await db.countRows(runId) !== written) fail("stored_count_mismatch");
  return {...progress(),catalogProducts:catalog.catalogProducts,noFboSku:catalog.noFboSku};
}

/** Retry transient upstream failures on read-only API calls, within the original collection budget. */
export function createRateLimitedFetch(send, {deadline, now=Date.now, sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}) {
  let lastStockStart = null;
  return async function request(path, payload) {
    for (let attempt=0; attempt<3; attempt++) {
      const stock = path === "/v1/analytics/stocks";
      if (stock && lastStockStart !== null) {
        const gap = Math.max(0, 2000 - (now()-lastStockStart));
        if (gap) {
          if (now()+gap+1000 >= deadline) fail("collection_timeout");
          await sleep(gap);
        }
      }
      if (now() >= deadline) fail("collection_timeout");
      if (stock) lastStockStart=now();
      let response;
      try {
        response = await send(path,payload,Math.max(1,Math.min(12000,deadline-now())));
      } catch(error) {
        if (!(error instanceof StockError) || error.code !== "ozon_transport_failed" || attempt===2) throw error;
        const delay=attempt===0?5000:15000;
        if (now()+delay+1000 >= deadline) throw error;
        await sleep(delay);
        continue;
      }
      if (![429,500,502,503,504].includes(response.status)) return response;
      if (attempt===2) return response;
      const header=response.headers.get("Retry-After");
      const seconds=header !== null && /^\d+(?:\.\d+)?$/.test(header.trim()) ? Number(header) : null;
      const date=seconds===null && header ? Date.parse(header) : NaN;
      const requested=seconds!==null ? seconds*1000 : Number.isFinite(date) ? Math.max(0,date-now()) : 0;
      const delay=Math.max(attempt===0?5000:15000,requested);
      if (!Number.isFinite(delay) || now()+delay+1000 >= deadline) return response;
      if (response.body) await response.body.cancel().catch(()=>{});
      await sleep(delay);
    }
    fail("ozon_http_429");
  };
}

/** Scheduled entry point accepts only its dedicated token and the two stock collection actions. */
export async function authorizeScheduled(header, body, check) {
  const match=typeof header==="string" ? /^Bearer ([a-f0-9]{64})$/.exec(header) : null;
  if(!match)return 401;
  if(!await check(match[1]))return 401;
  if(!object(body)||!["collect","refresh"].includes(body.action)||Object.keys(body).length!==1)return 400;
  return 200;
}

/** Publish only after the same strict collector has accepted the entire response. */
export async function collectCurrent(ozon, runId) {
  const rows=[];
  const store={
    progress:async()=>{},
    insertRows:async values=>{
      if(rows.length+values.length>10000)fail("cache_row_limit");
      rows.push(...values.map(({run_id,...row})=>row));
    },
    countRows:async()=>rows.length,
  };
  const result=await collectStock(ozon,store,runId);
  const skuTotals=new Map(), locations=new Set();
  let available=0, unknown=0, pickupAvailable=0;
  for(const row of rows) {
    locations.add(row.warehouse_id);
    const sku=skuTotals.get(row.sku)??{sku:row.sku,article:row.offer_id,name:row.product_name,available:0,unknown:0};
    if(row.available_stock_count===null){sku.unknown++;unknown++;}
    else {
      sku.available+=row.available_stock_count;
      available+=row.available_stock_count;
      if(row.warehouse_id.startsWith("-"))pickupAvailable+=row.available_stock_count;
    }
    skuTotals.set(row.sku,sku);
  }
  const summary={...result,available,unknown_available_rows:unknown,locations:locations.size,pickup_available:pickupAvailable,
    products:[...skuTotals.values()].sort((a,b)=>b.available-a.available||a.sku.localeCompare(b.sku))};
  if(new TextEncoder().encode(JSON.stringify({rows,summary})).byteLength>4000000)fail("cache_size_limit");
  return {rows,summary};
}
