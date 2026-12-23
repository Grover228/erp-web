const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const js=ts.transpileModule(fs.readFileSync('src/integrations/scanFeedback.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const vibrations=[],oscillators=[],events=[];
class AudioContextMock{
 constructor(){this.state='suspended';this.currentTime=1;this.destination={};}
 async resume(){this.state='running';}
 createOscillator(){const o={type:'',frequency:{setValueAtTime:(hz,t)=>{o.hz=hz;o.at=t}},connect(){},disconnect(){},start(){},stop(){}};oscillators.push(o);return o;}
 createGain(){return {gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){},disconnect(){}};}
}
const e={};vm.runInNewContext(js,{exports:e,window:{AudioContext:AudioContextMock,addEventListener:(n)=>events.push(n),removeEventListener:(n)=>events.push('-'+n)},navigator:{vibrate:(p)=>vibrations.push(p)}});
(async()=>{
assert.equal(e.playScanFeedback('success'),false);assert.equal(vibrations[0],320);
assert.equal(await e.unlockScanFeedback(),true);
assert.equal(e.playScanFeedback('success'),true);assert.equal(oscillators.length,2);assert.ok(oscillators[1].hz>oscillators[0].hz);
assert.equal(e.playScanFeedback('error'),true);assert.equal(oscillators.length,5);assert.equal(Array.from(vibrations.at(-1)).join(','),'180,75,180,75,290');assert.ok(oscillators[2].hz>oscillators[3].hz&&oscillators[3].hz>oscillators[4].hz);
e.installScanFeedbackUnlock()();assert.deepEqual(events,['pointerup','keydown','-pointerup','-keydown']);
const f=fs.readFileSync('src/pages/OzonFboPackingTest.tsx','utf8'),q=fs.readFileSync('src/QRScanner.tsx','utf8');
assert.equal((f.match(/feedback\("success"\)/g)||[]).length,2);assert.ok(f.includes('feedback("error")'));assert.ok(q.includes('changeBasketStep("ready")'));assert.ok(q.includes('feedback("success")'));assert.ok(q.includes('scanError(message)'));
console.log('15 feedback checks passed: sound, vibration, gesture unlock, scan success and error wiring.');
})().catch(e=>{console.error(e);process.exitCode=1;});
