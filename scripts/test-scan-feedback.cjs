const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const js=ts.transpileModule(fs.readFileSync('src/integrations/scanFeedback.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const vibrations=[],oscillators=[],events=[],clips=[];
class AudioContextMock{
 constructor(){this.state='suspended';this.currentTime=1;this.destination={};}
 async resume(){this.state='running';}
 async decodeAudioData(bytes){return bytes;}
 createBufferSource(){return {buffer:null,connect(){},disconnect(){},start(){clips.push(this.buffer);}};}
 createOscillator(){const o={type:'',frequency:{setValueAtTime:(hz,t)=>{o.hz=hz;o.at=t}},connect(){},disconnect(){},start(){},stop(){}};oscillators.push(o);return o;}
 createGain(){return {gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){},disconnect(){}};}
}
const navigatorMock={vibrate:(p)=>{vibrations.push(p);return true;},userActivation:{hasBeenActive:true}};
const documentMock={visibilityState:"visible"};
const e={};vm.runInNewContext(js,{exports:e,window:{AudioContext:AudioContextMock,addEventListener:(n)=>events.push(n),removeEventListener:(n)=>events.push('-'+n)},navigator:navigatorMock,document:documentMock,fetch:async url=>({ok:true,arrayBuffer:async()=>url})});
(async()=>{
assert.equal(e.playScanFeedback('success'),false);assert.equal(vibrations[0],1000);
assert.equal(await e.unlockScanFeedback(),true);
assert.equal(e.playScanFeedback('success'),true);assert.equal(oscillators.length,0);assert.deepEqual(clips,['/scan-feedback/success-v2.mp3']);
assert.equal(e.playScanFeedback('error'),true);assert.equal(oscillators.length,0);assert.equal(Array.from(vibrations.at(-1)).join(','),'300,120,300,120,400');assert.deepEqual(clips,['/scan-feedback/success-v2.mp3','/scan-feedback/error-v1.mp3']);const mp3=fs.readFileSync('public/scan-feedback/error-v1.mp3');assert.ok(mp3.length>0);assert.ok(fs.readFileSync('public/scan-feedback/success-v2.mp3').length>0);assert.equal(e.requestScanVibration('success'),true);assert.equal(vibrations.at(-1),1000);
e.installScanFeedbackUnlock()();assert.deepEqual(events,['pointerup','keydown','-pointerup','-keydown']);
const f=fs.readFileSync('src/pages/OzonFboPackingTest.tsx','utf8'),q=fs.readFileSync('src/QRScanner.tsx','utf8');
assert.equal((f.match(/feedback\("success"\)/g)||[]).length,2);assert.ok(f.includes('feedback("error")'));assert.ok(q.includes('changeBasketStep("ready")'));assert.ok(q.includes('feedback("success")'));assert.ok(q.includes('scanError(message)'));
assert.ok(q.includes('playScanFeedback(kind,result=>'));assert.ok(!q.includes('Проверить вибрацию'));assert.ok(!q.includes('vibrationDiagnostics'));
assert.ok(q.includes('navigator.userActivation?.hasBeenActive===false'));assert.ok(q.includes('if (!needsCameraActivation) startScanner()'));assert.ok(q.includes('void unlockScanFeedback();void startScanner()'));
assert.ok(q.includes('scannerRef.current.pause(false)'));
assert.ok(q.includes('if (processingScanRef.current || lastScannedRef.current === decodedText) return;'));
assert.ok(q.includes('finally {processingScanRef.current=false;}'));
assert.ok(!q.includes('setScanVibrationResult'));
assert.ok(!f.includes('setScanVibrationResult'));
assert.ok(f.includes('playScanFeedback(kind,result=>'));
assert.ok(!f.includes('Проверка вибрации'));
const calls=[];assert.equal(e.playScanFeedback('success',r=>calls.push(r)),true);assert.equal(calls[0].reason,'accepted');assert.equal(calls[0].requested,true);assert.equal(calls[0].active,true);assert.equal(calls[0].visible,true);assert.match(e.describeScanVibration(calls[0]),/моторчика браузер не подтверждает/);
navigatorMock.vibrate=()=>false;assert.equal(e.requestScanVibrationDetailed('error').reason,'denied');assert.equal(e.playScanFeedback('success',r=>calls.push(r)),true);assert.equal(calls.at(-1).requested,false); // sound survives haptic rejection
navigatorMock.userActivation.hasBeenActive=false;assert.equal(e.requestScanVibrationDetailed('success').reason,'inactive');
documentMock.visibilityState='hidden';assert.equal(e.requestScanVibrationDetailed('success').reason,'hidden');
navigatorMock.vibrate=()=>{throw Error('unavailable');};assert.equal(e.requestScanVibrationDetailed('success').reason,'exception');
documentMock.visibilityState='visible';navigatorMock.userActivation.hasBeenActive=false;
navigatorMock.vibrate=(pattern)=>{vibrations.push(pattern);return navigatorMock.userActivation.hasBeenActive};
assert.equal(e.needsScanVibrationRecovery(e.requestScanVibrationDetailed('success')),true);
assert.equal(e.needsScanVibrationRecovery(e.reactivateScanVibration()),true);assert.equal(vibrations.at(-1),80);
navigatorMock.userActivation.hasBeenActive=true;
assert.equal(e.needsScanVibrationRecovery(e.reactivateScanVibration()),false);assert.equal(vibrations.at(-1),80);
assert.equal(e.needsScanVibrationRecovery(e.requestScanVibrationDetailed('success')),false);assert.equal(vibrations.at(-1),1000);
assert.equal(e.needsScanVibrationRecovery(e.requestScanVibrationDetailed('error')),false);assert.equal(Array.from(vibrations.at(-1)).join(','),'300,120,300,120,400');
const control=fs.readFileSync('src/components/ScanVibrationControl.tsx','utf8');
assert.ok(q.includes('<ScanVibrationControl last={lastVibration}')&&f.includes('<ScanVibrationControl last={lastVibration}'));
assert.ok(control.includes('if(!rejected)return null')&&control.includes('const r=reactivateScanVibration();')&&!control.includes('playScanFeedback')&&!control.includes('startScanner'));
assert.ok(control.includes('Включить вибрацию')&&!control.includes('Проверить вибрацию')&&!control.includes('Нет вибрации')&&!control.includes('Почувствовали вибрацию')&&!control.includes('useState'));
// Android 13+ pre-MEDIA native compatibility: the web API may return true
// while the platform silently drops all <=1000ms touch feedback. Keep one
// actual request per scan and get at least two >1000ms segments for errors.
navigatorMock.userAgent='Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/143 Mobile Safari/537.36';
let physicalMock=[];let requests=0;
navigatorMock.vibrate=pattern=>{requests++;physicalMock.push(...(Array.isArray(pattern)?Array.from(pattern).filter((_,i)=>i%2===0):[pattern]).filter(v=>v>1000));return true;};
assert.equal(e.usesAndroidScanVibration(),true);
assert.equal(e.playScanFeedback('success'),true);assert.equal(requests,1);assert.deepEqual(physicalMock,[1200]);
assert.equal(e.playScanFeedback('error'),true);assert.equal(requests,2);assert.deepEqual(physicalMock,[1200,1200,1200]);
const beforeClips=clips.length;assert.equal(e.reactivateScanVibration().requested,true);assert.equal(requests,3);assert.equal(clips.length,beforeClips);assert.equal(physicalMock.at(-1),1200);
navigatorMock.userAgent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)';
assert.equal(e.usesAndroidScanVibration(),false);assert.equal(e.scanVibrationPattern('success'),1000);assert.deepEqual(Array.from(e.scanVibrationPattern('error')),[300,120,300,120,400]);
navigatorMock.userAgent='Mozilla/5.0 (X11; Linux x86_64) Chrome/143';
assert.equal(e.usesAndroidScanVibration(),false);assert.equal(e.scanVibrationPattern('success'),1000);
delete navigatorMock.vibrate;assert.equal(e.requestScanVibrationDetailed('success').reason,'unsupported');assert.equal(e.needsScanVibrationRecovery(e.reactivateScanVibration()),false);
console.log('Feedback checks passed: sound, vibration, gesture unlock, QR flow, callback lock, browser rejection diagnostics, and audio independence.');
})().catch(e=>{console.error(e);process.exitCode=1;});
