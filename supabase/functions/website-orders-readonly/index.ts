import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.8';
import {signFeed,sanitizeFeed,attachTestIssueStatus} from './logic.mjs';
const customerUrl='https://b90c67a9264dea448e7e4d1d937a657f.supa.tatnet.cloud';
const customerPublicKey='sb_publishable_E3Qxs6boqz8bCkfmPBcEwcwykudG';
const env=(n:string)=>Deno.env.get(n)||'';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':'https://streetstream.ru','Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Vary':'Origin'};
const reply=(status:number,body:Record<string,unknown>)=>new Response(JSON.stringify(body),{status,headers});
Deno.serve(async req=>{
 if(req.headers.get('origin')!=='https://streetstream.ru')return reply(403,{ok:false,code:'invalid_origin'});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});if(req.method!=='POST')return reply(405,{ok:false,code:'invalid_request'});
 try{
  const raw=await req.text();if(raw.length>256||JSON.parse(raw).action!=='list')return reply(400,{ok:false,code:'invalid_request'});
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
  const orders=sanitizeFeed(await r.json());
  const ids=orders.map((o:any)=>o.externalId);
  if(!ids.length)return reply(200,{ok:true,orders});
  const stockIssue=await server.from('stock_movements').select('id,source_document_id,source_document_type,movement_type,item_type,product_id,item_id,warehouse_id,quantity').eq('source_document_type','website_test_stock_issue').in('source_document_id',ids);
  const enriched=attachTestIssueStatus(orders,stockIssue.error?null:stockIssue.data);
  const [states,authz]=await Promise.all([server.from('website_order_assembly').select('external_id,status').in('external_id',ids),server.from('website_assembly_authorizations').select('external_id,enabled,allow_test_reservation').in('external_id',ids)]);
  if(states.error||authz.error)return reply(200,{ok:true,orders:enriched.map((o:any)=>({...o,assemblyStatus:o.stockIssueStatus==='completed'?'test_stock_issued':'unknown',canAssemble:false}))});
  return reply(200,{ok:true,orders:enriched.map((o:any)=>{const current=states.data?.find((v:any)=>v.external_id===o.externalId)?.status;const allowed=authz.data?.some((a:any)=>a.external_id===o.externalId&&a.enabled===true&&(!o.test||a.allow_test_reservation===true))===true;return {...o,assemblyStatus:o.stockIssueStatus==='completed'?'test_stock_issued':o.stockIssueStatus==='unknown'?'unknown':current||'new',canAssemble:o.stockIssueStatus==='not_processed'&&allowed};})});
 }catch{return reply(503,{ok:false,code:'feed_unavailable'})}
});
