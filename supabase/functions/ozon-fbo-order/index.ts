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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const ozonCredentials=await resolveSellerCredentials();
  const clientId = ozonCredentials.clientId;
  const apiKey = ozonCredentials.apiKey;

  if (!clientId || !apiKey) return json({ error: "Не заданы секреты Ozon." }, 503);

  const authHeader = req.headers.get("Authorization") || "";
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) return json({ error: "Требуется вход в ERP." }, 401);

  const { data: employee } = await userClient
    .from("employees")
    .select("app_role,role")
    .eq("auth_user_id", authData.user.id)
    .maybeSingle();

  if ((employee?.app_role || employee?.role) !== "admin") {
    return json({ error: "Доступно только администратору." }, 403);
  }

  const admin = createClient(supabaseUrl, serviceKey);

  async function ozon(path: string, payload: unknown) {
    const response = await fetch(`https://api-seller.ozon.ru${path}`, {
      method: "POST",
      headers: {
        "Client-Id": clientId!,
        "Api-Key": apiKey!,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    const text = await response.text();
    let result: any = {};
    try { result = text ? JSON.parse(text) : {}; } catch { result = { raw: text }; }
    if (!response.ok) {
      throw new Error(
        `Ozon API ${path}: HTTP ${response.status}. ${String(result?.message || result?.raw || "Ошибка").slice(0, 800)}`
      );
    }
    return result;
  }

  try {
    const body = await req.json().catch(() => ({}));
    const orderId = String(body.orderId || "").trim();
    const draftId = Number(body.draftId || 0);
    if (!orderId) return json({ error: "Не указан внутренний order_id Ozon." }, 400);

    const details = await ozon("/v3/supply-order/get", {
      order_ids: [orderId],
    });

    const orders =
      (Array.isArray(details?.orders) && details.orders) ||
      (Array.isArray(details?.result?.orders) && details.result.orders) ||
      [];

    const order = orders.find((row: any) => String(row?.order_id || "") === orderId) || orders[0] || null;
    if (!order) return json({ error: `Ozon не вернул заявку order_id ${orderId}.` }, 404);

    const supplies = Array.isArray(order?.supplies) ? order.supplies : [];
    const supply = supplies[0] || null;
    const supplyId = Number(supply?.supply_id || 0);
    const bundleId = String(supply?.bundle_id || "");

    let items: any[] = [];
    if (bundleId) {
      const bundle = await ozon("/v1/supply-order/bundle", {
        bundle_ids: [bundleId],
        is_asc: true,
        limit: 100,
        query: "",
        sort_field: "SKU",
      });
      items =
        (Array.isArray(bundle?.items) && bundle.items) ||
        (Array.isArray(bundle?.result?.items) && bundle.result.items) ||
        [];
    }

    if (draftId > 0) {
      const { data: current } = await admin
        .from("ozon_fbo_drafts")
        .select("workflow_data")
        .eq("draft_id", draftId)
        .maybeSingle();

      const workflowData =
        current?.workflow_data && typeof current.workflow_data === "object"
          ? current.workflow_data
          : {};

      await admin
        .from("ozon_fbo_drafts")
        .update({
          order_id: Number(orderId) || null,
          supply_id: supplyId || null,
          workflow_data: {
            ...workflowData,
            orderNumber: String(order?.order_number || ""),
            supplyItems: items,
          },
          updated_at: new Date().toISOString(),
        })
        .eq("draft_id", draftId);
    }

    return json({
      ok: true,
      data: {
        order,
        order_id: orderId,
        order_number: String(order?.order_number || ""),
        supply,
        supply_id: supplyId,
        bundle_id: bundleId,
        items,
      },
    });
  } catch (cause: any) {
    const message = cause instanceof Error ? cause.message : cause?.message || "Ошибка загрузки заявки Ozon";
    console.error("ozon-fbo-order failed", message);
    return json({ error: message }, 500);
  }
});