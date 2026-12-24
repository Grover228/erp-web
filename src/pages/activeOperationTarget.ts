export type ActiveOperationTarget = {kind:"batch"|"cutting";id:string;startedAt:string|null;operationOrder?:number|null};
export function sameTarget(a:ActiveOperationTarget|null|undefined,b:ActiveOperationTarget|null|undefined){
 return !!a&&!!b&&a.kind===b.kind&&a.id===b.id&&a.startedAt===b.startedAt&&(a.kind!=="batch"||a.operationOrder===b.operationOrder);
}
export function elapsedOperation(start:string|null,now:number){
 if(!start)return "—";
 const t=Date.parse(start);if(!Number.isFinite(t))return "—";
 const v=Math.max(0,Math.floor((now-t)/1000));
 return [Math.floor(v/3600),Math.floor(v%3600/60),v%60].map(n=>String(n).padStart(2,"0")).join(":");
}
