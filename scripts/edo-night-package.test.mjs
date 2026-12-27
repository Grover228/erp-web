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

test('exact 11 return preparation verifies all seller sources before any technical or title writes, group 3 then 8, never signs',async()=>{
 const {exactPrepPacket,checkAllSellerSources,prepareAllGroups,validatePrepStatus,validateRenewedGroup,validatePreparedGroup,moscowDay}=await import('../src/pages/edoReturnGroupPrep.mjs');
 const now=Date.parse('2026-07-02T09:00:00Z'),day=moscowDay(now),old='2026-07-01',expiry='2026-07-02T20:59:59Z';
 const packet=[3,8].map((count,i)=>{const members=Array.from({length:count},(_,j)=>({documentKey:key(100+i*10+j),number:'fake-'+j,receiptDate:'2026-01-01',name:'Fixture',amountMinor:100}));return {kind:i?'return_documentary':'return_unmarked',count,keys:members.map(x=>x.documentKey),members,batchId:i?'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa':'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',projectionKnown:true,preparationAvailable:true}});
 assert.equal(exactPrepPacket(packet).length,2);assert.equal(exactPrepPacket([{...packet[0],preparationAvailable:false},packet[1]]),null);
 const events=[],states=new Map(packet.map(g=>[g.kind,{provisioned:0,enabled:0,prepared:false}]));let fault='';
 const profile=(g)=>{const st=states.get(g.kind);return {version:'current-return-group-v1',readOnly:true,kind:g.kind,batchId:g.batchId,size:g.count,prepareEnabled:true,sendEnabled:false,profileProvisionEnabled:true,profileEnableEnabled:true,readyForOwnerSignature:false,profilesProvisioned:st.provisioned,profilesEnabled:st.enabled,rows:g.keys.map(documentKey=>({documentKey,state:'pinned_for_manual_review',eventKnown:false,providerStatus:null,buyerHash:'d'.repeat(64),buyerIssueDate:st.prepared?day:old,buyerExpiresAt:st.prepared?Date.parse(expiry):now-1}))}};
 const fakeSource=(g,m)=>({documentKey:m.documentKey,number:m.number,receiptDate:m.receiptDate,batchId:g.batchId,localOnly:true,serverSellerSignatureVerified:false,prepareEnabled:false,sendEnabled:false,sourceFormat:'cades-bes',expectedXmlHash:'a'.repeat(64),expectedSignatureHash:'b'.repeat(64),expectedRepresentativeInnHash:'c'.repeat(64),expectedBuyerInnHash:'d'.repeat(64),operatorPdfHash:'e'.repeat(64),expectedCertificateThumbprint:'b'.repeat(40),authorityMode:'operator_mchd_valid_at_signing',sourceDateMismatchAcknowledgmentRequired:false,sourceBuyerNameMismatchAcknowledgmentRequired:false,operatorAttestedValidAtSignature:true,independentRegistryVerified:false,sellerFilename:'ON_NSCHFDOPPR_fixture.xml',contentBase64:'YQ==',signatureBase64:'Yg==',...(g.count===8?{caveatVersion:'garment-documentary-receipt-no-kiz-v1',markingMovementConfirmed:false}:{})});
 async function invoke(endpoint,b){const g=packet.find(g=>endpoint.endsWith(g.count===3?'unmarked-return-batch':'garment-documentary-batch')),st=states.get(g.kind);assert.ok(g);events.push([g.count,b.action]);if(b.action==='source'){assert.deepEqual(Object.keys(b).sort(),['action','documentKey']);return {data:fakeSource(g,g.members.find(m=>m.documentKey===b.documentKey))}}
 assert.equal(b.batchId,g.batchId);assert.deepEqual([...b.documentKeys].sort(),[...g.keys].sort());
 if(b.action==='group_status')return {data:profile(g)};
 assert.equal(b.confirmed,true);
 if(b.action==='provision_group'){st.provisioned=g.count;return {data:{status:'disabled_profiles',count:g.count,prepareEnabled:false,sendEnabled:false}};}
 if(b.action==='enable_group'){st.enabled=g.count;return {data:{status:'enabled_profiles',count:g.count,sendEnabled:false}};}
 if(b.action==='renew_group')return {data:{status:'review',count:g.count,sendEnabled:false,challenges:g.keys.map((documentKey,i)=>({documentKey,nonce:'12345678-1234-4234-8234-'+String(i).padStart(12,'0'),expiresAt:fault==='expiry'&&g.count===8?now-1:now+300000}))}};
 if(b.action==='prepare_group'){assert.equal(Object.keys(b.reviewByKey).length,g.count);for(const r of Object.values(b.reviewByKey)){assert.equal(r.documentaryCaveatAcknowledged,g.count===8);assert.equal(r.operatorAutomaticGisForwardingPossible,g.count===8);assert.equal(r.noMarkingMovementClaim,true);}st.prepared=true;return {data:{status:'pinned_for_manual_review',count:g.count,sendEnabled:false,legalReady:false,titles:g.members.map(m=>({documentKey:m.documentKey,buyerHash:'d'.repeat(64),issueDate:day,acceptanceDate:m.receiptDate,expiresAt:expiry}))}};}
 throw Error('No action '+b.action);}
 let ownerChecks=0;const verify=async(s)=>({localOwnerReview:true,cryptographicBytesMatch:true,chainValidatedLocally:true,personalInnMatch:true,serverTrustConfirmed:false,xmlHash:s.expectedXmlHash,signatureHash:s.expectedSignatureHash,certThumbprint:s.expectedCertificateThumbprint});
 const checked=await checkAllSellerSources(packet,invoke,verify,async()=>{ownerChecks++},()=>{},()=>now);assert.equal(checked.reviews.length,11);assert.equal(ownerChecks,1);assert.ok(events.every(x=>['group_status','source'].includes(x[1])));
 const consent={actualGoods:true,authority:true,noPaymentOrDebt:true,documentaryCaveat:true,nameCaveat:false};
 await assert.rejects(()=>prepareAllGroups(packet,checked,{...consent,actualGoods:false},invoke,()=>{},()=>now));
 const result=await prepareAllGroups(packet,checked,consent,invoke,()=>{},()=>now);assert.deepEqual(result.map(x=>x.count),[3,8]);
 assert.deepEqual(events.filter(x=>!['group_status','source'].includes(x[1])),[[3,'provision_group'],[3,'enable_group'],[8,'provision_group'],[8,'enable_group'],[3,'renew_group'],[3,'prepare_group'],[8,'renew_group'],[8,'prepare_group']]);
 assert.equal(validatePrepStatus({...profile(packet[0]),sendEnabled:true},packet[0],now),null);
 // Reopening completed packet never recreates or renews current prepared titles.
 const done=await checkAllSellerSources(packet,invoke,verify,async()=>{throw Error('already prepared')},()=>{},()=>now);assert.equal(done.reviews.length,0);const oldLength=events.length;await prepareAllGroups(packet,done,consent,invoke,()=>{},()=>now);assert.ok(events.slice(oldLength).every(x=>x[1]==='group_status'));
 // Expired challenge in second group stops before its prepare; no retry.
 for(const st of states.values()){st.prepared=false;st.provisioned=0;st.enabled=0;}const rechecked=await checkAllSellerSources(packet,invoke,verify,async()=>{},()=>{},()=>now);fault='expiry';const offset=events.length;
 await assert.rejects(()=>prepareAllGroups(packet,rechecked,consent,invoke,()=>{},()=>now),/Обновление группы не подтверждено/);assert.deepEqual(events.slice(offset).filter(x=>x[1]==='prepare_group'),[[3,'prepare_group']]);
 assert.equal(states.get('return_unmarked').prepared,true);assert.equal(states.get('return_documentary').prepared,false);
});

