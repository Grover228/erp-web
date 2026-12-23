import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function ozonRequest(path: string, body: unknown, allowNon2xx = false) {
  const ozonCredentials=await resolveSellerCredentials();
  const clientId = ozonCredentials.clientId;
  const apiKey = ozonCredentials.apiKey;
  if (!clientId || !apiKey) throw new Error("Не настроены OZON_CLIENT_ID/OZON_API_KEY");

  let lastResponse: Response | null = null;
  let lastData: any = {};

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch("https://api-seller.ozon.ru" + path, {
      method: "POST",
      headers: {
        "Client-Id": clientId,
        "Api-Key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body ?? {}),
    });

    const text = await response.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }

    lastResponse = response;
    lastData = data;

    const message = String(
      data?.message ||
      data?.error?.message ||
      (typeof data?.error === "string" ? data.error : "") ||
      data?.details ||
      "",
    );

    const rateLimited =
      response.status === 429 ||
      /rate limit|too many requests/i.test(message);

    if (rateLimited && attempt < 2) {
      const retryAfterHeader = Number(response.headers.get("retry-after") || 0);
      const waitMs = retryAfterHeader > 0
        ? retryAfterHeader * 1000
        : attempt === 0 ? 1200 : 2500;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      continue;
    }

    if (!response.ok && !allowNon2xx) {
      throw new Error(message || `Ozon API ${path}: HTTP ${response.status}`);
    }

    return { ok: response.ok, status: response.status, data };
  }

  if (!lastResponse) throw new Error("Ozon API не ответил");

  if (!lastResponse.ok && !allowNon2xx) {
    const message =
      lastData?.message ||
      lastData?.error?.message ||
      (typeof lastData?.error === "string" ? lastData.error : "") ||
      lastData?.details ||
      `Ozon API HTTP ${lastResponse.status}`;
    throw new Error(message);
  }

  return { ok: lastResponse.ok, status: lastResponse.status, data: lastData };
}

