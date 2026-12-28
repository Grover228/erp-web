import test from "node:test";
import assert from "node:assert/strict";
import {X509Certificate} from "node:crypto";
import {certs} from "./tochka-ca.ts";
import {createBankTransport} from "./tochka-bank-transport.mjs";
test("official Russian Trusted CA public certificates are pinned and chain verified",()=>{
 const [root,sub]=certs.map(x=>new X509Certificate(x));
 assert.equal(root.fingerprint256,"D2:6D:2D:02:31:B7:C3:9F:92:CC:73:85:12:BA:54:10:35:19:E4:40:5D:68:B5:BD:70:3E:97:88:CA:8E:CF:31");
 assert.equal(sub.fingerprint256,"BB:BD:E2:10:3E:79:0B:99:9E:C6:2B:D0:3C:F6:25:A5:A2:E7:C3:16:E1:0A:FE:6A:49:0E:ED:EA:D8:B3:FD:9B");
 assert.equal(sub.verify(root.publicKey),true);
});
test("bank transport adds CA only for two fixed GETs, never routes credentials to another origin or payment",async()=>{
 const calls=[];let made=0,closed=0;
 const client={close:()=>closed++};
 const bank=createBankTransport(certs,opts=>{assert.deepEqual(opts,{caCerts:certs});made++;return client},async(url,opts)=>{assert.equal(opts.client,client);calls.push(url);return new Response(JSON.stringify({ok:true}))});
 const valid={method:"GET",redirect:"error",headers:{Authorization:"Bearer synthetic"}};
 for(const url of ["https://example.com/uapi/open-banking/v1.0/customers","http://enter.tochka.com/uapi/open-banking/v1.0/customers","https://enter.tochka.com/uapi/acquiring/v1.0/payments","https://enter.tochka.com/uapi/acquiring/v1.0/retailers?customerCode=bad&next=elsewhere","https://enter.tochka.com/uapi/open-banking/v1.0/customers?x=1","https://enter.tochka.com/uapi/acquiring/v1.0/retailers?customerCode=123456789&customerCode=123456789"])await assert.rejects(bank.fetch(url,valid));
 await assert.rejects(bank.fetch("https://enter.tochka.com/uapi/open-banking/v1.0/customers",{...valid,method:"POST"}));
 assert.equal(made,0);
 for(const url of ["https://enter.tochka.com/uapi/open-banking/v1.0/customers","https://enter.tochka.com/uapi/acquiring/v1.0/retailers?customerCode=123456789"]){const r=await bank.fetch(url,valid);assert.equal((await r.json()).ok,true)}
 assert.equal(made,1);assert.equal(closed,0);bank.close();assert.equal(closed,1);assert.equal(calls.length,2);
});
