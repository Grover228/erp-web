import {useRef,useState} from 'react';
import {supabase} from '../supabase';
type Row={article:string|null;name:string;available:number|null;reserved?:number;classification?:string;target:number|null;reason:string};
type Snapshot={readOnly:true;publicationEnabled:false;snapshotAt:string;rows:Row[];summary:{positiveItems:number;existing:number;newCandidates:number;blocked:number}};
type Pack={readOnly:true;signEnabled:false;publicationEnabled:false;article:string;batchNumber:string;transferNumber:string;quantity:number;applied:number;introduced:number;other:number;canPrepareAfterApproval:boolean;documentPrepared:false};
const reasons:Record<string,string>={existing_automation:'Обмен уже работает',candidate_unmarked:'Кандидат без маркировки',paused:'Обмен приостановлен',mapping_or_warehouse:'Проверить связь SKU и склада',local_missing:'Нет единственного товара ERP',stock_invalid:'Проверить учёт остатка',card_identity:'Карточка не подтверждена',archived_or_unknown:'Архив или статус неизвестен',card_blocked:'Карточка не готова к продаже',fbs_channel_unconfirmed:'Канал FBS не подтверждён',group_scope_not_confirmed:'Группа не включена',remote_baseline_review:'Остаток Ozon требует сверки',classification_unknown:'Уточнить обязательность маркировки',physical_and_gis_proof_required:'Подтвердить пачку и ввод кодов',gtin_or_catalog_missing:'Нет подтверждённой карточки ЧЗ'};
export default function OzonSharedFbsCoverage(){
 const lock=useRef(false);
 const [data,setData]=useState<Snapshot|null>(null),[pack,setPack]=useState<Pack|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[batch,setBatch]=useState(''),[transfer,setTransfer]=useState(''),[physical,setPhysical]=useState(false);
 async function load(body:Record<string,unknown>){
 if(lock.current)return;lock.current=true;setBusy(true);setError('');
 if(body.action==='coverage')setData(null);else setPack(null);
 try{
  const r=await supabase.functions.invoke('shared-fbs-coverage-readonly',{body});
  if(r.error){
   let reason='';try{const c=(r.error as {context?:Response}).context;if(c&&typeof c.json==='function')reason=String((await c.json())?.error??'');}catch{}
   throw Error(reason==='gis_auth_expired'?'Обновите вход в Честный знак.':reason==='physical_attestation_required'?'Подтвердите физическое нанесение этикеток.':reason==='owner_only'||reason==='auth_required'?'Доступ только владельцу ERP.':'Источник не подтвердил данные. Обмен не изменён.');
  }
  const d=r.data as any;if(d?.readOnly!==true||d.publicationEnabled!==false)throw Error();
  if(body.action==='coverage'){if(!Array.isArray(d.rows)||!d.summary||!Number.isFinite(Date.parse(d.snapshotAt)))throw Error();setData(d);}
  else{if(d.signEnabled!==false||d.documentPrepared!==false||!Number.isSafeInteger(d.quantity)||d.applied+d.introduced+d.other!==d.quantity)throw Error();setPack(d);}
 }catch(e){setError(e instanceof Error&&e.message&&['Обновите вход в Честный знак.','Подтвердите физическое нанесение этикеток.','Доступ только владельцу ERP.','Источник не подтвердил данные. Обмен не изменён.'].includes(e.message)?e.message:'Источник не подтвердил данные. Обмен не изменён.');}
 finally{setBusy(false);lock.current=false;}
 }
 function resetPack(){setPack(null);setPhysical(false);}
 return <section aria-label="Проверка обмена FBS" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-slate-900">
 <div className="flex flex-wrap justify-between items-center gap-2"><h3 className="font-semibold">Охват обмена FBS</h3><button disabled={busy} onClick={()=>load({action:'coverage'})} className="rounded bg-blue-600 px-3 py-2 text-white">{busy?'Проверяю…':'Проверить охват'}</button></div>
 <p className="text-xs opacity-75">Основной склад → FBS. Проверка всех товаров в наличии, без изменения остатков Ozon.</p>{error&&<p role="alert" className="text-red-700">{error}</p>}
 {data&&<><div className="grid grid-cols-3 gap-2 text-sm"><div>Уже в обмене <b>{data.summary.existing}</b></div><div>Кандидаты <b>{data.summary.newCandidates}</b></div><div>Уточнить <b>{data.summary.blocked}</b></div></div><p className="text-xs">Проверено {new Date(data.snapshotAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</p><div className="max-h-80 overflow-y-auto divide-y">{data.rows.map((r,i)=><div className="py-2 text-sm flex justify-between gap-3" key={(r.article||'none')+i}><div className="min-w-0"><b className="break-words">{r.name}</b><div className="text-xs">{r.article}</div><div>{reasons[r.reason]||'Требуется проверка'}</div></div><div className="shrink-0 text-right"><div>ERP {r.available??'—'}</div>{r.target!==null&&<div>Кандидат {r.target}</div>}</div></div>)}</div></>}
 <details className="border-t pt-3 space-y-2"><summary className="font-semibold cursor-pointer">Проверка готовой пачки перед вводом в оборот</summary><div className="grid grid-cols-1 sm:grid-cols-2 gap-2"><label className="text-sm">Пачка<input className="block w-full border rounded p-2" value={batch} onChange={e=>{setBatch(e.target.value);resetPack();}}/></label><label className="text-sm">Перемещение<input className="block w-full border rounded p-2" value={transfer} onChange={e=>{setTransfer(e.target.value);resetPack();}}/></label></div><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={physical} onChange={e=>{setPhysical(e.target.checked);setPack(null);}}/>Все этикетки физически нанесены на изделия именно этой целой пачки, без подмен и частичного перемещения.</label><button disabled={busy||!batch.trim()||!transfer.trim()||!physical} className="rounded border px-3 py-2" onClick={()=>load({action:'pack_status',batchNumber:batch.trim(),transferNumber:transfer.trim(),physicalConfirmed:physical})}>Проверить пачку в Честном знаке</button>
 {pack&&<div className="text-sm border rounded p-2"><b>{pack.article} · {pack.quantity} шт.</b><div>Нанесены по ГИС: {pack.applied}; в обороте: {pack.introduced}; другой статус: {pack.other}</div><p>{pack.canPrepareAfterApproval?'После отдельного включения возможна подготовка документа на подпись.':'Документ на ввод пока не подготовлен.'}</p><p className="text-xs">Ничего не подписано и не отправлено.</p></div>}</details>
 </section>;
}
