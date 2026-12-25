// Temporary owner-pinned install mechanism. The transport JSON is staged outside Git.
import {BUCKET,OBJECT,EXPECTED_BYTES,EXPECTED_SHA,importOne,verifyBytes} from "../one-shot-import/importCore.mjs";
export const PROJECT_URL="https://jjwmaibsqdaofilxuvaw.supabase.co";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"private, no-store, max-age=0","X-Content-Type-Options":"nosniff","Content-Type":"application/json"};
const out=(status,body)=>new Response(JSON.stringify(body),{status,headers:cors});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validTransport(t){return t?.schema==="streetstream-constructor-bootstrap-v1"&&t.encoding==="gzip-base64"&&uuid.test(t.ownerUserId)&&typeof t.body==="string"&&t.body.length===762100&&/^[A-Za-z0-9+/]+={0,2}$/.test(t.body);}
export async function decodeTransport(t){
  if(!validTransport(t))throw Error("invalid_transport");
  const compressed=Uint8Array.from(atob(t.body),c=>c.charCodeAt(0));
  if(compressed.length!==571575)throw Error("invalid_compressed_size");
  const reader=new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const bytes=new Uint8Array(EXPECTED_BYTES);let offset=0;
  try{while(true){const {value,done}=await reader.read();if(done)break;if(offset+value.length>bytes.length){await reader.cancel();throw Error("invalid_decompressed_size");}bytes.set(value,offset);offset+=value.length;}}finally{reader.releaseLock();}
  if(offset!==EXPECTED_BYTES)throw Error("invalid_decompressed_size");
  await verifyBytes(bytes);return bytes;
}
async function action(req){
  const reader=req.body?.getReader();if(!reader)throw Error("missing_body");
  let n=0;const chunks=[];
  try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>1024){await reader.cancel();throw Error("oversize_body");}chunks.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(n);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
  const b=JSON.parse(new TextDecoder().decode(bytes));
  if(b?.action==="read_v1"&&Object.keys(b).length===1)return "read";
  if(b?.action==="install_v1"&&b.confirmation==="CONFIRM-PRIVATE-BUCKET-V1"&&Object.keys(b).length===2)return "install";
  throw Error("invalid_action");
}
export function createBootstrapHandler({projectUrl,serviceKey,createClient,transport}){
 return async req=>{
  if(req.method==="OPTIONS")return new Response(null,{headers:cors});
  if(req.method!=="POST")return out(405,{error:"method"});
  if(projectUrl!==PROJECT_URL||!serviceKey||!validTransport(transport))return out(503,{error:"bootstrap_config"});
  try{
    const bearer=req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];if(!bearer)return out(401,{error:"auth"});
    const db=createClient(projectUrl,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:{user},error}=await db.auth.getUser(bearer);
    if(error||!user)return out(401,{error:"auth"});
    const employee=await db.from("employees").select("app_role,is_active").eq("auth_user_id",user.id).limit(2);
    if(employee.error)return out(503,{error:"rights_unavailable"});
    if(employee.data?.length!==1||employee.data[0].app_role!=="admin"||employee.data[0].is_active!==true)return out(403,{error:"forbidden"});
    let op;try{op=await action(req);}catch{return out(400,{error:"invalid_action"});}
    const owner=user.id===transport.ownerUserId;
    if(op==="install"&&!owner)return out(403,{error:"owner_only"});
    // No artifact decode or Storage operation until JWT, active employee and requested action are verified.
    const bytes=await decodeTransport(transport);
    if(op==="install"){
      const result=await importOne(db.storage,bytes,{apply:true});
      return out(200,{installed:true,status:result.status,bytes:EXPECTED_BYTES,sha256:EXPECTED_SHA});
    }
    const plan=await importOne(db.storage,bytes,{apply:false});
    if(plan.status==="would_create_and_upload"||plan.status==="would_upload"){
      return owner?out(200,{bootstrapAvailable:true,version:"122-v1"}):out(503,{error:"private_store_unavailable"});
    }
    if(plan.status!=="already_verified")return out(503,{error:"file_unavailable"});
    // importOne verified the existing actual stored object; read again and verify exact bytes to avoid any race.
    const result=await db.storage.from(BUCKET).download(OBJECT);
    if(result.error||!result.data||result.data.size!==EXPECTED_BYTES)return out(503,{error:"file_unavailable"});
    const stored=new Uint8Array(await result.data.arrayBuffer());await verifyBytes(stored);
    return new Response(stored,{headers:cors});
  }catch{return out(503,{error:"bootstrap_unconfirmed"});}
 };
}
