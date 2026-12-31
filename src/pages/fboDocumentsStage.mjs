// A presentation-only stage: never changes Ozon or inventory state.
export const FBO_DOCUMENTS_STAGE = "DOCUMENTS";
const finalEdoStates = {delivered_no_signature: 2, recipient_signed: 4};
export function isVerifiedFinalUpd(row) {
  if (!row || !Object.hasOwn(finalEdoStates, row.status)) return false;
  return Boolean(row.edo_id && !row.last_error &&
    row.upstream_status !== null && row.upstream_status !== undefined &&
    Number(row.upstream_status) === finalEdoStates[row.status]);
}
export function isVerifiedReadyToSign(row) {
  return Boolean(row?.status === "ready_to_sign" && row.edo_id && !row.last_error && row.upstream_status !== null && row.upstream_status !== undefined && Number(row.upstream_status) === 0);
}
export function needsFboDocuments(stage, selection, list, legacy) {
  const linked=selection?.summary?.externalPvz;
  // The legacy Novosibirsk record has no externalPvz summary. Require the exact
  // completed Ozon trace and selection association; no synthetic external link.
  const exactLegacy=selection?.id==="baa2830c-6eee-4c25-a6f0-4fadcd4ade6e"&&
    String(selection?.summary?.ozonDraftId)==="146263291"&&
    Number(selection?.summary?.total)===84&&legacy?.id==="dc1f7484-d04a-4e36-b18f-64bb87b78ae9"&&
    String(legacy?.draft_id)==="146263291"&&String(legacy?.order_id)==="149544232"&&
    String(legacy?.supply_id)==="2000079657570"&&legacy?.ozon_state==="COMPLETED"&&!linked;
  const verifiedExternal=linked?.apiState==="COMPLETED"&&linked?.verifiedItems===true&&linked.orderId&&linked.orderNumber;
  if(stage !== "COMPLETED" || !selection?.id ||
     !["warehouse","pvz_crossdock"].includes(selection.route) ||
     !["confirmed","already_introduced"].includes(selection.status) ||
     (!exactLegacy&&!verifiedExternal)) return false;
  // Even a previously final state cannot be presumed final when list failed.
  if(!Array.isArray(list)) return true;
  const rows=list.filter(row=>row?.selection_id===selection.id);
  return rows.length !== 1 || !isVerifiedFinalUpd(rows[0]);
}
export function fboDisplayStage(stage, selection, list, legacy) {
  return needsFboDocuments(stage,selection,list,legacy)?FBO_DOCUMENTS_STAGE:stage;
}

// Resolve view-only presentation by exact selection; never infer a successful
// status from transport completion or a draft accepted by the upstream API.
export function getUpdPresentation(selectionId,list) {
  if(!Array.isArray(list))return {tone:"unknown",action:"Проверить УПД",label:"Статус не подтверждён",ready:false};
  const rows=list.filter(r=>r?.selection_id===selectionId);
  if(rows.length!==1)return rows.length===0
    ?{tone:"pending",action:"Открыть документы",label:"УПД ещё не получен",ready:false}
    :{tone:"unknown",action:"Проверить УПД",label:"Нужна сверка",ready:false};
  const row=rows[0];
  if(isVerifiedFinalUpd(row))return {tone:"done",action:"Открыть УПД",ready:false};
  if(isVerifiedReadyToSign(row))return {tone:"signature",action:"К подписи",ready:true};
  if(row.status==="needs_review"||row.status==="uncertain"||row.status==="ready_to_sign"||["delivered_no_signature","recipient_signed"].includes(row.status))return {tone:"review",action:"Проверить УПД",ready:false};
  if(["sent","delivered_awaiting_recipient"].includes(row.status))return {tone:"waiting",action:"Проверить статус",ready:false};
  if(row.status==="imported")return {tone:"pending",action:"Оформить УПД",ready:false};
  if(["uploading","draft_received","sending"].includes(row.status))return {tone:"waiting",action:"Открыть УПД",ready:false};
  return {tone:"unknown",action:"Проверить УПД",label:"Статус уточняется",ready:false};
}
export function countFboDocuments(selectionIds,list) {
  const ids=[...new Set(selectionIds.filter(Boolean))];
  return {total:ids.length,ready:Array.isArray(list)?ids.filter(id=>getUpdPresentation(id,list).ready).length:null};
}

