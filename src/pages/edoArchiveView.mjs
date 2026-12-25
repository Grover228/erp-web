export function nextArchiveOffsets(report){
 const offsets={};
 for(const [direction,part] of Object.entries(report?.results||{})){
  if(!["incoming","outgoing"].includes(direction)||part.complete===true)continue;
  if(Number.isSafeInteger(part.nextOffset)&&part.nextOffset>=0&&part.nextOffset<=100000)offsets[direction]=part.nextOffset;
 }
 return Object.keys(offsets).length?offsets:null;
}
export function archiveCompleteness(report){
 if(!report)return "История ещё не загружена";
 if(report.wholeHistory===true)return "Вся доступная история получена";
 if(report.complete===true)return "Последняя часть истории получена";
 return "Загружена только часть истории";
}
export function validArchiveReport(data){
 return data?.readOnly===true&&typeof data.complete==="boolean"&&typeof data.wholeHistory==="boolean"&&Number.isSafeInteger(data.total)&&data.total>=0&&Array.isArray(data.groups)&&Array.isArray(data.documents)&&data.documents.length===data.total&&data.results&&typeof data.results==="object";
}
