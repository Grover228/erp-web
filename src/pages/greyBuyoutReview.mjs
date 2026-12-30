const hex=/^[a-f0-9]{64}$/;
const pdfs=['2d126055e104ae8ffaa16e349a8cf9f6a56442ff6f147f33ab590f2697dbcf44','6d3fcb069b834bd6f802bb0796ffd45544ba47e27b06dea1f05d0fcb7c96840d','f7af0266d28c705b2f3173967c2abd32c52d7af66f8cc13a1a1e8f8a7e60a226'];
const expected=[['275542820260930','2026-09-30',4,108000],['275542820261015','2026-10-15',3,97650],['275542820261031','2026-10-31',1,34650]];
export const buyoutPreviewAction='withdrawal_grey_buyout_preview';
export function validateBuyoutReview(v){
 if(v?.reviewOnly!==true||v.complete!==true||v.legalReady!==false||v.writeEnabled!==false||v.signEnabled!==false||v.sendEnabled!==false||v.groupingCase!=='SR9471246'||v.basis!=='OTHER_PROPOSED_NOT_REGULATOR_APPROVED'||v.quantity!==8||v.documentCount!==3||!Number.isFinite(Date.parse(v.checkedAt))||!hex.test(v.allocationDigest)||v.excludedUtilization!==1||v.return58ReservedWithinRemainder!==1||v.otherResidual?.['54']!==2||v.otherResidual?.['56']!==0||v.otherResidual?.['58']!==3||!Array.isArray(v.documents)||v.documents.length!==3)return null;
 const allowed=['number','date','pdf','quantity','amountMinor','payloadHash'];
 const seen=new Set();
 for(let i=0;i<3;i++){const d=v.documents[i],e=expected[i];if(!d||Object.keys(d).length!==allowed.length||!Object.keys(d).every(k=>allowed.includes(k))||d.number!==e[0]||d.date!==e[1]||d.quantity!==e[2]||d.amountMinor!==e[3]||d.pdf!==pdfs[i]||!hex.test(d.payloadHash)||seen.has(d.payloadHash))return null;seen.add(d.payloadHash)}
 return {checkedAt:v.checkedAt,allocationDigest:v.allocationDigest,documents:v.documents.map(d=>({...d}))};
}
