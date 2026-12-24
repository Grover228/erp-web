// Public UI never submits a customer's telephone or a purchase while delivery is in pilot.
export function initDeliveryPickup({message}){
 const $=id=>document.getElementById(id),map=$('delivery-map'),list=$('delivery-points'),status=$('delivery-status'),search=$('delivery-address');
 let points=[],selected=null,generation=0;
 function select(point){selected=point;status.textContent='Выбран: '+point.address;message('Пункт выдачи выбран. Доставка и оплата пока не подтверждены.');render();}
 function render(){
  const q=search.value.trim().toLocaleLowerCase('ru-RU');const visible=points.filter(p=>(p.address+' '+p.name).toLocaleLowerCase('ru-RU').includes(q));
  list.replaceChildren();map.replaceChildren();map.hidden=!visible.length;
  if(visible.length){
   const latMin=Math.min(...visible.map(p=>p.lat)),latMax=Math.max(...visible.map(p=>p.lat)),lonMin=Math.min(...visible.map(p=>p.long)),lonMax=Math.max(...visible.map(p=>p.long));
   // Coordinate diagram, not a street map: no fabricated roads or third-party map calls.
   const label=document.createElement('small');label.className='delivery-map-label';label.textContent='Схема ПВЗ (без улиц)';map.append(label);
   visible.forEach((p,i)=>{
    const m=document.createElement('button');m.className='delivery-marker';m.type='button';m.textContent=String(i+1);m.title=p.address;m.setAttribute('aria-label',p.address);m.setAttribute('aria-pressed',String(selected?.id===p.id));
    m.style.left=(10+((p.long-lonMin)/(lonMax-lonMin||1))*80)+'%';m.style.top=(18+((latMax-p.lat)/(latMax-latMin||1))*66)+'%';m.onclick=()=>select(p);map.append(m);
   });
  }
  visible.forEach((p,i)=>{
   const btn=document.createElement('button');btn.type='button';btn.className='delivery-point';btn.setAttribute('aria-pressed',String(selected?.id===p.id));btn.textContent=(i+1)+'. '+p.address+' · '+p.distanceKm.toLocaleString('ru-RU')+' км';btn.onclick=()=>select(p);list.append(btn);
  });
  if(points.length&&!visible.length){const p=document.createElement('p');p.textContent='Среди найденных пунктов нет такого адреса.';list.append(p);}
 }
 async function load(lat,long){
  const gen=++generation;points=[];selected=null;render();status.textContent='Получаем пункты Ozon…';try{
   const r=await fetch('/api/ozon-delivery',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'points',lat,long})});
   const data=await r.json();if(gen!==generation)return;
   if(!r.ok||!data.ok||!Array.isArray(data.points)){status.textContent='Получение ПВЗ пока недоступно. Попробуйте позже.';return;}
   points=data.points.filter(p=>typeof p.id==='string'&&typeof p.address==='string'&&Number.isFinite(p.lat)&&Number.isFinite(p.long)&&Number.isFinite(p.distanceKm));render();status.textContent=points.length?'Выберите пункт выдачи из списка.':'Рядом не найдено доступных пунктов.';
  }catch{if(gen===generation)status.textContent='Нет связи с доставкой. Попробуйте позже.';}
 }
 $('delivery-nearby').onclick=()=>{if(!navigator.geolocation){status.textContent='Геолокация недоступна. Выберите город.';return;}const gen=++generation;status.textContent='Определяем местоположение…';navigator.geolocation.getCurrentPosition(p=>{if(gen===generation)void load(p.coords.latitude,p.coords.longitude)},()=>{if(gen===generation)status.textContent='Не удалось определить место. Выберите город.'},{enableHighAccuracy:false,timeout:10000,maximumAge:60000})};
 $('delivery-saransk').onclick=()=>void load(54.183,45.175);
 search.addEventListener('input',render);return {selected:()=>selected};
}
