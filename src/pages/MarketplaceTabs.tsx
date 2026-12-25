import {useRef} from "react";
import {MARKETPLACE_SCREENS,type MarketplaceScreen} from "./marketplaceNavigation.mjs";
import "./marketplace-tabs.css";

const LABELS:Record<MarketplaceScreen,string>={"ozon":"Ozon","yandex-market":"Яндекс Маркет"};
export default function MarketplaceTabs({active,onChange}:{active:MarketplaceScreen;onChange:(screen:MarketplaceScreen)=>void}){
 const buttons=useRef<Partial<Record<MarketplaceScreen,HTMLButtonElement|null>>>({});
 return <div className="marketplace-tabs" role="tablist" aria-label="Маркетплейсы">
  {MARKETPLACE_SCREENS.map((screen,index)=><button
   type="button" key={screen} id={"marketplace-tab-"+screen} ref={element=>{buttons.current[screen]=element;}}
   role="tab" aria-selected={active===screen} aria-controls={"marketplace-panel-"+screen} tabIndex={active===screen?0:-1}
   onClick={()=>onChange(screen)}
   onKeyDown={event=>{
    let next:number;
    if(event.key==="ArrowRight")next=(index+1)%MARKETPLACE_SCREENS.length;
    else if(event.key==="ArrowLeft")next=(index+MARKETPLACE_SCREENS.length-1)%MARKETPLACE_SCREENS.length;
    else if(event.key==="Home")next=0;
    else if(event.key==="End")next=MARKETPLACE_SCREENS.length-1;
    else return;
    event.preventDefault();const target=MARKETPLACE_SCREENS[next];onChange(target);buttons.current[target]?.focus();
   }}>
   {LABELS[screen]}
  </button>)}
 </div>;
}
