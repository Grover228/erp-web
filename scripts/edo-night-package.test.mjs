import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {buildNightPackage,incomingReviewMatrix,economicState,packageActionState,remainingReview,selectReviewKeys,checkNightPackageSource} from '../src/pages/edoNightPackage.mjs';
import {hashBytes} from '../src/integrations/edoRepresentativeCryptoReview.mjs';
const key=n=>n.toString(16).padStart(64,'0');
const kinds=[...Array(3).fill('service'),...Array(7).fill('act'),...Array(11).fill('return')],type={service:524,act:null,return:520};
const rows=kinds.map((sourceKind,i)=>({documentKey:key(i+1),sourceKind,sourceSelector:'fixture-'+i,number:sourceKind==='act'?null:'fixture-'+i,date:'2026-01-01',totalMinor:1000+i,group:sourceKind==='act'?(i%2?'matched':'hold'):sourceKind==='return'?'receipt':'history',label:'Fixture '+i,evidence:'Synthetic evidence',difference:sourceKind==='act'?'Сальдо совпало':'Synthetic difference',legalReady:false,sendEnabled:false}));
const docs=rows.map(r=>({documentKey:r.documentKey,direction:'incoming',needsOurSignature:true,date:r.date,type:type[r.sourceKind],totalPriceSource:String(r.totalMinor),number:r.number,typeLabel:'Фиктивный документ',party:'Fixture'}));
const report={wholeHistory:true,documents:docs};const feed={readOnly:true,complete:true,legalReady:false,sendEnabled:false,asOf:'2026-01-02',rows};
test('all 21 exact rows, actual 3/7/11; independent review selection includes hold and receipt',()=>{const p=buildNightPackage(report,feed);assert.equal(p.total,21);assert.deepEqual(p.counts,{service:3,act:7,return:11});assert.equal(p.exact,21);assert.equal(selectReviewKeys(p).length,21);assert.ok(p.rows.some(x=>x.row.group==='hold'&&x.selectable));assert.ok(p.rows.every(x=>x.row.legalReady===false&&x.row.sendEnabled===false));});
test('missing CP-style service guard shown only from exact complete archive composition; no source call',async()=>{
 const p=buildNightPackage(report,{...feed,rows:rows.filter((_,i)=>i!==2)});
 assert.equal(p.total,21);assert.equal(p.exact,20);assert.equal(selectReviewKeys(p).length,21);
 const r=p.rows.find(x=>x.match==='no_source');assert.equal(r.row.documentKey,key(3));assert.equal(r.row.totalMinor,1002);assert.equal(r.selectable,true);assert.equal(r.exact,false);assert.match(economicState(r).label,/источник не подтверждён/);
 await assert.rejects(()=>checkNightPackageSource(r,()=>{throw Error('must not call')}),/Точный защищённый источник/);
});
test('ambiguous extra pending record not silently attached; wrong/duplicate metadata blocked',()=>{
 const f={...feed,rows:rows.filter((_,i)=>i!==2)};
 const extra={...docs[0],documentKey:key(99)};
 const p=buildNightPackage({...report,documents:[...docs,extra]},f);assert.equal(p.total,20);assert.equal(p.unattached,2);assert.equal(p.expected,false);
 const wrong=buildNightPackage({...report,documents:docs.map((d,i)=>i===0?{...d,totalPriceSource:'999999'}:d)},feed);assert.equal(wrong.exact,20);assert.equal(wrong.rows[0].selectable,false);
 const duplicate=buildNightPackage({...report,documents:[...docs,docs[0]]},feed);assert.equal(duplicate.rows[0].selectable,false);
 assert.equal(buildNightPackage({...report,wholeHistory:false},feed),null);assert.equal(buildNightPackage(report,{...feed,legalReady:true}),null);
});
test('economic/remaining text cannot promote legal readiness; per-type differences',()=>{const p=buildNightPackage(report,feed);assert.match(economicState(p.rows[3]).label,/Сальдо сверено/);assert.match(remainingReview(p.rows[3]),/отдельный маршрут акта/);assert.match(remainingReview(p.rows.at(-1)),/физическую приёмку/);assert.match(remainingReview(p.rows[0]),/полномочия/);});
test('exact source adapter only reads correct route and validates hash; returns no bytes or private material',async()=>{
 const p=buildNightPackage(report,feed),source=p.rows[0],r=source.row;
 const content=new TextEncoder().encode('fixture-content'),signature=new TextEncoder().encode('fixture-sign');
 const response={readOnly:true,localOnly:true,exactSource:true,receiptsUnchanged:true,legalReady:false,sendEnabled:false,documentKey:r.documentKey,number:r.number,date:r.date,facts:{totalMinor:r.totalMinor},sellerFilename:'fixture.xml',sellerXmlHash:await hashBytes(content),sellerSignatureHash:await hashBytes(signature),contentBase64:Buffer.from(content).toString('base64'),signatureBase64:Buffer.from(signature).toString('base64')};
 let calls=0;const result=await checkNightPackageSource(source,async(endpoint,body)=>{calls++;assert.equal(endpoint,'edo-legacy-services-source-review');assert.deepEqual(body,{action:'review_legacy_service',documentKey:r.documentKey,documentNumber:r.sourceSelector});return {data:response}});
 assert.deepEqual(result,{verified:true,legalReady:false,sendEnabled:false});assert.equal(calls,1);
 await assert.rejects(()=>checkNightPackageSource(source,async()=>({data:{...response,sellerXmlHash:'a'.repeat(64)}})),/Контроль хэшей/);
 await assert.rejects(()=>checkNightPackageSource(source,async()=>({data:{...response,sendEnabled:true}})),/не совпал/);
});
test('selection and read-only packet isolated from signing queue; no private static identifiers in bundle',()=>{
 const ui=fs.readFileSync('src/pages/EdoNightPackage.tsx','utf8'),archive=fs.readFileSync('src/pages/EdoArchivePanel.tsx','utf8'),model=fs.readFileSync('src/pages/edoNightPackage.mjs','utf8');
 assert.match(ui,/const \[selected,setSelected\]/);assert.match(ui,/checkNightPackageSource/);assert.match(ui,/if\(run.current!==id\|\|stopRequested.current\)break/);
 assert.doesNotMatch(ui,/EdoBatchSigning|signChallenge|auth_signin|create_draft|localStorage|sessionStorage/);assert.doesNotMatch(model,/\b\d{10,}\b|\b20\d{2}-\d{2}-\d{2}\b|totalMinor\s*:\s*\d+/);
 assert.match(archive,/<EdoNightPackage report=\{report\} feed=\{nightFeed\}/);assert.match(archive,/selectedReady=signable.filter/);
});

