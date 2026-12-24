import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.8';
import {signFeed,sanitizeFeed} from './logic.mjs';
const customerUrl='https://b90c67a9264dea448e7e4d1d937a657f.supa.tatnet.cloud';
const customerPublicKey='sb_publishable_E3Qxs6boqz8bCkfmPBcEwcwykudG';
const env=(n:string)=>Deno.env.get(n)||'';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':'https://streetstream.ru','Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Vary':'Origin'};
const reply=(status:number,body:Record<string,unknown>)=>new Response(JSON.stringify(body),{status,headers});
Deno.serve(async req=>{
 if(req.headers.get('origin')!=='https://streetstream.ru')return reply(403,{ok:false,code:'invalid_origin'});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});if(req.method!=='POST')return reply(405,{ok:false,code:'invalid_request'});
 try{
  const raw=await req.text();if(raw.length>256)return reply(400,{ok:false,code:'invalid_request'});const {action,externalId}=JSON.parse(raw);if(!['list','reserve','cancel'].includes(action)|| (action!=='list'&&!/^[a-f0-9-]{36}$/i.test(String(externalId))))return reply(400,{ok:false,code:'invalid_request'});
  const token=req.headers.get('authorization')||'';if(!/^Bearer [A-Za-z0-9._-]{20,4096}$/.test(token))return reply(401,{ok:false,code:'auth_required'});
  const client=createClient(env('SUPABASE_URL'),env('SUPABASE_ANON_KEY'),{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await client.auth.getUser();if(error||!data.user)return reply(401,{ok:false,code:'auth_required'});
  const {data:employee,error:roleError}=await client.from('employees').select('app_role,role').eq('auth_user_id',data.user.id).maybeSingle();if(roleError||(employee?.app_role||employee?.role)!=='admin')return reply(403,{ok:false,code:'admin_required'});
  const activeAdmin=await client.rpc('erp_is_admin');if(activeAdmin.error||activeAdmin.data!==true)return reply(403,{ok:false,code:'admin_required'});
  const server=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
  const cfg=await server.rpc('website_test_order_feed_config');if(cfg.error||cfg.data?.enabled!==true)return reply(503,{ok:false,code:'feed_pending'});
  const body=await signFeed(cfg.data.key);
  const r=await fetch(customerUrl+'/rest/v1/rpc/read_website_test_orders',{method:'POST',headers:{apikey:customerPublicKey,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
  if(!r.ok)return reply(503,{ok:false,code:'feed_unavailable'});
  const incoming=sanitizeFeed(await r.json());
  const ids=incoming.map((o:any)=>o.externalId);
  const issued=ids.length?await server.from('stock_movements').select('source_document_id').eq('source_document_type','website_test_stock_issue').eq('movement_type','manual_write_off').in('source_document_id',ids):{data:[],error:null};
  if(issued.error)return reply(503,{ok:false,code:'assembly_unavailable'});
  const orders=incoming.map((o:any)=>({...o,testStockIssued:issued.data?.some((m:any)=>m.source_document_id===o.externalId)||false}));
  if(env('WEBSITE_ASSEMBLY_ENABLED')!=='true')return action==='list'?reply(200,{ok:true,orders}):reply(403,{ok:false,code:'assembly_disabled'});
  if(action!=='list'){
   const order=orders.find((o:any)=>o.externalId===externalId);if(!order)return reply(404,{ok:false,code:'order_not_found'});if(order.testStockIssued)return reply(409,{ok:false,code:'test_already_issued'});
   const result=await server.rpc('website_order_assembly_transition',{p_external_id:order.externalId,p_action:action,p_lines:order.items,p_test:order.test,p_actor:data.user.id});
   if(result.error){const allowed=['assembly_not_authorized','test_shipment_disabled','state_conflict','shared_mode_disabled','unconfirmed_product','insufficient_stock','publication_pending','reservation_changed','mapping_changed','test_already_issued'];return reply(409,{ok:false,code:allowed.includes(result.error.message)?result.error.message:'assembly_unavailable'})}
   return reply(200,{ok:true,status:result.data?.status,replayed:result.data?.replayed===true});
  }
  if(!ids.length)return reply(200,{ok:true,orders});
  const [states,authz]=await Promise.all([server.from('website_order_assembly').select('external_id,status').in('external_id',ids),server.from('website_assembly_authorizations').select('external_id,enabled,allow_test_reservation').in('external_id',ids)]);
  if(states.error||authz.error)return reply(503,{ok:false,code:'assembly_unavailable'});
  return reply(200,{ok:true,orders:orders.map((o:any)=>({...o,assemblyStatus:states.data?.find((s:any)=>s.external_id===o.externalId)?.status||null,canAssemble:!o.testStockIssued&&authz.data?.some((a:any)=>a.external_id===o.externalId&&a.enabled===true&&(!o.test||a.allow_test_reservation===true))||false}))});
 }catch{return reply(503,{ok:false,code:'feed_unavailable'})}
});
