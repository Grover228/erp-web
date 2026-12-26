import {useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
import {edoInvokeErrorMessage} from "./edoInvokeError.mjs";
type PDFFile={role:string;signaturePairCount:number;receiptXmlPair:boolean;sha256:string;byteLength:number;pdfBase64:string};
type LocalPDF={role:string;pair:boolean;blobUrl:string;text:string;pages:number;partial:boolean;error:string;sha256:string};
const roleLabel=(r:string)=>r==="receipt"?"Квитанция (по имени файла)":r==="business_document_candidate"?"Основной документ (предварительно)":r==="signed_file_candidate"?"Документ с парным файлом подписи":"Назначение PDF не установлено";
function decode(input:PDFFile):Uint8Array{
 if(!input||typeof input.pdfBase64!=="string"||input.pdfBase64.length>2_800_000||!/^[A-Za-z0-9+/]+={0,2}$/.test(input.pdfBase64)||typeof input.sha256!=="string"||!/^[a-f0-9]{64}$/.test(input.sha256))throw Error("Файл PDF не подтверждён");
 const b=Uint8Array.from(atob(input.pdfBase64),c=>c.charCodeAt(0));
 if(b.length!==input.byteLength||b.length>2*1024*1024||new TextDecoder().decode(b.subarray(0,5))!=="%PDF-")throw Error("Размер или формат PDF не совпал");
 return b;
}
async function sha(bytes:Uint8Array){return [...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes as Uint8Array<ArrayBuffer>))].map(x=>x.toString(16).padStart(2,"0")).join("")}
async function extractText(data:Uint8Array,active:()=>boolean){
 const [pdfjs,worker]=await Promise.all([import("pdfjs-dist/build/pdf.mjs"),import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
 pdfjs.GlobalWorkerOptions.workerSrc=worker.default;
 const task=pdfjs.getDocument({data:data.slice(),disableFontFace:true,useSystemFonts:false,disableAutoFetch:true,disableRange:true,disableStream:true,stopAtErrors:true,isEvalSupported:false} as any);
 let timer:number|undefined;
 try{
  const parse=async()=>{
   const doc=await task.promise;let text="",pages=0;
   for(let i=1;i<=Math.min(doc.numPages,30)&&active();i++){
    const page=await doc.getPage(i),content=await page.getTextContent();
    const items=content.items as Array<{str?:string;hasEOL?:boolean}>;
    const chunk=items.map(x=>typeof x.str==="string"?x.str+(x.hasEOL?"\n":" "):"").join("");
    text+="\nСтраница "+i+"\n"+chunk.slice(0,120000-text.length);pages++;
    page.cleanup();if(text.length>=120000)break;
   }
   return {text,pages:doc.numPages,partial:pages<doc.numPages||text.length>=120000};
  };
  return await Promise.race([parse(),new Promise<never>((_,reject)=>{timer=window.setTimeout(()=>reject(Error("Лимит времени чтения PDF")),15000)})]);
 }finally{if(timer!==undefined)window.clearTimeout(timer);await task.destroy().catch(()=>{})}
}
export default function EdoPdfReview({documentKey,disabled,onIntegrityStop,begin,end,action="pdf_review"}:{action?:"pdf_review"|"outgoing_exact";documentKey:string;disabled:boolean;onIntegrityStop:(s:string)=>void;begin:()=>boolean;end:()=>void}){
 const [files,setFiles]=useState<LocalPDF[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(""),[shown,setShown]=useState(false);
 const [sourceNumber,setSourceNumber]=useState("");
 const active=useRef(0),urls=useRef<string[]>([]);
 function release(){for(const u of urls.current)URL.revokeObjectURL(u);urls.current=[];}
 useEffect(()=>()=>{active.current++;release()},[]);
 function close(){active.current++;release();setFiles([]);setShown(false);setBusy(false);setError("");setSourceNumber("")}
 async function load(){
  if(busy||disabled||!begin())return;release();setFiles([]);setError("");setSourceNumber("");setShown(true);setBusy(true);const seq=++active.current;
  try{
   const {data,error}=await supabase.functions.invoke("edo-lite-archive",{body:{action,documentKey}});
   if(error)throw Error(await edoInvokeErrorMessage(error));
   if(seq!==active.current)return;
   if(data?.integrityStop===true){onIntegrityStop(data.reason||"Проверка остановлена");throw Error(data.reason||"Проверка остановлена")}
   if(data?.readOnly!==true||data?.pdfPreview!==true||data?.metadata?.documentKey!==documentKey||!Array.isArray(data.pdfs)||data.pdfs.length>2)throw Error(data?.reason||"PDF-разбор не подтверждён");
   if(!data.pdfs.length)throw Error(data.reason||"PDF отсутствует");
   const result:LocalPDF[]=[];
   for(const f of data.pdfs as PDFFile[]){
    if(seq!==active.current)return;
    const b=decode(f);if(await sha(b)!==f.sha256)throw Error("Хэш PDF не совпал");
    if(seq!==active.current)return;
    const url=URL.createObjectURL(new Blob([b as Uint8Array<ArrayBuffer>],{type:"application/pdf"}));urls.current.push(url);
    let t={text:"",pages:0,partial:false},problem="";
    try{t=await extractText(b,()=>seq===active.current)}catch{problem="Не удалось извлечь текст. Можно открыть исходный PDF локально."}
    if(seq!==active.current)return;
    result.push({role:f.role,pair:f.signaturePairCount===1,blobUrl:url,text:t.text,pages:t.pages,partial:t.partial,error:problem,sha256:f.sha256});
   }
   if(seq===active.current){setFiles(result);if(action==="outgoing_exact"&&typeof data?.content?.number==="string")setSourceNumber(data.content.number);}
  }catch(e){if(seq===active.current){release();setFiles([]);setError(e instanceof Error?e.message:"PDF не прочитан")}}
  finally{end();if(seq===active.current)setBusy(false)}
 }
 return <div className="edo-archive__detail" aria-label="Локальный просмотр PDF">
  <div className="edo-archive__review-actions"><button type="button" disabled={busy||disabled} onClick={()=>void load()}>{busy?"Чтение PDF…":"Открыть PDF документа"}</button>{shown&&<button type="button" onClick={close}>Закрыть PDF</button>}</div>
  {!shown?null:<><small>Текст извлекается на вашем устройстве. Файлы не публикуются, отправки и подписания нет. Роль определяется предварительно по имени файла.</small>{error&&<p role="alert" className="edo-archive__warn">{error}</p>}
   {sourceNumber&&<p><b>Номер УПД из оригинала: {sourceNumber}</b></p>}
   {files.map((f,i)=><details key={f.sha256+"-"+i} open={i===0}><summary>{roleLabel(f.role)}{f.pair?" · парный файл подписи":""}</summary><p><a href={f.blobUrl} target="_blank" rel="noopener noreferrer">Открыть PDF в браузере</a> · <a href={f.blobUrl} download={action==="outgoing_exact"?"UPD-2026-09-10-204900.pdf":"edo-document-"+(i+1)+".pdf"}>Скачать PDF</a></p><small>Наличие подписи в архиве не означает проверку УКЭП.</small>
    {f.error?<p>{f.error}</p>:<><small>Страниц: {f.pages}{f.partial?" · текст показан частично":""}</small><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:460,overflow:"auto",fontFamily:"inherit",fontSize:13,border:"1px solid var(--border,#cbd5e1)",padding:8,borderRadius:8}}>{f.text.trim()||"Текстовый слой отсутствует. Откройте PDF."}</pre></>}
   </details>)}
  </>}
 </div>
}
