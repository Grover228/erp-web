import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
const read=p=>fs.readFileSync(p,'utf8');
test('shared card reused inline; exact existing authorization actions and explicit confirmation retained',()=>{
 const card=read('src/pages/ConnectionsCenter.tsx'),archive=read('src/pages/EdoArchivePanel.tsx'),app=read('src/App.tsx');
 assert.match(card,/export function EdoConnection/);assert.match(card,/authEnabled!==true\|\|status\?\.authorized!==false/);
 assert.match(card,/window.confirm\("Подтвердить только вход/);assert.match(card,/call\("auth_challenge"\)/);assert.match(card,/signChallengeWithCryptoPro\(r.challenge,thumb,false\)/);assert.match(card,/call\("auth_signin",\{uuid:r.uuid,signature,confirmed:true\}\)/);
 assert.match(card,/checked.authorized!==true/);assert.match(card,/if\(mounted.current\)await onRenewed\(\)/);
 assert.doesNotMatch(card,/call\("(send|sign|auto_prepare|create_draft)"/);
 assert.match(archive,/<EdoConnection compact authEnabled=\{authEnabled\}/);assert.match(archive,/onRenewed=\{reloadAfterAuth\}/);assert.match(archive,/function reloadAfterAuth\(\).*await load\(\)/);assert.match(archive,/setAuthStatusRequest\(x=>x\+1\)/);
 assert.match(app,/authEnabled=\{signaturePriority.edo.error\?null:edoAuthorizationGate\(signaturePriority.edo.result\)\}/);
});
test('service-only visual boundaries preserve functions and lazy manual print/diagnostics',()=>{
 const app=read('src/App.tsx'),tabs=read('src/pages/ChestnyZnakTabs.tsx'),page=read('src/pages/ChestnyZnakPage.tsx');
 assert.match(tabs,/tab==="service"/);assert.match(tabs,/Служебное/);assert.match(tabs,/\{children\(tab==="service"\)\}/);assert.match(tabs,/tab==="service"&&<div className="chz-service-tools">/);
 assert.match(app,/serviceTools=\{/);assert.match(app,/Ручная печать этикеток/);assert.match(app,/Диагностика подключения Честного знака/);assert.match(app,/<ChestnyZnakPage serviceMode=\{serviceMode\}/);
 const main=page.slice(page.indexOf('      {!serviceMode&&<>'),page.indexOf('      {serviceMode&&<>'));assert.match(main,/<ChestnyZnakConnectionPanel/);assert.doesNotMatch(main,/loadNationalCatalog|loadCodeOrderPreview/);
 const service=page.slice(page.indexOf('      {serviceMode&&<>'));assert.match(service,/loadNationalCatalog/);assert.match(service,/loadCodeOrderPreview/);
});

test('working login appears before history even when session is active; expired session is checked again',()=>{
 const card=read('src/pages/ConnectionsCenter.tsx'),archive=read('src/pages/EdoArchivePanel.tsx');
 assert.match(card,/Вход в ЭДО Лайт через УКЭП/);assert.match(card,/compact\?"Войти через УКЭП"/);
 assert.doesNotMatch(card,/if\(compact&&status\?\.authorized===true\)return/);
 assert.match(card,/Date\.parse\(status.expiresAt\)-Date\.now\(\)/);
 assert.ok(archive.indexOf('<EdoConnection compact')<archive.indexOf('<Suspense fallback={null}><EdoHistoricalOutgoingReview'));
 assert.match(archive,/window.dispatchEvent\(new Event\("erp:signature-updated"\)\)/);
});
