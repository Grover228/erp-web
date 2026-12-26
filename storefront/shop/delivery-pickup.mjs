import L from 'leaflet';
const API='/api/ozon-delivery';
const rub=n=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:2}).format(n/100);
const formatDate=s=>new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short'}).format(new Date(s));
const norm=s=>String(s??'').toLocaleLowerCase('ru-RU').replaceAll('ё','е').replace(/[^а-яa-z0-9]+/g,' ').trim();
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e};
function safePoint(p){return p&&typeof p.id==='string'&&/^\d+$/.test(p.id)&&typeof p.address==='string'&&Number.isFinite(p.lat)&&Number.isFinite(p.long)&&Number.isFinite(p.distanceKm)}
export function initDeliveryPickup({message,cart,getSession,sendOtp,verifyOtp,saveDraft}){
 const $=id=>document.getElementById(id),dialog=$('delivery-dialog'),list=$('delivery-points'),mapEl=$('delivery-map'),mapStatus=$('delivery-map-status'),cityInput=$('delivery-city'),address=$('delivery-address'),choices=$('delivery-city-results');
 let map=null,tileLayer=null,markers=null,cities=[],cityPromise=null,points=[],clusters=[],draft=null,selected=null,quote=null,quoteSig='',previousCart='',apiState={pointsEnabled:false,quoteEnabled:false,phoneVerificationEnabled:false,draftEnabled:false},ownerPilot=false,statusPromise=null,statusAt=0,reqGeneration=0,quoteGeneration=0,searchTimer=null,didDefault=false,activeController=null,verifiedSession=null,otpPhone=null,tileFailed=false;const cache=new Map();
 async function api(body,{token,signal}={}){
  const h={'Content-Type':'application/json'};if(token)h.Authorization='Bearer '+token;
  const r=await fetch(API,{method:'POST',headers:h,body:JSON.stringify(body),signal});let d;try{d=await r.json()}catch{throw Error('delivery_unavailable')}if(!r.ok||!d.ok)throw Error(d.code||'delivery_unavailable');return d;
 }
 function messageRu(code){return ({delivery_pending:'Доставка ещё подключается. Корзина сохранена.',too_many_requests:'Слишком много запросов. Повторите чуть позже.',verified_phone_required:'Подтвердите номер телефона для расчёта.',pilot_contact_not_allowed:'Для этого теста разрешён только согласованный контактный номер.',buyer_delivery_unavailable:'Ozon пока не может доставить заказ на этот номер.',product_unavailable:'Не все товары доступно рассчитать через Ozon.',quote_unavailable:'Не удалось подтвердить доставку всех товаров. Попробуйте другой пункт.',delivery_unavailable:'Не удалось связаться с Ozon. Корзина сохранена.'})[code]||'Не удалось рассчитать доставку. Корзина сохранена.'}
 function cartLines(){return Object.entries(cart()).map(([id,quantity])=>({id,quantity})).filter(l=>Number.isInteger(l.quantity)&&l.quantity>0)}
 function sig(){return JSON.stringify({point:selected?.id,lines:cartLines(),contact:ownerPilot?ownerPhone():null})}
 function ownerPhone(){let p=$('delivery-owner-phone').value.replace(/\D/g,'');if(p.length===11&&p[0]==='8')p='7'+p.slice(1);return /^7\d{10}$/.test(p)?p:null;}
 function canCalculate(){return selected&&$('delivery-consent').checked&&(ownerPilot?!!ownerPhone():apiState.quoteEnabled&&!!verifiedSession?.user?.phone_confirmed_at);}
 function clearQuote(){quote=null;$('delivery-draft').hidden=true;$('delivery-draft-status').textContent='';quoteSig='';quoteGeneration++;$('delivery-quote').replaceChildren(el('p','Доставка: не рассчитана.'));$('delivery-calc').disabled=!canCalculate()}
 function updateCart(){const curr=JSON.stringify(cartLines());if(curr!==previousCart){previousCart=curr;clearQuote();if(selected&&$('delivery-consent').checked&&apiState.quoteEnabled&&verifiedSession?.user?.phone_confirmed_at)void calculate()}}
 function setSelected(point){selected=point;draft=point;clearQuote();$('delivery-selected').textContent=point.address;$('delivery-open').textContent='Изменить пункт выдачи';$('delivery-verification').hidden=false;updateVerification();message(apiState.quoteEnabled?'Пункт выбран. Можно рассчитать доставку.':'Пункт выбран. Расчёт доставки пока недоступен.');dialog.close();$('delivery-open').focus();}
 function setDraft(point){draft=point;$('delivery-selected-draft').textContent=point.address;$('delivery-choose').disabled=false;drawMarkers();renderList();}
 function resetDraft(){draft=selected;$('delivery-selected-draft').textContent=draft?.address||'Выберите пункт на карте или в списке.';$('delivery-choose').disabled=!draft}
 function showQuote(q){$('delivery-quote').replaceChildren(el('p','Товары: '+rub(q.goodsKopecks)),el('p','Доставка: '+rub(q.deliveryKopecks)),el('strong','Предварительный итог: '+rub(q.totalKopecks),'delivery-total'),el('p','Срок доставки: '+q.deliveries.map(d=>formatDate(d.from)+' — '+formatDate(d.to)).join('; ')),el('small','Предварительный расчёт Ozon.')); }
 async function updateVerification(){
  verifiedSession=await getSession().catch(()=>null);
  ownerPilot=false;if(verifiedSession?.access_token){try{const status=await api({action:'owner-status'},{token:verifiedSession.access_token});ownerPilot=status.ownerPilot===true}catch{}}
  const confirmed=Boolean(verifiedSession?.user?.phone_confirmed_at&&verifiedSession?.user?.phone);
  $('delivery-owner-contact').hidden=!ownerPilot;
  $('delivery-contact-heading').textContent=ownerPilot?'Контакт для тестового заказа':'Телефон для расчёта';
  $('delivery-contact-description').textContent=ownerPilot?'Номер используется для расчёта Ozon и сохраняется в вашем тестовом черновике только после нажатия «Сохранить тестовый заказ».':'Ozon проверяет доступность доставки и рассчитывает стоимость для подтверждённого номера.';
  $('delivery-consent-label').textContent=ownerPilot?'Разрешаю использовать мой контактный номер для расчёта Ozon и тестового черновика.':'Разрешаю передать подтверждённый номер Ozon для расчёта доставки.';
  if(ownerPilot)message('Пункт выбран. Введите контакт для тестового расчёта.');
  $('delivery-phone-form').hidden=ownerPilot||confirmed||!apiState.phoneVerificationEnabled;
  $('delivery-code-box').hidden=!otpPhone;
  $('delivery-verification-status').textContent=ownerPilot?'Доступен отдельный тестовый заказ с разрешённым контактным номером.':confirmed?'Номер подтверждён.':apiState.phoneVerificationEnabled?'Подтвердите свой номер через СМС.':'Проверка номера пока не подключена. Пункт выдачи можно выбрать без регистрации.';
  $('delivery-calc').disabled=!canCalculate();
 }
 async function calculate(){
  if(!canCalculate()||!cartLines().length)return;
  const mySig=sig(),id=++quoteGeneration;quote=null;$('delivery-draft').hidden=true;$('delivery-draft-status').textContent='';$('delivery-quote').textContent='Получаем точную предварительную стоимость Ozon…';
  try{const session=await getSession();if(!session?.access_token||(!ownerPilot&&!session.user?.phone_confirmed_at))throw Error('verified_phone_required');
   if(quoteGeneration!==id||sig()!==mySig||!canCalculate())return;
   const data=await api({action:ownerPilot?'owner-quote':'quote',pointId:selected.id,lines:cartLines(),phoneConsent:true,...(ownerPilot?{pilotPhone:ownerPhone()}: {})},{token:session.access_token});
   if(quoteGeneration!==id||sig()!==mySig)return;
   const q=data.quote;if(!q||q.estimated!==true||q.currency!=='RUB'||![q.goodsKopecks,q.deliveryKopecks,q.totalKopecks].every(Number.isSafeInteger)||q.totalKopecks!==q.goodsKopecks+q.deliveryKopecks||!Array.isArray(q.deliveries)||!q.deliveries.length)throw Error('quote_unavailable');
   quote={...q,draftProof:typeof data.draftProof==='string'?data.draftProof:null};quoteSig=mySig;showQuote(q);$('delivery-draft').hidden=!((ownerPilot||apiState.draftEnabled)&&quote.draftProof);
  }catch(e){if(quoteGeneration===id)$('delivery-quote').textContent=messageRu(e?.message)}
 }
 async function refreshStatus(){
  if(statusPromise)return statusPromise;
  if(statusAt&&Date.now()-statusAt<30000)return apiState;
  const request=api({action:'status'}).then(d=>{apiState={pointsEnabled:d.pointsEnabled===true,quoteEnabled:d.quoteEnabled===true,phoneVerificationEnabled:d.phoneVerificationEnabled===true,draftEnabled:d.draftEnabled===true};statusAt=Date.now();return apiState}).catch(()=>{apiState={pointsEnabled:false,quoteEnabled:false,phoneVerificationEnabled:false,draftEnabled:false};statusAt=0;ownerPilot=false;clearQuote();return apiState}).finally(()=>{if(statusPromise===request)statusPromise=null});
  statusPromise=request;return request;
 }
 async function loadCities(){
  if(!cityPromise)cityPromise=fetch('/shop/cities-ru.json',{cache:'force-cache'}).then(r=>{if(!r.ok)throw Error();return r.json()}).then(c=>{cities=c;return c}).catch(()=>{cityPromise=null;return []});
  return cityPromise;
 }
 function citySuggestions(){
  const q=norm(cityInput.value);choices.replaceChildren();if(!q){choices.hidden=true;return}
  const found=cities.filter(c=>norm(c[0]).startsWith(q)||(c[5]??[]).some(a=>norm(a).startsWith(q))).slice(0,9);
  for(const c of found){const b=el('button',c[0],'delivery-city-choice');b.type='button';b.addEventListener('click',()=>{cityInput.value=c[0];choices.hidden=true;address.value='';selectCity(c[1],c[2]);});choices.append(b)}
  if(!found.length)choices.append(el('p','Город не найден. Можно выбрать местоположение на карте.'));
  choices.hidden=false;
 }
 function initMap(){
  if(map)return;
  $('delivery-map-placeholder')?.remove();
  map=L.map(mapEl,{zoomControl:true,attributionControl:true,scrollWheelZoom:false,minZoom:10,maxZoom:19});
  // Only map tiles for the visible viewport; no prefetch. Browser referrer and cache retained.
  tileLayer=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',updateWhenIdle:true,keepBuffer:1,referrerPolicy:'strict-origin-when-cross-origin'}).addTo(map);
  tileLayer.on('tileerror',()=>{tileFailed=true;mapStatus.textContent='Карта временно недоступна. Пункты можно выбрать в списке.'});
  markers=L.layerGroup().addTo(map);
  map.on('moveend',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(loadViewport,450)});
 }
 function selectCity(lat,long){initMap();activeController?.abort();reqGeneration++;points=[];clusters=[];draft=null;$('delivery-selected-draft').textContent='Выберите пункт на карте или в списке.';$('delivery-choose').disabled=true;list.replaceChildren(el('p','Загрузка пунктов Ozon…'));drawMarkers();map.setView([lat,long],15);didDefault=true;map.invalidateSize();clearTimeout(searchTimer);searchTimer=setTimeout(loadViewport,350);}
 function markerFor(p,isSelected){let marker=L.circleMarker([p.lat,p.long],{radius:isSelected?10:7,color:isSelected?'#123b85':'#fff',weight:isSelected?3:2,fillColor:isSelected?'#194eae':'#236cdb',fillOpacity:1}).addTo(markers);const label=el('span',p.address);marker.bindTooltip(label,{direction:'top'});marker.on('click',()=>setDraft(p));}
 function drawMarkers(){if(!map||!markers)return;markers.clearLayers();for(const c of clusters){if(!Number.isFinite(c.lat)||!Number.isFinite(c.long)||!Number.isInteger(c.count)||c.count<2)continue;const mark=L.circleMarker([c.lat,c.long],{radius:16,color:'#fff',weight:2,fillColor:'#4774bd',fillOpacity:.9}).addTo(markers);mark.bindTooltip(el('span',String(c.count)),{permanent:true,direction:'center',className:'delivery-cluster-label'});mark.on('click',()=>map.setView([c.lat,c.long],Math.min(19,map.getZoom()+2)));}
  for(const p of points)markerFor(p,draft?.id===p.id);
 }
 function renderList(){
  const q=norm(address.value);const visible=points.filter(p=>!q||q.split(' ').every(word=>norm(p.address).includes(word)));
  list.replaceChildren();for(const p of visible){const b=el('button',null,'delivery-point');b.type='button';b.setAttribute('aria-pressed',String(draft?.id===p.id));b.append(el('strong',p.address),el('small','Пункт Ozon · '+p.distanceKm.toLocaleString('ru-RU')+' км от центра карты'));b.onclick=()=>{setDraft(p);map?.panTo([p.lat,p.long],{animate:false})};list.append(b)}
  if(!visible.length)list.append(el('p',q?'Адрес не найден в текущей области. Сместите карту к нужной улице.':map&&map.getZoom()<14?'Приблизьте карту, чтобы увидеть отдельные пункты.':'Нет доступных пунктов в текущей области.'));
 }
 async function loadViewport(){
  if(!map||!dialog.open)return;const st=await refreshStatus();if(!st.pointsEnabled){mapStatus.textContent='Получение ПВЗ пока недоступно. Корзина сохранена.';return}
  const center=map.getCenter(),zoom=map.getZoom(),lat=Math.round(center.lat*1000)/1000,long=Math.round(center.lng*1000)/1000,key=[lat,long,zoom].join(':');const requestId=++reqGeneration;
  activeController?.abort();const found=cache.get(key);
  if(found&&found.expires>Date.now()){points=found.points;clusters=found.clusters;renderList();drawMarkers();mapStatus.textContent=tileFailed?'Карта недоступна. Используйте список.':points.length?'Выберите пункт.':'Приблизьте карту.';return}
  const controller=new AbortController();activeController=controller;mapStatus.textContent='Загрузка пунктов Ozon…';
  try{const data=await api({action:'points',lat,long,zoom},{signal:controller.signal});if(requestId!==reqGeneration)return;
   points=Array.isArray(data.points)?data.points.filter(safePoint):[];clusters=Array.isArray(data.clusters)?data.clusters:[];
   if(cache.size>=80)cache.delete(cache.keys().next().value);cache.set(key,{expires:Date.now()+120000,points,clusters});renderList();drawMarkers();mapStatus.textContent=tileFailed?'Карта недоступна. Используйте список.':points.length?'Выберите пункт.':clusters.length?'Приблизьте карту.':'Пункты не найдены.';
  }catch(e){if(e?.name==='AbortError'||requestId!==reqGeneration)return;mapStatus.textContent=messageRu(e?.message);/* retain last successful list and cart */}
 }
 async function open(){
  resetDraft();dialog.showModal();document.body.classList.add('delivery-dialog-open');
  await loadCities();await refreshStatus();
  if(!didDefault){cityInput.value='Саранск';const c=cities.find(x=>x[0]==='Саранск');if(c)selectCity(c[1],c[2]);else{initMap();map.setView([54.183,45.175],15);didDefault=true;}}
  map?.invalidateSize();clearTimeout(searchTimer);searchTimer=setTimeout(loadViewport,350);cityInput.focus();
 }
 $('delivery-open').onclick=()=>void open();for(const id of ['delivery-back','delivery-close'])$(id).onclick=()=>dialog.close();
 dialog.addEventListener('close',()=>{document.body.classList.remove('delivery-dialog-open');activeController?.abort();clearTimeout(searchTimer);$('delivery-open').focus()});
 cityInput.addEventListener('input',()=>void loadCities().then(citySuggestions));cityInput.addEventListener('focus',()=>void loadCities().then(citySuggestions));
 address.addEventListener('input',renderList);$('delivery-choose').onclick=()=>{if(draft)setSelected(draft)};
 $('delivery-nearby').onclick=()=>{if(!navigator.geolocation){mapStatus.textContent='Геолокация недоступна. Выберите город.';return}mapStatus.textContent='Определяем приблизительное местоположение…';navigator.geolocation.getCurrentPosition(p=>{cityInput.value='Рядом со мной';selectCity(Math.round(p.coords.latitude*1000)/1000,Math.round(p.coords.longitude*1000)/1000)},()=>{mapStatus.textContent='Не удалось определить местоположение. Выберите город.'},{enableHighAccuracy:false,timeout:9000,maximumAge:60000})};
 $('delivery-owner-phone').oninput=clearQuote;
 $('delivery-consent').onchange=()=>{clearQuote();void updateVerification()};$('delivery-calc').onclick=()=>void calculate();
 $('delivery-send-code').onclick=async()=>{if(!apiState.phoneVerificationEnabled)return;let p=$('delivery-phone').value.replace(/\D/g,'');if(p.length===11&&p[0]==='8')p='7'+p.slice(1);if(!/^7\d{10}$/.test(p)){$('delivery-verification-status').textContent='Введите российский номер.';return}const btn=$('delivery-send-code');btn.disabled=true;try{await sendOtp('+'+p);otpPhone='+'+p;$('delivery-code-box').hidden=false;$('delivery-verification-status').textContent='Введите код из СМС.'}catch{$('delivery-verification-status').textContent='Не удалось отправить код. Попробуйте позже.'}finally{btn.disabled=false}};
 $('delivery-verify-code').onclick=async()=>{const c=$('delivery-code').value.trim();if(!otpPhone||!/^\d{4,8}$/.test(c))return;try{verifiedSession=await verifyOtp(otpPhone,c);$('delivery-code').value='';$('delivery-phone').value='';otpPhone=null;await updateVerification();if($('delivery-consent').checked)void calculate()}catch{$('delivery-verification-status').textContent='Не удалось подтвердить код.'}};
 $('delivery-save-draft').onclick=async()=>{if((!ownerPilot&&!apiState.draftEnabled)||!quote?.draftProof||quoteSig!==sig())return;const name=$('delivery-recipient-name').value.trim();if(!name||name.length>120){$('delivery-draft-status').textContent='Укажите имя получателя.';return}const button=$('delivery-save-draft');button.disabled=true;try{const session=await getSession();if(!session?.access_token||(!ownerPilot&&!session.user?.phone_confirmed_at))throw Error();const d=await saveDraft(quote.draftProof,name,session.access_token,ownerPilot?ownerPhone():null);if(!d?.ok||!d.draft?.id||d.draft.status!=='test_awaiting_payment')throw Error();$('delivery-draft-status').textContent='Тестовый заказ сохранён: '+d.draft.id.slice(0,8)+'.';}catch{$('delivery-draft-status').textContent='Черновик не сохранён. Корзина сохранена.';}finally{button.disabled=false}};
 return {open:()=>void open(),selected:()=>selected,focusQuote:()=>{$('delivery-verification').scrollIntoView({behavior:'smooth'});void updateVerification()},updateCart};
}
