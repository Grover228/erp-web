import {createQuoteHandler,readJsonBounded} from "./quote.mjs";
// Separate function; requires verify_jwt=true and an exact server-side owner digest.
const url=Deno.env.get("SUPABASE_URL")||"",anon=Deno.env.get("SUPABASE_ANON_KEY")||"",service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const ownerDigest=Deno.env.get("CHZ_PLANNED_TARIFF_OWNER_SHA256")||"";
const authUser=async(bearer:string)=>{
 if(!url||!anon||!service)throw Error("configuration");
 const res=await fetch(url+"/auth/v1/user",{headers:{Authorization:bearer,apikey:anon}});
 if(!res.ok)return null;return readJsonBounded(res,32768);
};
const select=async(table:string,filters:Record<string,string>,columns:string,limit:number)=>{
 const query=new URLSearchParams({...filters,select:columns,limit:String(limit)});
 const res=await fetch(url+"/rest/v1/"+table+"?"+query,{headers:{Authorization:"Bearer "+service,apikey:service}});
 if(!res.ok)throw Error("lookup");return readJsonBounded(res,8192);
};
const persistProof=async(proof:Record<string,unknown>)=>{
 const r=await fetch(url+"/rest/v1/rpc/erp_issue_production_marking_proof",{method:"POST",headers:{Authorization:"Bearer "+service,apikey:service,"Content-Type":"application/json"},body:JSON.stringify({p_proof:proof})});
 if(!r.ok)throw Error("proof_write");
 return await readJsonBounded(r,1024)===true;
};
Deno.serve(createQuoteHandler({ownerDigest,authUser,select,persistProof}));
