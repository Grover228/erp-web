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
    return json({ error: "Управление акциями Ozon доступно только администратору." }, 403);
  }

  async function ozon(path: string, payload?: unknown, method = "POST") {
    const response = await fetch("https://api-seller.ozon.ru" + path, {
      method,
      headers: {
        "Client-Id": clientId,
        "Api-Key": apiKey,
        "Content-Type": "application/json",
      },
      body: method === "GET" ? undefined : JSON.stringify(payload ?? {}),
    });

    const raw = await response.text();
    let data: any = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch { data = { raw }; }

    if (!response.ok) {
      throw new Error(
        data?.message ||
        data?.error?.message ||
        data?.error ||
        `Ozon API ${path}: HTTP ${response.status}`
      );
    }

    return data;
  }

  async function listAutoAdd() {
    const actionsResponse = await ozon("/v1/actions", undefined, "GET");
    const actions = Array.isArray(actionsResponse?.result) ? actionsResponse.result : [];
    const waves: any[] = [];

    for (const action of actions) {
      const dates = Array.isArray(action?.auto_add_dates) ? action.auto_add_dates : [];

      for (const autoAddDate of dates) {
        let lastId = "";
        let guard = 0;
        const products: any[] = [];

        do {
          guard += 1;
          if (guard > 100) throw new Error("Превышен лимит страниц автодобавления Ozon.");

          const result = await ozon("/v2/actions/auto-add/products/list", {
            action_id: action.id,
            auto_add_date: autoAddDate,
            limit: 100,
            last_id: lastId,
          });

          const rows = Array.isArray(result?.products)
            ? result.products
            : Array.isArray(result?.result?.products)
              ? result.result.products
              : [];

          products.push(...rows);
          lastId = String(result?.last_id || result?.result?.last_id || "");
          if (!rows.length) lastId = "";
        } while (lastId);

        if (products.length) {
          waves.push({
            action_id: Number(action.id),
            title: String(action.title || "Акция Ozon"),
            auto_add_date: String(autoAddDate),
            products: products.map((product: any) => ({
              product_id: Number(product.product_id),
              offer_id: String(product.offer_id || ""),
              sku: String(product.sku || ""),
              name: String(product.name || ""),
              current_price: Number(product?.price?.amount || 0),
              auto_add_price: Number(product?.action_price_to_auto_add?.amount || 0),
              quantity_to_auto_add: Number(product?.quantity_to_auto_add || 0),
            })),
          });
        }
      }
    }

    return { actions, waves };
  }

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "list_auto_add");

    if (action === "list_auto_add") {
      const result = await listAutoAdd();
      return json({
        checked_at: new Date().toISOString(),
        waves: result.waves,
        total_products: result.waves.reduce(
          (sum: number, wave: any) => sum + wave.products.length,
          0,
        ),
      });
    }

    if (action === "delete_all_auto_add") {
      const before = await listAutoAdd();
      const deletionResults: any[] = [];

      for (const wave of before.waves) {
        const productIds = wave.products
          .map((product: any) => Number(product.product_id))
          .filter((id: number) => Number.isFinite(id));

        if (!productIds.length) continue;

        await ozon("/v2/actions/auto-add/products/delete", {
          action_id: wave.action_id,
          auto_add_date: wave.auto_add_date,
          product_ids: productIds,
        });

        deletionResults.push({
          action_id: wave.action_id,
          auto_add_date: wave.auto_add_date,
          deleted_count: productIds.length,
        });
      }

      const after = await listAutoAdd();

      return json({
        deleted_waves: deletionResults,
        remaining_waves: after.waves,
        remaining_products: after.waves.reduce(
          (sum: number, wave: any) => sum + wave.products.length,
          0,
        ),
      });
    }

    return json({ error: "Неизвестное действие." }, 400);
  } catch (cause) {
    return json(
      {
        error:
          cause instanceof Error
            ? cause.message
            : "Не удалось выполнить операцию с акциями Ozon.",
      },
      500,
    );
  }
});
