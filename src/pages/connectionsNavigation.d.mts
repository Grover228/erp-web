export type ConnectionSection="ozon"|"yandex"|"chz"|"edo"|"tochka"|"vk";
export const CONNECTION_SECTIONS:readonly ConnectionSection[];
export function canOpenConnections(role:string|null|undefined,active:boolean|null|undefined):boolean;
export function previousConnectionScreen<T extends string>(current:T,previous:T|null,child:T|null):T|"dashboard";
export function integrationChildScreen(section:ConnectionSection):"ozon"|"yandex-market"|"chestny-znak"|"dashboard";
export function edoAuthorizationGate(result:unknown):boolean|null;
export function parseAuthorizationStatus(response:unknown):{authorized:boolean;expiresAt:string|null};
export function parseOzonDeliveryFlags(response:unknown):{points:boolean;quote:boolean};
export function parseYandexReadOnlyStatus(response:unknown):boolean;
