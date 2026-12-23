import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";
import { StockError, collectStock, moscowDay, createRateLimitedFetch, authorizeScheduled, collectCurrent } from "./logic.mjs";

const headers = {
  "Access-Control-Allow-Origin":"*",
  "Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods":"POST, OPTIONS",
  "Content-Type":"application/json; charset=utf-8",
  "Cache-Control":"no-store",
};
const reply = (body:unknown,status=200) => new Response(JSON.stringify(body),{status,headers});
const columns = "id,snapshot_day,started_at,finished_at,status,requested_skus,returned_skus,expected_batches,completed_batches,row_count,error_summary";
export async function handleStock(req:Request, scheduled=false) {
  if (!scheduled && req.method === "OPTIONS") return new Response(null,{status:204,headers});
  if (req.method !== "POST") return reply({error:"method_not_allowed"},405);
  let activeRun:string|null = null;
  let recordFailure:((id:string,code:string)=>Promise<void>)|null = null;
  let releaseLease:(()=>Promise<void>)|null=null;
  let markCacheFailed:((code:string)=>Promise<void>)|null=null;
  try {
    const url=Deno.env.get("SUPABASE_URL")!, anon=Deno.env.get("SUPABASE_ANON_KEY")!;
    const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url||!service) return reply({error:"configuration_missing"},503);
    const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(15000)})}});
    const body=await req.json().catch(()=>null);
    if(scheduled) {
      const result=await authorizeScheduled(req.headers.get("Authorization"),body,async(candidate:string)=>{
        const {data,error}=await db.rpc("ozon_stock_cron_authorized",{candidate});
        if(error) throw new StockError("cron_auth_unavailable");
        return data===true;
      });
      if(result!==200)return reply({error:result===401?"authentication_required":"invalid_action"},result);
    } else {
      const token = req.headers.get("Authorization") || "";
      if (!/^Bearer\s+\S+$/i.test(token)) return reply({error:"authentication_required"},401);
      const userDb=createClient(url,anon,{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
      const {data:auth,error:authError}=await userDb.auth.getUser();
      if (authError || !auth.user) return reply({error:"authentication_required"},401);
      const {data:employee,error:roleError}=await userDb.from("employees").select("app_role,role").eq("auth_user_id",auth.user.id).maybeSingle();
      if (roleError || (employee?.app_role || employee?.role)!=="admin") return reply({error:"admin_required"},403);
      if (!body || !["status","collect","refresh"].includes(body.action) || Object.keys(body).some(k=>k!=="action")) return reply({error:"invalid_action"},400);
    }
    const ozonCredentials=await resolveSellerCredentials();
    const clientId=ozonCredentials.clientId,apiKey=ozonCredentials.apiKey;
    if (!clientId||!apiKey) return reply({error:"configuration_missing"},503);
    const runs=()=>db.from("ozon_analytics_stock_runs");
    const rows=()=>db.from("ozon_analytics_stock_rows");
    const day=moscowDay();
    async function latest(completed=false) {
      let q=runs().select(columns).eq("seller_client_id",clientId!);
      if(completed) q=q.eq("status","completed");
      const {data,error}=await q.order("snapshot_day",{ascending:false}).order("started_at",{ascending:false}).limit(1).maybeSingle();
      if(error) throw new StockError("db_read_failed");
      return data;
    }
    async function todayCompleted() {
      const {data,error}=await runs().select(columns).eq("seller_client_id",clientId!).eq("snapshot_day",day).eq("status","completed").maybeSingle();
      if(error) throw new StockError("db_read_failed");
      return data;
    }
    const cache=()=>db.from("ozon_stock_current_cache");
    const cacheColumns="attempt_status,attempt_at,attempt_finished_at,error_summary,refreshed_at,summary";
    async function currentStatus() {
      const {data,error}=await cache().select(cacheColumns).eq("seller_client_id",clientId!).maybeSingle();
      if(error)throw new StockError("cache_read_failed");
      return data;
    }
    if(body.action==="status") return reply({today:day,latestAttempt:await latest(),latestCompleted:await latest(true),current:await currentStatus()});
    const refresh=body.action==="refresh";
    if(!refresh){
      const done=await todayCompleted();
      if(done)return reply({outcome:"already_completed",run:done});
    }
    // Shared lease across both entrypoints and both modes. Atomic conditional update;
    // no cache data is cleared on acquisition, failure or daily snapshot.
    const {error:seedError}=await cache().upsert({seller_client_id:clientId},{onConflict:"seller_client_id",ignoreDuplicates:true});
    if(seedError)throw new StockError("cache_init_failed");
    const leaseToken=crypto.randomUUID(), now=new Date(), leaseExpires=new Date(now.getTime()+240000).toISOString();
    const updates={lease_token:leaseToken,lease_expires_at:leaseExpires,
      ...(refresh?{attempt_status:"running",attempt_at:now.toISOString(),attempt_finished_at:null,error_summary:null}:{})};
    const {data:claim,error:claimError}=await cache().update(updates).eq("seller_client_id",clientId)
      .or("lease_expires_at.is.null,lease_expires_at.lt."+now.toISOString()).select("lease_token").maybeSingle();
    if(claimError)throw new StockError("sync_lease_failed");
    if(!claim)return reply({outcome:"in_progress",run:await latest()});
    releaseLease=async()=>{
      const {error}=await cache().update({lease_token:null,lease_expires_at:null}).eq("seller_client_id",clientId).eq("lease_token",leaseToken);
      if(error)throw new StockError("sync_lease_release_failed");
    };
    if(refresh)markCacheFailed=async(code)=>{
      const {error}=await cache().update({attempt_status:"failed",attempt_finished_at:new Date().toISOString(),error_summary:code})
        .eq("seller_client_id",clientId).eq("lease_token",leaseToken);
      if(error)throw new StockError("cache_fail_record_failed");
    };
    const deadline=Date.now()+85000;
    const requestOzon=createRateLimitedFetch(async (path:string,payload:unknown,timeout:number) => {
      try {
        return await fetch("https://api-seller.ozon.ru"+path,{
          method:"POST",headers:{"Client-Id":clientId!,"Api-Key":apiKey!,"Content-Type":"application/json"},
          body:JSON.stringify(payload),redirect:"error",signal:AbortSignal.timeout(timeout),
        });
      } catch { throw new StockError("ozon_transport_failed"); }
    },{deadline});
    async function ozon(path:string,payload:unknown) {
      const response=await requestOzon(path,payload);
      if(!response.ok) throw new StockError("ozon_http_"+response.status);
      try { return await response.json(); } catch { throw new StockError("ozon_invalid_json"); }
    }
    if(refresh){
      const result=await collectCurrent(ozon,leaseToken);
      if(Date.now()>=deadline)throw new StockError("collection_timeout");
      const finished=new Date().toISOString();
      const {data:published,error:publishError}=await cache().update({rows:result.rows,summary:result.summary,refreshed_at:finished,
        attempt_status:"completed",attempt_finished_at:finished,error_summary:null})
        .eq("seller_client_id",clientId).eq("lease_token",leaseToken).gt("lease_expires_at",finished).select("refreshed_at").single();
      if(publishError||!published)throw new StockError("cache_publish_failed");
      markCacheFailed=null;
      return reply({outcome:"refreshed",refreshed_at:published.refreshed_at,row_count:result.summary.row_count});
    }
    // Edge requests are bounded below 2 minutes; a 15-minute-old running record cannot be active.
    const stale=new Date(Date.now()-15*60*1000).toISOString();
    const {error:staleError}=await runs().update({status:"failed",finished_at:new Date().toISOString(),error_summary:"stale_run"}).eq("seller_client_id",clientId).eq("status","running").lt("started_at",stale);
    if(staleError) throw new StockError("db_recovery_failed");
    const {data:created,error:createError}=await runs().insert({seller_client_id:clientId,snapshot_day:day}).select(columns).single();
    if(createError?.code==="23505") return reply({outcome:"in_progress",run:await latest()});
    if(createError||!created) throw new StockError("db_run_create_failed");
    activeRun=created.id;
    recordFailure=async (id,code)=>{
      const {error}=await runs().update({status:"failed",finished_at:new Date().toISOString(),error_summary:code}).eq("id",id).eq("status","running");
      if(error) throw new StockError("db_fail_record_failed");
    };
    // Close the race between checking for a completed snapshot and acquiring the running lock.
    const concurrent=await todayCompleted();
    if(concurrent) {
      await recordFailure(created.id,"already_completed");
      activeRun=null;
      return reply({outcome:"already_completed",run:concurrent});
    }
    const store={
      progress:async(id:string,values:Record<string,number>)=>{
        if(Date.now()>=deadline) throw new StockError("collection_timeout");
        const {data,error}=await runs().update(values).eq("id",id).eq("status","running").select("id").single();
        if(error||!data) throw new StockError("db_progress_failed");
      },
      insertRows:async(values:Record<string,unknown>[])=>{
        if(Date.now()>=deadline) throw new StockError("collection_timeout");
        const {error}=await rows().insert(values);
        if(error) throw new StockError("db_rows_insert_failed");
      },
      countRows:async(id:string)=>{
        const {count,error}=await rows().select("run_id",{head:true,count:"exact"}).eq("run_id",id);
        if(error||count==null) throw new StockError("db_count_failed");
        return count;
      },
    };
    const result=await collectStock(ozon,store,created.id);
    if(moscowDay()!==day) throw new StockError("snapshot_day_changed");
    const {data:completed,error:finishError}=await runs().update({status:"completed",finished_at:new Date().toISOString(),error_summary:null}).eq("id",created.id).eq("status","running").select(columns).single();
    if(finishError||!completed) throw new StockError("db_finish_failed");
    activeRun=null;
    return reply({outcome:"completed",run:completed,catalogProducts:result.catalogProducts,noFboSku:result.noFboSku});
  } catch(e) {
    const code=e instanceof StockError ? e.code : "collection_failed";
    let failureRecorded=true;
    if(activeRun&&recordFailure) try { await recordFailure(activeRun,code); } catch { failureRecorded=false; }
    if(markCacheFailed)try{await markCacheFailed(code)}catch{failureRecorded=false;}
    return reply({error:code,failureRecorded},502);
  } finally {
    if(releaseLease)try{await releaseLease()}catch{console.warn("Ozon stock lease release failed; expires automatically");}
  }
}
