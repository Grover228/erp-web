// Keep the two existing screen IDs. This is navigation only: no marketplace
// settings, background actions, authorisation or data ownership are changed.
export const MARKETPLACE_SCREENS=["ozon","yandex-market"];
export function isMarketplaceScreen(screen){return MARKETPLACE_SCREENS.includes(screen)}
export function isMarketplaceMenuActive(screen){return isMarketplaceScreen(screen)||screen==="fbo-mobile"}
export function marketplaceMenuTarget(current,last){
 if(isMarketplaceScreen(current))return current;
 if(current==="fbo-mobile")return "ozon";
 return isMarketplaceScreen(last)?last:"ozon";
}
export function marketplaceLaunchScreen(route,channel){
 if(isMarketplaceScreen(route))return route;
 if(route==="marketplaces")return channel==="yandex-market"?"yandex-market":"ozon";
 return null;
}
