// Strict single physical scan before offering own production for sale. No batch/stock inference.
import {resolveSingleMark,readChzStatuses} from '../ozon-fbs-orders/marking-chz.mjs';
import {classify} from '../chz-fbo-introduction/logic.mjs';
import {exactFboConflict} from '../ozon-fbs-orders/fbs-intro-enqueue.mjs';
export async function presaleCapability(server,enabled){
 if(enabled!==true)return false;
 const [g,r]=await Promise.all([server.rpc('chz_intro_queue_guard_ready',{}),server.rpc('chz_intro_queue_presale_ready',{})]);
 return !g.error&&g.data===true&&!r.error&&r.data===true;
}
export async function enqueueBeforeSale({server,actor,code,physicalConfirmed,enabled,fetcher=fetch,now=Date.now()}){
 if(physicalConfirmed!==true)throw Error('Подтвердите физическое нанесение КИЗ на это изделие.');
 if(!await presaleCapability(server,enabled))throw Error('Добавление до продажи пока не включено.');
 const info=await resolveSingleMark(server,null,code);
 const states=classify(info.local,await readChzStatuses(server,info.local,fetcher,now));
 if(states.already.length===1&&states.needs.length===0)return {inserted:0,existing:0,alreadyIntroduced:1};
 if(states.needs.length!==1||states.already.length!==0)throw Error('ЧЗ не подтвердил APPLIED.');
 if(await exactFboConflict(server,info))throw Error('Этот КИЗ уже входит в документ FBO.');
 const r=await server.rpc('chz_intro_queue_presale_admit',{p_actor:actor,p_entry:{code_id:info.codeId,cis:info.local.all[0].cis,batch_id:info.batchId,article:info.article,gtin:info.gtin,source:'single_scan'}});
 if(r.error||!r.data||![0,1].includes(r.data.inserted)||![0,1].includes(r.data.existing)||r.data.inserted+r.data.existing!==1)throw Error('ERP не подтвердила очередь. Обновите её перед повтором.');
 return {inserted:r.data.inserted,existing:r.data.existing,alreadyIntroduced:0};
}
