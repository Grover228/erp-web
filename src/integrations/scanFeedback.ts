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
export function requestScanVibration(kind:ScanFeedback):boolean{
  try{return navigator.vibrate?.(SCAN_FEEDBACK_PATTERNS[kind].vibration)===true;}catch{return false;}
}

export function playScanFeedback(kind:ScanFeedback):boolean{
  const pattern=SCAN_FEEDBACK_PATTERNS[kind];
  requestScanVibration(kind);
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
