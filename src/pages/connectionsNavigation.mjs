// UI only. Existing integration endpoints enforce their own permissions.
export const CONNECTION_SECTIONS=["ozon","yandex","chz","edo","tochka","vk"];
export function canOpenConnections(role,active){return role==="admin"&&active!==false}
export function previousConnectionScreen(current,previous,child){
 return current==="connections"||current===child ? previous||"dashboard" : current||"dashboard";
}
export function integrationChildScreen(section){
 return section==="ozon"?"ozon":section==="yandex"?"yandex-market":section==="chz"?"chestny-znak":"dashboard";
}
export function edoAuthorizationGate(result){
 if(!result||typeof result!=="object")return null;
 if(typeof result.authEnabled==="boolean")return result.authEnabled;
 return typeof result.draftEnabled==="boolean"?result.draftEnabled:null;
}
export function parseAuthorizationStatus(response){
 if(!response||typeof response.authorized!=="boolean")throw Error("Статус авторизации не подтверждён.");
 return {authorized:response.authorized,expiresAt:typeof response.expiresAt==="string"&&Number.isFinite(Date.parse(response.expiresAt))?response.expiresAt:null};
}

export function parseOzonDeliveryFlags(response){
 if(response?.ok!==true||typeof response.pointsEnabled!=="boolean"||typeof response.quoteEnabled!=="boolean")throw Error("Настройки доставки на сайте не подтверждены.");
 return {points:response.pointsEnabled,quote:response.quoteEnabled};
}
export function parseYandexReadOnlyStatus(response){
 if(response?.ok!==true||response.readOnly!==true||typeof response.configured!=="boolean")throw Error("Настройка чтения не подтверждена.");
 return response.configured;
}