function collectDiagnostics(value: any) {
  const reasons: string[] = [];
  const seen = new Set<any>();

  const collect = (node: any) => {
    if (node == null || seen.has(node)) return;
    if (typeof node === "object") seen.add(node);

    if (typeof node === "string") {
      const text = node.trim();
      if (text) reasons.push(text);
      return;
    }

    if (Array.isArray(node)) {
      node.forEach(collect);
      return;
    }

    if (typeof node === "object") {
      for (const key of [
        "message",
        "error_message",
        "description",
        "reason",
        "text",
        "code",
        "error",
        "details",
      ]) {
        const item = node[key];
        if (typeof item === "string" && item.trim()) reasons.push(item.trim());
      }

      for (const key of [
        "errors",
        "error_reasons",
        "reasons",
        "invalid_items",
        "items",
        "result",
      ]) {
        if (node[key] != null) collect(node[key]);
      }
    }
  };

  collect(value);
  return [...new Set(reasons)].slice(0, 30);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const authHeader = req.headers.get("Authorization") || "";

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const admin = createClient(supabaseUrl, serviceKey);

  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) return json({ error: "Требуется вход в ERP." }, 401);

  const { data: employee } = await userClient
    .from("employees")
    .select("app_role,role")
    .eq("auth_user_id", authData.user.id)
    .maybeSingle();

  const role = employee?.app_role || employee?.role;
  if (role !== "admin") return json({ error: "Раздел доступен только администратору." }, 403);

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");

    if (action === "workflow_update") {
      const draftId = Number(body.draftId || 0);
      if (!Number.isFinite(draftId) || draftId <= 0) {
        return json({ error: "Некорректный draft_id." }, 400);
      }

      const updates: Record<string, any> = { updated_at: new Date().toISOString() };

      if (body.step !== undefined) {
        const requestedStep = Math.max(1, Math.min(9, Number(body.step || 1)));
        const { data: currentRow, error: currentError } = await admin
          .from("ozon_fbo_drafts")
          .select("workflow_step")
          .eq("draft_id", draftId)
          .maybeSingle();
        if (currentError) throw currentError;
        const nextWorkflowStep = Math.max(Number(currentRow?.workflow_step || 1), requestedStep);
        updates.workflow_step = nextWorkflowStep;
        updates.kanban_stage =
          nextWorkflowStep >= 9 ? "READY_TO_SUPPLY" :
          nextWorkflowStep >= 7 ? "LABELS" :
          nextWorkflowStep === 6 ? "BOXES" :
          "PREPARATION";
      }

      if (body.workflowData && typeof body.workflowData === "object") {
        const { data: currentRow, error: currentError } = await admin
          .from("ozon_fbo_drafts")
          .select("workflow_data")
          .eq("draft_id", draftId)
          .maybeSingle();
        if (currentError) throw currentError;
        updates.workflow_data = {
          ...((currentRow?.workflow_data && typeof currentRow.workflow_data === "object")
            ? currentRow.workflow_data
            : {}),
          ...body.workflowData,
        };
      }

      if (body.archived !== undefined) {
        updates.archived = Boolean(body.archived);
      }

      const { data: updated, error: updateError } = await admin
        .from("ozon_fbo_drafts")
        .update(updates)
        .eq("draft_id", draftId)
        .select("draft_id,workflow_step,workflow_data,archived")
        .single();

      if (updateError) throw updateError;
      return json({ ok: true, data: updated });
    }

    if (action === "cancel_supply_order") {
      const draftId = Number(body.draftId || 0);
      const orderId = Number(body.orderId || 0);

      if (!Number.isFinite(draftId) || draftId <= 0) {
        return json({ error: "Некорректный draft_id." }, 400);
      }
      if (!Number.isFinite(orderId) || orderId <= 0) {
        return json({ error: "У заявки нет внутреннего order_id Ozon — отменять пока нечего." }, 400);
      }

      const { data: currentRow, error: currentRowError } = await admin
        .from("ozon_fbo_drafts")
        .select("workflow_data")
        .eq("draft_id", draftId)
        .maybeSingle();
      if (currentRowError) throw currentRowError;
      const existingWorkflowData =
        currentRow?.workflow_data && typeof currentRow.workflow_data === "object"
          ? currentRow.workflow_data
          : {};

      const cancelResult = await ozonRequest("/v1/supply-order/cancel", {
        order_id: orderId,
      });

      const operationId = String(cancelResult.data?.operation_id || "");
      if (!operationId) {
        return json({ error: "Ozon не вернул operation_id отмены." }, 502);
      }

      await admin
        .from("ozon_fbo_drafts")
        .update({
          workflow_data: {
            ...existingWorkflowData,
            cancelOperationId: operationId,
            cancelRequestedAt: new Date().toISOString(),
          },
          updated_at: new Date().toISOString(),
        })
        .eq("draft_id", draftId);

      let lastStatus: any = null;
      for (let attempt = 0; attempt < 8; attempt += 1) {
        if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 1200));

        const statusResult = await ozonRequest("/v1/supply-order/cancel/status", {
          operation_id: operationId,
        });
        lastStatus = statusResult.data || {};

        const status = String(lastStatus?.status || "");
        const isOrderCancelled = Boolean(lastStatus?.result?.is_order_cancelled);

        if (isOrderCancelled || status === "SUCCESS") {
          await admin
            .from("ozon_fbo_drafts")
            .update({
              kanban_stage: "CANCELLED",
              ozon_state: "CANCELLED",
              workflow_data: {
                ...existingWorkflowData,
                cancelOperationId: operationId,
                cancelRequestedAt: new Date().toISOString(),
                cancelCompletedAt: new Date().toISOString(),
                cancelStatus: lastStatus,
              },
              updated_at: new Date().toISOString(),
            })
            .eq("draft_id", draftId);

          return json({
            ok: true,
            cancelled: true,
            operationId,
            data: lastStatus,
          });
        }

        if (status === "FAILED" || status === "ERROR") {
          const reasons = [
            ...(Array.isArray(lastStatus?.error_reasons) ? lastStatus.error_reasons : []),
            ...((Array.isArray(lastStatus?.result?.supplies) ? lastStatus.result.supplies : [])
              .flatMap((row: any) => Array.isArray(row?.error_reasons) ? row.error_reasons : [])),
          ].filter(Boolean);

          return json({
            error: reasons.join(", ") || "Ozon не разрешил отменить заявку.",
            operationId,
            data: lastStatus,
          }, 409);
        }
      }

      return json({
        ok: true,
        cancelled: false,
        pending: true,
        operationId,
        data: lastStatus,
      });
    }

    if (action === "sync_supply_states") {
      const { data: rows, error: rowsError } = await admin
        .from("ozon_fbo_drafts")
        .select("draft_id,order_id,workflow_step,workflow_data,kanban_stage")
        .eq("supply_type", "CROSSDOCK")
        .eq("archived", false)
        .not("order_id", "is", null);
      if (rowsError) throw rowsError;

      const activeRows = (rows || []).filter((row: any) => Number(row.order_id || 0) > 0);
      const byOrderId = new Map(activeRows.map((row: any) => [String(row.order_id), row]));

      for (let offset = 0; offset < activeRows.length; offset += 50) {
        const chunk = activeRows.slice(offset, offset + 50);
        const details = await ozonRequest("/v3/supply-order/get", {
          order_ids: chunk.map((row: any) => String(row.order_id)),
        });

        const orders =
          (Array.isArray(details.data?.orders) && details.data.orders) ||
          (Array.isArray(details.data?.result?.orders) && details.data.result.orders) ||
          [];

        for (const order of orders) {
          const orderId = String(order?.order_id || "");
          const row: any = byOrderId.get(orderId);
          if (!row) continue;

          const state = String(order?.state || "UNSPECIFIED");
          const localStep = Number(row.workflow_step || 1);

          let kanbanStage =
            localStep >= 9 ? "READY_TO_SUPPLY" :
            localStep >= 7 ? "LABELS" :
            localStep === 6 ? "BOXES" :
            "PREPARATION";

          if (state === "READY_TO_SUPPLY") kanbanStage = "READY_TO_SUPPLY";
          else if (state === "ACCEPTED_AT_SUPPLY_WAREHOUSE") kanbanStage = "ACCEPTED_DROPOFF";
          else if (state === "IN_TRANSIT") kanbanStage = "IN_TRANSIT";
          else if (state === "ACCEPTANCE_AT_STORAGE_WAREHOUSE") kanbanStage = "OZON_ACCEPTANCE";
          else if (state === "REPORTS_CONFIRMATION_AWAITING" || state === "REPORT_REJECTED") kanbanStage = "REPORTS";
          else if (state === "COMPLETED") kanbanStage = "COMPLETED";
          else if (state === "CANCELLED") kanbanStage = "CANCELLED";
          else if (
            state === "REJECTED_AT_SUPPLY_WAREHOUSE" ||
            state === "OVERDUE"
          ) kanbanStage = "PROBLEM";

          await admin
            .from("ozon_fbo_drafts")
            .update({
              ozon_state: state,
              kanban_stage: kanbanStage,
              workflow_data: {
                ...((row.workflow_data && typeof row.workflow_data === "object") ? row.workflow_data : {}),
                orderStateUpdatedAt: new Date().toISOString(),
              },
              updated_at: new Date().toISOString(),
            })
            .eq("draft_id", Number(row.draft_id));
        }
      }

      const { data: updated, error: updatedError } = await admin
        .from("ozon_fbo_drafts")
        .select("draft_id,kanban_stage,ozon_state,workflow_step,updated_at")
        .eq("supply_type", "CROSSDOCK")
        .eq("archived", false)
        .order("updated_at", { ascending: false });
      if (updatedError) throw updatedError;

      return json({ ok: true, data: updated || [] });
    }

    if (action === "clusters") {
      const result = await ozonRequest("/v1/cluster/list", {
        cluster_type: "CLUSTER_TYPE_OZON",
      });
      return json({ ok: true, data: result.data });
    }

    if (action === "seller_warehouses") {
      const [fboResult, generalResult] = await Promise.all([
        ozonRequest("/v1/warehouse/fbo/seller/list", {}),
        ozonRequest("/v1/warehouse/list", {}, true),
      ]);

      const rawData = fboResult.data || {};

      const sourceRows =
        (Array.isArray(rawData?.warehouses) && rawData.warehouses) ||
        (Array.isArray(rawData?.result?.warehouses) && rawData.result.warehouses) ||
        (Array.isArray(rawData?.result?.items) && rawData.result.items) ||
        (Array.isArray(rawData?.items) && rawData.items) ||
        (Array.isArray(rawData?.result) && rawData.result) ||
        [];

      const warehouses = sourceRows.map((row: any) => {
        const id = Number(
          row?.seller_warehouse_id ||
          row?.warehouse_id ||
          row?.id ||
          row?.warehouse?.warehouse_id ||
          0
        );

        const address =
          row?.address?.address ||
          row?.address ||
          row?.warehouse?.address ||
          row?.warehouse_address ||
          "";

        const name =
          row?.seller_warehouse_name ||
          row?.name ||
          row?.warehouse?.name ||
          row?.warehouse_name ||
          (id ? `Склад продавца ${id}` : "Склад продавца");

        const isActive =
          row?.is_active ??
          row?.active ??
          row?.enabled ??
          true;

        return {
          seller_warehouse_id: id,
          seller_warehouse_name: String(name || ""),
          address: { address: String(address || "") },
          is_active: Boolean(isActive),
          raw: row,
        };
      }).filter((row: any) => row.seller_warehouse_id > 0);

      const generalRaw = generalResult.data || {};
      const generalWarehouses =
        (Array.isArray(generalRaw?.result) && generalRaw.result) ||
        (Array.isArray(generalRaw?.warehouses) && generalRaw.warehouses) ||
        (Array.isArray(generalRaw?.result?.warehouses) && generalRaw.result.warehouses) ||
        [];

      console.log("ozon-fbo-seller-warehouses", JSON.stringify({
        fbo: rawData,
        general: generalRaw,
      }));

      return json({
        ok: true,
        data: {
          warehouses,
          count: warehouses.length,
          generalWarehouses,
          generalCount: generalWarehouses.length,
          generalHttpStatus: generalResult.status,
        },
      });
    }

    if (action === "dropoff_search") {
      const search = String(body.search || "").trim();
      if (search.length < 4) {
        return json({ error: "Введите минимум 4 символа для поиска точки отгрузки." }, 400);
      }

      const result = await ozonRequest("/v1/warehouse/fbo/list", {
        filter_by_supply_type: ["CREATE_TYPE_CROSSDOCK"],
        search,
      });

      const rawData = result.data || {};
      const points =
        (Array.isArray(rawData?.search) && rawData.search) ||
        (Array.isArray(rawData?.result?.search) && rawData.result.search) ||
        (Array.isArray(rawData?.result) && rawData.result) ||
        [];

      return json({
        ok: true,
        data: {
          search: points,
          count: points.length,
        },
      });
    }

    if (action === "create_crossdock_draft") {
      const macrolocalClusterId = Number(body.macrolocalClusterId);
      const rawItems = Array.isArray(body.items) ? body.items : [];
      const dropOffWarehouseId = Number(body.dropOffWarehouseId);
      const dropOffWarehouseName = String(body.dropOffWarehouseName || "").trim();
      const rawWarehouseType = String(body.dropOffWarehouseType || "");
      const sellerWarehouseId = Number(body.sellerWarehouseId);

      if (!Number.isFinite(macrolocalClusterId) || macrolocalClusterId <= 0) {
        return json({ error: "Некорректный кластер." }, 400);
      }
      if (!rawItems.length) {
        return json({ error: "Добавьте хотя бы один товар в поставку." }, 400);
      }
      if (!Number.isFinite(dropOffWarehouseId) || dropOffWarehouseId <= 0) {
        return json({ error: "Выберите точку отгрузки Ozon." }, 400);
      }

      const normalizedItems = rawItems.map((row: any) => ({
        offerId: String(row?.offerId || row?.offer_id || "").trim(),
        quantity: Number(row?.quantity || 0),
      })).filter((row: any) => row.offerId && Number.isFinite(row.quantity) && row.quantity > 0);

      if (!normalizedItems.length || normalizedItems.length !== rawItems.length) {
        return json({ error: "В поставке есть товар без артикула или с некорректным количеством." }, 400);
      }

      const normalizedSellerWarehouseId =
        Number.isFinite(sellerWarehouseId) && sellerWarehouseId > 0
          ? sellerWarehouseId
          : 0;

      const wanted = new Map(normalizedItems.map((row: any) => [row.offerId.toLowerCase(), row]));
      const resolved = new Map<string, { sku: number; offerId: string; quantity: number }>();

      let lastId = "";
      let guard = 0;
      do {
        const stocksResult = await ozonRequest("/v4/product/info/stocks", {
          filter: { visibility: "ALL" },
          last_id: lastId,
          limit: 1000,
        });

        const stockRows = stocksResult.data?.items || stocksResult.data?.result?.items || [];
        for (const stockRow of stockRows) {
          const key = String(stockRow?.offer_id || "").toLowerCase();
          const wantedRow: any = wanted.get(key);
          if (!wantedRow || resolved.has(key)) continue;

          const stockEntries = Array.isArray(stockRow?.stocks)
            ? stockRow.stocks
            : Object.values(stockRow?.stocks || {});

          const fboEntry = stockEntries.find(
            (stock: any) => String(stock?.type || "").toLowerCase() === "fbo" && Number(stock?.sku || 0) > 0
          );
          const anyEntry = stockEntries.find((stock: any) => Number(stock?.sku || 0) > 0);
          const sku = Number(fboEntry?.sku || anyEntry?.sku || 0);

          if (sku) {
            resolved.set(key, {
              sku,
              offerId: wantedRow.offerId,
              quantity: wantedRow.quantity,
            });
          }
        }

        if (resolved.size >= wanted.size) break;

        const nextLastId = String(
          stocksResult.data?.last_id ||
          stocksResult.data?.result?.last_id ||
          ""
        );
        if (!nextLastId || nextLastId === lastId) break;
        lastId = nextLastId;
        guard += 1;
      } while (guard < 100);

      const unresolved = normalizedItems.filter((row: any) => !resolved.has(row.offerId.toLowerCase()));
      if (unresolved.length) {
        return json({
          error: `Не удалось определить FBO SKU Ozon: ${unresolved.map((row: any) => row.offerId).join(", ")}.`,
        }, 400);
      }

      const resolvedItems = normalizedItems.map((row: any) => resolved.get(row.offerId.toLowerCase())!);

      const warehouseType =
        rawWarehouseType === "WAREHOUSE_TYPE_SORTING_CENTER" ? "SORTING_CENTER" :
        rawWarehouseType === "WAREHOUSE_TYPE_CROSS_DOCK" ? "CROSS_DOCK" :
        "DELIVERY_POINT";

      const result = await ozonRequest("/v1/draft/crossdock/create", {
        cluster_info: {
          macrolocal_cluster_id: macrolocalClusterId,
          items: resolvedItems.map((row) => ({ sku: row.sku, quantity: row.quantity })),
        },
        deletion_sku_mode: "PARTIAL",
        delivery_info: {
          drop_off_warehouse: {
            warehouse_id: dropOffWarehouseId,
            warehouse_type: warehouseType,
          },
          seller_warehouse_id: normalizedSellerWarehouseId,
          type: "DROPOFF",
        },
      });

      const draftId = Number(result.data?.draft_id || 0);
      if (draftId > 0) {
        const totalQuantity = resolvedItems.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
        const first = resolvedItems[0];

        const { error: saveError } = await admin
          .from("ozon_fbo_drafts")
          .upsert({
            draft_id: draftId,
            macrolocal_cluster_id: macrolocalClusterId,
            sku: first.sku,
            offer_id: first.offerId || null,
            quantity: totalQuantity,
            status: "CREATED",
            supply_type: "CROSSDOCK",
            drop_off_warehouse_id: dropOffWarehouseId,
            drop_off_warehouse_name: dropOffWarehouseName || null,
            drop_off_warehouse_type: rawWarehouseType || null,
            seller_warehouse_id: normalizedSellerWarehouseId || null,
            ozon_response: result.data,
            diagnostics: [],
            workflow_step: 3,
            kanban_stage: "PREPARATION",
            workflow_data: {
              items: resolvedItems,
              itemCount: resolvedItems.length,
              totalQuantity,
            },
            created_by: authData.user.id,
            updated_at: new Date().toISOString(),
          }, { onConflict: "draft_id" });

        if (saveError) console.error("save fbo draft failed", saveError.message);
      }

      return json({ ok: true, data: result.data, items: resolvedItems });
    }

    if (action === "draft_info") {
      const draftId = Number(body.draftId);
      if (!Number.isFinite(draftId) || draftId <= 0) {
        return json({ error: "Некорректный draft_id." }, 400);
      }

      try {
        const result = await ozonRequest(
          "/v2/draft/create/info",
          { draft_id: draftId },
          true,
        );

        const normalizedData = result.data && typeof result.data === "object"
          ? structuredClone(result.data)
          : result.data;

        if (Array.isArray(normalizedData?.clusters)) {
          for (const cluster of normalizedData.clusters) {
            if (!Array.isArray(cluster?.warehouses)) continue;
            for (const warehouse of cluster.warehouses) {
              if (
                String(warehouse?.availability_status?.state || "") === "FULL_AVAILABLE" &&
                !warehouse?.storage_warehouse
              ) {
                warehouse.storage_warehouse = {
                  warehouse_id: -1,
                  name: "Склад определит Ozon",
                  address: "",
                };
              }
            }
          }
        }

        const diagnostics = collectDiagnostics(normalizedData);
        const status = String(normalizedData?.status || (result.ok ? "UNKNOWN" : "FAILED"));

        const { error: updateError } = await admin
          .from("ozon_fbo_drafts")
          .update({
            status,
            ozon_response: normalizedData,
            diagnostics,
            updated_at: new Date().toISOString(),
          })
          .eq("draft_id", draftId);

        if (updateError) console.error("update fbo draft failed", updateError.message);

        return json({
          ok: result.ok,
          ozonHttpStatus: result.status,
          data: normalizedData,
          diagnostics,
        });
      } catch (draftError) {
        const { data: savedDraft, error: savedDraftError } = await admin
          .from("ozon_fbo_drafts")
          .select("status,ozon_response,diagnostics,order_id")
          .eq("draft_id", draftId)
          .maybeSingle();

        if (savedDraftError) throw savedDraftError;

        if (savedDraft?.order_id && String(savedDraft?.status || "") === "SUCCESS") {
          return json({
            ok: true,
            recovered: true,
            data: {
              ...(savedDraft.ozon_response && typeof savedDraft.ozon_response === "object"
                ? savedDraft.ozon_response
                : {}),
              status: "SUCCESS",
            },
            diagnostics: Array.isArray(savedDraft.diagnostics) ? savedDraft.diagnostics : [],
          });
        }

        throw draftError;
      }
    }

    if (action === "timeslots") {
      const result = await ozonRequest("/v2/draft/timeslot/info", {
        date_from: String(body.dateFrom || ""),
        date_to: String(body.dateTo || ""),
        draft_id: Number(body.draftId),
        supply_type: "CROSSDOCK",
        selected_cluster_warehouses: [{
          macrolocal_cluster_id: Number(body.macrolocalClusterId),
          storage_warehouse_id: Number(body.storageWarehouseId) === -1 ? 0 : Number(body.storageWarehouseId),
        }],
      });
      return json({ ok: true, data: result.data });
    }

    if (action === "create_supply") {
      const timeslot = body.timeslot;
      if (!timeslot?.from_in_timezone || !timeslot?.to_in_timezone) {
        return json({ error: "Не выбран таймслот." }, 400);
      }

      const result = await ozonRequest("/v2/draft/supply/create", {
        draft_id: Number(body.draftId),
        selected_cluster_warehouses: [{
          macrolocal_cluster_id: Number(body.macrolocalClusterId),
          storage_warehouse_id: Number(body.storageWarehouseId),
        }],
        timeslot,
        supply_type: "CROSSDOCK",
      });
      return json({ ok: true, data: result.data });
    }



    if (action === "resolve_order_number") {
      const orderNumber = String(body.orderNumber || "").trim();
      if (!orderNumber) {
        return json({ error: "Не указан номер заявки Ozon." }, 400);
      }

      let lastId = "";
      let guard = 0;
      let matchedOrder: any = null;

      while (guard < 10 && !matchedOrder) {
        const listResult = await ozonRequest("/v3/supply-order/list", {
          filter: {
            order_number_search: orderNumber,
            states: [
              "DATA_FILLING",
              "READY_TO_SUPPLY",
              "ACCEPTED_AT_SUPPLY_WAREHOUSE",
              "IN_TRANSIT",
              "ACCEPTANCE_AT_STORAGE_WAREHOUSE",
              "REPORTS_CONFIRMATION_AWAITING",
              "REPORT_REJECTED",
              "COMPLETED",
              "REJECTED_AT_SUPPLY_WAREHOUSE",
              "CANCELLED",
            ],
          },
          last_id: lastId,
          limit: 100,
          sort_by: "ORDER_CREATION",
          sort_dir: "DESC",
        });

        const ids =
          (Array.isArray(listResult.data?.order_ids) && listResult.data.order_ids) ||
          (Array.isArray(listResult.data?.result?.order_ids) && listResult.data.result.order_ids) ||
          [];

        if (!ids.length) break;

        const orders: any[] = [];
        for (let offset = 0; offset < ids.length; offset += 50) {
          const detailsResult = await ozonRequest("/v3/supply-order/get", {
            order_ids: ids
              .slice(offset, offset + 50)
              .map((value: any) => String(value)),
          });

          const batchOrders =
            (Array.isArray(detailsResult.data?.orders) && detailsResult.data.orders) ||
            (Array.isArray(detailsResult.data?.result?.orders) && detailsResult.data.result.orders) ||
            [];

          orders.push(...batchOrders);
        }

        matchedOrder = orders.find((order: any) =>
          String(order?.order_number || "") === orderNumber
        ) || null;

        const nextLastId = String(
          listResult.data?.last_id ||
          listResult.data?.result?.last_id ||
          ""
        );

        if (!nextLastId || nextLastId === lastId) break;
        lastId = nextLastId;
        guard += 1;
      }

      if (!matchedOrder) {
        return json({ error: `Не удалось найти заявку Ozon №${orderNumber} в списке поставок.` }, 404);
      }

      const orderId = String(matchedOrder?.order_id || "");
      const supplies = Array.isArray(matchedOrder?.supplies) ? matchedOrder.supplies : [];
      const supply = supplies[0] || null;
      const supplyId = Number(supply?.supply_id || 0);
      const bundleId = String(supply?.bundle_id || "");

      let items: any[] = [];
      if (bundleId) {
        const bundleResult = await ozonRequest("/v1/supply-order/bundle", {
          bundle_ids: [bundleId],
          is_asc: true,
          limit: 100,
          query: "",
          sort_field: "SKU",
        });
        items =
          (Array.isArray(bundleResult.data?.items) && bundleResult.data.items) ||
          (Array.isArray(bundleResult.data?.result?.items) && bundleResult.data.result.items) ||
          [];
      }

      if (orderId) {
        await admin
          .from("ozon_fbo_drafts")
          .update({
            order_id: Number(orderId) || null,
            supply_id: supplyId || null,
            updated_at: new Date().toISOString(),
          })
          .eq("draft_id", Number(body.draftId || 0));
      }

      return json({
        ok: true,
        data: {
          order: matchedOrder,
          order_id: orderId,
          supply_id: supplyId,
          bundle_id: bundleId,
          items,
        },
      });
    }

    if (action === "order_info") {
      const orderId = String(body.orderId || "").trim();
      if (!orderId) {
        return json({ error: "Некорректный order_id." }, 400);
      }

      const orderResult = await ozonRequest("/v2/supply-order/get", {
        order_ids: [orderId],
      });

      const order =
        (Array.isArray(orderResult.data?.orders) && orderResult.data.orders[0]) ||
        (Array.isArray(orderResult.data?.result?.orders) && orderResult.data.result.orders[0]) ||
        null;

      if (!order) return json({ error: "Ozon не вернул заявку на поставку." }, 404);

      const supplies = Array.isArray(order?.supplies) ? order.supplies : [];
      const supply = supplies[0] || null;
      const supplyId = Number(supply?.supply_id || 0);
      const bundleId = String(supply?.bundle_id || "");

      let items: any[] = [];
      if (bundleId) {
        const bundleResult = await ozonRequest("/v1/supply-order/bundle", {
          bundle_ids: [bundleId],
          is_asc: true,
          limit: 100,
          query: "",
          sort_field: "SKU",
        });
        items =
          (Array.isArray(bundleResult.data?.items) && bundleResult.data.items) ||
          (Array.isArray(bundleResult.data?.result?.items) && bundleResult.data.result.items) ||
          [];
      }

      await admin
        .from("ozon_fbo_drafts")
        .update({
          order_id: Number(orderId) || null,
          supply_id: supplyId || null,
          updated_at: new Date().toISOString(),
        })
        .eq("order_id", orderId);

      return json({
        ok: true,
        data: {
          order,
          supply,
          supply_id: supplyId,
          bundle_id: bundleId,
          items,
        },
      });
    }

    if (action === "cargoes_create") {
      const supplyId = Number(body.supplyId);
      const boxes = Array.isArray(body.boxes) ? body.boxes : [];
      const item = body.item || {};

      if (!Number.isFinite(supplyId) || supplyId <= 0) {
        return json({ error: "Некорректный supply_id." }, 400);
      }
      if (!boxes.length || boxes.length > 30) {
        return json({ error: "Укажите от 1 до 30 коробок." }, 400);
      }

      const barcode = String(item.barcode || "").trim();
      const offerId = String(item.offer_id || "").trim();
      const quant = Math.max(1, Number(item.quant || 1));
      if (!barcode || !offerId) {
        return json({ error: "Не удалось определить штрихкод или артикул товара." }, 400);
      }

      const cargoes = boxes.map((box: any, index: number) => {
        const quantity = Number(box.quantity || 0);
        if (!Number.isFinite(quantity) || quantity <= 0) {
          throw new Error(`Некорректное количество в коробке ${index + 1}.`);
        }

        return {
          key: `box-${String(index + 1).padStart(3, "0")}`,
          value: {
            type: "BOX",
            items: [{
              barcode,
              offer_id: offerId,
              quant,
              quantity,
            }],
          },
        };
      });

      const result = await ozonRequest("/v1/cargoes/create", {
        cargoes,
        delete_current_version: true,
        supply_id: supplyId,
      });

      return json({ ok: true, data: result.data });
    }


    if (action === "cargoes_create_info") {
      const operationId = String(body.operationId || "").trim();
      if (!operationId) return json({ error: "Не указан operation_id грузомест." }, 400);

      const result = await ozonRequest("/v2/cargoes/create/info", {
        operation_id: operationId,
      });

      return json({ ok: true, data: result.data });
    }

    if (action === "cargoes_get") {
      const supplyId = Number(body.supplyId);
      if (!Number.isFinite(supplyId) || supplyId <= 0) {
        return json({ error: "Некорректный supply_id." }, 400);
      }

      const result = await ozonRequest("/v1/cargoes/get", {
        supply_ids: [String(supplyId)],
      });

      return json({ ok: true, data: result.data });
    }

    if (action === "cargo_labels_create") {
      const supplyId = Number(body.supplyId);
      const cargoIds = Array.isArray(body.cargoIds)
        ? body.cargoIds.map((value: any) => Number(value)).filter((value: number) => value > 0)
        : [];

      if (!Number.isFinite(supplyId) || supplyId <= 0) {
        return json({ error: "Некорректный supply_id." }, 400);
      }
      if (!cargoIds.length) {
        return json({ error: "Нет cargo_id для генерации этикеток." }, 400);
      }

      const result = await ozonRequest("/v1/cargoes-label/create", {
        supply_id: supplyId,
        cargoes: cargoIds.map((cargoId: number) => ({ cargo_id: cargoId })),
      });

      return json({ ok: true, data: result.data });
    }

    if (action === "cargo_labels_get") {
      const operationId = String(body.operationId || "").trim();
      if (!operationId) return json({ error: "Не указан operation_id этикеток." }, 400);

      const result = await ozonRequest("/v1/cargoes-label/get", {
        operation_id: operationId,
      });

      return json({ ok: true, data: result.data });
    }

    if (action === "create_supply_status") {
      const draftId = Number(body.draftId);
      if (!Number.isFinite(draftId) || draftId <= 0) {
        return json({ error: "Некорректный draft_id." }, 400);
      }

      const result = await ozonRequest("/v2/draft/supply/create/status", {
        draft_id: draftId,
      });

      const rawOrderIds =
        (Array.isArray(result.data?.result?.order_ids) && result.data.result.order_ids) ||
        (Array.isArray(result.data?.order_ids) && result.data.order_ids) ||
        [];

      const orderId = String(
        rawOrderIds[0] ||
        result.data?.result?.order_id ||
        result.data?.order_id ||
        ""
      );

      if (orderId) {
        await admin
          .from("ozon_fbo_drafts")
          .update({
            order_id: Number(orderId) || null,
            updated_at: new Date().toISOString(),
          })
          .eq("draft_id", draftId);
      }

      return json({
        ok: true,
        data: result.data,
        orderId: orderId || null,
      });
    }

    return json({ error: "Неизвестное действие." }, 400);
  } catch (cause: any) {
    console.error("ozon-fbo-supply failed", cause);
    return json({ error: cause?.message || "Ошибка Ozon API." }, 500);
  }
});