import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.104.0";
import { prepareFbsLabels } from "./labels.ts";
import {readMarkedContext,scanMarkedPosting,unbindMarkedPosting} from "./marking.mjs";
import {readMarkedTask,readObservation,saveObservation} from "./marking-task.mjs";
import {checkFbsChz} from "./marking-chz.mjs";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const statuses = new Set([
  "awaiting_packaging", "awaiting_deliver", "delivering", "delivered", "cancelled",
]);

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

function text(value: unknown): string {
  return typeof value === "string" ? value : String(value ?? "");
}

function dateParam(value: unknown): string | null {
  const valueText = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valueText)) return null;
  const parsed = new Date(valueText + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === valueText
    ? valueText : null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Метод не поддерживается." }, 405);

  try {
    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) {
      return json({ error: "Требуется вход в ERP." }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!supabaseUrl || !anonKey) return json({ error: "Не настроена авторизация ERP." }, 503);

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: auth, error: authError } = await userClient.auth.getUser();
    if (authError || !auth.user) return json({ error: "Требуется вход в ERP." }, 401);

    const { data: employee, error: employeeError } = await userClient
      .from("employees")
      .select("app_role,role,is_active")
      .eq("auth_user_id", auth.user.id)
      .maybeSingle();
    if (employeeError || employee?.is_active === false || (employee?.app_role || employee?.role) !== "admin") {
      return json({ error: "Заказы FBS доступны только администратору ERP." }, 403);
    }

    const ozonCredentials=await resolveSellerCredentials();
    const clientId = ozonCredentials.clientId;
    const apiKey = ozonCredentials.apiKey;
    if (!clientId || !apiKey) {
      return json({ error: "Не настроены OZON_CLIENT_ID или OZON_API_KEY." }, 503);
    }

    const body = await req.json().catch(() => ({}));

    // Marked FBS pilot. Reads are safe; the mutation gate stays OFF until a reviewed
    // deployment is explicitly enabled. Never change seller settings, ship or split.
    if (["marking_check","marking_tasks","marking_chz_check","marking_scan","marking_unbind"].includes(body?.action)) {
      const writeEnabled=Deno.env.get("OZON_FBS_MARKING_WRITE_ENABLED")==="true";
      const paths=new Set(["/v3/posting/fbs/get","/v1/posting/fbs/settings/get",
        "/v1/fbs/posting/product/exemplar/scan","/v1/fbs/posting/product/exemplar/unbind","/v5/fbs/posting/product/exemplar/status"]);
      const ozon=async(path:string,payload:Record<string,unknown>)=>{
        if(!paths.has(path))throw Error("Метод Ozon не разрешён для маркировки.");
        const changing=path.endsWith("/scan")||path.endsWith("/unbind");
        if(changing&&!writeEnabled)throw Error("Пилот привязки пока отключён.");
        const response=await fetch("https://api-seller.ozon.ru"+path,{
          method:"POST",headers:{"Client-Id":clientId,"Api-Key":apiKey,"Content-Type":"application/json"},
          body:JSON.stringify(payload),redirect:"error",signal:AbortSignal.timeout(18000)
        });
        const result=await response.text();
        // Do not return upstream payload/errors that could contain full marking codes.
        if(response.status!==200)throw Error("Ozon API: HTTP "+response.status+". Привязка не подтверждена; сверяйте данные в Ozon.");
        if(!result.trim()){
          if(path.endsWith("/unbind"))return null;
          throw Error("Ozon вернул пустой ответ. Привязка не подтверждена.");
        }
        try{return JSON.parse(result);}catch{throw Error("Ozon вернул неизвестный ответ. Привязка не подтверждена.");}
      };
      try{
        if(body.action==="marking_check")return json({...await readMarkedContext(ozon,body.postingNumber),writeEnabled,readOnly:true});
        const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
        if(!service)throw Error("Нет настройки серверной проверки Честного ЗНАКА.");
        const server=createClient(supabaseUrl,service,{auth:{persistSession:false,autoRefreshToken:false}});
        const checkChz=(context:any,code:string)=>checkFbsChz(server,context,code);
        if(body.action==="marking_tasks"){
          const numbers=body.postingNumbers;
          if(!Array.isArray(numbers)||numbers.length<1||numbers.length>12||new Set(numbers).size!==numbers.length||numbers.some(n=>typeof n!=="string"||!/^\d+(?:-\d+){2}$/.test(n)))return json({error:"Укажите подходящие отправления."},400);
          const tasks=[];
          for(let i=0;i<numbers.length;i+=3)tasks.push(...await Promise.all(numbers.slice(i,i+3).map(async(number)=>readMarkedTask(ozon,number,await readObservation(server,clientId,number)))));
          return json({tasks,readOnly:true});
        }
        if(body.action==="marking_chz_check"){
          const context=await readMarkedContext(ozon,body.postingNumber);
          if(!context.eligible)return json({...context,writeEnabled,readOnly:true});
          // Read CHZ status + prepare an unsigned document only. No state/database writes.
          const chz=await checkChz(context,body.code);
          // The separate dashboard queue owns the persisted draft; never expose full payload here.
          const {documentText:_,...safeChz}=chz as any;
          return json({...context,writeEnabled,readOnly:true,chz:safeChz});
        }
        if(!writeEnabled)return json({error:"Пилот привязки пока отключён. Оформите через кабинет Ozon."},409);
        const next=body.action==="marking_scan"?await scanMarkedPosting(ozon,body.postingNumber,body.code,body.confirmed,checkChz):await unbindMarkedPosting(ozon,body.postingNumber,body.confirmed);
        const journal=await saveObservation(server,clientId,next);
        return json({...next,writeEnabled,journalConfirmed:journal});
      }catch(error){
        // Timeout or malformed response never authorizes shipping without an Ozon label.
        return json({error:error instanceof Error && error.name==="Error"?error.message:
          "Ответ не подтверждён. Не повторяйте автоматически и не сдавайте без сверки в Ozon."},422);
      }
    }
    if (body?.action === "print_labels") {
      try {
        const ozon = async (path: string, payload: Record<string, unknown>) => {
          const response = await fetch("https://api-seller.ozon.ru" + path, {
            method: "POST",
            headers: { "Client-Id": clientId, "Api-Key": apiKey, "Content-Type": "application/json" },
            body: JSON.stringify(payload), signal: AbortSignal.timeout(12000),
          });
          const data = await response.json().catch(() => null);
          if (!response.ok || !data) throw new Error("Ozon API: " + response.status + ". " + text(data?.message).slice(0,200));
          return data;
        };
        return json(await prepareFbsLabels(userClient, ozon, body.postingNumbers));
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : "Не удалось подготовить комплект." }, 422);
      }
    }
    if (body?.action !== "list") return json({ error: "Неизвестное действие." }, 400);

    const from = dateParam(body?.from);
    const to = dateParam(body?.to);
    if (!from || !to || from > to) {
      return json({ error: "Укажите корректный период FBS." }, 400);
    }
    const span = Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z");
    if (span > 365 * 86400000) {
      return json({ error: "Период не должен превышать один год." }, 400);
    }

    const status = text(body?.status || "all");
    if (status !== "all" && !statuses.has(status)) {
      return json({ error: "Неизвестный статус FBS." }, 400);
    }
    const cursor = text(body?.cursor || "");
    if (cursor.length > 4096) return json({ error: "Некорректный курсор списка." }, 400);
    const limit = Math.min(100, Math.max(1, Math.trunc(Number(body?.limit) || 50)));

    const filter: Record<string, unknown> = {
      since: from + "T00:00:00.000Z",
      to: to + "T23:59:59.999Z",
    };
    if (status !== "all") filter.status = [status];

    const response = await fetch("https://api-seller.ozon.ru/v4/posting/fbs/list", {
      method: "POST",
      headers: {
        "Client-Id": clientId,
        "Api-Key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        filter,
        limit,
        cursor,
        sort_dir: "desc",
        with: { analytics_data: false, financial_data: false, barcodes: false },
      }),
      signal: AbortSignal.timeout(25000),
    });

    const responseText = await response.text();
    let result: any = {};
    try {
      result = responseText ? JSON.parse(responseText) : {};
    } catch {
      return json({ error: "Ozon вернул ответ в неизвестном формате." }, 502);
    }
    if (!response.ok) {
      const detail = text(result?.message || result?.error || "Ошибка запроса");
      return json({ error: "Ozon API: HTTP " + response.status + ". " + detail.slice(0, 350) }, 502);
    }

    if (!Array.isArray(result?.postings)) {
      return json({ error: "Ozon вернул неожиданный формат списка FBS (v4)." }, 502);
    }

    const postings = result.postings.map((posting: any) => ({
      postingNumber: text(posting?.posting_number),
      status: text(posting?.status),
      substatus: text(posting?.substatus),
      inProcessAt: text(posting?.in_process_at),
      shipmentDate: text(posting?.shipment_date),
      warehouse: text(posting?.delivery_method?.warehouse),
      deliveryMethod: text(posting?.delivery_method?.name),
      products: Array.isArray(posting?.products)
        ? posting.products.map((product: any) => ({
            offerId: text(product?.offer_id),
            name: text(product?.name),
            sku: text(product?.sku),
            quantity: Number(product?.quantity || 0),
            price: text(product?.price),
          }))
        : [],
    }));

    return json({
      postings,
      hasNext: result?.has_next === true,
      nextCursor: result?.has_next === true ? text(result?.cursor) : "",
      fetchedAt: new Date().toISOString(),
      readOnly: true,
    });
  } catch (cause) {
    console.error("ozon-fbs-orders failed", cause);
    const isTimeout = cause instanceof Error && cause.name === "TimeoutError";
    return json({ error: isTimeout ? "Ozon не ответил за 25 секунд." : "Не удалось получить список FBS. Проверьте журналы Edge Function." }, 502);
  }
});
