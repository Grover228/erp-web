// Shared format, no secret, normal Web Crypto HMAC-SHA256. Signed only after actual Ozon calculation.
const te=new TextEncoder(),td=new TextDecoder();
const enc=x=>btoa(String.fromCharCode(...new Uint8Array(x))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const dec=x=>Uint8Array.from(atob(x.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-x.length%4)%4)),c=>c.charCodeAt(0));
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pick=/^\d{1,24}$/;
const int=n=>Number.isSafeInteger(n)&&n>=0&&n<=100000000;
const ids=new Set(['hat-58','wipes-3','wipes-5','shorts']);
function validate(p,now){
 if(p?.v!==1||!uuid.test(p.sub)||!uuid.test(p.jti)||p.aud!=='streetstream-order-draft'||!Number.isSafeInteger(p.iat)||!Number.isSafeInteger(p.exp)||p.exp<=now||p.iat>now+30||p.exp-p.iat>600||p.exp<=p.iat)throw Error('invalid proof');
 if(!pick.test(p.pickupId)||typeof p.pickupAddress!=='string'||!p.pickupAddress.trim()||p.pickupAddress.length>512)throw Error('invalid pickup');
 if(!Array.isArray(p.items)||!p.items.length||p.items.length>10||new Set(p.items.map(i=>i.id)).size!==p.items.length||p.items.some(i=>!ids.has(i.id)||!Number.isInteger(i.quantity)||i.quantity<1||i.quantity>20))throw Error('invalid items');
 if(!int(p.goodsKopecks)||p.goodsKopecks<=0||!int(p.deliveryKopecks)||!int(p.totalKopecks)||p.totalKopecks!==p.goodsKopecks+p.deliveryKopecks||!Array.isArray(p.deliveries)||!p.deliveries.length||p.deliveries.length>10||p.deliveries.some(d=>!Number.isFinite(Date.parse(d.from))||!Number.isFinite(Date.parse(d.to))||Date.parse(d.from)>Date.parse(d.to)||d.schema!=='FBS'))throw Error('invalid quote');
 if(p.recipientSource!==undefined&&p.recipientSource!=='auth_verified'&&p.recipientSource!=='owner_authorized_pilot')throw Error('invalid source');
 if(p.recipientSource==='owner_authorized_pilot'&&!/^[a-f0-9]{64}$/.test(p.contactHmac||''))throw Error('invalid contact proof');
 return p;
}
async function hmacKey(keyHex){if(typeof keyHex!=='string'||! /^[a-f0-9]{64}$/.test(keyHex))throw Error('invalid key');return crypto.subtle.importKey('raw',Uint8Array.from(keyHex.match(/../g),b=>parseInt(b,16)),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);}
export function normalizeContact(value){let p=String(value??'').replace(/[^0-9]/g,'');if(p.length===11&&p[0]==='8')p='7'+p.slice(1);return /^7\d{10}$/.test(p)?p:null;}
export async function contactHmac(phone,keyHex){if(!/^7\d{10}$/.test(phone))throw Error('invalid contact');const key=await hmacKey(keyHex);return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,te.encode('owner-contact:v1:'+phone))),b=>b.toString(16).padStart(2,'0')).join('');}
export async function signQuote(payload,keyHex,now=Math.floor(Date.now()/1000)){
 const p=validate({...payload,v:1,aud:'streetstream-order-draft',iat:now,exp:now+600,jti:crypto.randomUUID()},now);const message=enc(te.encode(JSON.stringify(p)));const key=await hmacKey(keyHex);const sig=Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,te.encode(message))),b=>b.toString(16).padStart(2,'0')).join('');return message+'.'+sig;
}
export async function verifyQuote(proof,keyHex,subject,now=Math.floor(Date.now()/1000)){
 if(typeof proof!=='string'||proof.length>10000||! /^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/.test(proof)||!uuid.test(subject))throw Error('invalid proof');
 const [message,sig]=proof.split('.');const key=await hmacKey(keyHex);if(!await crypto.subtle.verify('HMAC',key,Uint8Array.from(sig.match(/../g),b=>parseInt(b,16)),te.encode(message)))throw Error('invalid signature');
 const p=validate(JSON.parse(td.decode(dec(message))),now);if(p.sub!==subject)throw Error('wrong customer');if(p.recipientSource!==undefined&&p.recipientSource!=='auth_verified'&&p.recipientSource!=='owner_authorized_pilot')throw Error('invalid source');
 if(p.recipientSource==='owner_authorized_pilot'&&!/^[a-f0-9]{64}$/.test(p.contactHmac||''))throw Error('invalid contact proof');
 return p;
}
export function draftRow(quote,user,name){const n=typeof name==='string'?name.trim().replace(/\s+/g,' '):'';const phone=String(user?.phone??'').replace(/^\+/,'');if(!n||n.length>120||/[\u0000-\u001f\u007f]/.test(n)||!user?.phone_confirmed_at||!Number.isFinite(Date.parse(user.phone_confirmed_at))||!/^7\d{10}$/.test(phone)||user.id!==quote.sub)throw Error('verified contact required');return{user_id:user.id,quote_id:quote.jti,status:'test_awaiting_payment',items:quote.items,pickup_id:quote.pickupId,pickup_address:quote.pickupAddress,recipient_name:n,recipient_phone:phone,goods_kopecks:quote.goodsKopecks,delivery_kopecks:quote.deliveryKopecks,deliveries:quote.deliveries};}
