import {decodeXml,fromBase64,sha256} from './edoLiteCore.mjs';
const req=(ok,msg)=>{if(!ok)throw Error(msg)};
const MAX=2*1024*1024;
function fromUnicode(s,transport){req(typeof s==='string'&&s.length>0&&s.length<=MAX&&!/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(s)&&!/[\u0000\uFFFD]/.test(s),'Небезопасный или некорректный XML');return {source:s,encoding:'Unicode JSON',transport,bytes:null};}
export function unwrapXml(bytes){
 req(bytes instanceof Uint8Array&&bytes.length>0&&bytes.length<=Math.ceil(MAX*4/3)+8192,'Размер ответа XML недопустим');
 const lead=new TextDecoder('utf-8').decode(bytes.subarray(0,256)).replace(/^\uFEFF/,'').trimStart()[0];
 if(lead!=='{'&&lead!=='"'&&lead!=='['){return {...decodeXml(bytes),transport:'raw_xml',bytes};}
 let obj;try{obj=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw Error('Ответ ЭДО не является XML или JSON XML');}
 let s=obj;
 if(s&&typeof s==='object'&&!Array.isArray(s)){const values=['content','xml','data','xmlBase64','base64'].filter(k=>typeof s[k]==='string').map(k=>s[k]);req(values.length===1,'Неоднозначный JSON-контейнер XML');s=values[0];}
 req(typeof s==='string','Неизвестный JSON-контейнер XML');
 if(s.replace(/^\uFEFF/,'').trimStart().startsWith('<'))return fromUnicode(s,'json_xml_text');
 const decoded=fromBase64(s);return {...decodeXml(decoded),transport:'json_base64',bytes:decoded};
}
const arr=x=>Array.from(x||[]);
const name=n=>`{${n.namespaceURI||''}}${n.localName||n.nodeName}`;
const local=n=>n.localName||n.nodeName;
const SECTIONS={Файл:'file',Документ:'document',СвСчФакт:'invoice',СвПрод:'seller',СвПокуп:'buyer',ТаблСчФакт:'goods',СведТов:'goods',ВсегоОпл:'totals',КИЗ:'marking',Подписант:'signer',СвУчДокОбор:'participants',СвПер:'transfer',ДопСвФХЖ1:'additional',ИнфПолФХЖ1:'additional',ТекстИнф:'additional'};
function tree(node,section='other',preserve=false){
 const category=Object.hasOwn(SECTIONS,local(node))?SECTIONS[local(node)]:section;
 const attributes=arr(node.attributes).filter(a=>a.namespaceURI!=='http://www.w3.org/2000/xmlns/'&&a.name!=='xmlns'&&!a.name?.startsWith('xmlns:'));
 const xmlSpace=attributes.find(a=>a.namespaceURI==='http://www.w3.org/XML/1998/namespace'&&local(a)==='space')?.value;
 const keep=xmlSpace==='preserve'?true:xmlSpace==='default'?false:preserve;
 const attrs=Object.fromEntries(attributes.map(a=>[name(a),a.value]).sort((a,b)=>a[0].localeCompare(b[0])));
 const kids=arr(node.childNodes),elements=kids.some(n=>n.nodeType===1),hasMixed=kids.some(n=>(n.nodeType===3||n.nodeType===4)&&/\S/.test(n.nodeValue||''));
 const children=[];let text=''; const flush=()=>{if(text!==''){children.push({kind:'text',value:text,category});text='';}};
 for(const n of kids){if(n.nodeType===3||n.nodeType===4){const v=n.nodeValue||'';if(!keep&&elements&&!hasMixed&&/^\s*$/.test(v))continue;text+=v;}else if(n.nodeType===1){flush();children.push(tree(n,category,keep));}else if(n.nodeType===7){flush();children.push({kind:'pi',key:n.nodeName,value:n.nodeValue||'',category});}}
 flush();return {kind:'element',key:name(node),attrs,children,category};
}
function docTree(doc){req(doc?.documentElement&&arr(doc.getElementsByTagName('parsererror')).length===0,'XML не разобран');const children=arr(doc.childNodes).filter(n=>n.nodeType===1||n.nodeType===7).map(n=>n.nodeType===1?tree(n):{kind:'pi',key:n.nodeName,value:n.nodeValue||'',category:'other'});return {kind:'element',key:'document-root',attrs:{},children:children.length?children:[tree(doc.documentElement)],category:'other'};}
// Only schema names; never arbitrary XML values, namespaces, identifiers, or text contents.
const label=key=>{const s=String(key||'').replace(/^\{[^}]*\}/,'');return /^[А-ЯЁа-яёA-Za-z_][А-ЯЁа-яёA-Za-z_]{0,47}(?:[0-9]{1,2})?$/.test(s)?s:'[имя скрыто]';};
const safeValues={ВерсФорм:['5.03'],КНД:['1115131','1115132'],Функция:['ДОП','СЧФДОП','СЧФ'],ТипПодпис:['1','2','3'],СпосПодтПолном:['1','2','3','4','5','6','7','8','9'],СпОбстФДОП:['1','2','3','4','5','6','7','8','9'],Статус:['1','2','3','4'],ПрПодп:['0','1'],КодОКВ:['643']};
function valueInfo(key,value){if(value===undefined)return {present:false};const n=label(key),v=String(value);const kind=v===''?'empty':/^(?:true|false)$/i.test(v)?'boolean':/^[-+]?\d+(?:[.,]\d+)?$/.test(v)?'number':/^\d{2}\.\d{2}\.\d{4}$/.test(v)?'date':/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)?'uuid':'text';return {present:true,kind,...(Object.hasOwn(safeValues,n)&&safeValues[n].includes(v)?{value:v}:{})};}
// Text contents are never returned. Only lengths and counts of actual whitespace characters.
const knownComplexPaths=new Set(['/Файл/Документ/СвСчФакт/ДокПодтвОтгрНом','/Файл/Документ/СвСчФакт/ДопСвФХЖ1','/Файл/Документ/СвПродПер/СвПер/ОснПер']);
function textInfo(v){const chars=Array.from(String(v??'')),whitespaceOnly=chars.length>0&&chars.every(c=>/\p{White_Space}/u.test(c)),xmlWhitespaceOnly=chars.length>0&&chars.every(c=>/^[\u0009\u000A\u000D\u0020]$/.test(c));const counts={};if(whitespaceOnly)for(const c of chars){const cp='U+'+c.codePointAt(0).toString(16).toUpperCase().padStart(4,'0');counts[cp]=(counts[cp]||0)+1;}return {length:chars.length,whitespaceOnly,xmlWhitespaceOnly,...(whitespaceOnly?{whitespaceCodepoints:counts}:{})};}
function describe(n,depth=0){if(n.kind!=='element')return {kind:n.kind,valueKind:valueInfo('',n.value).kind,...(n.kind==='text'?textInfo(n.value):{})};const result={tag:label(n.key),attributes:Object.entries(n.attrs).map(([key,v])=>({name:label(key),...valueInfo(key,v)})),childCount:n.children.length};if(depth<4)result.children=n.children.slice(0,20).map(x=>describe(x,depth+1));return result;}
function diff(a,b,report,path=''){
 const n=a||b,here=n?.kind==='element'&&n.key!=='document-root'?path+'/'+label(n.key):path;
 const add=(cat,kind,detail)=>{report.total++;report.sections[cat]=(report.sections[cat]||0)+1;report.kinds[kind]=(report.kinds[kind]||0)+1;if(report.details.length<40)report.details.push({section:cat,kind,path:here||'/',...detail});};
 if(!a||!b){add(n.category,a?'removed':'added',{node:describe(n),formatWhitespaceOnly:n.kind==='text'&&knownComplexPaths.has(here)&&textInfo(n.value).xmlWhitespaceOnly});return;}
 if(a.kind!==b.kind||a.key!==b.key){add(a.category,'node_or_order',{before:describe(a),after:describe(b)});return;}
 if(a.kind!=='element'){if(a.value!==b.value)add(a.category,'text',{before:valueInfo('',a.value),after:valueInfo('',b.value),...(a.kind==='text'?{beforeText:textInfo(a.value),afterText:textInfo(b.value),formatWhitespaceOnly:knownComplexPaths.has(here)&&textInfo(a.value).xmlWhitespaceOnly&&textInfo(b.value).xmlWhitespaceOnly}:{})});return;}
 for(const k of new Set([...Object.keys(a.attrs),...Object.keys(b.attrs)])){if(a.attrs[k]!==b.attrs[k])add(a.category,'attribute',{attribute:label(k),before:valueInfo(k,a.attrs[k]),after:valueInfo(k,b.attrs[k])});}
 const aa=a.children,bb=b.children;for(let i=0;i<Math.max(aa.length,bb.length);i++)diff(aa[i],bb[i],report,here);
}
function summarize(doc){const list=t=>arr(doc.getElementsByTagName(t));const attr=(n,k)=>n?.getAttribute(k)||'';const invoice=list('СвСчФакт')[0],root=doc.documentElement,document=list('Документ')[0];const codes=list('КИЗ').map(n=>String(n.textContent||''));const rows=list('СведТов');const rowCodes=rows.map(r=>arr(r.getElementsByTagName('КИЗ')).map(n=>String(n.textContent||'')).sort());const qty=rows.reduce((sum,r)=>sum+Number(attr(r,'КолТов').replace(',','.')),0);const inn=t=>list(t).flatMap(n=>['СвИП','СвЮЛУч','СвФЛУч'].flatMap(k=>arr(n.getElementsByTagName(k)).map(x=>attr(x,'ИННФЛ')||attr(x,'ИННЮЛ')||attr(x,'ИНН')))).filter(Boolean).sort();return {codes,rows:rows.length,rowCodes,qty,fileId:attr(root,'ИдФайл'),version:attr(root,'ВерсФорм'),func:attr(document,'Функция'),number:attr(invoice,'НомерДок'),date:attr(invoice,'ДатаДок'),seller:inn('СвПрод'),buyer:inn('СвПокуп'),orders:list('ТекстИнф').filter(n=>attr(n,'Идентиф')==='номер_заказа').map(n=>attr(n,'Значен'))};}
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export async function diagnoseXml(originalBytes,returnedBytes,parseXml){
 const source=unwrapXml(originalBytes),remote=unwrapXml(returnedBytes),a=parseXml(source.source),b=parseXml(remote.source);
 const differences={total:0,sections:{},kinds:{},details:[]};diff(docTree(a),docTree(b),differences);
 const x=summarize(a),y=summarize(b);const xs=new Set(x.codes),ys=new Set(y.codes);const fields=Object.fromEntries(['fileId','version','func','number','date','seller','buyer','orders','qty','rows','rowCodes'].map(k=>[k,equal(x[k],y[k])]));
 const sameBytes=remote.bytes&&source.bytes?await sha256(source.bytes)===await sha256(remote.bytes):null;
 const marking={originalCount:x.codes.length,returnedCount:y.codes.length,originalUnique:xs.size,returnedUnique:ys.size,missing:[...xs].filter(k=>!ys.has(k)).length,added:[...ys].filter(k=>!xs.has(k)).length,setEqual:equal([...x.codes].sort(),[...y.codes].sort()),lineAssociationEqual:fields.rowCodes};
 const semanticEqual=differences.total===0;
 const formattingOnlyCount=differences.details.filter(x=>x.formatWhitespaceOnly===true).length;
 const unclassifiedOrMaterialCount=differences.total-formattingOnlyCount;
 const signerAuthority=differences.details.filter(d=>d.path==='/Файл/Документ/Подписант'&&d.kind==='attribute'&&d.attribute==='СпосПодтПолном').map(d=>({before:d.before.value??null,after:d.after.value??null,changedFromPackagedMchdToSignatureBasis:d.before.value==='2'&&d.after.value==='1'}));
 return {transport:remote.transport,originalEncoding:source.encoding,returnedEncoding:remote.encoding,byteEqual:sameBytes,semanticEqual,formatOnly:semanticEqual&&sameBytes===false,fields,marking,differences,formattingOnlyCount,unclassifiedOrMaterialCount,signerAuthority};
}
