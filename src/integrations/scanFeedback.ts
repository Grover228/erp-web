// Shared feedback for accepted QR scans and rejected scans.
// Never make audio/haptic availability a condition of business operations.
type ScanFeedback = "success" | "error";
type Tone = { hz: number; offset: number; duration: number; peak: number };
export const SCAN_FEEDBACK_PATTERNS: Record<ScanFeedback,{tones:Tone[];vibration:number|number[]}> = {
  success: {tones:[
    {hz:1050,offset:0,duration:0.105,peak:0.65},
    {hz:1580,offset:0.13,duration:0.16,peak:0.68},
  ],vibration:1000},
  error: {tones:[
    {hz:420,offset:0,duration:0.15,peak:0.64},
    {hz:315,offset:0.21,duration:0.18,peak:0.66},
    {hz:245,offset:0.45,duration:0.27,peak:0.68},
  ],vibration:[300,120,300,120,400]},
};
// Compatibility with Android 13+ on Chromium builds before the native MEDIA
// vibration fix: effects <=1000ms may be classified as TOUCH and suppressed by
// disabled touch feedback. UA reduction freezes the Android version, so apply
// the bounded >1000ms profile only on Android, not desktop or iOS.
// Android native silent/DND settings still cannot be overridden by a web app.
export function usesAndroidScanVibration():boolean{
  return typeof navigator!=="undefined" && /Android/i.test(navigator.userAgent||"");
}
const ANDROID_SCAN_VIBRATION:Record<ScanFeedback,number|number[]>={success:1200,error:[1200,120,1200,120,400]};
export function scanVibrationPattern(kind:ScanFeedback):number|number[]{
  return usesAndroidScanVibration()?ANDROID_SCAN_VIBRATION[kind]:SCAN_FEEDBACK_PATTERNS[kind].vibration;
}
let context: AudioContext|null=null;
const selectedClips: Partial<Record<ScanFeedback,string>>={
  success:"/scan-feedback/success-v2.mp3",
  error:"/scan-feedback/error-v1.mp3",
};
const audioBuffers: Partial<Record<ScanFeedback,AudioBuffer>>={};
let loading:Promise<void>|null=null;
async function loadSelectedClips(ctx:AudioContext){
  if(loading)return loading;
  loading=Promise.all(Object.entries(selectedClips).map(async ([kind,url])=>{
    try{
      const response=await fetch(url);
      if(!response.ok)return;
      audioBuffers[kind as ScanFeedback]=await ctx.decodeAudioData(await response.arrayBuffer());
    }catch{/* keep existing feedback available */}
  })).then(()=>{});
  return loading;
}


export async function unlockScanFeedback():Promise<boolean>{
  try{
    const AudioCtor=window.AudioContext||(window as Window & {webkitAudioContext?:typeof AudioContext}).webkitAudioContext;
    if(!AudioCtor)return false;
    if(!context||context.state==="closed")context=new AudioCtor();
    if(context.state!=="running")await context.resume();
    await loadSelectedClips(context);
    return context.state==="running";
  }catch{return false;}
}

// Keep one context across screens. Mobile browsers need a direct user gesture;
// opening a scanner from navigation unlocks it before asynchronous camera reads.
export function installScanFeedbackUnlock(){
  const handler=()=>{void unlockScanFeedback();};
  window.addEventListener("pointerup",handler,{capture:true,passive:true});
  window.addEventListener("keydown",handler,{capture:true});
  return ()=>{
    window.removeEventListener("pointerup",handler,true);
    window.removeEventListener("keydown",handler,true);
  };
}

// A successful API response confirms the request, not actual motor output.
export type ScanVibrationResult={
  kind:ScanFeedback;
  requested:boolean;
  supported:boolean;
  active:boolean|null;
  visible:boolean|null;
  transient:boolean|null;
  android:boolean;
  reason:"accepted"|"unsupported"|"inactive"|"hidden"|"denied"|"exception";
};

