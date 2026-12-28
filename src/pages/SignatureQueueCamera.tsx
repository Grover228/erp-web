import {useEffect,useId,useRef} from "react";
import {Html5Qrcode,Html5QrcodeSupportedFormats} from "html5-qrcode";
export default function QueueCamera({mode,onCode,onError}:{mode:"single"|"batch";onCode:(text:string)=>void;onError:(text:string)=>void}){
 const id="intro-queue-"+useId().replace(/[^a-zA-Z0-9_-]/g,"");
 const cRef=useRef(onCode),eRef=useRef(onError);cRef.current=onCode;eRef.current=onError;
 useEffect(()=>{
  let cancelled=false,found=false;
  const scanner=new Html5Qrcode(id,{formatsToSupport:[mode==="single"?Html5QrcodeSupportedFormats.DATA_MATRIX:Html5QrcodeSupportedFormats.QR_CODE],verbose:false});
  const p=scanner.start({facingMode:"environment"},{fps:8,qrbox:{width:220,height:220}},text=>{if(!cancelled&&!found){found=true;cRef.current(text);}},()=>{}).catch(()=>{if(!cancelled)eRef.current("Камера не открылась.");});
  return ()=>{cancelled=true;void p.then(async()=>{try{if(scanner.isScanning)await scanner.stop();}catch{}try{scanner.clear();}catch{}})};
 },[id,mode]);
 return <div id={id} style={{width:"100%",maxWidth:350,margin:"0 auto",borderRadius:10,overflow:"hidden",background:"#0f172a"}}/>;
}