test('exact pinned return signature packet requires both groups, one user consent, ordered confirmed dispatch and stops on uncertain',async()=>{
 const {exactSignaturePacket,verifyGroupReadiness,verifyPacketStatus,verifyPacketOpened,checkSignaturePacket,sendExactSignaturePacket}=await import('../src/pages/edoReturnGroupSign.mjs');
 const now=Date.parse('2026-07-02T09:00:00Z'),expiry=Date.parse('2026-07-02T20:59:59Z'),day='2026-07-02';
 const ownerHash='f'.repeat(64),xmlByKey=new Map();
 const packet=[];
 for(const [i,count] of [3,8].entries()){
  const members=Array.from({length:count},(_,j)=>({documentKey:key(200+i*10+j),number:'fake-'+j,receiptDate:'2026-01-01',name:'Fixture',amountMinor:100}));
  const authorizedTitles=[];for(const m of members){const bytes=new TextEncoder().encode('<fixture>'+m.documentKey+'</fixture>');xmlByKey.set(m.documentKey,Buffer.from(bytes).toString('base64'));authorizedTitles.push({documentKey:m.documentKey,buyerHash:await hashBytes(bytes)});}
  packet.push({kind:i?'return_documentary':'return_unmarked',count,keys:members.map(x=>x.documentKey),members,authorizedTitles,batchId:i?'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa':'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',projectionKnown:true,preparationAvailable:false,signatureAvailable:true});
 }
 assert.ok(exactSignaturePacket(packet));assert.equal(exactSignaturePacket([{...packet[0],signatureAvailable:false},packet[1]]),null);
 const scope=g=>({version:'current-return-group-v1',readOnly:true,kind:g.kind,batchId:g.batchId,size:g.count,prepareEnabled:false,sendEnabled:true,profileProvisionEnabled:false,profileEnableEnabled:false});
 const proof=(g,k,at=now)=>({version:'current-title-v1',documentKey:k,sourceHash:key(1000+packet.indexOf(g)*10+g.keys.indexOf(k)),sellerSignatureHash:'e'.repeat(64),buyerHash:g.authorizedTitles.find(x=>x.documentKey===k).buyerHash,buyerIssueDate:day,buyerExpiresAt:expiry,checkedAt:at,structuredOwnerFioVerified:true,sourceReferencePinned:true,xsdVerified:true,sourceBuyerNameMismatchRequired:false,sourceBuyerNameMismatchAcknowledged:false,documentaryCaveatAcknowledged:g.count===8,noMarkingMovementClaim:true,eventAbsent:true,remoteStatus:3,remoteTitleUnsigned:true,unsignedBuyerTitleCount:0,eventsStable:true,readyForOwnerSignature:true,sendEnabled:true,expectedBuyerInnHash:ownerHash});
 const readiness=(g)=>({...scope(g),proofs:g.keys.map(k=>proof(g,k)),authorizedTitles:g.authorizedTitles,readyForOwnerSignature:true,expectedBuyerInnHash:ownerHash});
 assert.ok(verifyGroupReadiness(readiness(packet[0]),packet[0],now));
 for(const patch of [{sendEnabled:false},{prepareEnabled:true},{authorizedTitles:packet[0].authorizedTitles.slice(1)},{proofs:packet[0].keys.map(k=>proof(packet[0],k,now-120001))}])assert.equal(verifyGroupReadiness({...readiness(packet[0]),...patch},packet[0],now),null);
 const states=new Map(),events=[];let fail=false,signs=0;
 async function invoke(endpoint,b){
  const g=packet.find(g=>endpoint.endsWith(g.count===3?'unmarked-return-batch':'garment-documentary-batch'));assert.ok(g);assert.deepEqual(b.documentKeys,[...g.keys].sort());assert.equal(b.batchId,g.batchId);events.push([g.count,b.action,b.ordinal]);
  const st=states.get(g.kind);const data=(x)=>({data:x});
  if(b.action==='readiness_group')return data(readiness(g));
  if(b.action==='packet_status')return data({...scope(g),packetKnown:!!st,packet:st?{packetId:st.packetId,state:st.nextOrdinal===g.count+1?'completed':'running',count:g.count,nextOrdinal:st.nextOrdinal,expiresAt:expiry,members:st.members.map(m=>({...m,state:m.ordinal<st.nextOrdinal?'confirmed':'pending',eventKnown:m.ordinal<st.nextOrdinal,providerStatus:m.ordinal<st.nextOrdinal?4:null}))}:null,repeatAllowed:false});
  if(b.action==='open_packet'){assert.equal(b.confirmed,true);assert.deepEqual(b.authorizedTitles,g.authorizedTitles);assert.ok(!st);if(g.count===8)assert.equal(states.get('return_unmarked').nextOrdinal,4);const s={packetId:g.batchId,nextOrdinal:1,members:g.authorizedTitles.map((x,i)=>({...x,ordinal:i+1}))};states.set(g.kind,s);return data({packetId:s.packetId,count:g.count,groupSize:g.count,status:'open',members:s.members});}
  assert.ok(st);const m=st.members.find(x=>x.ordinal===b.ordinal);assert.equal(b.documentKey,m.documentKey);assert.equal(b.buyerHash,m.buyerHash);assert.equal(b.sellerHash,proof(g,m.documentKey).sourceHash);assert.equal(b.packetId,st.packetId);assert.equal(b.confirmed,true);assert.equal(st.nextOrdinal,b.ordinal);
  if(b.action==='buyer_payload')return data({status:'pinned_for_manual_review',packetId:st.packetId,ordinal:m.ordinal,documentKey:m.documentKey,xmlBase64:xmlByKey.get(m.documentKey),buyerHash:m.buyerHash,sellerHash:b.sellerHash,confirmMode:'operator_mchd_valid_at_signing',expiresAt:expiry,expectedBuyerInnHash:ownerHash,titleProof:proof(g,m.documentKey),sendEnabled:true,serverSellerSignatureVerified:false});
  if(b.action==='dispatch'){assert.equal(b.buyerLocalVerificationAttested,true);assert.equal(b.confirmMode,'operator_mchd_valid_at_signing');assert.equal(b.signature,'synthetic');if(fail&&g.count===3&&m.ordinal===2)return data({status:'uncertain',providerConfirmed:false,packetStopped:true,repeatAllowed:false});st.nextOrdinal++;return data({status:'provider_confirmed',providerConfirmed:true,packetStopped:false,repeatAllowed:false});}
  throw Error('Forbidden action '+b.action);
 }
 const cert=async()=>[{thumbprint:'fixture'}],checked=await checkSignaturePacket(packet,invoke,cert,()=>{},()=>now);
 assert.ok(events.every(e=>['packet_status','readiness_group'].includes(e[1])));
 const cryptoOps={signBytes:async()=>{signs++;return 'synthetic';},verifyBuyerSignature:async()=>true};
 await assert.rejects(()=>sendExactSignaturePacket(packet,checked,false,invoke,cryptoOps,()=>{},()=>now));assert.equal(signs,0);
 const progress=[];assert.deepEqual(await sendExactSignaturePacket(packet,checked,true,invoke,cryptoOps,x=>progress.push(x),()=>now),{completed:true,count:11});assert.equal(signs,11);
 assert.deepEqual(events.filter(x=>x[1]==='dispatch').map(x=>[x[0],x[2]]),[[3,1],[3,2],[3,3],...Array.from({length:8},(_,i)=>[8,i+1])]);assert.equal(progress.filter(x=>x.phase==='confirmed').length,11);
 // Existing packet cannot restart after reload or by another click.
 await assert.rejects(()=>checkSignaturePacket(packet,invoke,cert,()=>{},()=>now),/уже существует/);
 states.clear();events.length=0;signs=0;fail=true;const again=await checkSignaturePacket(packet,invoke,cert,()=>{},()=>now);
 await assert.rejects(()=>sendExactSignaturePacket(packet,again,true,invoke,cryptoOps,()=>{},()=>now),/не подтвердил/);
 assert.equal(signs,2);assert.deepEqual(events.filter(x=>x[1]==='dispatch').map(x=>x[2]),[1,2]);assert.ok(!events.some(x=>x[0]===8&&x[1]==='open_packet'));
 assert.match(fs.readFileSync('src/pages/EdoReturnGroupSigning.tsx','utf8'),/window.confirm/);
});

