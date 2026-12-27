// Strict display-only validation, compatible with read-only coverage v3 and v4.
const count=x=>Number.isSafeInteger(x)&&x>=0;
const row=x=>!!x&&typeof x.name==='string'&&(x.article===null||typeof x.article==='string')&&typeof x.reason==='string'&&(x.available===null||count(x.available))&&(x.target===null||count(x.target));
export function validFbsCoverage(d){
 if(d?.readOnly!==true||d.publicationEnabled!==false||!Number.isFinite(Date.parse(d.snapshotAt))||!Array.isArray(d.rows)||!d.rows.every(row)||!d.summary)return false;
 const s=d.summary;if(!['positiveItems','existing','newCandidates','blocked'].every(k=>count(s[k])))return false;
 if(s.completeMembership!==true)return true;
 if(!['existingNeedsReview','existingDisabled','idleNotEnrolled','zeroNotEnrolled','stockUnknownNotEnrolled','unmappedNotEnrolled'].every(k=>count(s[k]))||s.existingNeedsReview>s.existing||s.zeroNotEnrolled+s.stockUnknownNotEnrolled!==s.idleNotEnrolled||s.unmappedNotEnrolled>s.idleNotEnrolled||!Array.isArray(d.idleRows)||!d.idleRows.every(row)||d.idleRows.length!==s.idleNotEnrolled)return false;
 const members=d.rows.filter(r=>r.existingMember===true),enabled=members.filter(r=>r.enrolled===true);
 const memberKey=members.map(r=>typeof r.article==='string'?r.article.trim().toLowerCase():'');
 if(memberKey.some(k=>!k)||new Set(memberKey).size!==members.length||enabled.length!==s.existing||members.length-enabled.length!==s.existingDisabled||enabled.filter(r=>(r.detailReason??r.reason)!=='existing_automation').length!==s.existingNeedsReview)return false;
 if(d.idleRows.some(r=>r.existingMember===true||r.idleNotEnrolled!==true||r.target!==null||!(r.available===0||r.available===null))||d.idleRows.filter(r=>r.available===0).length!==s.zeroNotEnrolled||d.idleRows.filter(r=>r.available===null).length!==s.stockUnknownNotEnrolled||d.idleRows.filter(r=>(r.detailReason??r.reason)==='unmapped_no_positive_stock').length!==s.unmappedNotEnrolled)return false;
 const candidates=d.rows.filter(r=>(r.detailReason??r.reason)==='candidate_unmarked'&&r.existingMember!==true);
 const held=d.rows.filter(r=>r.existingMember!==true&&!["candidate_unmarked","mirror_excluded","inactive_excluded"].includes(r.detailReason??r.reason));
 return held.length===s.blocked&&candidates.length===s.newCandidates&&candidates.every(r=>count(r.target)&&r.target>0)&&d.rows.every(r=>r.target===null||candidates.includes(r));
}
