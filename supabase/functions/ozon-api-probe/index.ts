import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";
import { handleProbe } from "./logic.mjs";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const result = await handleProbe(req, {
    authorize: async (request: Request) => {
      const token = request.headers.get("Authorization") || "";
      if (!/^Bearer\s+\S+$/i.test(token)) return 401;
      const userDb = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_ANON_KEY")!,
        { global: { headers: { Authorization: token } }, auth: { persistSession: false, autoRefreshToken: false } },
      );
      const { data: auth, error } = await userDb.auth.getUser();
      if (error || !auth.user) return 401;
      const { data: employee, error: roleError } = await userDb
        .from("employees").select("app_role,role").eq("auth_user_id", auth.user.id).maybeSingle();
      return !roleError && (employee?.app_role || employee?.role) === "admin" ? 200 : 403;
    },
    credentials: resolveSellerCredentials,
    fetcher: fetch,
    signal: () => AbortSignal.timeout(12000),
  });
  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
  });
});
