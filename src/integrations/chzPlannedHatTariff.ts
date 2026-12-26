// Dated official tariff evidence, not a bank/operator charge or a live API quote.
export const OFFICIAL_HAT_TARIFF = Object.freeze({
  groupId:1, unitKopecks:61, checkedAt:"2026-12-26",
  source:"https://markirovka.ru/knowledge/tovarnie-gruppy/legkaya-promishlennost/stoimost-i-oplata-kodov-markirovki-legprom",
});
export const EXISTING_HAT_MARKING_CONSUMABLE = "14b6a33a-2c55-4a26-ac63-c329a83ff73e";
type Product = {id:string; article:string|null};
type Card = {id:string; product_id:string; is_active:boolean};
type Row = {tech_card_id:string; consumable_id:string; quantity:number};
export function isVerifiedHatScope(product:Product,card:Card,rows:Row[]):boolean {
  return /^bini-(black|gr[ae]y)-(50|52|54|56|58)$/.test(product.article||"")
    && card.product_id===product.id && card.is_active===true
    && rows.filter(r=>r.consumable_id===EXISTING_HAT_MARKING_CONSUMABLE).length===1
    && rows.some(r=>r.consumable_id===EXISTING_HAT_MARKING_CONSUMABLE && r.tech_card_id===card.id && Number(r.quantity)===1);
}

export function planHatTariff(product:Product,card:Card,rows:Row[],quote:unknown,quantity:number,now=new Date()){
  if(!isVerifiedHatScope(product,card,rows)||!Number.isSafeInteger(quantity)||quantity<=0)return null;
  const q=quote as {readOnly:boolean;eligible:boolean;productId:string;techCardId:string;consumableId:string;codesPerUnit:number;tariff:{groupId:number;unitKopecks:number;checkedAt:string;expiresAt:string;source:string;sourceKind:string}}|null;
  if(!q||q.readOnly!==true||q.eligible!==true||q.productId!==product.id||q.techCardId!==card.id||q.consumableId!==EXISTING_HAT_MARKING_CONSUMABLE||q.codesPerUnit!==1)return null;
  const e=q.tariff;
  if(!e||e.groupId!==1||e.sourceKind!=="dated_official_observation"||e.source!==OFFICIAL_HAT_TARIFF.source||!Number.isSafeInteger(e.unitKopecks)||e.unitKopecks<=0)return null;
  const checked=Date.parse(e.checkedAt+"T00:00:00Z"),expiry=Date.parse(e.expiresAt),current=now.getTime();
  if(!Number.isFinite(checked)||!Number.isFinite(expiry)||!Number.isFinite(current)||current<checked-86400000||current>=expiry||expiry-checked>30*86400000||expiry<=checked)return null;
  return {consumableId:EXISTING_HAT_MARKING_CONSUMABLE,unitKopecks:e.unitKopecks,sourceNote:
    `Плановая цена КМ: ${(e.unitKopecks/100).toFixed(2)} ₽; официальный тариф, проверен ${e.checkedAt}; фактическое списание не подтверждено. ${e.source}`};
}
export const UNVERIFIED_HAT_TARIFF_NOTE="Плановая цена КМ из справочника; актуальный официальный тариф или соответствие карточки не подтверждено. Фактическое списание не подтверждено.";
