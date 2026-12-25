import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {edoInvokeErrorMessage} from './edoInvokeError.mjs';
import {decodeBytes,hashBytes} from '../integrations/edoRepresentativeCryptoReview.mjs';
type Source={readOnly:true;localOnly:true;documentKey:string;number:string;date:string;exactSource:true;receiptsUnchanged:true;sellerFilename:string;sellerXmlHash:string;sellerSignatureHash:string;contentBase64:string;signatureBase64:string;serverSellerSignatureVerified:false;legalReady:false;sendEnabled:false;facts:{netMinor:number;vatMinor:number;totalMinor:number;authority:{mode:string;mchdPresent:boolean;independentlyVerified:boolean}};pdfs?:Array<unknown>};
const specs:Record<string,{net:number;vat:number;total:number;date:string}>={'149488821':{net:11066,vat:2434,total:13500,date:'2026-11-30'},'127081057':{net:12910,vat:2840,total:15750,date:'2026-10-31'},'149406170':{net:5569905,vat:1225379,total:6795284,date:'2026-11-30'},'126840101':{net:17732237,vat:3901091,total:21633328,date:'2026-10-31'}};
const hex=(x:unknown)=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export default function EdoFineFitSourceReview({documentKey,number,disabled}:{documentKey:string;number:string;disabled:boolean}){
 const [source,setSource]=useState<Source|null>(null),[urls,setUrls]=useState<string[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const active=useRef(true),lock=useRef(false),objects=useRef<string[]>([]);
 function release(){objects.current.forEach(u=>URL.revokeObjectURL(u));objects.current=[];}
 useEffect(()=>{active.current=true;return()=>{active.current=false;release()}},[]);
 async function load(){
  if(disabled||lock.current||!specs[number])return;lock.current=true;setBusy(true);setError('');release();setSource(null);setUrls([]);
  try{const shop=['149406170','126840101'].includes(number);const {data,error:e}=await supabase.functions.invoke(shop?'edo-shop-joy-source-review':'edo-fine-fit-source-review',{body:{action:shop?'review_shop_joy':'review_fine_fit',documentNumber:number,documentKey}});if(e)throw Error(await edoInvokeErrorMessage(e));const s=data as Source,c=specs[number];
   if(!s||s.readOnly!==true||s.localOnly!==true||s.exactSource!==true||s.receiptsUnchanged!==true||s.legalReady!==false||s.sendEnabled!==false||s.documentKey!==documentKey||s.number!==number||s.date!==c.date||!hex(s.sellerXmlHash)||!hex(s.sellerSignatureHash)||!/^ON_NSCHFDOPPR_[A-Za-z0-9_.-]+\.xml$/i.test(s.sellerFilename)||s.facts.netMinor!==c.net||s.facts.vatMinor!==c.vat||s.facts.totalMinor!==c.total)throw Error('Оригинал не подтверждён');
   const xml=decodeBytes(s.contentBase64,2*1024*1024),cms=decodeBytes(s.signatureBase64,256*1024);if(await hashBytes(xml)!==s.sellerXmlHash||await hashBytes(cms)!==s.sellerSignatureHash)throw Error('Хэши оригинала не совпали');
   if(!active.current)return;objects.current=[URL.createObjectURL(new Blob([xml],{type:'application/xml'})),URL.createObjectURL(new Blob([cms],{type:'application/pkcs7-signature'}))];setUrls(objects.current);setSource(s);
  }catch(e){if(active.current)setError(e instanceof Error?e.message:'Оригинал недоступен')}finally{lock.current=false;if(active.current)setBusy(false)}
 }
 return <div className="edo-archive__detail"><b>Оригинал УПД № {number}</b><small>Сумма сверена с начислениями Озона. Подпись будет доступна только после проверки оригинала.</small>
 {!source&&<button type="button" disabled={disabled||busy} onClick={()=>void load()}>{busy?'Получаем оригинал…':'Открыть оригинал'}</button>}
 {error&&<small role="alert" className="edo-archive__warn">{error}</small>}
 {source&&<><p role="status">Оригинал и подпись продавца получены. Полномочия ещё проверяются.</p><div className="edo-archive__review-actions"><a href={urls[0]} download={source.sellerFilename}>Скачать XML</a><a href={urls[1]} download={source.sellerFilename+'.sig'}>Скачать ЭП продавца</a></div></>}
 </div>
}