test('incident read-only strict packet and fresh source scope; no calls on invalid capability, no retry',async()=>{
 const {incidentRequest,verifyIncidentPacket,verifyIncidentProof,inspectReturnIncident}=await import('../src/pages/edoReturnIncident.mjs');
 const keys=Array.from({length:8},(_,i)=>(i+1).toString(16).padStart(64,'0'));
 const g={kind:'return_documentary',count:8,keys,batchId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',projectionKnown:true,preparationAvailable:false,signatureAvailable:false,incidentKey:keys[0]};
 const now=Date.now(),r={version:'current-return-group-v1',readOnly:true,kind:g.kind,batchId:g.batchId,size:8,prepareEnabled:false,profileProvisionEnabled:false,profileEnableEnabled:false,sendEnabled:false,repeatAllowed:false,packetKnown:true,packet:{packetId:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',state:'stopped',count:8,nextOrdinal:1,members:keys.map((documentKey,i)=>({ordinal:i+1,documentKey,buyerHash:(i+20).toString(16).padStart(64,'0'),state:i?'pending':'uncertain',eventKnown:false,providerStatus:null}))}};
 const proof={version:'return-incident-v1',readOnly:true,documentKey:keys[0],providerStatus:3,titleSigned:false,sourceMatched:true,receiptUnchanged:true,noBuyerOrUnknownEvents:true,storedBuyerHashMatched:true,eventKnown:false,localPreNetworkReject:true,attemptedCount:1,pendingCount:7,attemptDurationMs:47,repeatAllowed:false,recoveryEnabled:false,checkedAt:now};
 assert.equal(verifyIncidentPacket(r,g),true);assert.ok(verifyIncidentProof(proof,g,now));
 for(const patch of [{sendEnabled:true},{repeatAllowed:true},{packet:{...r.packet,nextOrdinal:2}}])assert.equal(verifyIncidentPacket({...r,...patch},g),false);
 for(const patch of [{titleSigned:true},{providerStatus:4},{recoveryEnabled:true},{checkedAt:now-120001},{documentKey:keys[1]},{pendingCount:6}])assert.equal(verifyIncidentProof({...proof,...patch},g,now),null);
 const calls=[];const invoke=async(e,b)=>{calls.push(b);return {data:b.action==='packet_status'?r:proof}};
 await assert.rejects(()=>inspectReturnIncident({...g,incidentKey:null},invoke));assert.equal(calls.length,0);
 const actual=await inspectReturnIncident(g,invoke,()=>now);assert.deepEqual(actual,{checkedAt:now,providerStatus:3,attemptedCount:1,pendingCount:7});assert.deepEqual(calls,[incidentRequest(g).body,{...incidentRequest(g).body,action:'inspect_incident',documentKey:keys[0]}]);
 let attempts=0;await assert.rejects(()=>inspectReturnIncident(g,async()=>{attempts++;return {data:{...r,sendEnabled:true}}}));assert.equal(attempts,1);
});

test('exact child recovery only after explicit consent; preserves stopped parent, no signing or repeat',async()=>{
 const {recoveryRequest,verifyRecoveryParent,verifyRecoveryChild,recoverReturnIncident}=await import('../src/pages/edoReturnRecovery.mjs');
 const keys=Array.from({length:8},(_,i)=>(i+101).toString(16).padStart(64,'0'));
 const g={kind:'return_documentary',count:8,keys,batchId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',projectionKnown:true,preparationAvailable:false,signatureAvailable:false,incidentKey:keys[0],recoveryAvailable:true,authorizedRecoveryTitles:keys.map((k,i)=>({documentKey:k,buyerHash:(i+200).toString(16).padStart(64,'0')}))};
 const now=Date.now(),parent='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',child='cccccccc-cccc-cccc-cccc-cccccccccccc';
 const r={version:'current-return-group-v1',readOnly:true,kind:g.kind,batchId:g.batchId,size:8,prepareEnabled:false,profileProvisionEnabled:false,profileEnableEnabled:false,sendEnabled:false,recoveryEnabled:true,repeatAllowed:false,packetKnown:true,packet:{packetId:parent,parentPacketId:null,recoveryChild:false,state:'stopped',count:8,nextOrdinal:1,members:g.authorizedRecoveryTitles.map((p,i)=>({...p,ordinal:i+1,state:i?'pending':'uncertain',eventKnown:false,providerStatus:null}))}};
 const after={...r,packet:{...r.packet,packetId:child,parentPacketId:parent,recoveryChild:true,state:'open',expiresAt:now+600000,members:r.packet.members.map(p=>({...p,state:'pending'}))}};
 const result={status:'local_recovery_child_opened',count:8,packetId:child,sourceProofConfirmed:true,providerAction:false,signed:false,repeatAllowed:false};
 assert.ok(recoveryRequest(g));assert.equal(verifyRecoveryParent(r,g),true);assert.ok(verifyRecoveryChild(after,g,child,parent,now));
 assert.equal(recoveryRequest({...g,recoveryAvailable:false}),null);assert.equal(verifyRecoveryParent({...r,sendEnabled:true},g),false);assert.equal(verifyRecoveryParent(after,g),false);
 for(const patch of [{packet:{...after.packet,parentPacketId:null}},{packet:{...after.packet,recoveryChild:false}},{packet:{...after.packet,expiresAt:now}},{packet:{...after.packet,nextOrdinal:2}},{sendEnabled:true}])assert.equal(verifyRecoveryChild({...after,...patch},g,child,parent,now),null);
 let calls=[],opened=false;const invoke=async(e,b)=>{calls.push(b);if(b.action==='packet_status')return {data:opened?after:r};assert.equal(b.action,'recover_incident');assert.equal(b.confirmed,true);assert.deepEqual(b.authorizedTitles,g.authorizedRecoveryTitles);opened=true;return {data:result}};
 await assert.rejects(()=>recoverReturnIncident(g,false,invoke));assert.equal(calls.length,0);
 assert.deepEqual(await recoverReturnIncident(g,true,invoke,()=>{},()=>now),{packetId:child,count:8,expiresAt:now+600000});assert.deepEqual(calls.map(b=>b.action),['packet_status','recover_incident','packet_status']);
 await assert.rejects(()=>recoverReturnIncident(g,true,invoke));assert.deepEqual(calls.map(b=>b.action),['packet_status','recover_incident','packet_status','packet_status']);
});

test('recovery-child signature exact8, pinned ancestry/current expiry, no open/recovery, no repeat on partial',async()=>{
 const {exactRecoverySignatureGroup,verifyRecoverySignPacket,checkRecoverySignature,sendRecoverySignature}=await import('../src/pages/edoReturnRecoverySign.mjs');
 const now=Date.parse('2026-07-02T09:00:00Z'),expiry=Date.parse('2026-07-02T20:59:59Z'),ownerHash='f'.repeat(64),parent='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',child='cccccccc-cccc-cccc-cccc-cccccccccccc';
 const {hashBytes}=await import('../src/integrations/edoRepresentativeCryptoReview.mjs');
 const keys=Array.from({length:8},(_,i)=>(i+1).toString(16).padStart(64,'0')),xml=new Map(),pins=[];for(const k of keys){const b=new TextEncoder().encode('<fixture>'+k+'</fixture>');xml.set(k,Buffer.from(b).toString('base64'));pins.push({documentKey:k,buyerHash:await hashBytes(b)});}
 const g={kind:'return_documentary',count:8,keys,batchId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',projectionKnown:true,preparationAvailable:false,signatureAvailable:false,recoveryAvailable:false,recoverySignatureAvailable:true,recoveryChild:{parentPacketId:parent,packetId:child},authorizedRecoveryTitles:pins,authorizedTitles:pins,members:keys.map(k=>({documentKey:k,number:'fixture',receiptDate:'2026-01-01',name:'Example',amountMinor:100}))};
 const scope={version:'current-return-group-v1',readOnly:true,kind:g.kind,batchId:g.batchId,size:8,prepareEnabled:false,profileProvisionEnabled:false,profileEnableEnabled:false,recoveryEnabled:false,sendEnabled:true};
 let next=1,stopped=false,fail=false,signs=0;const calls=[];
 const packet=()=>({...scope,packetKnown:true,repeatAllowed:false,packet:{packetId:child,parentPacketId:parent,recoveryChild:true,state:stopped?'stopped':next===1?'open':next===9?'completed':'running',count:8,nextOrdinal:next,expiresAt:now+600000,members:pins.map((p,i)=>({...p,ordinal:i+1,state:i+1<next?'confirmed':'pending',eventKnown:i+1<next,providerStatus:i+1<next?4:null}))}});
 const proof=k=>({version:'current-title-v1',documentKey:k,sourceHash:(keys.indexOf(k)+100).toString(16).padStart(64,'0'),sellerSignatureHash:'e'.repeat(64),buyerHash:pins.find(p=>p.documentKey===k).buyerHash,buyerIssueDate:'2026-07-02',buyerExpiresAt:expiry,checkedAt:now,structuredOwnerFioVerified:true,sourceReferencePinned:true,xsdVerified:true,sourceBuyerNameMismatchRequired:false,sourceBuyerNameMismatchAcknowledged:false,documentaryCaveatAcknowledged:true,noMarkingMovementClaim:true,eventAbsent:true,remoteStatus:3,remoteTitleUnsigned:true,unsignedBuyerTitleCount:0,eventsStable:true,readyForOwnerSignature:true,sendEnabled:true,expectedBuyerInnHash:ownerHash});
 assert.ok(exactRecoverySignatureGroup(g));assert.equal(exactRecoverySignatureGroup({...g,recoverySignatureAvailable:false}),null);assert.equal(exactRecoverySignatureGroup({...g,authorizedTitles:pins.slice(1)}),null);assert.ok(verifyRecoverySignPacket(packet(),g,'initial',now));assert.equal(verifyRecoverySignPacket({...packet(),packet:{...packet().packet,parentPacketId:child}},g,'initial',now),null);assert.equal(verifyRecoverySignPacket(packet(),g,'initial',now+600001),null);
 async function invoke(e,b){assert.ok(e.endsWith('garment-documentary-batch'));assert.deepEqual(b.documentKeys,keys);calls.push(b.action);let data;if(b.action==='packet_status')data=packet();else if(b.action==='readiness_group')data={...scope,proofs:keys.map(proof),authorizedTitles:pins,readyForOwnerSignature:true,expectedBuyerInnHash:ownerHash};else {assert.ok(['buyer_payload','dispatch'].includes(b.action));assert.equal(b.packetId,child);assert.equal(b.ordinal,next);const p=pins[next-1],pr=proof(p.documentKey);assert.equal(b.documentKey,p.documentKey);assert.equal(b.buyerHash,p.buyerHash);assert.equal(b.sellerHash,pr.sourceHash);if(b.action==='buyer_payload')data={status:'pinned_for_manual_review',packetId:child,ordinal:next,documentKey:p.documentKey,xmlBase64:xml.get(p.documentKey),buyerHash:p.buyerHash,sellerHash:pr.sourceHash,confirmMode:'operator_mchd_valid_at_signing',expiresAt:expiry,expectedBuyerInnHash:ownerHash,titleProof:pr,sendEnabled:true,serverSellerSignatureVerified:false};else{assert.equal(b.signature,'fixture');assert.equal(b.buyerLocalVerificationAttested,true);if(fail&&next===2){stopped=true;data={status:'uncertain',providerConfirmed:false,packetStopped:true,repeatAllowed:false};}else{next++;data={status:'provider_confirmed',providerConfirmed:true,packetStopped:false,repeatAllowed:false};}}}return {data};}
 const verify=async()=>[{thumbprint:'fixture'}],cryptoOps={signBytes:async()=>{signs++;return 'fixture'},verifyBuyerSignature:async()=>true};
 const checked=await checkRecoverySignature(g,invoke,verify,()=>{},()=>now);assert.deepEqual(calls,['packet_status','readiness_group']);await assert.rejects(()=>sendRecoverySignature(g,checked,false,invoke,cryptoOps,()=>{},()=>now));assert.equal(signs,0);
 assert.deepEqual(await sendRecoverySignature(g,checked,true,invoke,cryptoOps,()=>{},()=>now),{completed:true,count:8});assert.equal(signs,8);assert.equal(calls.filter(x=>x==='dispatch').length,8);await assert.rejects(()=>checkRecoverySignature(g,invoke,verify,()=>{},()=>now));
 next=1;signs=0;calls.length=0;fail=true;const again=await checkRecoverySignature(g,invoke,verify,()=>{},()=>now);await assert.rejects(()=>sendRecoverySignature(g,again,true,invoke,cryptoOps,()=>{},()=>now));assert.equal(signs,2);assert.equal(calls.filter(x=>x==='dispatch').length,2);await assert.rejects(()=>checkRecoverySignature(g,invoke,verify,()=>{},()=>now));
});

test('dashboard PDF handoff uses only exact pending protected acts; separates matched, owner-only and hold; no legal controls',()=>{
 const r=rows.filter(x=>x.sourceKind==='act').slice(0,5).map((x,i)=>({...x,sourceSelector:i<3?'cp_'+i:'external_'+i,group:i===0?'matched':'hold',actOwnerReview:i===3?{ownerBalanceAccepted:true,independentBalanceVerified:false}:undefined}));
 const arc=r.map((x,i)=>({...docs.find(d=>d.documentKey===x.documentKey),status:i===4?4:3,needsOurSignature:i!==4}));
 const f={...feed,rows:r};
 const m=incomingReviewMatrix(arc,f);
 assert.equal(m.acts,4);
 assert.deepEqual(m.actHandoffs.map(x=>x.status),['matched','owner_accepted','hold','hold']);
 assert.equal(m.actHandoffs[0].cabinet,'Профиль → Документы от оператора → Закрывающие документы');
 assert.equal(m.actHandoffs[1].cabinet,'ЭДО Лайт → Входящие');
 assert.equal(m.actHandoffs.some(x=>x.key===r[4].documentKey),false);
 assert.equal(incomingReviewMatrix(arc.map((x,i)=>i===1?{...x,titleSigned:true}:x),f).actHandoffs.length,3);
 assert.equal(incomingReviewMatrix(arc.map((x,i)=>i===0?{...x,date:'2026-02-02'}:x),f).actHandoffs.length,3);
 assert.equal(incomingReviewMatrix(arc,{...f,sendEnabled:true}),null);
 const ui=fs.readFileSync('src/pages/DashboardChzSignatureQueue.tsx','utf8');
 const panel=ui.slice(ui.indexOf('{matrix.acts>0'),ui.indexOf('{matrix.services>0'));
 assert.match(panel,/markirovka\.crpt\.ru\/login-kep/);assert.match(panel,/priority\.incoming\.reload/);
 assert.doesNotMatch(panel,/signChallenge|submit|dispatch|invoke|Подписать\s*\{/);
});
