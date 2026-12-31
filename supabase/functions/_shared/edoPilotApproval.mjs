// Exact diagnostic policy for the reviewed Moscow draft only. Not a general XML equivalence rule.
const paths=new Set(['/Файл/Документ/СвСчФакт/ДокПодтвОтгрНом','/Файл/Документ/СвСчФакт/ДопСвФХЖ1','/Файл/Документ/СвПродПер/СвПер/ОснПер']);
const fields=['fileId','version','func','number','date','seller','buyer','orders','qty','rows','rowCodes'];
export function acceptedPilotDiagnosis(d,remoteStatus){
 if(remoteStatus!==0||d?.transport!=='raw_xml'||d.originalEncoding!=='windows-1251'||d.returnedEncoding!=='windows-1251'||d.byteEqual!==false||d.semanticEqual!==false||!fields.every(k=>d.fields?.[k]===true))return false;
 const m=d.marking;if(!m||m.originalCount!==42||m.returnedCount!==42||m.originalUnique!==42||m.returnedUnique!==42||m.missing!==0||m.added!==0||m.setEqual!==true||m.lineAssociationEqual!==true)return false;
 const diff=d.differences;if(diff?.total!==4||diff.details?.length!==4||d.formattingOnlyCount!==3||d.unclassifiedOrMaterialCount!==1)return false;
 const whitespace=diff.details.filter(x=>x.kind==='added'&&x.node?.kind==='text'&&x.node.length>0&&x.node.whitespaceOnly===true&&x.node.xmlWhitespaceOnly===true&&x.formatWhitespaceOnly===true&&paths.has(x.path));
 if(whitespace.length!==3||new Set(whitespace.map(x=>x.path)).size!==3)return false;
 const signer=diff.details.filter(x=>x.kind==='attribute'&&x.path==='/Файл/Документ/Подписант'&&x.attribute==='СпосПодтПолном'&&x.before?.value==='2'&&x.after?.value==='1');
 return signer.length===1&&d.signerAuthority?.length===1&&d.signerAuthority[0].changedFromPackagedMchdToSignatureBasis===true;
}
