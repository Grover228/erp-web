export function normalizeOrder(saved:unknown,available:string[]){
 const a=Array.isArray(saved)?saved.filter(x=>typeof x==="string"&&available.includes(x)):[];
 const newlyAddedSignature=available.includes("signature")&&!a.includes("signature")?["signature"]:[];
 const order=[...new Set([...newlyAddedSignature,...a,...available])];
 if(available.includes("fbs-returns")&&!a.includes("fbs-returns")&&order.includes("fbs")){const at=order.indexOf("fbs-returns");order.splice(at,1);order.splice(order.indexOf("fbs")+1,0,"fbs-returns");}
 return order;
}
export function reorderBlock(order:string[],id:string,target:string){
 const from=order.indexOf(id),to=order.indexOf(target);
 if(from<0||to<0||from===to)return order;
 const next=order.slice();next.splice(from,1);next.splice(to,0,id);return next;
}