test('legal action tone not economic match; exact signable live title only, act/stale/missing/closed all orange',()=>{
 const p=buildNightPackage({...report,documents:docs.map(d=>({...d,status:3}))},feed),service=p.rows[0],act=p.rows[3];
 assert.equal(economicState(act).tone,'ok');assert.deepEqual(packageActionState(act,[act.row.documentKey]),{tone:'hold',label:'Подписание отдельно'});
 assert.deepEqual(packageActionState(service,[]),{tone:'hold',label:'Требуется проверка'});
 assert.deepEqual(packageActionState(service,[service.row.documentKey]),{tone:'ok',label:'Готов к подписи'});
 for(const row of [{...service,archiveStatus:1},{...service,closedTitle:true},{...service,exact:false},{...service,match:'not_pending'}])assert.equal(packageActionState(row,[service.row.documentKey]).tone,'hold');
 assert.equal(packageActionState(service,[service.row.documentKey],false).tone,'hold');
 const ui=fs.readFileSync('src/pages/EdoNightPackage.tsx','utf8');assert.match(ui,/data-tone=\{legal.tone\}/);assert.doesNotMatch(ui,/data-tone=\{state.tone\}/);
});

test('eligible route with no current title is orange, not green',()=>{const p=buildNightPackage({...report,documents:docs.map(d=>({...d,status:3}))},feed),service=p.rows[0],key=service.row.documentKey;assert.deepEqual(packageActionState(service,[],true,[key]),{tone:'hold',label:'Требуется обновить титул'});});

