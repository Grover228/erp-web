// Dedicated owner-only Tochka branch. Existing Ozon logic always receives its original request object.
export async function isTochkaRequest(req) {
 if(req.headers.get("x-erp-connection-provider")==="tochka")return true;
 if(req.method!=="POST")return false;
 try {const body=await req.clone().json();return typeof body?.action==="string"&&body.action.startsWith("tochka_");}catch{return false;}
}
