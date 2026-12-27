// Exact authenticated static capability; never infer support from a document or local route flag.
const key=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
export function xmlSelfTestCapability(value){
 if(!object(value)||value.available!==true||value.contract!=='synthetic-xsd-v1'||value.route!=='historical_1'||value.titleWorkflowVersion!=='current-title-v1'||value.readinessReadOnly!==true||!key(value.documentKey))return null;
 if(Object.keys(value).sort().join('|')!=='available|contract|documentKey|readinessReadOnly|route|titleWorkflowVersion')return null;
 return {documentKey:value.documentKey};
}
export const xmlSelfTestChecks=Object.freeze({
 schemaPinsVerified:'Контрольные суммы схем',
 sellerXsdValid:'XML продавца соответствует схеме',
 buyerXsdValid:'XML покупателя соответствует схеме',
 negativeRejected:'Некорректный пример отклонён',
 dtdRejected:'Внешние XML-объекты отклонены',
 exactFixtureHashes:'Контрольные суммы примеров',
 sourceReferenceMatched:'Ссылка на исходный пример',
 allVerified:'Все проверки подтверждены'
});
export function xmlSelfTestResult(value){
 if(!object(value)||Object.keys(value).length!==Object.keys(xmlSelfTestChecks).length||Object.keys(xmlSelfTestChecks).some(k=>typeof value[k]!=='boolean'))return null;
 const passed=Object.keys(xmlSelfTestChecks).filter(k=>value[k]===true).length;
 // An inconsistent overall result is a failed contract, not a pass.
 if(value.allVerified!==(Object.keys(xmlSelfTestChecks).filter(k=>k!=='allVerified').every(k=>value[k]===true)))return null;
 return {passed,total:8,ok:passed===8,checks:Object.keys(xmlSelfTestChecks).map(k=>({label:xmlSelfTestChecks[k],passed:value[k]}))};
}
