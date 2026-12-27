import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {TITLE_WORKFLOW_VERSION,signatureScope,hasSignatureOnlyProfile,hasSignatureOnlyStatus,proofFresh,hasPreparationOnlyProfile,hasPreparationOnlyStatus,hasWorkflowCapability,hasCurrentTitleWorkflow,expiredPinnedStatus,canRenewIndividual,canPrepareIndividual,validateTitleProof,verifiedReadinessReply,sameTitleIdentity,verifiedReadyTitleCandidates,sharedTitleReplies,moscowDay} from '../src/pages/edoCurrentTitle.mjs';
import {signatureOnlyKeys,CURRENT_HISTORICAL_1_SIGNATURE_AVAILABLE,preparationOnlyKeys,CURRENT_HISTORICAL_1_PREPARATION_AVAILABLE,readyTitleCandidates,CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE,CURRENT_INCOMING_TITLE_RENEWAL_AVAILABLE,CURRENT_INCOMING_TITLE_SIGNATURE_AVAILABLE} from '../src/pages/edoSigningProfiles.mjs';
const now=Date.parse('2026-12-27T08:00:00Z'),hex=x=>String(x).repeat(64),key=hex('a'),sourceHash=hex('b'),sellerSignatureHash=hex('c'),buyerHash=hex('d'),expectedBuyerInnHash=hex('e');
const proof=(k=key)=>({version:TITLE_WORKFLOW_VERSION,documentKey:k,sourceHash,sellerSignatureHash,buyerHash,buyerIssueDate:'2026-12-27',buyerExpiresAt:now+60000,checkedAt:now-1000,structuredOwnerFioVerified:true,xsdVerified:true,sourceBuyerNameMismatchRequired:false,sourceBuyerNameMismatchAcknowledged:false,sourceReferencePinned:true,eventAbsent:true,remoteStatus:3,remoteTitleUnsigned:true,unsignedBuyerTitleCount:0,eventsStable:true,readyForOwnerSignature:true,sendEnabled:true,expectedBuyerInnHash});
const reply=(k=key,p=proof(k))=>({titleWorkflowVersion:TITLE_WORKFLOW_VERSION,workflowDocumentKey:k,readinessReadOnly:true,status:'pinned_for_manual_review',prepareEnabled:true,sendEnabled:true,buyerHash:p.buyerHash,sourceHash:p.sourceHash,expectedBuyerInnHash:p.expectedBuyerInnHash,buyerIssueDate:p.buyerIssueDate,buyerExpiresAt:p.buyerExpiresAt,eventKnown:false,providerStatus:null,localReviewAttested:true,titleProof:p});
test('proof requires exact current-day normalized owner/title/source and live-event checks',()=>{
 assert.ok(verifiedReadinessReply(reply(),key,{},now));
 for(const patch of [{version:'old'},{documentKey:hex('f')},{checkedAt:now-120001},{checkedAt:now+5001},{buyerIssueDate:'2026-12-26'},{buyerExpiresAt:now},{xsdVerified:false},{structuredOwnerFioVerified:false},{sourceBuyerNameMismatchRequired:true},{sourceReferencePinned:false},{eventAbsent:false},{remoteStatus:4},{remoteTitleUnsigned:false},{unsignedBuyerTitleCount:1},{eventsStable:false},{readyForOwnerSignature:false},{sendEnabled:false},{buyerHash:null},{expectedBuyerInnHash:'bad'}])assert.equal(validateTitleProof({...proof(),...patch},key,{},now),null,JSON.stringify(patch));
 const badName={...proof(),sourceBuyerNameMismatchRequired:true,sourceBuyerNameMismatchAcknowledged:false};assert.equal(validateTitleProof(badName,key,{},now),null);assert.ok(validateTitleProof({...badName,sourceBuyerNameMismatchAcknowledged:true},key,{},now));
 assert.equal(verifiedReadinessReply(reply(),key,{sourceHash:hex('f')},now),null);
 assert.equal(verifiedReadinessReply(reply(),key,{sellerSignatureHash:hex('f')},now),null);
 assert.equal(verifiedReadinessReply(reply(),key,{buyerHash:hex('f')},now),null);
 for(const patch of [{eventKnown:true},{providerStatus:3},{status:'uncertain'},{localReviewAttested:false},{readinessReadOnly:false},{sendEnabled:false},{buyerIssueDate:'2026-12-26'},{workflowDocumentKey:hex('f')}])assert.equal(verifiedReadinessReply({...reply(),...patch},key,{},now),null);
});
test('Moscow midnight rollover and checked-at boundaries fail closed; refreshed proof must identify same exact title',()=>{
 const midnight=Date.parse('2026-12-27T21:00:00Z');assert.equal(moscowDay(midnight),'2026-12-28');
 assert.equal(validateTitleProof({...proof(),checkedAt:midnight-1,buyerExpiresAt:midnight+10000},key,{},midnight),null);
 const first=validateTitleProof(proof(),key,{},now),second=validateTitleProof({...proof(),checkedAt:now},key,{},now);
 assert.equal(sameTitleIdentity(first,second),true);assert.equal(sameTitleIdentity(first,{...second,buyerHash:hex('f')}),false);
 assert.equal(validateTitleProof(proof(),key,{},Number.MAX_SAFE_INTEGER),null);
});
test('renewal requires exact server scope, no provider status/event, both expired issue date and TTL',()=>{
 const old={...reply(),buyerIssueDate:'2026-12-26',buyerExpiresAt:now-1,renewalAvailable:true,renewalScope:'individual',renewalDocumentKey:key};
 assert.equal(expiredPinnedStatus(old,now),true);assert.equal(canRenewIndividual(old,key,now),true);assert.equal(canPrepareIndividual(old,key),false);
 for(const patch of [{status:'uncertain'},{eventKnown:true},{providerStatus:3},{renewalAvailable:false},{prepareEnabled:false},{renewalScope:'group'},{renewalDocumentKey:hex('f')},{buyerIssueDate:'2026-12-27'},{buyerExpiresAt:now+1},{readinessReadOnly:false}])assert.equal(canRenewIndividual({...old,...patch},key,now),false);
 assert.equal(hasWorkflowCapability({prepareEnabled:true,sendEnabled:true},key),false);
 assert.equal(hasCurrentTitleWorkflow(old,key),true);
 assert.equal(canPrepareIndividual({...old,status:'review'},key),false);assert.equal(canPrepareIndividual({...old,status:'review',buyerHash:null},key),true);assert.equal(canPrepareIndividual({...old,status:'not_started',eventKnown:undefined},key),false);
});
test('shared readiness excludes missing/duplicate/stale/cross-owner proofs; group remains indivisible; release stays OFF',()=>{
 const routes=[{documentKey:key,profile:'historical_1'}],r1={...reply(),workflowRoute:'historical_1'};assert.deepEqual(verifiedReadyTitleCandidates(routes,[r1],now),routes);assert.deepEqual(verifiedReadyTitleCandidates(routes,[{...r1,workflowRoute:'historical_2'}],now),[]);assert.deepEqual(sharedTitleReplies({titleReadiness:{version:TITLE_WORKFLOW_VERSION,readOnly:true,complete:true,replies:[r1]}}),[r1]);assert.deepEqual(sharedTitleReplies({titleReadiness:{version:TITLE_WORKFLOW_VERSION,readOnly:true,complete:false,replies:[r1]}}),[]);
 assert.deepEqual(verifiedReadyTitleCandidates(routes,[],now),[]);assert.deepEqual(verifiedReadyTitleCandidates(routes,[reply(),reply()],now),[]);
 assert.deepEqual(verifiedReadyTitleCandidates(routes,[{...reply(),status:'uncertain'}],now),[]);
 const group=[1,2,3].map(i=>({documentKey:i.toString(16).padStart(64,'0'),returnGoods:true,batchId:'fixture',profile:'ozon_unmarked_return_batch'}));
 const rs=group.map((c,i)=>({...reply(c.documentKey,{...proof(c.documentKey),sourceHash:(i+1).toString(16).repeat(64),buyerHash:(i+5).toString(16).repeat(64)}),workflowRoute:c.profile}));
 assert.deepEqual(verifiedReadyTitleCandidates(group,rs,now),group);
 assert.deepEqual(verifiedReadyTitleCandidates(group,rs.slice(0,2),now),[]);
 assert.deepEqual(verifiedReadyTitleCandidates(group,[rs[0],rs[1],{...rs[2],eventKnown:true}],now),[]);
 assert.deepEqual(verifiedReadyTitleCandidates(group,[rs[0],rs[1],{...reply(group[2].documentKey,{...rs[2].titleProof,expectedBuyerInnHash:hex('f')}),workflowRoute:group[2].profile}],now),[]);
 assert.equal(CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE,false);assert.equal(CURRENT_INCOMING_TITLE_RENEWAL_AVAILABLE,false);assert.equal(CURRENT_INCOMING_TITLE_SIGNATURE_AVAILABLE,false);assert.deepEqual(readyTitleCandidates(routes,[reply()],now),[]);
});
test('one individual workflow: explicit renewal re-reads status+source, prepare never signs, signing rechecks proof before and after owner action',()=>{
 const ui=readFileSync('src/pages/EdoExactSourceReview.tsx','utf8');
 const renew=ui.slice(ui.indexOf(' async function renewExpired(){'),ui.indexOf(' async function oneClick(){'));
 assert.match(renew,/await refreshStatus\(\)/);assert.match(renew,/await loadOriginal\(\)/);assert.match(renew,/window.confirm/);assert.match(renew,/invoke\('renew_expired',\{confirmed:true\}\)/);assert.doesNotMatch(renew,/invoke\('prepare'|dispatch|signAndDispatch|signDocumentBytes/);
 const prepare=ui.slice(ui.indexOf(' async function oneClick(){'),ui.indexOf(' async function checkBuyerTitle(){'));assert.match(prepare,/sourceBuyerNameMismatchAcknowledged:s.sourceBuyerNameMismatchAcknowledgmentRequired/);assert.match(prepare,/window.confirm/);assert.doesNotMatch(prepare,/buyer_payload|signAndDispatch|signDocumentBytes|dispatch/);
 const signing=ui.slice(ui.indexOf(' async function signAndDispatch'),ui.indexOf(' async function observeUncertain'));assert.equal((signing.match(/await currentProof\(/g)||[]).length,3);assert.ok(signing.indexOf('window.confirm')<signing.indexOf('signDocumentBytesWithCryptoPro'));assert.match(signing,/sameTitleIdentity\(beforeSignature,beforeDispatch\)/);
 assert.match(ui,/if\(renewalAvailable\|\|signatureAvailable\)void work/);assert.doesNotMatch(ui,/invoke\('reconcile'\)/);
});

test('preparation-only pilot requires exact historical_1 profile and server send OFF, batch/sign remain OFF',()=>{
 const p={route:'historical_1',documentKey:key,titleWorkflowVersion:TITLE_WORKFLOW_VERSION,workflowDocumentKey:key,readinessReadOnly:true,prepareEnabled:true,sendEnabled:false};
 assert.equal(CURRENT_HISTORICAL_1_PREPARATION_AVAILABLE,false);assert.equal(hasPreparationOnlyProfile(p,key),true);
 for(const patch of [{route:'historical_2'},{documentKey:hex('f')},{workflowDocumentKey:hex('f')},{prepareEnabled:false},{sendEnabled:true},{sendEnabled:undefined},{readinessReadOnly:false},{titleWorkflowVersion:'old'}])assert.equal(hasPreparationOnlyProfile({...p,...patch},key),false);
 assert.equal(hasPreparationOnlyStatus({...reply(),sendEnabled:false},key),true);assert.equal(hasPreparationOnlyStatus(reply(),key),false);
 assert.deepEqual(preparationOnlyKeys([],{rows:[]}),[]);
 assert.equal(CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE,false);assert.equal(CURRENT_INCOMING_TITLE_RENEWAL_AVAILABLE,false);assert.equal(CURRENT_INCOMING_TITLE_SIGNATURE_AVAILABLE,false);
 const ui=readFileSync('src/pages/EdoExactSourceReview.tsx','utf8');assert.match(ui,/preparationScopeAllowed&&hasPreparationOnlyProfile/);assert.match(ui,/preparationOnly&&!hasPreparationOnlyStatus\(workflow.current,documentKey\)/);
});

test('manual signature-only scope must bind exact protected authorized hash and preparation OFF',()=>{
 const cap={route:'historical_1',documentKey:key,titleWorkflowVersion:TITLE_WORKFLOW_VERSION,workflowDocumentKey:key,readinessReadOnly:true,prepareEnabled:false,sendEnabled:true,signatureScope:'individual',signatureDocumentKey:key,authorizedBuyerHash:buyerHash};
 assert.equal(CURRENT_HISTORICAL_1_SIGNATURE_AVAILABLE,false);assert.equal(hasSignatureOnlyProfile(cap,key),true);
 for(const patch of [{route:'historical_2'},{prepareEnabled:true},{sendEnabled:false},{signatureScope:'group'},{signatureDocumentKey:hex('f')},{authorizedBuyerHash:null},{workflowDocumentKey:hex('f')}])assert.equal(hasSignatureOnlyProfile({...cap,...patch},key),false);
 const status={...reply(),...cap};assert.equal(hasSignatureOnlyStatus(status,key),true);assert.equal(hasSignatureOnlyStatus({...status,buyerHash:hex('f')},key),false);assert.equal(hasSignatureOnlyStatus({...status,eventKnown:true},key),false);
 assert.equal(signatureOnlyKeys([],{}).length,0);assert.equal(proofFresh(validateTitleProof(proof(),key,{},now),now),true);assert.equal(proofFresh(validateTitleProof(proof(),key,{},now),now+120001),false);
 const ui=readFileSync('src/pages/EdoExactSourceReview.tsx','utf8');assert.match(ui,/signatureScopeAllowed&&hasSignatureOnlyProfile/);assert.match(ui,/signatureStateMatches\(r\)/);assert.match(ui,/signatureScope\(b,documentKey\)/);assert.equal(CURRENT_INCOMING_TITLE_SIGNATURE_AVAILABLE,false);
});
