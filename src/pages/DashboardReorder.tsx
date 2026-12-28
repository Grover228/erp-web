import {useEffect,useRef,useState,type ReactNode,type PointerEvent} from "react";
import {normalizeOrder,reorderBlock} from "./dashboardOrder";
import {TaskDisclosureKey} from "./useTaskDisclosure";
type Block={id:string;label:string;content:ReactNode};
export default function DashboardReorder({userId,blocks}:{userId:string|null;blocks:Block[]}){
 const available=blocks.map(b=>b.id),signature=available.join("|"),key=userId?"erp-dashboard-order-v1:"+userId:null;
 const [saved,setSaved]=useState<{key:string|null;order:string[]}>({key:null,order:[]}),[editing,setEditing]=useState(false),[drag,setDrag]=useState<string|null>(null);
 const dragRef=useRef<{id:string;pointerId:number}|null>(null),root=useRef<HTMLDivElement|null>(null);
 useEffect(()=>{let a:unknown=[];if(key)try{a=JSON.parse(localStorage.getItem(key)||"[]");}catch{}setSaved({key,order:normalizeOrder(a,available)});setEditing(false);setDrag(null);dragRef.current=null;},[key,signature]);
 const order=normalizeOrder(saved.key===key?saved.order:[],available);
 function save(next:string[]){setSaved({key,order:next});if(key)try{localStorage.setItem(key,JSON.stringify(next));}catch{}}
 function move(id:string,dir:number){const i=order.indexOf(id),target=order[i+dir];if(target)save(reorderBlock(order,id,target));}
 function start(ev:PointerEvent<HTMLButtonElement>,id:string){if(!editing||!ev.isPrimary||ev.button!==0)return;ev.preventDefault();ev.currentTarget.setPointerCapture(ev.pointerId);dragRef.current={id,pointerId:ev.pointerId};setDrag(id);}
 function pointerMove(ev:PointerEvent<HTMLButtonElement>){const d=dragRef.current;if(!d||d.pointerId!==ev.pointerId||!root.current)return;const list=Array.from(root.current.querySelectorAll<HTMLElement>("[data-dashboard-block]"));const to=list.find(el=>{const r=el.getBoundingClientRect();return ev.clientY>=r.top&&ev.clientY<=r.bottom;});const target=to?.dataset.dashboardBlock;if(target&&target!==d.id){const r=to!.getBoundingClientRect(),from=order.indexOf(d.id),i=order.indexOf(target);if((i>from&&ev.clientY>r.top+r.height/2)||(i<from&&ev.clientY<r.top+r.height/2))save(reorderBlock(order,d.id,target));}}
 function end(){dragRef.current=null;setDrag(null);}
 return <div ref={root} className="production-dashboard-workbench" data-editing={editing}>
 <div className="production-dashboard-workbench-toolbar">
  {editing&&<button type="button" onClick={()=>save(available)}>Сбросить порядок</button>}
  <button type="button" aria-pressed={editing} disabled={!key} onClick={()=>{end();setEditing(!editing);}}>{editing?"Готово":"Настроить порядок"}</button>
 </div>
 {order.map(id=>{const b=blocks.find(x=>x.id===id)!;return <div className="production-dashboard-workbench-card" data-dashboard-block={id} key={id} style={{minWidth:0,outline:drag===id?"2px solid #2563eb":undefined,borderRadius:10}}>
 {editing&&<div style={{display:"flex",flexWrap:"wrap",gap:8,alignItems:"center",padding:"6px 4px"}}>
 <button type="button" aria-label={"Перетащить: "+b.label} style={{touchAction:"none",userSelect:"none",cursor:"grab",minHeight:42,minWidth:42}} onPointerDown={ev=>start(ev,id)} onPointerMove={pointerMove} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onKeyDown={ev=>{if(ev.key==="ArrowUp"||ev.key==="ArrowDown"){ev.preventDefault();move(id,ev.key==="ArrowUp"?-1:1);}}}>☰</button>
 <strong style={{flex:"1 1 120px"}}>{b.label}</strong>
 <button type="button" aria-label={"Выше: "+b.label} disabled={order[0]===id} onClick={()=>move(id,-1)}>↑</button>
 <button type="button" aria-label={"Ниже: "+b.label} disabled={order.at(-1)===id} onClick={()=>move(id,1)}>↓</button>
 </div>}
 <TaskDisclosureKey.Provider value={userId?"erp-dashboard-disclosure-v1:"+userId+":"+id:null}>{b.content}</TaskDisclosureKey.Provider>
 </div>;})}
 </div>;
}
