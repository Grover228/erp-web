// Public prices must be real commercial prices approved by the owner before release.
// No fallback from historic trial prices, marketplace pricing or calculated cost.
export const OWNER_APPROVED_PRICES=Object.freeze({approvedAt:'2026-12-28T14:56:29Z',prices:Object.freeze({'wipes-3':14900,'wipes-5':22900})});
export const DIRECT_PRODUCTS=Object.freeze([
{id:'wipes-3',sku:'6693390039',name:'Марлевые салфетки 20 × 20 см, 3 шт.',quantity:3},
{id:'wipes-5',sku:'6735909597',name:'Марлевые салфетки 20 × 20 см, 5 шт.',quantity:5}
]);
export function confirmedPrices(config=OWNER_APPROVED_PRICES){if(!Number.isFinite(Date.parse(config?.approvedAt)))return null;const result={};for(const p of DIRECT_PRODUCTS){const n=config.prices?.[p.id];if(!Number.isSafeInteger(n)||n<100||n>100000000)return null;result[p.id]=n}return result;}
