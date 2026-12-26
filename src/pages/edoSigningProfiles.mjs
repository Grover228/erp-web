import {nightMatch,validNightFeed,historicalManualProfile} from './edoNightReview.mjs';
// Only explicitly enabled, transaction-specific document profiles.
// Backend still checks exact opaque key and frozen original hash before preparation.
export const SIGNING_PROFILES=Object.freeze({
 fine_fit_november:Object.freeze({number:'149488821',amountMinor:13500,date:'2026-11-30',name:'Хранение · Fine Fit · ноябрь',endpoint:'edo-verified-ozon-incoming'}),
 fine_fit_october:Object.freeze({number:'127081057',amountMinor:15750,date:'2026-10-31',name:'Хранение · Fine Fit · октябрь',endpoint:'edo-verified-ozon-october'}),
 shop_november:Object.freeze({number:'149406170',amountMinor:6795284,date:'2026-11-30',name:'Услуги · Shop & Joy · ноябрь',endpoint:'edo-verified-shop-november'}),
 shop_october:Object.freeze({number:'126840101',amountMinor:21633328,date:'2026-10-31',name:'Услуги · Shop & Joy · октябрь',endpoint:'edo-verified-shop-october'})
});
export function signableCandidates(groups,docs=[],nightFeed=null){
 const result=[];const seen=new Set();
 for(const {doc,signingProfile} of groups.reconciled){const p=SIGNING_PROFILES[signingProfile];
  if(!p||typeof doc.documentKey!=='string'||!/^[a-f0-9]{64}$/.test(doc.documentKey)||doc.date!==p.date||doc.type!==524||doc.direction!=='incoming'||doc.needsOurSignature!==true||String(doc.totalPriceSource)!==String(p.amountMinor)||seen.has(signingProfile))continue;
  seen.add(signingProfile);result.push({documentKey:doc.documentKey,profile:signingProfile,...p});
 }
 if(validNightFeed(nightFeed)&&Array.isArray(docs)){const seenKeys=new Set(result.map(x=>x.documentKey));const history=[];for(const doc of docs){const r=nightMatch(doc,docs,nightFeed),x=historicalManualProfile(r);if(!x||x.prepareEnabled!==true||x.sendEnabled!==true||doc.status!==3&&doc.status!==13||doc.closedPackage===true||seenKeys.has(x.documentKey))continue;const endpoint=x.route==='historical_1'?'edo-verified-historical-1':'edo-verified-historical-2';history.push({documentKey:x.documentKey,profile:x.route,number:x.number,amountMinor:x.amountMinor,date:x.date,name:x.name,endpoint,historical:true});}for(const x of history)if(history.filter(y=>y.profile===x.profile).length===1&&!seenKeys.has(x.documentKey)){seenKeys.add(x.documentKey);result.push(x);}}
 return result;
}
export const formatMoney=minor=>(minor/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
export function batchConsent(candidates,date){if(!Array.isArray(candidates)||!candidates.length||new Set(candidates.map(x=>x.documentKey)).size!==candidates.length)throw Error('Список документов не подтверждён');
return 'Подписать и отправить '+candidates.length+' документ(а/ов)?\n\n'+candidates.map(x=>'№ '+x.number+' · '+x.name+' · '+formatMoney(x.amountMinor)+(x.historical?' — историческая услуга: внешний первичный акт совпал, ERP не содержит период до мая, текущая задолженность не подтверждена.':'' )).join('\n')+'\n\nИтого: '+formatMoney(candidates.reduce((s,x)=>s+x.amountMinor,0))+'.\n'+(candidates.some(x=>x.historical)?'Подтверждаю принятие каждой перечисленной услуги '+date+' с указанной оговоркой у каждого исторического документа.':'Подтверждаю принятие услуг без расхождений '+date+'.')+' Принимаю подтверждение доверенности оператором ЭДО на дату подписи (независимая проверка реестра ФНС не выполнена). Каждый титул подписывается УКЭП владельца.';
}
