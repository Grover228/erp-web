const fixed=Object.freeze({ozon:{route:'ozon-promotions?diagnostic=ozon-promo-probe',body:Object.freeze({})},chz:{route:'chz-readonly-auth-test?diagnostic=legacy-auth-test',body:Object.freeze({action:'challenge'})}});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function runOwnerDiagnostic(client,kind,enabled){
 if(enabled!==true||!Object.hasOwn(fixed,kind))throw Error('unavailable');
 const {data:who,error:authError}=await client.auth.getUser();
 if(authError||!who?.user?.id)throw Error('unavailable');
 const verified=await client.rpc('erp_is_admin');
 if(verified.error||verified.data!==true)throw Error('unavailable');
 const p=fixed[kind];const {data,error}=await client.functions.invoke(p.route,{body:p.body});
 if(error||!data||data.error)throw Error('unavailable');
 if(kind==='ozon'){
  if(!Array.isArray(data.actions)||!Array.isArray(data.auto_add_waves)||data.auto_add_waves.some(x=>!Array.isArray(x?.products)||x.total!==x.products.length))throw Error('unavailable');
  return {kind,actions:data.actions.length,waves:data.auto_add_waves.length,positions:data.auto_add_waves.reduce((a,x)=>a+x.products.length,0)};
 }
 if(data.mode!=='sandbox'||!uuid.test(data.uuid)||typeof data.data!=='string'||data.data.length<1||data.data.length>8192)throw Error('unavailable');
 return {kind,challenge:true};
}
