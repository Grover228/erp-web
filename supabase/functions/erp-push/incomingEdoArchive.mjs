const BASE="https://markirovka.crpt.ru/api/v3/true-api/elk";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const Ozon="7704217370";
const types={110:"Уведомление об уточнении",111:"Подтверждение даты получения",112:"Подтверждение даты отправки",113:"Извещение о получении продавцом",114:"Предложение аннулирования",115:"Извещение о получении покупателем",200:"УКД: корректировка накладной",201:"УКД: титул покупателя",202:"Корректировочный счёт-фактура",204:"УКД: корректировка счёта-фактуры и накладной",205:"УКД: титул покупателя",400:"УКДи: исправленная корректировка накладной",500:"УПД: накладная",501:"УПД: титул покупателя",502:"Счёт-фактура",504:"УПД: счёт-фактура и накладная",505:"УПД: титул покупателя",520:"УПД: накладная",521:"УПД: титул покупателя",522:"Счёт-фактура",524:"УПД: счёт-фактура и накладная",525:"УПД: титул покупателя",600:"УКД: изменение стоимости",602:"Корректировочный счёт-фактура",604:"УКД: изменение стоимости и счёта-фактуры",700:"УКДи: исправленная корректировка",702:"Исправленный корректировочный счёт-фактура",704:"УКДи: изменение стоимости и счёта-фактуры",800:"УПДи: исправленная накладная",801:"УПДи: титул покупателя",802:"Исправленный счёт-фактура",804:"УПДи: исправленный счёт-фактура и накладная",805:"УПДи: титул покупателя",820:"УПДи: исправленная накладная",821:"УПДи: титул покупателя",822:"Исправленный счёт-фактура",824:"УПДи: исправленный счёт-фактура и накладная",825:"УПДи: титул покупателя"};
const statuses={0:"Черновик",1:"Отправлен",2:"Подпись не требуется",3:"Ожидается подпись получателя",4:"Подписан",5:"Расхождения",7:"Уточнён",8:"Требуется уточнение",11:"Ожидается отправка",12:"Просмотрен, подпись не нужна",13:"Просмотрен, ожидается подпись получателя",14:"Требуется уточнение, запрос просмотрен",15:"Расхождения, запрос просмотрен",16:"Ожидается аннулирование",17:"Требуется аннулирование",18:"Аннулирован",19:"Отказано в аннулировании",41:"Ошибка отправки",42:"Ошибка отправки",43:"Ошибка обработки",44:"Ошибка обработки",61:"Подписан, отправлен в ГИС МТ",62:"Подписан, не принят в ГИС МТ",63:"Подписан, отправляется в ГИС МТ",64:"Аннулирован, отправлен в ГИС МТ",65:"Аннулирован, не принят в ГИС МТ",66:"Аннулирован, отправляется в ГИС МТ"};
const safeCode=x=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0&&x<10000000?x:typeof x==="string"&&/^\d{1,7}$/.test(x)?Number(x):null;
const date=x=>Number.isSafeInteger(x)&&x>=946684800&&x<=4102444800?new Date(x*1000+10800000).toISOString().slice(0,10):null;
export const number=x=>{const v=typeof x==="number"&&Number.isSafeInteger(x)?String(x):x;return typeof v==="string"&&/^[А-ЯЁA-Z0-9][А-ЯЁA-Z0-9./_-]{0,31}$/iu.test(v)&&/\d/.test(v)&&! /\d{10,}/.test(v)?v:null};
export const statusLabel=(s,d)=>d==="incoming"?({3:"Требуется наша подпись",13:"Требуется наша подпись (просмотрен)",5:"Отклонён",15:"Отклонён, запрос просмотрен",8:"Ожидается уточнение",14:"Запрос просмотрен, ожидается уточнение"}[s]||statuses[s]||"Неизвестный статус"):(statuses[s]||"Неизвестный статус");
const validOffsets=o=>o&&Object.keys(o).length>0&&Object.keys(o).every(k=>["incoming","outgoing"].includes(k))&&Object.values(o).every(v=>Number.isSafeInteger(v)&&v>=0&&v<=100000);
function partnerEntry(group,dir){return dir==="incoming"?(group.sender||group.recipient):group.recipient}
function legalBusiness(group,dir){
 const p=partnerEntry(group,dir),n=p?.name;
 // Names of verified legal entities only; never disclose FIO, address or individual entrepreneur name.
 return /^\d{10}$/.test(String(p?.inn||""))&&(p?.participant_type===0||/^ООО|^АО|^ПАО|^ФГУП|^ОАО|^НКО|^ГУП|^МУП/iu.test(n||""))&&typeof n==="string"&&n.length<=150&&!/[\x00-\x1f<>@]/.test(n)&&!/\d{10,}/.test(n)?n:null;
}
function partner(group,dir){
 const p=partnerEntry(group,dir);
 return String(p?.inn||"")===Ozon?"Ozon":/^\d{10}(?:\d{2})?$/.test(String(p?.inn||""))?"Другой контрагент":"Не определён";
}
export const money=x=>{const v=typeof x==="number"&&Number.isSafeInteger(x)?String(x):x;return typeof v==="string"&&/^\d{1,14}(?:[.,]\d{1,4})?$/.test(v)?v:null};
export async function opaqueKey(direction,id){return [...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("edo-archive-v2:"+direction+":"+id)))].map(x=>x.toString(16).padStart(2,"0")).join("")}
function rawTypeShape(x){
 if(x===undefined)return {kind:"absent"};
 if(x===null)return {kind:"null"};
 if(typeof x==="string")return {kind:"string",length:Math.min(x.length,256),numericTrimmed:/^\d{1,7}$/.test(x.trim())?Number(x.trim()):null};
 if(typeof x==="number")return {kind:"number",integer:Number.isSafeInteger(x),nonnegative:x>=0};
 return {kind:typeof x};
}
function project(group,entry,d){
 const id=entry?.id;
 if(typeof id!=="string"||!UUID.test(id))throw Error("Некорректный идентификатор в ответе ЭДО");
 const party=partner(group,d),type=safeCode(entry.type),status=safeCode(entry.status);
 return {id,direction:d,party,businessName:legalBusiness(group,d),type,status,typeDiagnostic:type===null?{entry:rawTypeShape(entry.type),groupSameDocument:group.id===entry.id,group:rawTypeShape(group.type),groupKnownCode:group.id===entry.id?safeCode(group.type):null}:null,typeLabel:types[type]||"Неизвестный тип",statusLabel:statusLabel(status,d),date:date(entry.date),createdDate:date(entry.created_at),number:party==="Ozon"?number(entry.number):null,needsOurSignature:d==="incoming"&&[3,13].includes(status),titleSigned:typeof entry.is_title_signed==="boolean"?entry.is_title_signed:null,totalPriceSource:money(entry.total_price),totalVatSource:money(entry.total_vat_amount),closedPackage:entry.is_closed_lm_part===true,sourceNumber:typeof entry.number==="string"||Number.isSafeInteger(entry.number)?String(entry.number):null,sourceGroupNumber:group.id===entry.id&&(typeof group.number==="string"||Number.isSafeInteger(group.number))?String(group.number):null,sourcePartnerInn:String(partnerEntry(group,d)?.inn||"")};
}
export async function readArchive({token,offsets={incoming:0,outgoing:0},mode="summary",fetcher=fetch,pages=5,limit=100,internal=false}){
 if(!UUID.test(token)||!validOffsets(offsets)||!["summary","metadata"].includes(mode)||!Number.isInteger(pages)||pages<1||pages>10||!Number.isInteger(limit)||limit<1||limit>100)throw Error("Неверные параметры архива");
 const rows=new Map(),results={};
 await Promise.all(Object.entries(offsets).map(async([dir,start])=>{
  let offset=start,complete=false,issue=null,groups=0,pageCount=0;
  const groupKeys=new Set();
  try {
   for(let i=0;i<pages;i++){
    const query=new URLSearchParams({limit:String(limit),offset:String(offset)});
    const r=await fetcher(BASE+"/"+dir+"-documents?"+query,{method:"GET",headers:{Authorization:"Bearer "+token,Accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(12000)});
    if(!r.ok)throw Object.assign(Error("ЭДО Лайт HTTP "+r.status),{status:r.status});
    const body=await r.json();
    if(!Array.isArray(body.items)||typeof body.has_next_page!=="boolean"||body.items.length>limit||(!body.items.length&&body.has_next_page))throw Error("Некорректная страница ЭДО");
    // Each item is a chain, not an additional document. Count nested docs once;
    // retain group-level status only when the group identifies the same exact document.
    const projected=[];
    for(const group of body.items){
     const groupKey=group?.group_id||group?.id;
     if(typeof groupKey!=="string"||!UUID.test(groupKey)||groupKeys.has(groupKey))throw Error("Нестабильная пагинация ЭДО");
     groupKeys.add(groupKey);
     if(group.documents!==undefined&&(!Array.isArray(group.documents)||group.documents.length>1000))throw Error("Некорректная цепочка ЭДО");
     const entries=group.documents?.length?[...group.documents]:[group];
     // The group is also the latest document according to §9.2.8. Include it
     // only if the nested list does not already contain its exact identifier.
     if(group.documents?.length&&UUID.test(group.id)&&!entries.some(x=>x?.id===group.id))entries.push(group);
     for(const entry of entries){
      const p=project(group,entry,dir);
      projected.push(p);
     }
    }
    // Commit complete page only; no silent overwrite of conflicting statuses.
    const pageRows=new Map();
    for(const p of projected){
     const key=dir+":"+p.id;
     const old=pageRows.get(key)||rows.get(key);
     if(old&&JSON.stringify(old)!==JSON.stringify(p))throw Error("Несогласованный статус документа ЭДО");
     pageRows.set(key,p);
    }
    for(const [k,p] of pageRows)rows.set(k,p);
    groups+=body.items.length;pageCount++;offset+=body.items.length;
    if(!body.has_next_page){complete=true;break;}
   }
  }catch(e){issue=Number.isInteger(e?.status)?("ЭДО Лайт HTTP "+e.status):"Архив не прочитан полностью";}
  results[dir]={startOffset:start,nextOffset:complete?null:offset,complete,issue,pages:pageCount,chains:groups};
 }));
 const docs=[...rows.values()].sort((a,b)=>(b.date||"").localeCompare(a.date||""));
 const grouped=new Map();
 for(const p of docs){
  const key=JSON.stringify([p.direction,p.party,p.type,p.status]);
  const old=grouped.get(key)||{direction:p.direction,party:p.party,type:p.type,typeLabel:p.typeLabel,status:p.status,statusLabel:p.statusLabel,count:0,needsOurSignature:0};
  old.count++;old.needsOurSignature+=Number(p.needsOurSignature);grouped.set(key,old);
 }
 const complete=Object.values(results).every(x=>x.complete);
 return {readOnly:true,complete,wholeHistory:complete&&Object.keys(results).length===2&&Object.values(results).every(x=>x.startOffset===0),results,total:docs.length,ozon:docs.filter(x=>x.party==="Ozon").length,needsOurSignature:docs.filter(x=>x.needsOurSignature).length,groups:[...grouped.values()],...(mode==="metadata"?{documents:await Promise.all(docs.map(async({id,sourceNumber,sourceGroupNumber,sourcePartnerInn,...p})=>({...p,...(internal?{id,sourceNumber,sourceGroupNumber,sourcePartnerInn}:{}),documentKey:await opaqueKey(p.direction,id)})))}:{})};
}
