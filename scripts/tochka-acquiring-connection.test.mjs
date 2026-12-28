import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {CONNECTION_SECTIONS} from "../src/pages/connectionsNavigation.mjs";
test("Tochka form belongs to integrations; transient input only; no payment methods",()=>{
 assert.ok(CONNECTION_SECTIONS.includes("tochka"));
 const panel=fs.readFileSync("src/pages/TochkaAcquiringConnection.tsx","utf8"),center=fs.readFileSync("src/pages/ConnectionsCenter.tsx","utf8");
 assert.match(center,/active===section&&section==="tochka"&&<TochkaAcquiringConnection/);
 assert.match(panel,/type="password"/);assert.match(panel,/token.current.value="";clientId.current.value=""/);
 assert.doesNotMatch(panel,/localStorage|sessionStorage|console\.|create_payment|refund|paymentLink/);
 const edge=fs.readFileSync("supabase/functions/ozon-api-connections/tochka-handler.ts","utf8");
 assert.match(edge,/resolveVerifiedIdentity\(data.user.id,admins,ownerEvidence,sellerEvidence\)/);assert.match(edge,/chz_mod_registration_attempts/);assert.match(edge,/edo_lite_supply_upd/);assert.doesNotMatch(edge,/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9]{12}/);
 assert.doesNotMatch(edge,/console\.|plaintext|decrypted_secret/);
 const migration=fs.readFileSync("supabase/migrations/20261228140100_tochka_acquiring_key_vault.sql","utf8");
 assert.match(migration,/enable row level security/);assert.match(migration,/vault.create_secret/);
 assert.match(migration,/revoke all on function.*from public,anon,authenticated/);
 assert.doesNotMatch(migration,/vault.decrypted_secrets/);
});
