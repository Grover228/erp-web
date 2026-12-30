// Exact OAuth redirect only. Never exchanges or returns an access/refresh token.
// The popup hands transient authorization code to the live authenticated ERP window.
import {randomBytes} from 'node:crypto';
const origin='https://streetstream.ru';
const callback='/api/vk-oauth-callback';
const script=String.raw`
(function(){
 'use strict';
 const p=new URLSearchParams(location.search), origin='https://streetstream.ru';
 const one=k=>p.getAll(k).length===1?p.get(k):null;
 const state=one('state'), code=one('code'), device=one('device_id');
 const goodState=typeof state==='string'&&/^[A-Za-z0-9_-]{43}$/.test(state);
 const valid=goodState&&typeof code==='string'&&/^[A-Za-z0-9._~-]{1,4096}$/.test(code)&&typeof device==='string'&&/^[A-Za-z0-9._~-]{1,512}$/.test(device);
 // Remove transient values from address and history before notifying ERP.
 history.replaceState(null,'',location.pathname);
 if(!goodState){document.getElementById('result').textContent='Вернитесь в ERP и начните подключение заново.';return}
 const payload=p.has('error')||!valid?{type:'vk-user-oauth-callback',state,error:true}:{type:'vk-user-oauth-callback',state,code,device_id:device};
 // VK may sever window.opener on cross-origin navigation. Same-origin, unpredictable state channel survives.
 if(typeof BroadcastChannel==='function'){const channel=new BroadcastChannel('erp-vk-user-oauth-'+state);channel.postMessage(payload);channel.close()}
 if(window.opener)window.opener.postMessage(payload,origin);
 document.getElementById('result').textContent='Вернитесь в ERP для результата подключения.';
 window.close();
})();
`;
export function GET(req){
 const u=new URL(req.url);
 const h={'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store, private','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'};
 if(u.origin!==origin||u.pathname!==callback||u.search.length>10000)return new Response('Недопустимый адрес возврата.',{status:400,headers:h});
 // No incoming query data is interpolated in HTML. A nonce restricts script to this static block.
 const nonce=randomBytes(18).toString('base64');
 return new Response('<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Возврат в ERP</title><p id="result">Завершаем возврат в ERP…</p><script nonce="'+nonce+'">'+script+'</script></html>',{status:200,headers:{...h,'Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}});
}
