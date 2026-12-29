import { resolveSellerCredentials } from "./ozonSellerCredentials.ts";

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

export default async (req: Request) => {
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
    .select("app_role,role,is_active")
    .eq("auth_user_id", authData.user.id)
    .maybeSingle();
  if ((employee?.app_role || employee?.role) !== "admin" || employee?.is_active !== true) {
    return json({ error: "Акции Ozon доступны только администратору." }, 403);
  }

  async function ozon(path: string, payload?: unknown, method = "POST") {
    const res = await fetch("https://api-seller.ozon.ru" + path, {
      method,
      headers: {
        "Client-Id": clientId,
        "Api-Key": apiKey,
        "Content-Type": "application/json",
      },
      body: method === "GET" ? undefined : JSON.stringify(payload ?? {}),
    });
    const text = await res.text();
    let data: any = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
    if (!res.ok) {
      return { ok: false, status: res.status, data };
    }
    return { ok: true, status: res.status, data };
  }

  const actionsResp = await ozon("/v1/actions", undefined, "GET");
  if (!actionsResp.ok) return json({ error: "Не удалось получить список акций Ozon.", details: actionsResp }, 502);

  const actions = Array.isArray(actionsResp.data?.result) ? actionsResp.data.result : [];
  const waves: any[] = [];

  for (const action of actions) {
    const dates = Array.isArray(action?.auto_add_dates) ? action.auto_add_dates : [];
    for (const autoAddDate of dates) {
      let lastId = "";
      const products: any[] = [];
      let page = 0;

      do {
        page += 1;
        const r = await ozon("/v2/actions/auto-add/products/list", {
          action_id: action.id,
          auto_add_date: autoAddDate,
          limit: 100,
          last_id: lastId,
        });
        if (!r.ok) break;

        const rows = Array.isArray(r.data?.result?.products)
          ? r.data.result.products
          : Array.isArray(r.data?.products)
          ? r.data.products
          : [];

        products.push(...rows);
        lastId = String(r.data?.result?.last_id || r.data?.last_id || "");
        if (!rows.length) lastId = "";
      } while (lastId && page < 100);

      waves.push({
        action_id: action.id,
        title: action.title,
        auto_add_date: autoAddDate,
        total: products.length,
        products,
      });
    }
  }

  return json({
    actions,
    auto_add_waves: waves,
    checked_at: new Date().toISOString(),
  });
}
