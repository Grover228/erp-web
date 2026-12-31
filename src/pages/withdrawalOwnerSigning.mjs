export const BLACK53_SCOPE=Object.freeze({"batch":"8b21f6db-e001-564f-8285-72392fb321b8","ids":["3d02d5f3-4772-5914-a74f-4d135e60f90b","1abb6f15-0111-5052-ba9e-36b9ebe45ddd","6ece00f4-a6ab-57e0-b5e4-14db3129e29e","e37a4886-e53c-5577-82e2-3385061ee3ac","e5af4e6f-d726-5c43-9168-d6f5072bb4f3"],"allocationDigest":"a72fc34b699c013b34614a4d151870c5f5846b87e629f09447f8ceb46a0c080b","documents":[{"number":"275542820260915","date":"2026-09-15","quantity":1,"payloadHash":"08be6e6f5c57f44fb89dae1916b16dfe7c79a95ce892d87fa70df8f0d1f1e1e6","pdfHash":"da6e39c4625006c2a5a048674d77e09726eca74971733184b588fca400d924a1"},{"number":"275542820260930","date":"2026-09-30","quantity":29,"payloadHash":"933973f2e11ea1aedf2cc67b06903f65ffe74c2ac35d3bc1853c35d343c77599","pdfHash":"2d126055e104ae8ffaa16e349a8cf9f6a56442ff6f147f33ab590f2697dbcf44"},{"number":"275542820261015","date":"2026-10-15","quantity":16,"payloadHash":"33e4cba3d3c0cc7feb9b35e6a2246be5a1cd9025ad8b9994a0b4a28a071417a1","pdfHash":"6d3fcb069b834bd6f802bb0796ffd45544ba47e27b06dea1f05d0fcb7c96840d"},{"number":"275542820261031","date":"2026-10-31","quantity":6,"payloadHash":"e77583d8cb28e041bc362e742f6fac848613851ec27610af7bcc4960426ece9b","pdfHash":"f7af0266d28c705b2f3173967c2abd32c52d7af66f8cc13a1a1e8f8a7e60a226"},{"number":"275542820261115","date":"2026-11-15","quantity":1,"payloadHash":"3ee004ec43215bca79a8ee21bf5492f74d9eeaa9d7e32583dcdf81d9eb90d954","pdfHash":"b6e5ad83d049a482a6720ae7574552d1127dd0bd8c9b08f370e4a4bfbc0956b5"}]});
const hex=/^[a-f0-9]{64}$/,uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,thumb=/^[A-F0-9]{40}$/;
const states=new Set(['prepared','submitting','submitted','confirmed','rejected','uncertain']);
const manifest='2683ed61eebba90b531a73296d55e884234359eb5840388133d288953ca745e6';
const allocation='a57693aca91fe561a5e288ac076c5da26e95ff70eecffb127f22cb4e5672de1d';
const sha=async bytes=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
const requireThat=(v,m)=>{if(!v)throw Error(m)};
const canonical=b=>JSON.stringify([b.id,b.proofHash,b.documents.map(d=>[d.id,d.payloadHash,d.count,d.totalMinor,d.date,d.reference])]);
export async function validateSigningStatus(value,{expectedManifest=manifest,expectedAllocation=allocation,variant='black',expectedTotalMinor=60791328}={}){
 requireThat(variant==='black'||variant==='grey'||variant==='util56'||variant==='buyout'||variant==='revision'||variant==='black53','Неизвестный пакет');
 const black53=variant==='black53',revision=variant==='revision',buyout=variant==='buyout'||revision,util=variant==='util56',expectedDocs=black53?5:buyout?3:util?1:variant==='grey'?43:108,expectedCodes=black53?53:buyout?8:util?1:variant==='grey'?238:2143;
 requireThat(variant==='black'||hex.test(expectedManifest)&&hex.test(expectedAllocation)&&Number.isSafeInteger(expectedTotalMinor)&&(black53||util||buyout?expectedTotalMinor===0:expectedTotalMinor>0),'Серый пакет не подтверждён');
 if(value?.prepared===false&&typeof value.signEnabled==='boolean'&&typeof value.sendEnabled==='boolean')return {prepared:false,signEnabled:false,sendEnabled:false};
 const b=value?.batch;
 requireThat(value?.prepared===true&&typeof value.signEnabled==='boolean'&&typeof value.sendEnabled==='boolean'&&value.signEnabled===value.sendEnabled&&hex.test(value.ownerInnHash)&&uuid.test(b?.id)&&b.manifestHash===expectedManifest&&b.allocationDigest===expectedAllocation&&hex.test(b.proofHash)&&b.documents?.length===expectedDocs,'Пакет не подтверждён');
 if(buyout)requireThat(b.id===(revision?'8aab8dae-8609-4c47-ac96-1f9cf36bac44':'e03be3dc-dc7e-4cee-bc73-0e30f9b73ed4')&&(!revision||b.allocationDigest==='e9e71f13aa481ec1cfd29c740593251eb640be76fde415b643a0c213aabb1e9a')&&b.documents.every((d,i)=>d.id===(revision?["1a00bdf5-e3c8-4a72-9672-77d18ab0c0bf","30ac6714-e386-4aa5-bfeb-8d74da93b56b","a64afd65-95dd-4fdc-9f42-926459429b49"]:['78682d09-050c-40f9-b3b5-b87e5176def7','58906aba-bdf1-41e4-bec8-89a9d6fbf540','102448d8-11e1-4f79-aaf2-5dd8009bb974'])[i]&&(!revision||d.payloadHash===["b597b86a60b1a7dcbc473c9035385d2e162dcf0c9ebf30db15c60d78fb3b96a8","f840833da13617ea9e0ffb163d2a5f8adb94444109d4cd02fbbf6e78321692fd","6df7cdd3d5d4909aa77557e6d661bef1282dfa655ee1c78e689f4bfc0e2342ab"][i])&&d.date===['2026-09-30','2026-10-15','2026-10-31'][i]&&d.reference===['275542820260930','275542820261015','275542820261031'][i]&&d.count===[4,3,1][i]&&d.totalMinor===0),'Выкуп не подтверждён');
 if(black53)requireThat(b.id===BLACK53_SCOPE.batch&&b.allocationDigest===BLACK53_SCOPE.allocationDigest&&b.documents.every((x,i)=>x.id===BLACK53_SCOPE.ids[i]&&x.payloadHash===BLACK53_SCOPE.documents[i].payloadHash&&x.date===BLACK53_SCOPE.documents[i].date&&x.reference===BLACK53_SCOPE.documents[i].number&&x.count===BLACK53_SCOPE.documents[i].quantity&&x.totalMinor===0),'Выкуп чёрных не подтверждён');
 const ids=new Set(),refs=new Set();let q=0,m=0;
 for(const d of b.documents){
  const ref=d.date+'|'+d.reference;
  requireThat(uuid.test(d.id)&&!ids.has(d.id)&&!refs.has(ref)&&hex.test(d.payloadHash)&&/^\d{4}-\d{2}-\d{2}$/.test(d.date)&&(util?d.id==='b3774db1-ede4-4f60-b19c-b2eb0f70a7b5'&&b.id==='96442ac3-0b1f-4dfb-906b-ec18050862a4'&&d.payloadHash==='1662c25a86f2637e24f7004a8e30e20ce840653bbb2cd44a7877eebed880e220'&&d.date==='2026-11-16'&&d.reference==='Без номера':/^\d+$/.test(d.reference))&&Number.isSafeInteger(d.count)&&d.count>0&&Number.isSafeInteger(d.totalMinor)&&d.totalMinor>=0&&states.has(d.state)&&(!d.externalId||uuid.test(d.externalId))&&(!['submitted','confirmed','rejected'].includes(d.state)||uuid.test(d.externalId))&&!Object.keys(d).some(k=>!['id','date','reference','count','totalMinor','payloadHash','state','externalId','upstreamStatus'].includes(k)),'Строка пакета не подтверждена');
  q+=d.count;m+=d.totalMinor;ids.add(d.id);refs.add(ref);
 }
 requireThat(q===expectedCodes&&m===(black53||util||buyout?0:variant==="grey"?expectedTotalMinor:60791328)&&await sha(new TextEncoder().encode(canonical(b)))===b.manifestHash,'Итоги или контрольная сумма изменились');
 return value;
}
export function confirmedBlackPackage(status){
 const d=status?.prepared===true?status.batch?.documents:null;
 return Array.isArray(d)&&d.length===108&&d.every(x=>x.state==='confirmed'&&x.upstreamStatus==='CHECKED_OK'&&uuid.test(x.externalId))&&new Set(d.map(x=>x.externalId)).size===108;
}
export function confirmedGreyPackage(status){
 const d=status?.prepared===true?status.batch?.documents:null;
 return Array.isArray(d)&&d.length===43&&d.every(x=>x.state==='confirmed'&&x.upstreamStatus==='CHECKED_OK'&&uuid.test(x.externalId))&&new Set(d.map(x=>x.externalId)).size===43;
}
export function canBegin(status){return status?.prepared===true&&status.signEnabled===true&&status.sendEnabled===true&&status.batch.documents.some(d=>d.state==='prepared')&&status.batch.documents.every(d=>['prepared','confirmed'].includes(d.state))}
const signingPrefix=scope=>scope?.variant==='black53'?'withdrawal_black53_sign_':scope?.variant==='revision'?'withdrawal_grey_buyout_revision_sign_':scope?.variant==='buyout'?'withdrawal_grey_buyout_sign_':scope?.variant==='util56'?'withdrawal_grey56_util_sign_':scope?.variant==='grey'?'withdrawal_grey_sign_':'withdrawal_sign_';
export async function runOwnerSigning({status,certificate,confirmed,invoke,sign,verify,onState=()=>{},onStage=()=>{},validationScope={}}){
 if(!confirmed)return {cancelled:true};
 const prefix=signingPrefix(validationScope);
 await validateSigningStatus(status,validationScope);requireThat(canBegin(status)&&thumb.test(certificate),'Пакет или сертификат пока не готовы');
 const b=status.batch,scope={id:b.id,manifestHash:b.manifestHash};
 const begin=await invoke(prefix+'begin',{...scope,certificate,explicitOwnerApproval:true});
 requireThat(uuid.test(begin?.session)&&begin.manifestHash===b.manifestHash&&begin.allocationDigest===b.allocationDigest&&await sha(new TextEncoder().encode(canonical(begin)))===b.manifestHash&&begin.documents.every(d=>['prepared','confirmed'].includes(d.state)),'Состав изменился. Обновите пакет.');
 const session=begin.session;let submitted=0;
 try{
  const todo=begin.documents.filter(d=>d.state==='prepared');
  for(let i=0;i<todo.length;i++){
   const d=todo[i];onStage('Документ '+(i+1)+' из '+todo.length);
   const p=await invoke(prefix+'payload',{...scope,session,documentId:d.id});
   requireThat(p?.documentId===d.id&&p.payloadHash===d.payloadHash&&p.certificate===certificate&&typeof p.base64==='string'&&p.base64.length<=350000&&p.base64.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(p.base64)&&await sha(Uint8Array.from(atob(p.base64),x=>x.charCodeAt(0)))===d.payloadHash,'Контрольная сумма документа не совпала');
   let proof,signature;try{signature=await sign(p.base64,certificate);proof=await verify(p.base64,signature,d.payloadHash,certificate,status.ownerInnHash)}catch{return {stopped:'signature-refused',documentId:d.id,submitted}}
   let r;
   try{r=await invoke(prefix+'submit',{...scope,session,documentId:d.id,payloadHash:d.payloadHash,signature,proof})}catch{return {stopped:'uncertain',documentId:d.id,submitted}}
   if(r?.documentId!==d.id||r.state!=='submitted'||!uuid.test(r.externalId))return {stopped:r?.state||'uncertain',documentId:d.id,submitted};
   submitted++;onState(d.id,{state:'submitted',externalId:r.externalId});
  }
  return {submitted,complete:true};
 }finally{try{await invoke(prefix+'close',{...scope,session})}catch{}}
}
export async function refreshAccepted({status,invoke,onState=()=>{},onStage=()=>{},validationScope={}}){
 const prefix=signingPrefix(validationScope);
 await validateSigningStatus(status,validationScope);
 const b=status.batch,scope={id:b.id,manifestHash:b.manifestHash},todo=b.documents.filter(d=>['submitted','uncertain'].includes(d.state)&&uuid.test(d.externalId));
 for(let i=0;i<todo.length;i++){
  const d=todo[i];onStage('Проверяем ответ ГИС '+(i+1)+' из '+todo.length);
  let r;try{r=await invoke(prefix+'refresh',{...scope,documentId:d.id})}catch{continue}
  if(r?.documentId===d.id&&r.externalId===d.externalId&&states.has(r.state))onState(d.id,r);
 }
 return todo.length;
}

