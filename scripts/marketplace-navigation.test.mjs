import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {isMarketplaceScreen,isMarketplaceMenuActive,marketplaceMenuTarget,marketplaceLaunchScreen} from "../src/pages/marketplaceNavigation.mjs";
test("old deep links remain exact and grouped alias is optional",()=>{
 assert.equal(marketplaceLaunchScreen("ozon",null),"ozon");
 assert.equal(marketplaceLaunchScreen("yandex-market",null),"yandex-market");
 assert.equal(marketplaceLaunchScreen("marketplaces","yandex-market"),"yandex-market");
 assert.equal(marketplaceLaunchScreen("marketplaces","unexpected"),"ozon");
 assert.equal(marketplaceLaunchScreen("dashboard",null),null);
});
test("one group is active for both channels and old FBO child",()=>{
 for(const screen of ["ozon","yandex-market","fbo-mobile"])assert(isMarketplaceMenuActive(screen));
 assert(!isMarketplaceScreen("fbo-mobile"));
 assert(!isMarketplaceMenuActive("warehouse"));
 assert.equal(marketplaceMenuTarget("yandex-market","ozon"),"yandex-market");
 assert.equal(marketplaceMenuTarget("dashboard","yandex-market"),"yandex-market");
 assert.equal(marketplaceMenuTarget("fbo-mobile","yandex-market"),"ozon");
 assert.equal(marketplaceMenuTarget("dashboard",null),"ozon");
});
test("App uses existing protected views, persistent Ozon instance and exactly one menu entry",()=>{
 const app=fs.readFileSync(new URL("../src/App.tsx",import.meta.url),"utf8");
 assert.equal((app.match(/label: "Маркетплейсы"/g)||[]).length,1);
 assert.doesNotMatch(app,/key: "yandex-market" as Screen, label:/);
 assert.match(app,/canViewOzon && isMarketplaceScreen\(currentScreen\)/);
 assert.match(app,/canViewOzon && \(ozonVisited \|\| isMarketplaceScreen\(currentScreen\)\)/);
 assert.match(app,/ozonVisited && <OzonPage/);
 assert.match(app,/<OzonPage openFbsRequest=\{ozonFbsRequest\}/);
 assert.match(app,/currentScreen === "yandex-market"\) return isAdmin \?/);
 assert.match(app,/setOzonFbsRequest\(previous => previous \+ 1\);\s*setCurrentScreen\("ozon"\)/);
});
