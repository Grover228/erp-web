import test from "node:test";
import assert from "node:assert/strict";
import { METHODS, buildProbePayloads } from "./ozonProbePayloads.mjs";
import { parseProbe } from "../../supabase/functions/ozon-api-probe/logic.mjs";
const now = new Date("2026-12-16T12:00:00Z");
test("all nine requests pass actual server validation", () => {
 const p=buildProbePayloads("2026-09-01","2026-12-16","2686526088","4036",now);
 for(const [id,,path] of METHODS) assert.equal(parseProbe(JSON.stringify({method:id,payload:p[id]}))?.path,path);
 assert.deepEqual(p["locality-total"].period,{from:"2026-11-16",to:"2026-12-15"});
 assert.deepEqual(p["locality-by-cluster"].filter.macrolocal_cluster_to_ids,["4036"]);
 assert.deepEqual(p.stocks.skus,["2686526088"]);
 assert.equal(p["finance-day"].date,"2026-12-15");
});
test("invalid inputs are rejected",()=>{
 for(const args of [["2026-12-16","2026-12-16","2686526088","4036"],["2026-02-30","2026-12-16","2686526088","4036"],["2026-12-01","2026-12-15","x","4036"]]) assert.throws(()=>buildProbePayloads(...args,now));
});
