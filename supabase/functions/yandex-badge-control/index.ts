import {prepareShared} from './prepare.mjs';
import {resolveSellerCredentials} from '../_shared/ozonSellerCredentials.ts';
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.8';
const env=(name:string)=>Deno.env.get(name)||'';
const origin='https://streetstream.ru';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Vary':'Origin'};
const reply=(status:number,body:Record<string,unknown>)=>new Response(JSON.stringify(body),{status,headers});
const cfg=()=>({execute:env('YANDEX_BADGE_FBS_EXECUTE')==='true',publish:env('YANDEX_BADGE_FBS_PUBLISH')==='true',key:!!(env('YANDEX_BADGE_FBS_WRITE_API_KEY')||env('YANDEX_MARKET_API_KEY'))});
function assess(c:any,a:any[],o:any[],flags=cfg(),ozonFresh=true){
 const taxReady=['USN','AUSN'].includes(c?.tax_regime)&&Boolean(c?.tax_confirmed_at)&&Boolean(c?.cutover_at)&&c?.warehouse_id===1745795;
 const exposure=a.reduce((n,x)=>n+Number(x.exposure_remaining||0),0);
 const exchangeMode=c?.exchange_mode==="shared_primary"?"shared_primary":"exclusive_pool",shared=exchangeMode==="shared_primary";
 const divergences=a.filter(x=>x.shared_review_reason).length;
 const activeScope=shared?a.filter(x=>x.shared_scope_state==="active").length:a.length,awaitingScope=shared?a.filter(x=>x.shared_scope_state==="awaiting_card").length:0;
 const unresolved=o.length>0;
 const ordersFresh=!!c?.last_orders_sync_at&&Date.now()-Date.parse(c.last_orders_sync_at)<=180000&&Date.now()>=Date.parse(c.last_orders_sync_at);
 const reasons:string[]=[];
 if(!taxReady)reasons.push('tax_not_confirmed');
 if(!flags.execute)reasons.push('execution_gate_off');
 if(!flags.publish)reasons.push('publication_gate_off');
 if(!flags.key)reasons.push('write_key_missing');
 if(c?.orders_review||!ordersFresh)reasons.push('orders_review_required');
 if(!activeScope)reasons.push(shared?'scope_required':'allocation_required');
 if(shared&&!ozonFresh)reasons.push('ozon_orders_stale');
 if(divergences)reasons.push('stock_review_required');
 return {enabled:!!c.enabled,publishEnabled:!!c.publish_enabled,effectiveSync:!!c.enabled&&taxReady&&flags.execute,effectivePublish:!!c.enabled&&!!c.publish_enabled&&taxReady&&flags.execute&&flags.publish&&flags.key&&!c.orders_review&&ordersFresh&&activeScope>0&&ozonFresh,taxReady,exposure,unresolved,ordersFresh,reasons,exchangeMode,scopeCount:activeScope,awaitingCount:awaitingScope,divergences,lastOrdersSyncAt:c.last_orders_sync_at,canEnableSync:taxReady&&flags.execute&&(!shared||activeScope>0),canEnablePublish:taxReady&&flags.execute&&flags.publish&&flags.key&&!!c.enabled&&!c.orders_review&&ordersFresh&&activeScope>0&&ozonFresh,canDisableSync:!c.publish_enabled&&exposure===0&&!unresolved};
}
async function readState(db:any){
 const [c,a,o]=await Promise.all([db.from('yandex_badge_fbs_control').select('enabled,publish_enabled,tax_regime,tax_confirmed_at,cutover_at,warehouse_id,last_orders_sync_at,orders_review,exchange_mode').eq('campaign_id',143647382).single(),db.from('yandex_badge_fbs_allocations').select('exposure_remaining,shared_review_reason,shared_scope_state').limit(500),db.from('yandex_badge_fbs_orders').select('id').in('state',['observed','reserved','review']).limit(1)]);
 if(c.error||a.error||o.error||!c.data||!Array.isArray(a.data)||!Array.isArray(o.data))throw Error('control_unavailable');
 const source=c.data.exchange_mode==="shared_primary"?await db.rpc('yandex_badge_shared_ozon_fresh'):null;
 return {c:c.data,a:a.data,o:o.data,state:assess(c.data,a.data,o.data,cfg(),source?source.error===null&&source.data===true:true)};
}
Deno.serve(async req=>{
 if(req.headers.get('origin')!==origin)return reply(403,{ok:false,code:'invalid_origin'});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});if(req.method!=='POST')return reply(405,{ok:false,code:'invalid_request'});
 try{
 const body=await req.json();const action=body?.action;
 if(Object.keys(body||{}).join(',')!=='action'||!['status','scope_preview','prepare_shared','sync_now','enable_sync','disable_sync','enable_publish','disable_publish'].includes(action))return reply(400,{ok:false,code:'invalid_request'});
 const token=req.headers.get('authorization')||'';if(!/^Bearer [A-Za-z0-9._-]{20,4096}$/.test(token))return reply(401,{ok:false,code:'auth_required'});
 const client=createClient(env('SUPABASE_URL'),env('SUPABASE_ANON_KEY'),{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
 const {data,error}=await client.auth.getUser();if(error||!data.user)return reply(401,{ok:false,code:'auth_required'});
 const {data:employee,error:roleError}=await client.from('employees').select('app_role,role').eq('auth_user_id',data.user.id).maybeSingle();if(roleError||(employee?.app_role||employee?.role)!=='admin')return reply(403,{ok:false,code:'admin_required'});
 const activeAdmin=await client.rpc('erp_is_admin');if(activeAdmin.error||activeAdmin.data!==true)return reply(403,{ok:false,code:'admin_required'});
 const db=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
 if(action==='prepare_shared'){
  const initial=await readState(db);
  if(initial.c.enabled||initial.c.publish_enabled||initial.c.exchange_mode!=='exclusive_pool')return reply(409,{ok:false,code:'conditions_not_met',state:initial.state});
  const saved=await resolveSellerCredentials();if(saved.clientId!=='2755428'||!saved.apiKey)return reply(503,{ok:false,code:'ozon_read_unavailable'});
  const ozonCall=async(path:string,body:unknown)=>{
   if(!['/v4/product/info/stocks','/v2/product/info/stocks-by-warehouse/fbs'].includes(path))throw Error('read_scope');
   const r=await fetch('https://api-seller.ozon.ru'+path,{method:'POST',headers:{'Client-Id':'2755428','Api-Key':saved.apiKey,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(9000)});
   if(!r.ok)throw Error('ozon_read_unavailable');return await r.json();
  };
  try{const prepared=await prepareShared({db,ozonCall});return reply(200,{ok:true,prepared,state:(await readState(db)).state})}
  catch(e){const code=e instanceof Error?e.message:'';return reply(409,{ok:false,code:['scope_preview_unavailable','scope_mismatch','scope_stale','ozon_balance_mismatch','ozon_legacy_scope_mismatch','ozon_zero_unconfirmed','existing_orders_require_review','prepare_recheck_required','ozon_read_unavailable'].includes(code)?code:'prepare_recheck_required'})}
 }
 if(action==='scope_preview'){
  const r=await db.functions.invoke('yandex-badge-fbs',{body:{action:'scope_preview'}});
  if(r.error||r.data?.mode!=='scope_preview'||r.data?.writes!==false||typeof r.data.verifiedStockWriteScope!=='boolean'||!Array.isArray(r.data.rows))return reply(502,{ok:false,code:'scope_preview_unavailable'});
  // Only explicitly allowed sanitized fields. No token, raw Market response, buyer data or service role in browser.
  const rows=r.data.rows.map((x:any)=>({itemId:x.itemId,article:x.article,scopeState:x.scopeState,marketOfferId:x.marketOfferId,marketStatus:x.marketStatus,marketReserved:x.marketReserved,remoteFree:x.remoteFree,primaryFree:x.primaryFree,ozonSku:x.ozonSku,ozonSharedEnabled:x.ozonSharedEnabled,ozonLastAgreedFree:x.ozonLastAgreedFree,ozonLegacyObservedFree:x.ozonLegacyObservedFree}));
  return reply(200,{ok:true,readOnly:true,verifiedStockWriteScope:r.data.verifiedStockWriteScope,checkedAt:r.data.checkedAt,rows});
 }

 const {c,state}=await readState(db);if(action==='status')return reply(200,{ok:true,state});
 if(action==='sync_now'){
  if(state.exchangeMode!=='shared_primary'||c.publish_enabled||!state.effectiveSync)return reply(409,{ok:false,code:'conditions_not_met',state});
  const r=await db.functions.invoke('yandex-badge-fbs',{body:{action:'sync'}});
  const after=(await readState(db)).state;
  if(r.error||r.data?.mode!=='sync'||!after.ordersFresh)return reply(409,{ok:false,code:'sync_not_verified',state:after});
  return reply(200,{ok:true,state:after,sync:{mode:'sync',review:r.data.review===true}});
 }
 // The locked SQL RPC is the single place to change control. It rechecks readiness and exposure inside the database.
 if(action==='enable_sync'&&!state.canEnableSync||action==='enable_publish'&&!state.canEnablePublish||action==='disable_sync'&&!state.canDisableSync)return reply(409,{ok:false,code:'conditions_not_met',state});
 const res=await db.rpc('yandex_badge_fbs_operator_toggle',{p_action:action});
 if(res.error||res.data!==true)return reply(409,{ok:false,code:'state_changed',state:(await readState(db)).state});
 return reply(200,{ok:true,state:(await readState(db)).state});
 }catch{return reply(503,{ok:false,code:'control_unavailable'})}
});
