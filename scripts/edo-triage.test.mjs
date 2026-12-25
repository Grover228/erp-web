import {test} from 'node:test';import assert from 'node:assert/strict';import {classifyPending} from '../src/pages/edoTriage.mjs';
const a={direction:'incoming',needsOurSignature:true,documentKey:'a'.repeat(64)},b={direction:'incoming',needsOurSignature:true,documentKey:'b'.repeat(64)},c={direction:'outgoing',needsOurSignature:true,documentKey:'c'.repeat(64)};
const triage={readOnly:true,complete:true,documents:[{documentKey:a.documentKey,group:'reconciled_candidate',legalReady:false,reason:'verified'},{documentKey:b.documentKey,group:'hold_other',legalReady:false,reason:'review'}]};
test('complete, exact current pending keys only',()=>{const r=classifyPending([a,b,c],triage);assert.equal(r.reconciled.length,1);assert.equal(r.hold.length,1);assert.equal(r.hold[0].reason,'review')});
test('no complete answer fails closed',()=>{assert.equal(classifyPending([a,b],{...triage,complete:false}).reconciled.length,0);assert.equal(classifyPending([a,b],null).hold.length,2)});
test('duplicate conflicting keys fail closed',()=>{const r=classifyPending([a,b],{...triage,documents:[...triage.documents,triage.documents[0]]});assert.equal(r.reconciled.length,0);assert.equal(r.hold.length,2)});

test('economic reconciliation alone never enables an unrelated signature workflow',()=>{const r=classifyPending([a,b],{...triage,documents:[{...triage.documents[0],signatureFlow:'untrusted'},{...triage.documents[1],group:'reconciled_candidate',signatureFlow:'ozon_fine_fit'}]});assert.equal(r.reconciled[0].signatureFlow,null);assert.equal(r.reconciled[1].signatureFlow,'ozon_fine_fit');});

test('only exact server-enabled current pending Ozon profiles may enter batch; one consent names amounts',async()=>{const {signableCandidates,batchConsent}=await import('../src/pages/edoSigningProfiles.mjs');const doc={...a,status:3,type:524,date:'2026-11-30',totalPriceSource:'13500'};const oct={...b,status:3,type:524,date:'2026-10-31',totalPriceSource:'15750'};const r=signableCandidates({reconciled:[{doc,signingProfile:'fine_fit_november'},{doc:oct,signingProfile:'fine_fit_october'},{doc:{...oct,date:'2026-11-30'},signingProfile:'fine_fit_october'},{doc:{...doc,totalPriceSource:'13501'},signingProfile:'fine_fit_november'}]});assert.equal(r.length,2);assert.match(batchConsent(r,'2026-12-25'),/149488821/);assert.match(batchConsent(r,'2026-12-25'),/127081057/);assert.throws(()=>batchConsent([r[0],r[0]],'2026-12-25'));});
test('batch requires explicit consent before preparation and never auto-signs on mount',async()=>{const fs=await import('node:fs');const s=fs.readFileSync('src/pages/EdoBatchSigning.tsx','utf8');assert.ok(s.indexOf('if(!window.confirm(batchConsent')<s.indexOf("const p=await invoke(c,'prepare'"));assert.match(s,/useEffect\(\(\)=>\{dialog.current\?\.showModal\(\)\},\[\]\)/);assert.match(s,/Повторная отправка запрещена/);});

test('all selected buyer titles are prepared before any native signature starts',async()=>{const fs=await import('node:fs');const s=fs.readFileSync('src/pages/EdoBatchSigning.tsx','utf8');assert.ok(s.indexOf('titles.push({item:items[i],b})')<s.indexOf('signDocumentBytesWithCryptoPro(b.xmlBase64'));assert.match(s,/for\(const \{item,b\} of titles\)/);});

test('Shop & Joy profiles use exact four allowlisted amounts/dates and endpoints',async()=>{
 const {SIGNING_PROFILES,signableCandidates,batchConsent}=await import('../src/pages/edoSigningProfiles.mjs');
 const all=Object.entries(SIGNING_PROFILES).map(([signingProfile,p],i)=>({doc:{direction:'incoming',needsOurSignature:true,status:3,type:524,date:p.date,totalPriceSource:String(p.amountMinor),documentKey:(i+1).toString().repeat(64)},signingProfile}));
 const triage={readOnly:true,complete:true,documents:all.map(x=>({documentKey:x.doc.documentKey,group:'reconciled_candidate',legalReady:false,reason:'verified',signatureFlow:x.signingProfile.startsWith('shop_')?'ozon_shop_joy':'ozon_fine_fit',signingProfile:x.signingProfile}))};
 const groups=classifyPending(all.map(x=>x.doc),triage);
 const r=signableCandidates(groups);assert.equal(r.length,4);assert.equal(r.find(x=>x.profile==='shop_november').endpoint,'edo-verified-shop-november');assert.equal(r.find(x=>x.profile==='shop_october').endpoint,'edo-verified-shop-october');assert.equal(r.reduce((s,x)=>s+x.amountMinor,0),28457862);
 assert.match(batchConsent(r,'2026-12-25'),/149406170/);assert.match(batchConsent(r,'2026-12-25'),/126840101/);
 assert.equal(signableCandidates({reconciled:[{...all[2],doc:{...all[2].doc,totalPriceSource:'6795285'}},{...all[3],doc:{...all[3].doc,needsOurSignature:false}}]}).length,0);
});
test('batch snapshots original rows, separates verify and sign, retains outcomes and blocks uncertain retries',async()=>{
 const fs=await import('node:fs');const s=fs.readFileSync('src/pages/EdoBatchSigning.tsx','utf8');
 assert.match(s,/\[rows\]=useState\(\(\)=>candidates\.map/);
 assert.match(s,/rows\.map\(c=>/);assert.match(s,/rememberDone\(c\.documentKey\)/);assert.match(s,/Подписан и подтверждён оператором ЭДО/);
 assert.match(s,/Проверить выбранные/);assert.match(s,/Подписать и отправить \{prepared.length\}/);
 const verify=s.slice(s.indexOf('async function verify()'),s.indexOf('const selectedRows'));
 assert.doesNotMatch(verify,/await finish\(/);assert.match(verify,/setPrepared\(items\)/);
 assert.match(s,/if\(sending\)setSendStopped\(true\)/);assert.match(s,/finished\|\|sendStopped\?<button[^>]*[^<]*Закрыть<\/button>/);
 const archive=fs.readFileSync('src/pages/EdoArchivePanel.tsx','utf8');assert.match(archive,/flow="shop_november"/);assert.match(archive,/flow="shop_october"/);
});
