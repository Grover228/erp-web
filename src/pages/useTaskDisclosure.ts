import {useEffect,useState} from "react";
export function useTaskDisclosure(hasWork:boolean,forceOpen=false){
 const [manual,setManual]=useState<boolean|null>(null);
 useEffect(()=>setManual(null),[hasWork]);
 const open=manual??(hasWork||forceOpen);
 return {open,toggle:()=>setManual(!open)};
}
