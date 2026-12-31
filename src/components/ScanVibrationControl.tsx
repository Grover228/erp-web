import {reactivateScanVibration,needsScanVibrationRecovery,type ScanVibrationResult} from "../integrations/scanFeedback";

const recoveryStyle={marginTop:6,padding:8,borderRadius:8,border:"1px solid #cbd5e1",background:"#fff",color:"#0f172a",fontWeight:650} as const;
export default function ScanVibrationControl({last,onResult,disabled=false}:{last:ScanVibrationResult|null;onResult:(r:ScanVibrationResult)=>void;disabled?:boolean}){
  // Keep only recovery after an actual API rejection. Normal Android scans
  // retain the existing long pulse; there is no diagnostic button or survey.
  const rejected=last!==null&&needsScanVibrationRecovery(last);
  if(!rejected)return null;
  function check(){
    // Direct user gesture. Never re-scan a batch or invoke a business operation.
    const r=reactivateScanVibration();
    onResult(r);
  }
  return <button type="button" disabled={disabled} style={{...recoveryStyle,justifySelf:"start"}} onClick={check}>Включить вибрацию</button>;
}
