import assert from 'node:assert/strict';
const legacy=async function tinyBody(req){
 const n=Number(req.headers.get("Content-Length")??0);if(!Number.isFinite(n)||n<0||n>131072)throw Error("scope");
 const reader=req.body?.getReader();if(!reader)throw Error("scope");let size=0;const parts=[];
 try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>131072){await reader.cancel().catch(()=>{});throw Error("scope")}parts.push(part.value)}}finally{reader.releaseLock()}
 const all=new Uint8Array(size);let off=0;for(const part of parts){all.set(part,off);off+=part.length}
 const body=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(all));if((size>512||n>512)&&!['withdrawal_sign_submit','withdrawal_grey_sign_submit'].includes(body?.action))throw Error("scope");return body;
};
const fixed=async function tinyBody(req){
 const n=Number(req.headers.get("Content-Length")??0);if(!Number.isFinite(n)||n<0||n>131072)throw Error("scope");
 const reader=req.body?.getReader();if(!reader)throw Error("scope");let size=0;const parts=[];
 try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>131072){await reader.cancel().catch(()=>{});throw Error("scope")}parts.push(part.value)}}finally{reader.releaseLock()}
 const all=new Uint8Array(size);let off=0;for(const part of parts){all.set(part,off);off+=part.length}
 const body=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(all));if((size>512||n>512)&&!['withdrawal_sign_submit','withdrawal_grey_sign_submit','withdrawal_grey56_util_sign_submit','withdrawal_grey_buyout_sign_submit'].includes(body?.action))throw Error("scope");return body;
};
const allowed={
 withdrawal_sign_status:['action'],
 withdrawal_sign_begin:['action','id','manifestHash','certificate','explicitOwnerApproval'],
 withdrawal_sign_payload:['action','id','manifestHash','session','documentId'],
 withdrawal_sign_submit:['action','id','manifestHash','session','documentId','payloadHash','signature','proof'],
 withdrawal_sign_refresh:['action','id','manifestHash','documentId'],
 withdrawal_sign_diagnose:['action','id','manifestHash','documentId'],
 withdrawal_sign_close:['action','id','manifestHash','session']
};
const fixedGreyActions=Object.freeze(new Set(Object.keys(allowed).map(k=>k.replace('withdrawal_sign_','withdrawal_grey_sign_'))));
const fixedUtilActions=Object.freeze(new Set(Object.keys(allowed).map(k=>k.replace('withdrawal_sign_','withdrawal_grey56_util_sign_'))));
const fixedBuyoutActions=Object.freeze(new Set(Object.keys(allowed).map(k=>k.replace('withdrawal_sign_','withdrawal_grey_buyout_sign_'))));
function normalizeAction(action){if(fixedBuyoutActions.has(action))return action.replace('withdrawal_grey_buyout_sign_','withdrawal_sign_');if(fixedUtilActions.has(action))return action.replace('withdrawal_grey56_util_sign_','withdrawal_sign_');return fixedGreyActions.has(action)?action.replace('withdrawal_grey_sign_','withdrawal_sign_'):action}
function signingAction(body){
 const k=allowed[normalizeAction(body?.action)];
 return !!k&&Object.keys(body).length===k.length&&Object.keys(body).every(x=>k.includes(x));
}
function isSigningAction(action){return Object.hasOwn(allowed,action)||fixedGreyActions.has(action)||fixedUtilActions.has(action)||fixedBuyoutActions.has(action)}

const aliases=['withdrawal_sign_submit','withdrawal_grey_sign_submit','withdrawal_grey56_util_sign_submit','withdrawal_grey_buyout_sign_submit'];const make=(action,signature='A'.repeat(4096),extra={})=>({action,id:'id',manifestHash:'m',session:'s',documentId:'d',payloadHash:'p',signature,proof:{test:true},...extra});const req=(b,headers={})=>new Request('https://example.invalid',{method:'POST',headers,body:JSON.stringify(b)});let tests=0;for(const [i,a] of aliases.entries()){const b=make(a);assert(JSON.stringify(b).length>512);if(i>=2)await assert.rejects(legacy(req(b)),/scope/);else assert.deepEqual(await legacy(req(b)),b);assert.deepEqual(await fixed(req(b)),b);assert(isSigningAction(a));assert(signingAction(b));assert(!signingAction({...b,extra:true}));const {proof,...missing}=b;assert(!signingAction(missing));tests+=6}for(const a of ['withdrawal_sign_status','withdrawal_grey56_util_sign_payload','withdrawal_grey_buyout_sign_begin','unknown','withdrawal_grey_buyout_sign_submit_extra']){await assert.rejects(fixed(req(make(a))),/scope/);tests++}for(const a of aliases){await assert.rejects(fixed(req(make(a,'A'.repeat(131072)))),/scope/);await assert.rejects(fixed(req(make(a),{'Content-Length':'131073'})),/scope/);assert.deepEqual(await fixed(req({action:a})),{action:a});assert(!signingAction({action:a}));tests+=4} console.log('PASS '+tests+' body/action regressions');