// Observe Ozon only through API-backed fields. The local wizard's saved step
// remains authoritative until an actual handoff is confirmed by Ozon.
const ozonLabels=Object.freeze({DATA_FILLING:"Заполнение данных",READY_TO_SUPPLY:"Готово к отгрузке",ACCEPTED_AT_SUPPLY_WAREHOUSE:"Принято в точке",IN_TRANSIT:"В пути",ACCEPTANCE_AT_STORAGE_WAREHOUSE:"Приёмка на складе",REPORTS_CONFIRMATION_AWAITING:"Ожидает согласования актов",REPORT_REJECTED:"Акт отклонён",COMPLETED:"Завершено",CANCELLED:"Отменено",REJECTED_AT_SUPPLY_WAREHOUSE:"Отказ в приёмке",OVERDUE:"Просрочено",EXPIRED:"Срок истёк"});
const trackingStages=Object.freeze({ACCEPTED_AT_SUPPLY_WAREHOUSE:"ACCEPTED_DROPOFF",IN_TRANSIT:"IN_TRANSIT",ACCEPTANCE_AT_STORAGE_WAREHOUSE:"OZON_ACCEPTANCE",REPORTS_CONFIRMATION_AWAITING:"REPORTS",REPORT_REJECTED:"PROBLEM",COMPLETED:"COMPLETED",CANCELLED:"CANCELLED",REJECTED_AT_SUPPLY_WAREHOUSE:"PROBLEM",OVERDUE:"PROBLEM",EXPIRED:"PROBLEM"});
const stateValue=value=>typeof value==="string"&&value.trim()!==""&&value!=="UNSPECIFIED"?value:null;
const stateLabel=state=>Object.hasOwn(ozonLabels,state)?ozonLabels[state]:`Статус уточняется (${state})`;
export function getOzonObservation(legacy,selection,isPlan=false) {
 const external=selection?.summary?.externalPvz;
 const a=stateValue(legacy?.ozon_state), b=external?.verifiedItems===true?stateValue(external.apiState):null;
 if(a&&b&&a!==b)return {state:null,label:"Требуется сверка",detail:`Заявка ERP: ${stateLabel(a)}; связанная поставка: ${stateLabel(b)}`,conflict:true};
 const state=a||b;
 if(state)return {state,label:stateLabel(state),detail:null,conflict:false};
 if(isPlan&&!legacy?.order_id&&!external&&!selection?.summary?.ozonDraftId)return {state:null,label:"Поставка не создана",detail:null,conflict:false};
 return {state:null,label:"Статус не подтверждён",detail:null,conflict:false};
}
export function getWizardStep(legacy) {
 const step=legacy?.workflow_step;
 if(step===null||step===undefined||!Number.isInteger(Number(step))||Number(step)<1||Number(step)>9)return null;
 return Number(step);
}
export function getFboBoardStage(legacy,selection,list) {
 const observed=getOzonObservation(legacy,selection);
 if(observed.conflict)return "PROBLEM";
 if(Object.hasOwn(trackingStages,observed.state))return fboDisplayStage(trackingStages[observed.state],selection,list,legacy);
 // Prior API handoff evidence must not reopen an old wizard even if a fresh
 // state is missing; conflict/unknown is a read-only review card.
 if(selection?.summary?.shipment?.handoffObservedAt||selection?.summary?.shipment?.handoffAt||legacy?.workflow_data?.handoffAt)return "PROBLEM";
 if(legacy){
   const step=getWizardStep(legacy);
   if(step===null)return "PROBLEM";
   return step>=9?"READY_TO_SUPPLY":step>=7?"LABELS":step===6?"BOXES":"PREPARATION";
 }
 const cargo=selection?.summary?.externalPvz?.cargo;
 // No wizard step for mobile QR supply; use concrete saved cargo evidence.
 if(cargo?.contentVerified&&cargo?.labelStatus==="SUCCESS"&&observed.state==="READY_TO_SUPPLY")return "READY_TO_SUPPLY";
 if(cargo?.contentVerified||cargo?.labelUrl)return "LABELS";
 return selection?.summary?.plan&&!selection?.boxes?.length?"PREPARATION":"BOXES";
}
export function usesFboWizard(stage) {
 return ["PREPARATION","BOXES","LABELS","READY_TO_SUPPLY"].includes(stage);
}

// The dashboard is a filter of the canonical response, not a new signature
// queue. Duplicate/ambiguous selection IDs must never produce a signing panel.
export function getVerifiedSignatureDocuments(documents) {
 if(!Array.isArray(documents))return [];
 return documents.filter(row=>Boolean(row?.id&&row.selection_id)&&
  documents.filter(other=>other?.id===row.id).length===1 &&
  getUpdPresentation(row.selection_id,documents).ready);
}
