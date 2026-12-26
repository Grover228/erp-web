import {supabase} from '../../supabase';

export type PackageLabelQueueState={batchId:string;quantity:number;status:string;jobId?:string;message:string};
// The existing database RPC serializes by production batch and returns its single job.
// A network retry is a status lookup, never another physical print command.
export async function queuePackageLabels(batchId:string,quantity:number):Promise<PackageLabelQueueState>{
 const {data,error}=await supabase.rpc('enqueue_batch_product_labels',{p_batch_id:batchId});
 if(error)throw new Error(error.message);
 const status=String(data?.status||'');
 if(['pending','claimed','printed','failed'].includes(status)){
  if(Number(data?.quantity)!==quantity||typeof data?.jobId!=='string'||!data.jobId)throw Error('Количество или номер задания этикеток не подтверждены.');
  const message=status==='pending'?'Товарные этикетки в очереди Xprinter':status==='claimed'?'Принтер принял товарные этикетки':status==='printed'?'Служба печати подтвердила товарные этикетки':'Ошибка печати товарных этикеток. Проверьте фактическую печать перед повтором';
  return {batchId,quantity,status,jobId:data.jobId,message};
 }
 if(!['marked','not_configured','blocked'].includes(status))throw Error('Неизвестный ответ очереди товарных этикеток.');
 return {batchId,quantity,status,message:status==='not_configured'?'Профиль печати товарной этикетки не включен':status==='marked'?'Товарная этикетка отдельно не печатается: есть маркировка':'Печать товарных этикеток не подтверждена: проверьте техкарту'};
}
