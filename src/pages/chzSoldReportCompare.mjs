// Read-only, ephemeral Ozon report comparison. No storage, no raw values in UI output.
const cisPattern=/^01\d{14}21[!-~]{13}$/;
const keyPattern=/^[A-Za-z0-9_-]{43}$/;
const maxRows=10000;
const needed=['Дата фискализации','Тип чека','Схема продажи','Код маркировки'];
const dateOk=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)&&Number.isFinite(Date.parse(s.replace(' ','T')+'Z'))&&new Date(s.replace(' ','T')+'Z').toISOString().slice(0,19)===s.replace(' ','T');
export function parseSoldReportRows(rows){
 if(!Array.isArray(rows)||rows.length<2||rows.length>maxRows+1||!Array.isArray(rows[0]))throw Error('Не удалось прочитать отчёт в пределах 10 000 строк');
 const header=rows[0],cols=Object.fromEntries(needed.map(k=>{const hits=header.map((v,i)=>v===k?i:-1).filter(i=>i>=0);if(hits.length!==1)throw Error('Не найдены однозначные колонки отчёта Ozon');return [k,hits[0]]}));
 const shipmentCols=header.map((v,i)=>v==='Номер отправления'?i:-1).filter(i=>i>=0);if(shipmentCols.length>1)throw Error('Неоднозначная колонка отправления');const shipmentCol=shipmentCols[0];
 const events=new Map(),badCodes=new Set();let invalidRows=0,ignoredOtherScheme=0,sales=0,returns=0,from=null,to=null;
 for(const row of rows.slice(1)){if(!Array.isArray(row)){invalidRows++;continue;}const scheme=row[cols['Схема продажи']],type=row[cols['Тип чека']],date=row[cols['Дата фискализации']],cis=row[cols['Код маркировки']];if(scheme==='FBS'){ignoredOtherScheme++;continue;}const codeOk=typeof cis==='string'&&cisPattern.test(cis);if(scheme!=='FBO'||!codeOk||!dateOk(date)||!['Продажа','Возврат'].includes(type)){invalidRows++;if(codeOk)badCodes.add(cis);continue;}if(type==='Продажа')sales++;else returns++;from=from===null||date<from?date:from;to=to===null||date>to?date:to;const a=events.get(cis)||[];const rawShipment=row[shipmentCol];const shipment=typeof rawShipment==='string'&&/^\d{1,25}(?:-\d{1,12}){0,4}$/.test(rawShipment)?rawShipment:null;a.push({date,type,shipment});events.set(cis,a);}
 const finalSales=[],finalReturns=[],finalSaleEvidence=[];let ambiguousCodes=0,repeatedRows=0;
 for(const [cis,a] of events){repeatedRows+=a.length-1;if(badCodes.has(cis)){ambiguousCodes++;continue;}a.sort((x,y)=>x.date.localeCompare(y.date));const latest=a.at(-1);if(a.some(x=>x.date===latest.date&&x.type!==latest.type)){ambiguousCodes++;continue;}if(latest.type==='Продажа'){finalSales.push(cis);const latestShipments=new Set(a.filter(x=>x.date===latest.date&&x.type===latest.type).map(x=>x.shipment));finalSaleEvidence.push({maskedCis:cis.slice(0,18)+'•••••••••'+cis.slice(-4),date:latest.date,shipment:latestShipments.size===1?latest.shipment:null});}else finalReturns.push(cis);}
 return {finalSales,finalReturns,finalSaleEvidence,meta:{sourceRows:rows.length-1,sales,returns,ignoredOtherScheme,invalidRows,ambiguousCodes,repeatedRows,uniqueObserved:events.size,from,to}};
}
export function compareReportIdentityKeys(rows,soldKeys,returnedKeys){
 if(!Array.isArray(rows)||!Array.isArray(soldKeys)||!Array.isArray(returnedKeys)||rows.length>10000||soldKeys.length+returnedKeys.length>10000)throw Error('Неверный объём сверки');
 const input=[...soldKeys,...returnedKeys],current=new Set();
 if(input.some(k=>typeof k!=='string'||!keyPattern.test(k))||new Set(input).size!==input.length)throw Error('Не подтверждены уникальные идентификаторы отчёта');
 for(const row of rows){if(row.status!=='INTRODUCED'||typeof row.identityKey!=='string'||!keyPattern.test(row.identityKey)||current.has(row.identityKey))throw Error('Сначала загрузите полный однозначный реестр статуса «В обороте»');current.add(row.identityKey);}
 const soldStillIntroduced=soldKeys.filter(k=>current.has(k)).length,returnedStillIntroduced=returnedKeys.filter(k=>current.has(k)).length;
 return {registryCount:current.size,finalSold:soldKeys.length,finalReturned:returnedKeys.length,soldStillIntroduced,soldNotInIntroduced:soldKeys.length-soldStillIntroduced,returnedStillIntroduced,returnedNotInIntroduced:returnedKeys.length-returnedStillIntroduced};
}


export function matchReportExamples(rows,soldKeys,evidence){if(soldKeys.length!==evidence.length)throw Error('Не подтверждены примеры');const current=new Set(rows.map(x=>x.identityKey));const result=[];for(let i=0;i<soldKeys.length&&result.length<3;i++){const e=evidence[i];if(!current.has(soldKeys[i]))continue;if(!e||typeof e.maskedCis!=='string'||!/^01\d{14}21•{9}[!-~]{4}$/.test(e.maskedCis)||!dateOk(e.date)||!(e.shipment===null||typeof e.shipment==='string'&&/^\d{1,25}(?:-\d{1,12}){0,4}$/.test(e.shipment)))throw Error('Не подтверждены примеры');result.push({maskedCis:e.maskedCis,date:e.date,shipment:e.shipment});}return result;}
