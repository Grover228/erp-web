import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import {createClient} from "https://esm.sh/@supabase/supabase-js@2.49.8";
const plans:Record<string,number>={"cebc5680-5cb0-43e8-a404-ac963c54f01c":4071,"b73a6a13-d089-4280-bcad-d4c161acfb52":4007,"000614d5-88f0-4543-9162-35663318a9e4":4039,"e679f0af-bcee-4bc1-980d-aeae2864948b":4041};
const skus:Record<string,number>={"bini-black-54":2686526088,"bini-black-56":2686526683,"bini-black-58":2686526807};
const point=1020005011665480;
const response=(data:object,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
Deno.serve(async req=>{
 if(req.method!=="POST")return response({error:"method"},405);
 const token=(req.headers.get("Authorization")||"").match(/^Bearer ([a-f0-9]{64})$/)?.[1];if(!token)return response({error:"unauthorized"},401);
 const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
 const auth=await db.rpc("ozon_stock_cron_authorized",{candidate:token});if(auth.error||auth.data!==true)return response({error:"unauthorized"},401);
 const b=await req.json().catch(()=>null),id=b?.planId; if(!plans[id]||b.action!=="probe_jan_slots")return response({error:"invalid_action"},400);
 const ozonCredentials=await resolveSellerCredentials();
 const seller=ozonCredentials.clientId,key=ozonCredentials.apiKey;if(seller!=="2755428"||!key)return response({error:"seller_configuration"},503);
 const call=async(path:string,body:unknown)=>{if(!["/v1/warehouse/fbo/list","/v1/draft/crossdock/create","/v2/draft/create/info","/v2/draft/timeslot/info"].includes(path))throw Error("scope");const r=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":seller,"Api-Key":key,"Content-Type":"application/json"},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(10000)});const out=await r.json().catch(()=>({}));return {code:r.status,data:out};};
 try{
 const {data:d,error}=await db.from("chz_fbo_intro_documents").select("id,status,route,summary,boxes,updated_at,created_by").eq("id",id).maybeSingle();
 if(error||!d||d.status!=="draft"||d.route!=="warehouse"||d.summary?.plan?.trip!==1||d.boxes.length||d.summary?.ozonDraftId||d.summary?.ozonAttemptAt)return response({error:"plan_changed"},409);
 const plan=d.summary.plan;let probe=plan.slotProbe,updated=d.updated_at;
 const save=async(p:any)=>{const upd=new Date().toISOString();const r=await db.from("chz_fbo_intro_documents").update({summary:{...d.summary,plan:{...plan,slotProbe:p}},updated_at:upd}).eq("id",id).eq("updated_at",updated).eq("status","draft").select("id").maybeSingle();if(r.error||!r.data)throw Error("plan_changed");updated=upd;probe=p;};
 const counts=new Map<number,number>();for(const box of plan.boxes){const sku=skus[box.article];if(!sku||!Number.isSafeInteger(box.quantity)||box.quantity<=0)throw Error("invalid_plan");counts.set(sku,(counts.get(sku)||0)+box.quantity);}
 const items=[...counts].map(([sku,quantity])=>({sku,quantity}));
 if(items.reduce((a,b)=>a+b.quantity,0)>1000||plan.boxes.length>30)throw Error("plan_limit");
 if(!probe?.draftId){
  if(probe?.state==="creating"||probe?.state==="uncertain")return response({error:"draft_creation_unconfirmed"},409);
  const pointRes=await call("/v1/warehouse/fbo/list",{filter_by_supply_type:["CREATE_TYPE_CROSSDOCK"],search:"САРАНСК_ДО_ВОСТОЧНОЕ_ШОССЕ"});
  const pointRows=pointRes.data?.search??pointRes.data?.result?.search??[];
  if(pointRes.code!==200||!pointRows.some((r:any)=>String(r.warehouse_id??r.warehouse?.warehouse_id??r.id)===String(point)))return response({error:"point_not_verified",pointResult:pointRes.data},409);
  await save({state:"creating",createdAt:new Date().toISOString(),items,point,cluster:plans[id]});
  const draft=await call("/v1/draft/crossdock/create",{cluster_info:{macrolocal_cluster_id:plans[id],items},deletion_sku_mode:"PARTIAL",delivery_info:{drop_off_warehouse:{warehouse_id:point,warehouse_type:"SORTING_CENTER"},seller_warehouse_id:0,type:"DROPOFF"}});
  const draftId=Number(draft.data?.draft_id);
  if(draft.code!==200||!Number.isSafeInteger(draftId)||draftId<=0){await save({...probe,state:"uncertain",response:draft.data});return response({error:"draft_not_created",details:draft},409);}
  await save({...probe,state:"draft",draftId});
 }
 const info=await call("/v2/draft/create/info",{draft_id:probe.draftId});
 if(info.code!==200||info.data?.status!=="SUCCESS")return response({status:"draft_pending",draftId:probe.draftId,info:info.data});
 const cl=info.data.clusters?.find((x:any)=>x.macrolocal_cluster_id===plans[id]);const wh=cl?.warehouses?.find((x:any)=>x.availability_status?.state==="FULL_AVAILABLE");
 if(!wh)return response({status:"route_unavailable",draftId:probe.draftId,info:info.data});
 const storage=Number(wh.storage_warehouse?.warehouse_id||0);
 const slots=await call("/v2/draft/timeslot/info",{date_from:"2027-01-03",date_to:"2027-01-05",draft_id:probe.draftId,supply_type:"CROSSDOCK",selected_cluster_warehouses:[{macrolocal_cluster_id:plans[id],storage_warehouse_id:storage}]});
 await save({...probe,state:"checked",storage,checkedAt:new Date().toISOString(),slots:slots.data,http:slots.code});
 return response({status:"slots_checked",destination:plan.destination,draftId:probe.draftId,http:slots.code,data:slots.data});
 }catch(e){return response({error:e instanceof Error&&/^[a-z0-9_]{1,80}$/.test(e.message)?e.message:"probe_failed"},502);}
});