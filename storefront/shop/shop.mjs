import {confirmedPrices} from './direct/prices.mjs';
import {variants} from './catalog-variants.mjs';
import {destination} from './ozon-links.mjs';
const root=document.getElementById('catalog');const choices=new Map();
const node=(tag,text,cls)=>{const el=document.createElement(tag);if(text)el.textContent=text;if(cls)el.className=cls;return el};
function render(){root.replaceChildren();const categories=new Map();for(const v of variants){if(!categories.has(v.category))categories.set(v.category,new Map());const groups=categories.get(v.category);if(!groups.has(v.group))groups.set(v.group,[]);groups.get(v.group).push(v)}
for(const [category,groups] of categories){const section=node('section',undefined,'catalog-category');section.append(node('h2',category,'catalog-category-title'));const grid=node('div',undefined,'catalog-variant-grid');
for(const [group,items] of groups){const v=items.find(x=>x.id===choices.get(group))??items.find(x=>destination(x.article).exact)??items[0];choices.set(group,v.id);const dest=destination(v.article);const card=node('article',undefined,'card catalog-variant-card');const img=node('img');img.src=v.image;img.alt=v.label+' — фото категории';card.append(img,node('h3',v.label+' · '+v.color),node('small','Фото категории','variant-caption'));const sizes=node('div',undefined,'variant-size-choices');sizes.setAttribute('role','group');sizes.setAttribute('aria-label','Варианты размера');for(const item of items){const b=node('button',item.size,'variant-size');b.type='button';b.dataset.variantId=item.id;b.setAttribute('aria-pressed',String(item.id===v.id));b.onclick=()=>{choices.set(group,item.id);render();root.querySelector('[data-variant-id="'+CSS.escape(item.id)+'"]')?.focus()};sizes.append(b)}card.append(sizes);
const link=node('a',dest.exact?'Купить на Ozon':'Коллекция на Ozon','ozon-catalog-buy');link.href=dest.url;link.target='_blank';link.rel='noopener noreferrer';card.append(node('p',dest.exact?'Актуальные цена и наличие на Ozon.':'Точный вариант может быть недоступен. Посмотрите коллекцию.','variant-caption'),link);grid.append(card)}section.append(grid);root.append(section)}}
render();

if(confirmedPrices()){const direct=node('a','Салфетки напрямую от производителя','ozon-catalog-buy');direct.href='/shop/direct/';root.before(direct)}
