import {createContext,useContext,useEffect,useState} from "react";
export const TaskDisclosureKey=createContext<string|null>(null);
function read(key:string|null):boolean|null{if(!key)return null;try{const raw=localStorage.getItem(key);return raw==="open"?true:raw==="closed"?false:null;}catch{return null;}}
export function useTaskDisclosure(hasWork:boolean,forceOpen=false){
 const key=useContext(TaskDisclosureKey);
 const [manual,setManual]=useState<{key:string|null;value:boolean|null}>(()=>({key,value:forceOpen?null:read(key)}));
 const current=manual.key===key?manual.value:read(key);
 useEffect(()=>{setManual({key,value:forceOpen?null:read(key)});},[key,forceOpen]);
 // Outside the dashboard retain the previous auto-reset behavior.
 useEffect(()=>{if(!key)setManual({key,value:null});},[hasWork,key]);
 const open=current??(hasWork||forceOpen);
 function toggle(){const value=!open;setManual({key,value});if(key)try{localStorage.setItem(key,value?"open":"closed");}catch{}}
 return {open,toggle};
}
