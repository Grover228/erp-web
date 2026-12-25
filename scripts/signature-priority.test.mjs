import test from "node:test";
import assert from "node:assert/strict";
import {summarizeSignaturePriority,signatureUpdText} from "../src/pages/signaturePriority.mjs";
const upd={id:"doc",selection_id:"s",status:"ready_to_sign",edo_id:"remote",upstream_status:0};
test("red only for a known positive amount; codes and docs separate",()=>{
 assert.deepEqual(summarizeSignaturePriority({awaitingSignature:0},[]),{codes:0,updCount:0,updExact:true,important:false,unknown:false});
 assert.equal(summarizeSignaturePriority({awaitingSignature:42},[]).important,true);
 const s=summarizeSignaturePriority(null,[upd]);assert.equal(s.important,true);assert.equal(s.codes,null);assert.equal(s.updCount,1);
 assert.equal(summarizeSignaturePriority(null,null).important,false);
});
test("invalid, duplicate, needs_review never shown as ready",()=>{
 for(const list of [[{...upd,status:"needs_review"}],[{...upd,edo_id:null}],[upd,{...upd,id:"other"}]])assert.equal(summarizeSignaturePriority({awaitingSignature:0},list).important,false);
 assert.equal(signatureUpdText(summarizeSignaturePriority(null,null)),"—");
});
test("limited feed cannot certify zero or full count",()=>{
 const rows=Array.from({length:499},(_,i)=>({...upd,id:"x"+i,selection_id:"x"+i,status:"sent"}));
 assert.equal(signatureUpdText(summarizeSignaturePriority({awaitingSignature:0},[...rows,upd])),"≥1");
 assert.equal(signatureUpdText(summarizeSignaturePriority({awaitingSignature:0},[...rows,{...upd,status:"sent"}])),"—");
});