export function requestScanVibrationDetailed(kind:ScanFeedback,pattern:number|number[]=scanVibrationPattern(kind)):ScanVibrationResult{
  const supported=typeof navigator!=="undefined" && typeof navigator.vibrate==="function";
  const active=typeof navigator==="undefined"?null:navigator.userActivation?.hasBeenActive??null;
  const visible=typeof document==="undefined"?null:document.visibilityState==="visible";
  const transient=typeof navigator==="undefined"?null:navigator.userActivation?.isActive??null;
  const state={kind,supported,active,visible,transient,android:usesAndroidScanVibration()};
  if(!supported)return {...state,requested:false,reason:"unsupported"};
  try{
    const requested=navigator.vibrate(pattern)===true;
    return {...state,requested,reason:requested?"accepted":visible===false?"hidden":active===false?"inactive":"denied"};
  }catch{return {...state,requested:false,reason:"exception"};}
}

// Only show a recovery affordance after an actual rejection on a supported browser.
export function needsScanVibrationRecovery(result:ScanVibrationResult):boolean{
  return result.supported && !result.requested;
}

// Must be called synchronously in the explicit button gesture. Android uses the
// compatibility pulse itself; other platforms retain the original recovery tap.
// A diagnostic pulse never invokes the camera, data lookup or sound.
export function reactivateScanVibration():ScanVibrationResult{
  return requestScanVibrationDetailed("success",usesAndroidScanVibration()?1200:80);
}

export function requestScanVibration(kind:ScanFeedback):boolean{
  return requestScanVibrationDetailed(kind).requested;
}

export function describeScanVibration(result:ScanVibrationResult):string{
  const reason={
    accepted:"Запрос принят браузером (работу моторчика браузер не подтверждает)",
    unsupported:"В этом браузере нет API вибрации",
    inactive:"Браузер отклонил запрос: сначала коснитесь экрана",
    hidden:"Браузер отклонил запрос: экран приложения не виден",
    denied:"Браузер отклонил запрос",
    exception:"Ошибка вызова вибрации"
  }[result.reason];
  const label=result.kind==="success"?(result.android?"успех, 1.2 сек":"успех"):"ошибка, 3 импульса";
  return `${label}: ${reason}. Активация: ${result.active===null?"неизвестно":result.active?"да":"нет"}; экран: ${result.visible===null?"неизвестно":result.visible?"виден":"скрыт"}.`;
}

export function playScanFeedback(kind:ScanFeedback,onVibration?:(result:ScanVibrationResult)=>void):boolean{
  const pattern=SCAN_FEEDBACK_PATTERNS[kind];
  const vibration=requestScanVibrationDetailed(kind);
  try{onVibration?.(vibration);}catch{/* diagnostics never block audio */}
  try{
    const ctx=context;
    if(!ctx||ctx.state!=="running")return false;
    const selectedBuffer=audioBuffers[kind];
    if(selectedBuffer){
      const source=ctx.createBufferSource();
      source.buffer=selectedBuffer;
      source.connect(ctx.destination);
      source.onended=()=>source.disconnect();
      source.start();
      return true;
    }
    const now=ctx.currentTime;
    for(const tone of pattern.tones){
      const start=now+tone.offset,osc=ctx.createOscillator(),gain=ctx.createGain();
      osc.type="triangle";
      osc.frequency.setValueAtTime(tone.hz,start);
      gain.gain.setValueAtTime(0.001,start);
      gain.gain.exponentialRampToValueAtTime(tone.peak,start+0.015);
      gain.gain.exponentialRampToValueAtTime(0.001,start+tone.duration);
      osc.connect(gain);gain.connect(ctx.destination);
      osc.onended=()=>{osc.disconnect();gain.disconnect();};
      osc.start(start);osc.stop(start+tone.duration+0.01);
    }
    return true;
  }catch{return false;}
}
