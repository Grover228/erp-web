/** ERP Ozon FBO / ЭДО Лайт: validate and preserve the original XML bytes. */
export const EDO_BASES = Object.freeze({
  sandbox:"https://markirovka.sandbox.crptech.ru",
  production:"https://markirovka.crpt.ru",
});
const MAX_XML=2*1024*1024;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILE=/^ON_NSCHFDOPPR_[A-Za-z0-9_.-]{10,245}\.xml$/i;
const required=(ok,message)=>{if(!ok)throw Error(message)};
const list=(node,tag)=>Array.from(node.getElementsByTagName(tag));
const one=(node,tag)=>{const a=list(node,tag);required(a.length===1,"Некорректная структура XML: "+tag);return a[0]};
const attr=(node,name)=>String(node.getAttribute(name)||"");
export function fromBase64(s){
 required(typeof s==="string"&&s.length<=Math.ceil(MAX_XML*4/3)+8&&/^[A-Za-z0-9+/]+={0,2}$/.test(s)&&s.length%4===0,"Некорректный XML base64");
 return Uint8Array.from(atob(s),c=>c.charCodeAt(0));
}
export function toBase64(bytes){
 let s="";for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);
}
export async function sha256(bytes){return [...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(x=>x.toString(16).padStart(2,"0")).join("")}
export function decodeXml(bytes){
 required(bytes instanceof Uint8Array&&bytes.length>0&&bytes.length<=MAX_XML,"Недопустимый размер XML");
 const header=new TextDecoder("latin1").decode(bytes.subarray(0,256));
 const encoding=(header.match(/encoding\s*=\s*["']([^"']+)["']/i)?.[1]||"utf-8").toLowerCase();
 required(["utf-8","windows-1251","cp1251"].includes(encoding),"Неподдерживаемая кодировка XML");
 const source=new TextDecoder(encoding==="cp1251"?"windows-1251":encoding,{fatal:true}).decode(bytes);
 required(!/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source),"DTD и сущности запрещены");
 required(!/[\u0000\uFFFD]/.test(source),"Некорректная кодировка XML");
 return {source,encoding};
}
function partyInn(scope){
 const candidates=["СвИП","СвЮЛУч","СвФЛУч"].flatMap(t=>list(scope,t)).map(n=>attr(n,"ИННФЛ")||attr(n,"ИННЮЛ")||attr(n,"ИНН"));
 const unique=[...new Set(candidates.filter(Boolean))];
 required(unique.length===1&&/^\d{10}(?:\d{2})?$/.test(unique[0]),"Не определён ИНН участника");
 return unique[0];
}
/** parseXml must use a strict XML parser; never evaluate or reserialize input. */
export async function inspectUpd(bytes,filename,parseXml){
 required(typeof filename==="string"&&FILE.test(filename),"Имя не соответствует формату титула продавца УПД");
 const {source,encoding}=decodeXml(bytes);
 const doc=parseXml(source);
 required(doc?.documentElement?.tagName==="Файл"&&list(doc,"parsererror").length===0,"XML не разобран");
 const root=doc.documentElement, fileId=attr(root,"ИдФайл");
 required(attr(root,"ВерсФорм")==="5.03","Поддерживается версия УПД 5.03");
 required(fileId===filename.slice(0,-4),"Имя XML не совпадает с ИдФайл; не переименовывайте файл");
 const document=one(root,"Документ"),invoice=one(document,"СвСчФакт");
 const func=attr(document,"Функция");required(["ДОП","СЧФДОП"].includes(func),"Нужен передаточный документ");
 const orders=list(document,"ТекстИнф").filter(n=>attr(n,"Идентиф")==="номер_заказа").map(n=>attr(n,"Значен"));
 required(orders.length===1&&/^\d{5,30}$/.test(orders[0]),"Не найден однозначный номер поставки Ozon");
 const lines=list(one(document,"ТаблСчФакт"),"СведТов");
 required(lines.length>0,"Нет товаров");
 let quantity=0;const codes=[];
 for(const row of lines){
  const raw=attr(row,"КолТов").replace(",",".");const n=Number(raw);
  required(raw!==""&&Number.isSafeInteger(n)&&n>0,"Неверное количество товара");
  const rowCodes=list(row,"КИЗ").map(x=>String(x.textContent||""));
  required(rowCodes.length===n&&rowCodes.every(x=>x.length>0&&x.length<=128&&!/[\r\n\t\u0000]/.test(x)),"Количество или структура КИЗ не совпадает с товаром");
  quantity+=n;codes.push(...rowCodes);
 }
 required(Number.isSafeInteger(quantity)&&quantity<=5000,"Неверное количество товаров");
 required(codes.length===new Set(codes).size,"Повторяющиеся коды маркировки");
 const sellerInn=partyInn(one(invoice,"СвПрод")),recipientInn=partyInn(one(invoice,"СвПокуп"));
 const number=attr(invoice,"НомерДок"),date=attr(invoice,"ДатаДок");
 required(number.length>0&&number.length<=150&&/^\d{2}\.\d{2}\.\d{4}$/.test(date),"Не заполнены номер или дата УПД");
 const codesHash=await sha256(new TextEncoder().encode([...codes].sort().join("\n")));
 return {fileId,filename,format:"5.03",encoding,func,orderNumber:orders[0],quantity,codeCount:codes.length,codesHash,sha256:await sha256(bytes),sellerInn,recipientInn,number,date};
}
export async function confirmSupply(meta,{orderNumber,quantity,expectedCodes,sellerInn,recipientInn,completed}){
 required(completed===true,"Поставка не подтверждена Ozon");
 required(String(orderNumber)===meta.orderNumber,"УПД относится к другой поставке");
 required(Number(quantity)===meta.quantity,"Количество УПД отличается от принятой поставки");
 required(Array.isArray(expectedCodes)&&expectedCodes.length===meta.codeCount&&new Set(expectedCodes).size===expectedCodes.length,"Не подтверждён состав КИЗ в ERP");
 const h=await sha256(new TextEncoder().encode([...expectedCodes].sort().join("\n")));
 required(h===meta.codesHash,"Состав КИЗ не совпадает с ERP");
 required(sellerInn===meta.sellerInn&&recipientInn===meta.recipientInn,"ИНН продавца или получателя не совпадает");
 return meta;
}
export const EDO_STATUS_LABELS={0:"Черновик ЭДО · на подпись",1:"Отправлен",2:"Доставлен · подпись не требуется",3:"Доставлен · ждёт подписи Озона",4:"Подписан получателем",5:"Расхождения",7:"Уточнён"};
export function mapEdoStatus(code){return ({0:"ready_to_sign",1:"sent",2:"delivered_no_signature",3:"delivered_awaiting_recipient",4:"recipient_signed",5:"needs_review",7:"needs_review"})[code]||"needs_review"}
export function createEdoClient({mode,token,fetcher=fetch}){
 const base=EDO_BASES[mode];required(base&&UUID.test(token),"Требуется действующий единый токен True API");
 async function request(path,opts={}){
  const r=await fetcher(base+path,{...opts,headers:{Authorization:"Bearer "+token,...opts.headers},redirect:"error",signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw Object.assign(Error("ЭДО Лайт HTTP "+r.status),{status:r.status});return r;
 }
 const outgoing="/api/v3/true-api/elk/outgoing-documents";
 const upload="/api/v3/true-api/edo/outgoing-documents";
 return {
  async createDraft({filename,bytes}){
   required(FILE.test(filename)&&bytes instanceof Uint8Array&&bytes.length<=MAX_XML,"Некорректный XML");
   const data=new FormData();data.append("content",new Blob([bytes],{type:"application/xml"}),filename);
   const r=await request(upload,{method:"POST",body:data});const body=await r.json();
   required(UUID.test(body.id),"ЭДО не подтвердил ID черновика");return body.id;
  },
  async content(id){required(UUID.test(id),"Некорректный ID");return new Uint8Array(await (await request(outgoing+"/"+id+"/content")).arrayBuffer())},
  async sign(id,signature,{confirmed=false,sendEnabled=false}={}){
   required(confirmed&&sendEnabled,"Подпись и отправка требуют подтверждения владельца");
   required(UUID.test(id)&&typeof signature==="string"&&signature.length>0&&signature.length<200000&&/^[A-Za-z0-9+/]+={0,2}$/.test(signature),"Некорректная подпись");
   await request(upload+"/"+id+"/signature",{method:"POST",headers:{"Content-Encoding":"base64","Content-Type":"text/plain"},body:signature});
  },
  // Explicit, bounded read-only pilot reconciliation. No uploads or remote writes.
  async reconcileNumber({recipientInn,number,fileHash}){
   required(/^\d{10}(?:\d{2})?$/.test(recipientInn)&&typeof number==="string"&&number.length>0&&/^[0-9a-f]{64}$/.test(fileHash),"Некорректные параметры сверки");
   const matches=new Map();let pages=0,complete=false;
   for(let offset=0;offset<2000;offset+=100){
    const query=new URLSearchParams({limit:"100",offset:String(offset),partner_inn:recipientInn,sortBy:"created_at",asc:"false"});
    const r=await request(outgoing+"?"+query,{method:"GET",headers:{Accept:"application/json"}}),body=await r.json();
    required(Array.isArray(body.items)&&typeof body.has_next_page==="boolean","Некорректный ответ списка документов");pages++;
    for(const group of body.items){
     for(const entry of [group,...(Array.isArray(group.documents)?group.documents:[])]){
      if(String(entry?.number)!==number)continue;
      required(group?.recipient?.inn===recipientInn&&UUID.test(entry.id)&&Number.isInteger(entry.status),"Неполные сведения о совпавшем документе");
      if(matches.has(entry.id))required(matches.get(entry.id)===entry.status,"Статус документа не однозначен");
      matches.set(entry.id,entry.status);
     }
    }
    if(!body.has_next_page){complete=true;break;}
   }
   required(complete,"Сверка не завершена: достигнут предел страниц. Повторять загрузку нельзя.");
   required(matches.size<=10,"Найдено слишком много документов с этим номером. Нужна ручная сверка.");
   const documents=[];
   for(const [id,status] of matches){
    const bytes=await this.content(id);
    documents.push({id,status,exactXmlMatch:await sha256(bytes)===fileHash});
   }
   return {complete,pages,matches:documents};
  },
  async status(id,{recipientInn,createdFrom}){
   required(UUID.test(id)&&/^\d{10}(?:\d{2})?$/.test(recipientInn)&&Number.isInteger(createdFrom),"Некорректный фильтр статуса");
   // Same working header/filter combination as reconcileNumber. On HTTP400 only, one bounded minimal-query fallback.
   async function scan(filtered){
    for(let offset=0;offset<2000;offset+=100){
     const filter=filtered?{partner_inn:recipientInn,sortBy:"created_at",asc:"false"}:{};
     const query=new URLSearchParams({limit:"100",offset:String(offset),...filter});
     const r=await request(outgoing+"?"+query,{method:"GET",headers:{Accept:"application/json"}}),body=await r.json();
     required(Array.isArray(body.items)&&typeof body.has_next_page==="boolean","Некорректный ответ списка документов");
     const candidates=[];
     for(const group of body.items){for(const entry of [group,...(Array.isArray(group.documents)?group.documents:[])]){if(entry?.id!==id)continue;required(String(group?.recipient?.inn||'')===recipientInn&&Number.isInteger(entry.status),"Получатель или статус документа не подтверждён");candidates.push(entry.status);}}
     if(candidates.length){const codes=[...new Set(candidates)];required(codes.length===1,"Статус документа не однозначен");return {code:codes[0],status:mapEdoStatus(codes[0])}}
     if(!body.has_next_page)return null;
    }
    throw Error("Список документов просмотрен не полностью");
   }
   try{return await scan(true)}catch(e){if(e?.status===400)return await scan(false);throw e;}

  }
 };
}

/** Derive the canonical filename from the XML itself, not a guessed recipient ID.
 * Original filename and every input byte are preserved. If the upstream demands
 * a different internal ID, a reviewed corrected document is required, not a blind retry. */
export function canonicalFilename(bytes,parseXml){
 const {source}=decodeXml(bytes),doc=parseXml(source);
 required(doc?.documentElement?.tagName==="Файл"&&list(doc,"parsererror").length===0,"XML не разобран");
 const result=attr(doc.documentElement,"ИдФайл")+".xml";
 required(FILE.test(result),"Некорректный ИдФайл");
 return result;
}
