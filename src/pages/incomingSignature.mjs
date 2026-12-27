import {normalizeIncomingQueue} from './edoIncomingQueue.mjs';
import {incomingReviewMatrix} from './edoNightPackage.mjs';
import {classifyPending} from './edoTriage.mjs';
import {sharedTitleReplies} from './edoCurrentTitle.mjs';
import {signableCandidates,readyTitleCandidates} from './edoSigningProfiles.mjs';
// Count only unique, provider-confirmed incoming documents awaiting OUR signature;
// a complete archive is necessary to assert zero. Reconciled is not legal-ready.
export function incomingSignatureSummary(report,triage,nightFeed=null,preflights=new Map()){
 const p=report?.results?.incoming,docs=report?.documents;
 if(report?.readOnly!==true||report.complete!==true||p?.complete!==true||p.startOffset!==0||!Array.isArray(docs)||docs.length!==report.total||!Number.isSafeInteger(report.needsOurSignature)||docs.some(d=>d.direction!=='incoming'||typeof d.documentKey!=='string'||!/^[a-f0-9]{64}$/.test(d.documentKey)))return null;
 const seen=new Set(docs.map(d=>d.documentKey));if(seen.size!==docs.length)return null;
 const pending=docs.filter(d=>d.needsOurSignature===true&&[3,13].includes(d.status));
 if(pending.length!==report.needsOurSignature||docs.some(d=>d.needsOurSignature!==([3,13].includes(d.status))))return null;
 const groups=classifyPending(pending,triage);
 const routes=signableCandidates(groups,docs,nightFeed),signable=readyTitleCandidates(routes,sharedTitleReplies(nightFeed));
 return {count:pending.length,reconciled:groups.reconciled.length,review:groups.hold.length,docs:pending,signable,titleRefreshCount:routes.length-signable.length,matrix:incomingReviewMatrix(docs,nightFeed),normalizedQueue:normalizeIncomingQueue(report,triage,nightFeed,preflights),triageKnown:triage?.readOnly===true&&triage?.complete===true};
}
export function includeIncomingSignature(base,incoming){return {...base,incomingCount:incoming?.count??null,incomingReconciled:incoming?.reconciled??null,incomingReview:incoming?.review??null,incomingUnknown:!incoming||!incoming.triageKnown,important:base.important||(incoming?.count??0)>0,unknown:base.unknown||!incoming};}
