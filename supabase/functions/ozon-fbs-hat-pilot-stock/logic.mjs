import {PILOT} from "../ozon-fbs-hat-pilot/logic.mjs";
const id=v=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0?String(v):typeof v==="string"&&/^[1-9][0-9]*$/.test(v)?v:null;
export function exactPilotCard(card,expectedId){
 if(card?.offer_id!==PILOT.article||id(card.id)!==id(expectedId)||id(card.sku)!==PILOT.sku||card.is_archived!==false||card.is_autoarchived!==false)return false;
 const s=card.statuses;
 if(!s||s.status!=="price_sent"||s.is_created!==true||s.moderate_status!=="approved"||s.validation_status!=="success"||s.status_failed!==""||card.visibility_details?.has_price!==true||!Array.isArray(card.errors)||card.errors.length)return false;
 const sources=Array.isArray(card.sources)?card.sources.filter(x=>id(x.sku)===PILOT.sku&&x.source==="sds"&&x.shipment_type==="SHIPMENT_TYPE_GENERAL"):[];
 const availability=Array.isArray(card.availabilities)?card.availabilities.filter(x=>id(x.sku)===PILOT.sku&&x.source==="sds"):[];
 return sources.length===1&&availability.length===1&&availability[0].availability==="AVAILABLE"&&Array.isArray(availability[0].reasons)&&!availability[0].reasons.length;
}
export function exactWarehouseStock(remote,quantity,now=Date.now()){
 if(remote?.complete!==true||String(remote.warehouse?.id)!==String(PILOT.warehouse)||remote.warehouse?.isRfbs!==false||!Array.isArray(remote.stocks)||Date.parse(remote.fetchedAt)>now||now-Date.parse(remote.fetchedAt)>30000||!Number.isFinite(Date.parse(remote.fetchedAt)))return false;
 const rows=remote.stocks.filter(r=>r.article===PILOT.article);
 return rows.length===1&&rows[0].sku===PILOT.sku&&rows[0].reserved===0&&rows[0].present===quantity&&rows[0].free===quantity;
}
export function stockCandidate({localFree,reserved,legacyFree,physicalConfirmed,markStatus,cardConfirmed,remoteZero,blocked,pilotExists}){
 return Number.isSafeInteger(localFree)&&localFree>=1&&reserved===0&&legacyFree===0&&physicalConfirmed===true&&markStatus==="APPLIED"&&cardConfirmed===true&&remoteZero===true&&blocked===false&&pilotExists===false?1:0;
}
