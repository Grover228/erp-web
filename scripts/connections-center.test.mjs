import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {canOpenConnections,previousConnectionScreen,integrationChildScreen,edoAuthorizationGate,parseAuthorizationStatus,parseOzonDeliveryFlags,parseYandexReadOnlyStatus} from "../src/pages/connectionsNavigation.mjs";
test("only active admin can enter; old page is kept when opening or returning from child",()=>{
 assert.equal(canOpenConnections("admin",true),true);
 assert.equal(canOpenConnections("admin",false),false);
 assert.equal(canOpenConnections("manager",true),false);
 assert.equal(canOpenConnections("employee",true),false);
 assert.equal(previousConnectionScreen("ozon","dashboard",null),"ozon");
 assert.equal(previousConnectionScreen("connections","warehouse",null),"warehouse");
 assert.equal(previousConnectionScreen("yandex-market","warehouse","yandex-market"),"warehouse");
 assert.deepEqual(["ozon","yandex","chz","edo"].map(integrationChildScreen),["ozon","yandex-market","chestny-znak","dashboard"]);
});
test("authorization status and capability must be confirmed; unknown doesn't become disconnected",()=>{
 assert.equal(edoAuthorizationGate(null),null);
 assert.equal(edoAuthorizationGate({authEnabled:false,draftEnabled:true}),false);
 assert.equal(edoAuthorizationGate({authEnabled:true}),true);
 assert.equal(edoAuthorizationGate({draftEnabled:true}),true);
 assert.throws(()=>parseAuthorizationStatus({authorized:"yes"}));
 assert.deepEqual(parseAuthorizationStatus({authorized:false,expiresAt:"bad"}),{authorized:false,expiresAt:null});
});
test("new profile entry is admin guarded; no side menu entry or new key storage",()=>{
 const app=fs.readFileSync("src/App.tsx","utf8"),center=fs.readFileSync("src/pages/ConnectionsCenter.tsx","utf8"),
 ozon=fs.readFileSync("src/pages/OzonApiConnections.tsx","utf8");
 assert.match(app,/currentScreen==="connections"\)return canViewConnections\?/);
 assert.match(app,/canViewConnections&&<button className="erp-profile-connections"/);
 assert.doesNotMatch(app,/key: "connections" as Screen/);
 assert.match(app,/connectionsPrevious.current/);
 assert.match(app,/connectionsChild.current===currentScreen/);
 assert.match(center,/<OzonApiConnections\/>/);
 assert.match(center,/<ChestnyZnakConnectionPanel/);
 assert.match(center,/body:\{action:"status"\}/);
 assert.match(center,/call\("auth_challenge"\)/);
 assert.match(center,/call\("auth_signin"/);
 assert.match(center,/window.confirm\("Подтвердить только вход/);
 assert.doesNotMatch(center,/type="password"|localStorage|sessionStorage|signing_payload|auto_prepare|call\("send"/);
 assert.match(ozon,/type="password"/);
 assert.match(ozon,/Статус не подтверждён/);
});

test("site flags and Market read-only configuration stay separate from authentication or publication",()=>{
 assert.deepEqual(parseOzonDeliveryFlags({ok:true,pointsEnabled:true,quoteEnabled:false}),{points:true,quote:false});
 assert.deepEqual(parseOzonDeliveryFlags({ok:true,pointsEnabled:false,quoteEnabled:true}),{points:false,quote:true});
 assert.throws(()=>parseOzonDeliveryFlags({ok:false,pointsEnabled:false,quoteEnabled:false}));
 assert.throws(()=>parseOzonDeliveryFlags({ok:true,pointsEnabled:"true",quoteEnabled:true}));
 assert.equal(parseYandexReadOnlyStatus({ok:true,readOnly:true,configured:true}),true);
 assert.equal(parseYandexReadOnlyStatus({ok:true,readOnly:true,configured:false}),false);
 assert.throws(()=>parseYandexReadOnlyStatus({ok:true,readOnly:false,configured:true}));
 assert.throws(()=>parseYandexReadOnlyStatus({ok:true,readOnly:true,configured:null}));
 const center=fs.readFileSync("src/pages/ConnectionsCenter.tsx","utf8");
 const checks=center.slice(center.indexOf("function OzonDeliveryStatus"),center.indexOf("function EdoConnection"));
 assert.deepEqual([...checks.matchAll(/action:"([^"]+)"/g)].map(x=>x[1]),["status","status","status"]);
 assert.match(checks,/invoke\("yandex-market-readonly"/);
 assert.match(checks,/invoke\("yandex-badge-control"/);
});
