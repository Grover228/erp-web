// Node test uses lxml as independent strict parser. No external calls.
const fs=require("node:fs"),path=require("node:path"),{spawnSync}=require("node:child_process");
const assert=require("node:assert/strict");
function parse(source){
 const python=spawnSync("python",["-c",`import sys,json
from lxml import etree
doc=etree.fromstring(sys.stdin.read().encode("utf-8"),parser=etree.XMLParser(encoding="utf-8",resolve_entities=False,no_network=True,recover=False))
def n(x): return {"tagName":str(x.tag),"attrs":dict(x.attrib),"textContent":"".join(x.itertext()),"children":[n(c) for c in x if isinstance(c.tag,str)]}
print(json.dumps(n(doc),ensure_ascii=False))`],{input:source,encoding:"utf8",maxBuffer:16*1024*1024});
 if(python.status!==0)throw Error("Invalid XML");
 function wrap(o){const children=o.children.map(wrap);return {...o,getAttribute:k=>o.attrs[k]||null,getElementsByTagName:t=>children.flatMap(x=>[...(x.tagName===t?[x]:[]),...x.getElementsByTagName(t)])}}
 const root=wrap(JSON.parse(python.stdout));return {documentElement:root,getElementsByTagName:t=>[...(root.tagName===t?[root]:[]),...root.getElementsByTagName(t)]};
}
(async()=>{
 const c=await import("../supabase/functions/_shared/edoLiteCore.mjs");
 const id="ON_NSCHFDOPPR_2BM-7704217370-1_2LT-12345678901_20261225_a0000000-0000-4000-8000-000000000001_0_1_0_0_0_00";
 const xml='<?xml version="1.0" encoding="UTF-8"?><Файл ИдФайл="'+id+'" ВерсФорм="5.03"><Документ Функция="ДОП"><СвСчФакт НомерДок="TEST-01" ДатаДок="25.12.2026"><СвПрод><ИдСв><СвИП ИННФЛ="123456789012"/></ИдСв></СвПрод><СвПокуп><ИдСв><СвЮЛУч ИННЮЛ="7704217370"/></ИдСв></СвПокуп></СвСчФакт><ТаблСчФакт><СведТов КолТов="2"><НомСредИдентТов><КИЗ>TEST-CODE-A</КИЗ><КИЗ>TEST-CODE-B</КИЗ></НомСредИдентТов></СведТов></ТаблСчФакт><ДопСвФХЖ1><ИнфПолФХЖ1><ТекстИнф Идентиф="номер_заказа" Значен="123456789"/></ИнфПолФХЖ1></ДопСвФХЖ1></Документ></Файл>';
 const bytes=new TextEncoder().encode(xml);let passed=0;const check=(condition,message)=>{if(!condition)throw Error(message);passed++};
 const fail=async fn=>{try{await fn()}catch{return true}return false};
 const m=await c.inspectUpd(bytes,id+".xml",parse);
 check(m.quantity===2&&m.codeCount===2,"quantity");
 check(c.canonicalFilename(bytes,parse)===id+".xml","canonical filename");
 check(await fail(()=>c.inspectUpd(bytes,"wrong.xml",parse)),"wrong filename");
 check(await fail(()=>c.inspectUpd(new TextEncoder().encode(xml.replace("TEST-CODE-B","TEST-CODE-A")),id+".xml",parse)),"duplicate rejected");
 check(await fail(()=>c.inspectUpd(new TextEncoder().encode(xml.replace('КолТов="2"','КолТов="3"')),id+".xml",parse)),"bad qty");
 check(await fail(()=>c.inspectUpd(new TextEncoder().encode(xml.replace("<Файл","<!DOCTYPE x><Файл")),id+".xml",parse)),"DTD blocked");
 const supply={orderNumber:"123456789",quantity:2,expectedCodes:["TEST-CODE-A","TEST-CODE-B"],sellerInn:"123456789012",recipientInn:"7704217370",completed:true};
 await c.confirmSupply(m,supply);check(true,"match");
 check(await fail(()=>c.confirmSupply(m,{...supply,expectedCodes:["TEST-CODE-A","OTHER"]})),"code mismatch");
 check(await fail(()=>c.confirmSupply(m,{...supply,completed:false})),"not completed");
 check(await fail(()=>c.confirmSupply(m,{...supply,orderNumber:"987654321"})),"wrong order");
 const id2="a0000000-0000-4000-8000-000000000002",calls=[];
 const mock=async(url,opts)=>{calls.push({url,opts});if(url.endsWith("/content"))return new Response(bytes);if(url.includes("?"))return Response.json({items:[{documents:[{id:id2,status:4}]}],has_next_page:false});return Response.json({id:id2})};
 const client=c.createEdoClient({mode:"sandbox",token:id2,fetcher:mock});
 check(await client.createDraft({filename:id+".xml",bytes})===id2,"draft");
 check(await c.sha256(await client.content(id2))===m.sha256,"exact bytes");
 check(await fail(()=>client.sign(id2,"AAAA",{confirmed:false,sendEnabled:true}))&&calls.length===2,"no signature without consent");
 check(await fail(()=>client.sign(id2,"AAAA",{confirmed:true,sendEnabled:false}))&&calls.length===2,"disabled send");
 await client.sign(id2,"AAAA",{confirmed:true,sendEnabled:true});check(calls.length===3&&calls[2].opts.headers["Content-Encoding"]==="base64","signature protocol");
 check((await client.status(id2,{recipientInn:"7704217370",createdFrom:1})).status==="recipient_signed","status read");
 check(c.mapEdoStatus(999)==="needs_review","unknown status");
 check(c.toBase64(c.fromBase64(c.toBase64(bytes)))===c.toBase64(bytes),"bytes roundtrip");
 console.log("Synthetic tests:",passed,"passed");
 if(process.argv[2]){
 const filename=path.basename(process.argv[2]),bytes=new Uint8Array(fs.readFileSync(process.argv[2]));
 const m=await c.inspectUpd(bytes,filename,parse);
 assert.equal(m.quantity,m.codeCount);if(process.env.ERP_EXPECTED_CODES_HASH)assert.equal(m.codesHash,process.env.ERP_EXPECTED_CODES_HASH);
 assert.equal(c.canonicalFilename(bytes,parse),filename);
 console.log("Real XML: "+m.quantity+" codes, encoding "+m.encoding+", canonical filename matches.");
 }
})().catch(e=>{console.error(e.message);process.exitCode=1});
