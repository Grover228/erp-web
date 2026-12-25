export type MarketplaceScreen="ozon"|"yandex-market";
export const MARKETPLACE_SCREENS:readonly MarketplaceScreen[];
export function isMarketplaceScreen(screen:string|null|undefined):screen is MarketplaceScreen;
export function isMarketplaceMenuActive(screen:string|null|undefined):boolean;
export function marketplaceMenuTarget(current:string|null|undefined,last:string|null|undefined):MarketplaceScreen;
export function marketplaceLaunchScreen(route:string|null|undefined,channel:string|null|undefined):MarketplaceScreen|null;
