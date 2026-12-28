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

  const role = employee?.app_role || employee?.role;
  if (role !== "admin" && role !== "manager") {
    return json({ error: "Перемещения доступны только администратору или менеджеру." }, 403);
  }

  const body = await req.json().catch(() => ({}));
  const fromWarehouseId = String(body.fromWarehouseId || "");
  const toWarehouseId = String(body.toWarehouseId || "");
  const transferDate = String(body.transferDate || "");
  const comment = String(body.comment || "");
  const lines = Array.isArray(body.lines) ? body.lines : [];

  if (!fromWarehouseId || !toWarehouseId) return json({ error: "Выберите склады." }, 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(transferDate)) return json({ error: "Укажите дату перемещения." }, 400);
  if (!lines.length) return json({ error: "Добавьте позиции для перемещения." }, 400);

  try {
    const admin = createClient(supabaseUrl, serviceKey);
    const packs=Array.isArray(body.packManifest)?body.packManifest:[];
    if(packs.length>100||packs.some((p:unknown)=>typeof p!=="string"||p.length>80||!p.trim()))return json({error:"Некорректные номера пачек."},400);
    const args={
      p_from_warehouse_id: fromWarehouseId,
      p_to_warehouse_id: toWarehouseId,
      p_transfer_date: transferDate,
      p_comment: comment,
      p_lines: lines,
      p_created_by: authData.user.id,
    };
    // Ordinary transfer path unchanged. The optional wrapper atomically persists marked pack attribution.
    const {data,error}=packs.length
      ?await admin.rpc("create_stock_transfer_with_mark_manifest",{...args,p_packs:packs})
      :await admin.rpc("create_stock_transfer",args);

    if (error) throw error;
    return json({ ok: true, ...data });
  } catch (cause: any) {
    const message = cause instanceof Error ? cause.message : cause?.message || "Не удалось провести перемещение.";
    console.error("stock-transfer failed", message);
    return json({ error: message }, 500);
  }
});
