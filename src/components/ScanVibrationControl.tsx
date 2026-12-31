import {useState} from "react";
import {reactivateScanVibration,needsScanVibrationRecovery,usesAndroidScanVibration,type ScanVibrationResult} from "../integrations/scanFeedback";

const recoveryStyle={marginTop:6,padding:8,borderRadius:8,border:"1px solid #cbd5e1",background:"#fff",color:"#0f172a",fontWeight:650} as const;
export default function ScanVibrationControl({last,onResult,disabled=false}:{last:ScanVibrationResult|null;onResult:(r:ScanVibrationResult)=>void;disabled?:boolean}){
  const [test,setTest]=useState<ScanVibrationResult|null>(null);
  const [felt,setFelt]=useState<boolean|null>(null);
  const android=usesAndroidScanVibration();
  const rejected=last!==null&&needsScanVibrationRecovery(last);
  if(!android&&!rejected)return null; // retain old non-Android recovery behavior
  function check(){
    // Must be the direct click gesture, before any Promise, camera or network work.
    const r=reactivateScanVibration();
    onResult(r);if(android){setTest(r);setFelt(null);}
  }
  const status=test?.reason==="unsupported"?"Этот браузер не предоставляет вибрацию.":test?.reason==="inactive"?"Браузеру нужно касание экрана.":test?.reason==="hidden"?"Откройте приложение на переднем плане.":test?.requested?"Браузер принял запрос на 1,2 секунды. Почувствовали вибрацию?":"Браузер отклонил запрос на вибрацию.";
  return <div style={{display:"grid",gap:4,marginTop:4,minWidth:0}}>
    <button type="button" disabled={disabled} style={{...recoveryStyle,justifySelf:"start"}} onClick={check}>{android?"Проверить вибрацию":"Включить вибрацию"}</button>
    {android&&test&&<div role="status" style={{fontSize:12,color:"#475569",display:"grid",gap:4}}>
      <span>{status}</span>
      <small>Активация: {test.active===null?"неизвестно":test.active?"да":"нет"} · экран: {test.visible===null?"неизвестно":test.visible?"виден":"скрыт"}</small>
      {test.requested&&felt===null&&<div style={{display:"flex",gap:7,flexWrap:"wrap"}}><button type="button" style={recoveryStyle} onClick={()=>setFelt(true)}>Да, вибрирует</button><button type="button" style={recoveryStyle} onClick={()=>setFelt(false)}>Нет вибрации</button></div>}
      {felt===true&&<small>Моторчик подтверждён вами. Продолжайте сканировать.</small>}
      {(felt===false||!test.requested)&&<small>Если вибрации нет, проверьте режим звонка (звук или вибро, не полный беззвучный), «Не беспокоить» и системные настройки вибрации. Затем проверьте кнопку снова. Повторно сканировать пачку не нужно.</small>}
    </div>}
  </div>;
}