export function signingOutcome(variant,started,accepted,latest,stopped){
 const label=({black:'Чёрные шапки',grey:'Серые шапки',util56:'Утилизация серой шапки',buyout:'Выкуп серых шапок',revision:'Исправление выкупа серых шапок',black53:'Выкуп чёрных шапок'})[variant];
 const docs=latest?.prepared===true&&Array.isArray(latest.batch?.documents)?latest.batch.documents:null;
 const total=docs?.length??null;
 const confirmed=docs?.filter(d=>d.state==='confirmed'&&d.upstreamStatus==='CHECKED_OK').length??null;
 const waiting=docs?.filter(d=>d.state==='submitted').length??null;
 const prepared=docs?.filter(d=>d.state==='prepared').length??null;
 const blocked=docs?.filter(d=>['submitting','rejected','uncertain'].includes(d.state)).length??null;
 const result=docs?' Подтверждено ГИС: '+confirmed+' из '+total+'; в обработке: '+waiting+'; черновики: '+prepared+'; требуют сверки: '+blocked+'.':' Итоговый статус ГИС не подтверждён.';
 const prefix=label+': за эту попытку подтверждён приём ГИС: '+accepted+' из '+started+' документов.';
 const allConfirmed=docs&&confirmed===total;
 const detail=allConfirmed?' Вывод полностью подтверждён.':stopped?' Обработка остановлена. '+(accepted===0&&docs&&prepared===total?'Все документы остались черновиками. ':'')+'Сначала проверьте статус. Повторной отправки автоматически не будет.':confirmed!==total?' Ожидается окончательная проверка ГИС.':'';
 return {variant,text:prefix+result+detail,error:!!stopped&&!allConfirmed};
}
