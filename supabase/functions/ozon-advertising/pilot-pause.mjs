export async function pauseSal001Pilot(body,creds,fetcher=fetch) {
 const campaign="56388338",sku="6693390039",origin="https://api-performance.ozon.ru";
 const base="/api/client/campaign";
 const isPreview=body?.action==="sal001_pause_preview";
 const isConfirm=body?.action==="sal001_pause_confirm"&&body?.confirm==="PAUSE_56388338_2000";
 if(body?.campaignId!==campaign||(!isPreview&&!isConfirm))return {error:"pilot_scope"};
 if(!creds?.clientId||!creds?.secret)return {error:"not_connected"};
 let token;
 const req=async(path,method="GET",payload)=>fetcher(origin+path,{method,redirect:"error",signal:AbortSignal.timeout(12000),headers:{"Accept":"application/json",...(token?{"Authorization":"Bearer "+token}:{}),...(payload!==undefined?{"Content-Type":"application/json"}:{})},...(payload!==undefined?{body:JSON.stringify(payload)}:{})});
 try {const r=await req("/api/client/token","POST",{client_id:creds.clientId,client_secret:creds.secret,grant_type:"client_credentials"});
 if(!r.ok)return {error:"token_rejected",httpStatus:r.status};
 token=(await r.json()).access_token;if(typeof token!=="string"||!token)return {error:"token_rejected"};
 }catch{return {error:"token_unavailable"}}
 async function status(){
  const r=await req(base+"?campaignIds="+campaign+"&page=1&pageSize=100");
  if(!r.ok)throw Error("campaign_status_unavailable");
  const list=(await r.json()).list;
  if(!Array.isArray(list)||list.length!==1)throw Error("campaign_scope_unconfirmed");
  const x=list[0];
  if(String(x.id)!==campaign||x.advObjectType!=="SKU"||x.paymentType!=="CPC")throw Error("campaign_scope_unconfirmed");
  return String(x.state);
 }
 let before;
 try {
  before=await status();
  const p=await req(base+"/"+campaign+"/v2/products?page=1&pageSize=100");
  if(!p.ok)return {error:"pilot_products_unavailable"};
  const products=(await p.json()).products;
  if(!Array.isArray(products)||products.length!==1||String(products[0].sku)!==sku)return {error:"pilot_sku_unconfirmed"};
 }catch{return {error:"pilot_preflight_unconfirmed"}}
 const finalStates=["CAMPAIGN_STATE_INACTIVE","CAMPAIGN_STATE_FINISHED","CAMPAIGN_STATE_ARCHIVED"];
 if(finalStates.includes(before))return {campaignId:campaign,state:before,readback:true,mutationAttempted:false};
 if(!["CAMPAIGN_STATE_RUNNING","CAMPAIGN_STATE_STOPPED"].includes(before))return {error:"pilot_state_unconfirmed",state:before};
 if(isPreview)return {campaignId:campaign,sku,state:before,canPause:true,readOnly:true};
 let httpStatus=null,responseState=null,responseId=null;
 try {const r=await req(base+"/"+campaign+"/deactivate","POST",{});httpStatus=r.status;if(r.ok){const x=await r.json();responseState=String(x.state);responseId=String(x.id);}}
 catch{/* Unknown outcome; don't retry, read status once. */}
 try {const state=await status();if(state==="CAMPAIGN_STATE_INACTIVE"&&((httpStatus===200&&responseId===campaign&&responseState===state)||httpStatus===null||responseId===null))return {campaignId:campaign,state,readback:true,mutationAttempted:true,httpStatus};return {campaignId:campaign,state,readback:false,mutationAttempted:true,httpStatus,error:"pause_outcome_unconfirmed"};}
 catch{return {campaignId:campaign,readback:false,mutationAttempted:true,httpStatus,error:"pause_outcome_unconfirmed"}}
}

// Fixed owner identity hash from existing verified ERP owner gate; not a credential.
export const PILOT_OWNER_HASH="a7c9f470252ffcaf8fd7d64fcb3bf06cf67ea1552286df2e884d3952f9c49496";
export async function isPilotOwner(actorId,employee){if(typeof actorId!=="string"||!employee||employee.is_active!==true||employee.app_role!=="admin")return false;const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(actorId));return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("")===PILOT_OWNER_HASH;}