test('post-pilot matrix counts exact pending 20, two validated return groups, uncertain not renewable and unmapped service',()=>{
 const pendingDocs=docs.map((d,i)=>({...d,status:i===0?4:3,needsOurSignature:i!==0}));
 const currentRows=rows.filter((_,i)=>i>1).map((r,i)=>({...r,group:r.sourceKind==='return'?'receipt':r.group}));
 // Remaining 19: one exact uncertain service, seven acts, eleven returns;
 // second service not in protected feed remains visible only as unmapped.
 const uncertainRow=rows[1];
 const actual=[{...uncertainRow,journalProjection:{readOnly:true,state:'uncertain',eventKnown:false,providerStatus:null,renewalAvailable:false}},...currentRows.filter(r=>r.sourceKind!=='service')];
 const rets=actual.filter(r=>r.sourceKind==='return');
 for(let i=0;i<rets.length;i++){const r=rets[i],marked=i>=3;const route=marked?'ozon_garment_documentary_batch':'ozon_unmarked_return_batch';r[marked?'garmentReturnManualProfile':'unmarkedReturnManualProfile']={route,documentKey:r.documentKey,number:r.number,amountMinor:r.totalMinor,date:r.date,receiptDate:r.date,name:'Synthetic',pilotNumber:String(i+1),batchId:marked?'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa':'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',prepareEnabled:false,sendEnabled:false,...(marked?{caveatVersion:'garment-documentary-receipt-no-kiz-v1',markingMovementConfirmed:false,operatorAutomaticGisForwardingPossible:true}:{})};}
 const f={...feed,rows:actual};
 const groups=[{kind:'return_unmarked',size:3,batchId:rets[0].unmarkedReturnManualProfile.batchId,documentKeys:rets.slice(0,3).map(r=>r.documentKey)},{kind:'return_documentary',size:8,batchId:rets[3].garmentReturnManualProfile.batchId,documentKeys:rets.slice(3).map(r=>r.documentKey)}].map(x=>({...x,version:'current-return-group-v1',readOnly:true,scope:'group',prepareEnabled:false,sendEnabled:false,allExpiredUnsent:true}));
 const m=incomingReviewMatrix(pendingDocs,{...f,returnTitleWorkflows:groups});assert.equal(m.pending,20);assert.equal(m.exact,19);assert.equal(m.unmapped,1);assert.deepEqual(m.uncertain,[uncertainRow.documentKey]);assert.equal(m.acts,7);assert.equal(m.services,1);assert.equal(m.returns,11);assert.deepEqual(m.groups.map(x=>[x.count,x.expiredUnsent]),[[3,true],[8,true]]);
 const p=buildNightPackage({...report,documents:pendingDocs},f);assert.equal(p.unattached,1);assert.equal(packageActionState(p.rows[0],[],true,[uncertainRow.documentKey]).label,'Статус не определён · нужна сверка');
 const bad=incomingReviewMatrix(pendingDocs,{...f,returnTitleWorkflows:groups.map(x=>({...x,sendEnabled:true}))});assert.ok(bad.groups.every(g=>!g.expiredUnsent&&!g.projectionKnown));
 assert.equal(incomingReviewMatrix(pendingDocs,null),null);
});

test('read-only group inspection pins complete protected scope; no automatic or legal action',async()=>{
 const {groupInspectRequest,verifyGroupInspection,inspectReturnGroup}=await import('../src/pages/edoReturnGroupInspect.mjs');
 const now=Date.now(),group={kind:'return_unmarked',count:3,keys:[key(21),key(22),key(23)],batchId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',projectionKnown:true};
 const request=groupInspectRequest(group);assert.equal(request.endpoint,'edo-ozon-unmarked-return-batch');assert.deepEqual(request.body,{action:'inspect_group',batchId:group.batchId,documentKeys:group.keys});
 for(const patch of [{projectionKnown:false},{count:2},{keys:[key(21),key(21),key(23)]},{batchId:null},{kind:'unknown'}])assert.equal(groupInspectRequest({...group,...patch}),null);
 const proof={version:'current-return-group-v1',readOnly:true,kind:group.kind,batchId:group.batchId,count:3,checkedAt:now,sourceVerified:true,journalGroupMatchedToOperator:true,allExpiredUnsent:true,readyForOwnerSignature:false,prepareEnabled:false,sendEnabled:false,rows:group.keys.map((documentKey,i)=>({documentKey,sourceVerified:true,eventAbsent:true,expiredUnsent:true,journalGroupMatchedToOperator:true,sourceNameAckRequired:i===0}))};
 assert.deepEqual(verifyGroupInspection(proof,group,now),{count:3,checkedAt:now,nameCaveatCount:1});
 for(const patch of [{prepareEnabled:true},{sendEnabled:true},{readyForOwnerSignature:true},{checkedAt:now-120001},{checkedAt:now+10001},{journalGroupMatchedToOperator:false},{allExpiredUnsent:false},{rows:proof.rows.slice(0,2)},{rows:[...proof.rows.slice(0,2),proof.rows[0]]},{rows:proof.rows.map(r=>({...r,eventAbsent:false}))}])assert.equal(verifyGroupInspection({...proof,...patch},group,now),null);
 let calls=0;await assert.rejects(()=>inspectReturnGroup({...group,projectionKnown:false},()=>{calls++}));assert.equal(calls,0);
 assert.deepEqual(await inspectReturnGroup(group,async(endpoint,body)=>{calls++;assert.equal(endpoint,request.endpoint);assert.deepEqual(body,request.body);return {data:proof}},()=>now),{count:3,checkedAt:now,nameCaveatCount:1});assert.equal(calls,1);
 await assert.rejects(()=>inspectReturnGroup(group,async()=>({error:'422'})),/Группа не подтверждена/);
 const ui=fs.readFileSync('src/pages/EdoReturnGroupInspection.tsx','utf8');assert.match(ui,/onClick=\{\(\)=>void inspect\(eligible\)\}/);assert.doesNotMatch(ui,/action:'(?:prepare_group|renew_group|dispatch)'|localStorage|signChallenge/);
});
