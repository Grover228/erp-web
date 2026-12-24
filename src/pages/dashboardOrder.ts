export function normalizeOrder(saved:unknown,available:string[]){
 const a=Array.isArray(saved)?saved.filter(x=>typeof x==="string"&&available.includes(x)):[];
 return [...new Set([...a,...available])];
}
export function reorderBlock(order:string[],id:string,target:string){
 const from=order.indexOf(id),to=order.indexOf(target);
 if(from<0||to<0||from===to)return order;
 const next=order.slice();next.splice(from,1);next.splice(to,0,id);return next;
}
