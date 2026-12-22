// All amounts are pieces, not code strings. Existing orders have first claim on shared stock.
export function calculateDemand({quantity, allocated=0, free=0, otherDemand=0}) {
  for (const x of [quantity,allocated,free,otherDemand]) {
    if (!Number.isSafeInteger(x) || x<0) throw new Error("Некорректное количество кодов.");
  }
  const required=Math.max(0,quantity-allocated);
  const available=Math.max(0,free-otherDemand);
  const covered=Math.min(required,available);
  return {quantity,allocated,free,otherDemand,covered,toOrder:required-covered};
}

export function isOpenProduction(status) {
  return !["done","completed","cancelled","canceled","deleted"].includes(String(status||"").toLowerCase());
}

export function hasPendingSubmission(status) {
  return ["submitting","submission_uncertain"].includes(String(status||"").toLowerCase());
}
