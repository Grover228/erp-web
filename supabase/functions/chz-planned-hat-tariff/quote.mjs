const RATE=Object.freeze({groupId:1,unitKopecks:61,checkedAt:"2026-12-26",expiresAt:"2027-01-25T00:00:00Z",source:"https://markirovka.ru/knowledge/tovarnie-gruppy/legkaya-promishlennost/stoimost-i-oplata-kodov-markirovki-legprom",sourceKind:"dated_official_observation"});
const CONSUMABLE="14b6a33a-2c55-4a26-ac63-c329a83ff73e";
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,x-client-info,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store","Content-Type":"application/json"};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:cors});
export async function readJsonBounded(message,maxBytes){
 const length=message.headers.get("content-length");
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>maxBytes))throw Error("body_too_large");
 if(!message.body)throw Error("body_missing");
 const reader=message.body.getReader(),chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes){await reader.cancel();throw Error("body_too_large");}chunks.push(value);}}
 finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
const exact=(rows,predicate)=>Array.isArray(rows)&&rows.length===1&&predicate(rows[0]);
// ERP stores valid GTIN-13; canonical GS1 form for comparison is zero-padded GTIN-14.
function validGtin(value){if(typeof value!=="string"||!/^\d{13,14}$/.test(value))return false;const g=value.padStart(14,"0");return !/^0+$/.test(g)&&Array.from(g).reduce((sum,d,i)=>sum+Number(d)*(i%2===0?3:1),0)%10===0;}
const validDigest=x=>typeof x==="string"&&/^[0-9a-f]{64}$/.test(x);
const digest=async x=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(x.toLowerCase()))),b=>b.toString(16).padStart(2,"0")).join("");
export function createQuoteHandler({ownerId,ownerDigest,authUser,select,persistProof,now=()=>new Date(),evidence=RATE}){
 return async req=>{
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
  if(req.method!=="POST")return json({error:"method_not_allowed"},405);
  const bearer=req.headers.get("authorization")||"";
  if((!uuid(ownerId)&&!validDigest(ownerDigest))||!/^Bearer [^ ]+$/i.test(bearer))return json({error:"access_denied"},401);
  try{
   const user=await authUser(bearer);
   if(!uuid(user?.id)||(uuid(ownerId)&&user.id!==ownerId)||(validDigest(ownerDigest)&&await digest(user.id)!==ownerDigest))return json({error:"access_denied"},403);
   const exactOwner=user.id;
   const emp=await select("employees",{auth_user_id:"eq."+exactOwner},"auth_user_id,app_role,is_active",2);
   if(!exact(emp,r=>r.auth_user_id===exactOwner&&r.app_role==="admin"&&r.is_active===true))return json({error:"access_denied"},403);
   let body;try{body=await readJsonBounded(req,2048);}catch{return json({error:"invalid_or_oversize_request"},400);}
   const keys=body&&Object.keys(body).sort().join(",");
   const issue=keys==="mode,productId,requestId,techCardId"&&body.mode==="issue_production_proof"&&uuid(body.requestId);
   if(!body||(!issue&&keys!=="productId,techCardId")||!uuid(body.productId)||!uuid(body.techCardId))return json({error:"invalid_request"},400);
   const {productId,techCardId}=body;
   const result={readOnly:!issue,productId,techCardId,eligible:false};
   const current=now().getTime(),checked=Date.parse(evidence.checkedAt+"T00:00:00Z"),expiry=Date.parse(evidence.expiresAt);
   if(!Number.isFinite(current)||!Number.isFinite(checked)||!Number.isFinite(expiry)||expiry<=checked||expiry-checked>30*86400000||current<checked-86400000||current>=expiry||evidence.groupId!==1||evidence.sourceKind!=="dated_official_observation"||evidence.source!==RATE.source||!Number.isSafeInteger(evidence.unitKopecks)||evidence.unitKopecks<=0)return json({...result,reason:"dated_tariff_unavailable"});
   const [products,cards,lines,mappings]=await Promise.all([
     select("products",{id:"eq."+productId},"id,article,is_active",2),
     select("tech_cards",{id:"eq."+techCardId},"id,product_id,is_active",2),
     select("tech_card_consumables",{tech_card_id:"eq."+techCardId,consumable_id:"eq."+CONSUMABLE},"tech_card_id,consumable_id,quantity",2),
     select("chz_product_mappings",{product_id:"eq."+productId},"product_id,gtin,good_mark_flag,good_status",2),
   ]);
   const valid=exact(products,p=>p.id===productId&&p.is_active===true&&/^bini-(black|gr[ae]y)-(50|52|54|56|58)$/.test(p.article||""))
     &&exact(cards,c=>c.id===techCardId&&c.product_id===productId&&c.is_active===true)
     &&exact(lines,l=>l.tech_card_id===techCardId&&l.consumable_id===CONSUMABLE&&Number(l.quantity)===1)
     &&exact(mappings,m=>m.product_id===productId&&m.good_mark_flag===true&&m.good_status?.toLowerCase()==="published"&&validGtin(m.gtin));
   if(!valid)return json({...result,reason:"scope_not_verified"});
   if(issue){
     if(typeof persistProof!=="function")return json({...result,reason:"proof_unavailable"});
     const proof={request_id:body.requestId,owner_id:exactOwner,product_id:productId,tech_card_id:techCardId,consumable_id:CONSUMABLE,group_id:evidence.groupId,unit_kopecks:evidence.unitKopecks,checked_on:evidence.checkedAt,tariff_expires_at:evidence.expiresAt,source:evidence.source,source_kind:evidence.sourceKind,proof_expires_at:new Date(Math.min(expiry,current+15*60*1000)).toISOString()};
     if(await persistProof(proof,current)!==true)return json({...result,reason:"proof_unavailable"});
     return json({...result,eligible:true,proofId:body.requestId});
   }
   return json({...result,eligible:true,consumableId:CONSUMABLE,codesPerUnit:1,tariff:{groupId:evidence.groupId,unitKopecks:evidence.unitKopecks,checkedAt:evidence.checkedAt,expiresAt:evidence.expiresAt,source:evidence.source,sourceKind:evidence.sourceKind}});
  }catch{return json({error:"verification_unavailable"},503);}
 };
}
