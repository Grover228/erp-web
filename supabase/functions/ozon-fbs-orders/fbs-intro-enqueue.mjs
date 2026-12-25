// Admission uses fresh Ozon and GIS MT reads; never binds, ships or submits.
import {validPostingNumber} from './marking.mjs';
import {resolveSingleMark,readChzStatuses} from './marking-chz.mjs';
import {classify} from '../chz-fbo-introduction/logic.mjs';

export async function queueCapability(server,enabled){
 if(enabled!==true)return false;
 const [guard,ready]=await Promise.all([
  server.rpc('chz_intro_queue_guard_ready',{}),
  server.rpc('chz_intro_fbs_admission_ready',{})
 ]);
 return !guard.error&&guard.data===true&&!ready.error&&ready.data===true;
}
export async function exactFboConflict(server,info){
 if(!info.claimed)return false;
 const claims=await server.from('chz_fbo_intro_batch_claims').select('document_id').eq('batch_id',info.batchId).limit(2);
 if(claims.error||!Array.isArray(claims.data)||claims.data.length>1)throw Error('Состав документа FBO не подтверждён.');
 if(!claims.data.length)return false;
 const rows=await server.from('chz_fbo_intro_documents').select('document_text').eq('id',claims.data[0].document_id).limit(2);
 if(rows.error||rows.data?.length!==1)throw Error('Состав документа FBO не подтверждён.');
 let body;try{body=JSON.parse(rows.data[0].document_text)}catch{throw Error('Состав документа FBO не подтверждён.')}
 const codes=body?.products?.map?.(p=>p.uit_code);
 if(body?.production_type!=='OWN_PRODUCTION'||!Array.isArray(codes)||!codes.length||codes.some(c=>typeof c!=='string'||c.length!==31)||new Set(codes).size!==codes.length)throw Error('Состав документа FBO не подтверждён.');
 return codes.includes(info.local.all[0].cis);
}
export async function inspectFbsIntro(server,context,raw,fetcher=fetch,now=Date.now()){
 if(!context?.eligible||!validPostingNumber(context.postingNumber)||!/^\d+$/.test(String(context.sku))||context.quantity!==1||!context.offerId||!Number.isSafeInteger(context.warehouseId))throw Error('Ozon не подтвердил отправление и SKU.');
 const map=await server.from('ozon_sku_mappings').select('article').eq('sku',String(context.sku)).limit(2);
 if(map.error||map.data?.length!==1||map.data[0].article!==context.offerId)throw Error('ERP не подтвердила связь SKU и артикула Ozon.');
 const info=await resolveSingleMark(server,context,raw);
 const states=classify(info.local,await readChzStatuses(server,info.local,fetcher,now));
 if(states.already.length===1&&states.needs.length===0)return {status:'INTRODUCED',info};
 if(states.needs.length!==1||states.already.length!==0)throw Error('ЧЗ не подтвердил точный статус.');
 if(await exactFboConflict(server,info))return {status:'FBO_CLAIM',info};
 return {status:'APPLIED',info};
}
export async function enqueueFbsIntro({server,actor,seller,context,raw,physicalConfirmed,enabled,fetcher=fetch,now=Date.now()}){
 if(physicalConfirmed!==true)throw Error('Подтвердите физическое нанесение КИЗ.');
 if(!await queueCapability(server,enabled))throw Error('Добавление в очередь пока не включено.');
 const {status,info}=await inspectFbsIntro(server,context,raw,fetcher,now);
 if(status==='INTRODUCED')return {inserted:0,existing:0,alreadyIntroduced:1};
 if(status!=='APPLIED')throw Error('Код уже участвует в документе FBO. Проверьте его статус.');
 const {data,error}=await server.rpc('chz_intro_fbs_admit',{
  p_actor:actor,p_seller:seller,p_posting:context.postingNumber,p_sku:String(context.sku),
  p_warehouse:context.warehouseId,p_entry:{code_id:info.codeId,cis:info.local.all[0].cis,batch_id:info.batchId,article:info.article,gtin:info.gtin,source:'fbs_scan'}
 });
 if(error||!data||![0,1].includes(data.inserted)||![0,1].includes(data.existing)||data.inserted+data.existing!==1)throw Error('ERP не подтвердила постановку КИЗ. Проверьте очередь перед повтором.');
 return {inserted:data.inserted,existing:data.existing,alreadyIntroduced:0};
}
