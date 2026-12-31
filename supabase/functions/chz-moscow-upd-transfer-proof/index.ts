import {createClient} from "npm:@supabase/supabase-js@2";
import {DOMParser} from "npm:@xmldom/xmldom@0.9.12";
import {inspectUpd,decodeXml,fromBase64} from "./edoLiteCore.mjs";
import {exactCis,verifyMeta,sessionValid,runRead} from "./proof.mjs";
import {handleNovTransfer,parseNovRequest} from "./novProof.mjs";
const OWNER="0cca287c-499b-4bd9-95da-9d21dedb36c3", SELLER="132770545834", RECIPIENT="7704217370";
const PIN={id:"732e8bb2-589c-42e1-955b-cd47a4e8d698",selection:"fab659dd-fd5f-455a-b09b-8edcce5bafc1",edo:"56ad52f4-1687-480b-ad63-756353ec72b3",order:"2000079645617",number:"251226-1",date:"25.12.2026",original:"697a24642c884f511d1f8eb4414008f1a59d51585c6d22b970baec500059904c",returned:"0c2d12880839409ba2cf6cfe5dbda0edb413c926cbec32b4f526e7b164fa0350"};
const HEAD={"Access-Control-Allow-Origin":"https://streetstream.ru","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const json=(b:unknown,s=200)=>new Response(JSON.stringify(b),{status:s,headers:HEAD});
const parse=(s:string)=>new DOMParser({onError:(level:string)=>{if(level!=="warning")throw Error("xml_parse")}}).parseFromString(s,"application/xml");
let busy=false;
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:HEAD});
 if(req.method!=="POST")return json({error:"method"},405);
 try{
 const jwt=req.headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];if(!jwt)return json({error:"auth_required"},401);
 const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:{user},error}=await db.auth.getUser(jwt);if(error||!user)return json({error:"auth_required"},401);if(user.id!==OWNER)return json({error:"owner_only"},403);
 const emp=await db.from("employees").select("app_role,is_active").eq("auth_user_id",OWNER).maybeSingle();if(emp.error||emp.data?.is_active!==true||emp.data?.app_role!=="admin")return json({error:"owner_only"},403);
 if(Number(req.headers.get("Content-Length")??0)>512)return json({error:"scope"},403);
 const raw=await req.text();if(raw.length>512)return json({error:"scope"},403);
 const body=JSON.parse(raw);
 if(body?.action==="verify_transfer_novosibirsk"){
  try{parseNovRequest(body)}catch{return json({error:"scope"},403)}
  if(busy)return json({error:"check_in_progress"},409);busy=true;
  try{return json(await handleNovTransfer({db,body,parse}));}
  catch(e){return json({error:(e as Error).message==="gis_auth_expired"?"gis_auth_expired":"source_or_provider_unconfirmed"},(e as Error).message==="gis_auth_expired"?401:422)}
  finally{busy=false}
 }
 if(!body||Array.isArray(body)||typeof body!=="object"||Object.keys(body).length!==1||body.action!=="verify_transfer")return json({error:"scope"},403);
 if(busy)return json({error:"check_in_progress"},409);busy=true;
 try{
 const result=await db.from("edo_lite_supply_upd").select("id,selection_id,edo_id,order_number,document_number,document_date,quantity,seller_inn,recipient_inn,file_hash,returned_hash,signing_actor,signing_requested_at,status,filename,xml_base64,returned_xml_base64,codes_hash").eq("id",PIN.id).single();if(result.error||!result.data)return json({error:"source_unavailable"},422);const row=result.data;
 const original=fromBase64(row.xml_base64),returned=fromBase64(row.returned_xml_base64),a=await inspectUpd(original,row.filename,parse),b=await inspectUpd(returned,row.filename,parse);
 verifyMeta(row,a,b,PIN,OWNER,SELLER,RECIPIENT);
 const list=(bytes:Uint8Array)=>Array.from(parse(decodeXml(bytes).source).getElementsByTagName("КИЗ")).map(n=>exactCis(n.textContent||"")).sort();
 const codes=list(original),signedCodes=list(returned);if(codes.length!==42||new Set(codes).size!==42||JSON.stringify(codes)!==JSON.stringify(signedCodes))return json({error:"source_codes_mismatch"},422);
 const s=await db.from("chz_integration_state").select("gis_token,gis_expires_at").eq("key","default").single();if(s.error||!sessionValid(s.data,Date.now()))return json({error:"gis_auth_expired"},401);
 const started=Date.now();
 const lookup=async(batch:string[])=>{
 if(!sessionValid(s.data,Date.now())||Date.now()-started>65000)throw Error("unconfirmed");
 const r=await fetch("https://markirovka.crpt.ru/api/v3/true-api/cises/info?pg=lp",{method:"POST",headers:{Authorization:"Bearer "+s.data.gis_token,Accept:"application/json","Content-Type":"application/json"},body:JSON.stringify(batch),redirect:"error",signal:AbortSignal.timeout(6000)});if(!r.ok)throw Error("unconfirmed");const rd=r.body?.getReader();if(!rd)throw Error("unconfirmed");let count=0;const chunks:Uint8Array[]=[];try{for(;;){const {done,value}=await rd.read();if(done)break;count+=value.byteLength;if(count>256*1024)throw Error("unconfirmed");chunks.push(value)}}finally{await rd.cancel().catch(()=>{})}const full=new Uint8Array(count);let pos=0;for(const chunk of chunks){full.set(chunk,pos);pos+=chunk.byteLength}return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(full));
 };
 const proof=await runRead(codes,SELLER,RECIPIENT,lookup,{pause:()=>new Promise(r=>setTimeout(r,250)),timeBudget:65000});
 return json({documentNumber:PIN.number,orderNumber:PIN.order,...proof,interpretation:"Текущий владелец по ГИС МТ; не самостоятельное доказательство истории операции."});
 }finally{busy=false}
 }catch{return json({error:"source_or_provider_unconfirmed"},422)};
});