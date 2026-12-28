import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.8';
import {SHOP,createMarketReader,auditMarket,readOrders,parseWarehouseIds,safeError} from './logic.mjs';
import {fetchOrderLabel} from './order-label.mjs';
import {PDFDocument} from 'npm:pdf-lib@1.17.1';
const env=(name:string)=>Deno.env.get(name)||'';
const origin='https://streetstream.ru';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Vary':'Origin'};
const reply=(status:number,body:Record<string,unknown>)=>new Response(JSON.stringify(body),{status,headers});
const readClient=()=>createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
async function allRows(query:(from:number,to:number)=>any){let out:any[]=[];for(let i=0;i<20;i++){const from=i*500;const r=await query(from,from+499);if(r.error||!Array.isArray(r.data))throw Error('erp_read_unavailable');out.push(...r.data);if(r.data.length<500)return out;}throw Error('erp_read_limit');}
function stockFact(rows:any[]){if(!rows.length)return null;if(rows.length!==1)return{status:'ambiguous_ledger',onHand:null,reserved:null,available:null};const r=rows[0];const vals=[r.quantity_on_hand,r.quantity_reserved,r.quantity_available].map(x=>x===null||x===undefined?NaN:Number(x));const [onHand,reserved,available]=vals;if(!vals.every(Number.isSafeInteger)||vals.some(x=>x<0)||onHand-reserved!==available)return{status:'inconsistent_ledger',onHand:Number.isSafeInteger(onHand)?onHand:null,reserved:Number.isSafeInteger(reserved)?reserved:null,available:null,reportedAvailable:Number.isSafeInteger(available)?available:null};return{status:'ledger_verified',onHand,reserved,available};}
async function erpCatalog(){const db=readClient();const w=await db.from('warehouses').select('id').eq('code','PRIMARY').eq('is_active',true).maybeSingle();if(w.error||!w.data?.id)throw Error('erp_warehouse_unavailable');const [products,resale,stock]=await Promise.all([
 allRows((a,b)=>db.from('products').select('id,article,name,is_active,category').order('id').range(a,b)),
 allRows((a,b)=>db.from('items').select('id,article,name,is_active').eq('item_type','resale_product').order('id').range(a,b)),
 allRows((a,b)=>db.from('stock_available_by_warehouse').select('product_id,item_id,item_type,quantity_on_hand,quantity_reserved,quantity_available').eq('warehouse_id',w.data.id).in('item_type',['product','resale_product']).order('product_id').order('item_id').range(a,b))]);
 return [...products.map(p=>({...p,kind:'product',stock:stockFact(stock.filter(s=>s.item_type==='product'&&s.product_id===p.id))})),...resale.map(p=>({...p,kind:'resale_product',stock:stockFact(stock.filter(s=>s.item_type==='resale_product'&&s.item_id===p.id))}))];}
let auditBusy=false,ordersBusy=false;
Deno.serve(async req=>{
 if(req.headers.get('origin')!==origin)return reply(403,{ok:false,code:'invalid_origin'});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});if(req.method!=='POST')return reply(405,{ok:false,code:'invalid_request'});
 try{
  const raw=await req.text();if(raw.length>128)return reply(400,{ok:false,code:'invalid_request'});const b=JSON.parse(raw);if(!b||typeof b!=='object'||Array.isArray(b)||(!((Object.keys(b).join(',')==='action'&&['status','audit','badge_preview','badge_orders_preview','orders_preview'].includes(b.action))||(Object.keys(b).sort().join(',')==='action,orderId'&&b.action==='label_preview'&&typeof b.orderId==='string'&&/^\d{1,15}$/.test(b.orderId)))))return reply(400,{ok:false,code:'invalid_request'});
  const token=req.headers.get('authorization')||'';if(!/^Bearer [A-Za-z0-9._-]{20,4096}$/.test(token))return reply(401,{ok:false,code:'auth_required'});
  const client=createClient(env('SUPABASE_URL'),env('SUPABASE_ANON_KEY'),{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await client.auth.getUser();if(error||!data.user)return reply(401,{ok:false,code:'auth_required'});
  const {data:employee,error:roleError}=await client.from('employees').select('app_role,role').eq('auth_user_id',data.user.id).maybeSingle();if(roleError||(employee?.app_role||employee?.role)!=='admin')return reply(403,{ok:false,code:'admin_required'});
  const activeAdmin=await client.rpc('erp_is_admin');if(activeAdmin.error||activeAdmin.data!==true)return reply(403,{ok:false,code:'admin_required'});
  const apiKey=env('YANDEX_MARKET_API_KEY');let configured:boolean;try{createMarketReader(apiKey);configured=true}catch{configured=false;}
  if(b.action==='status')return reply(200,{ok:true,configured,readOnly:true,...SHOP});
  if(!configured)return reply(503,{ok:false,code:'key_not_configured'});
  if(b.action==='label_preview'){
   try{const bytes=await fetchOrderLabel(apiKey,b.orderId);const pdf=await PDFDocument.load(bytes);const pageCount=pdf.getPageCount(),mm=(x:number)=>x*72/25.4;if(pageCount<1||pageCount>50||pdf.getPages().some(p=>{const a=p.getSize();return Math.abs(a.width-mm(58))>mm(.5)||Math.abs(a.height-mm(40))>mm(.5)||p.getRotation().angle!==0;}))return reply(422,{ok:false,code:'label_size_unverified'});
   let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.slice(i,i+8192));return reply(200,{ok:true,readOnly:true,writes:false,orderId:b.orderId,format:'58x40',pageCount,pdfBase64:btoa(binary)});}catch(e){return reply(502,{ok:false,code:'label_unavailable',detail:safeError(e)});}
  }
  if(b.action==='orders_preview'){
   if(ordersBusy)return reply(409,{ok:false,code:'orders_in_progress'});ordersBusy=true;
   try{return reply(200,{ok:true,...await readOrders(createMarketReader(apiKey))});}
   catch(e){return reply(502,{ok:false,code:'orders_unavailable',detail:safeError(e)});}
   finally{ordersBusy=false;}
  }
  if(b.action==='badge_preview'||b.action==='badge_orders_preview'){
   const result=await readClient().functions.invoke('yandex-badge-fbs-preview',{body:{action:b.action==='badge_preview'?'preview':'orders_preview'}});
   if(result.error||!result.data||!['preview_only','orders_preview'].includes(result.data.mode))return reply(502,{ok:false,code:'badge_preview_unavailable'});
   return reply(200,{ok:true,readOnly:true,...result.data});
  }
  if(auditBusy)return reply(409,{ok:false,code:'audit_in_progress'});auditBusy=true;
  try{let erp;try{erp=await erpCatalog()}catch{return reply(502,{ok:false,code:'erp_read_unavailable'})};const result=await auditMarket({read:createMarketReader(apiKey),erp,configuredWarehouseIds:parseWarehouseIds(env('YANDEX_MARKET_PARTNER_WAREHOUSE_IDS'))});return reply(200,{ok:true,readOnly:true,...result});}
  catch(e){return reply(502,{ok:false,code:'audit_failed',detail:safeError(e)});}
  finally{auditBusy=false;}
 }catch{return reply(503,{ok:false,code:'audit_unavailable'})}
});
