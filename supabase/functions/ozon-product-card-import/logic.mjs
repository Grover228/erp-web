export const draft = {
  "offer_id": "gauze-20x20-4l-3pcs",
  "name": "Салфетки марлевые СТРИТСТРИМ для кухни и уборки, 20×20 см, 4 слоя, 3 шт.",
  "description": "Комплект из трёх многоразовых марлевых салфеток для кухни и бытовой уборки. Каждая салфетка размером 20×20 см состоит из четырёх слоёв хлопковой марли. Края обработаны чёрным оверлоком. Подходят для протирания столешниц, столов и других бытовых поверхностей. Не предназначены для медицинского применения.",
  "price": "299",
  "currency_code": "RUB",
  "depth": 300,
  "width": 200,
  "height": 10,
  "dimension_unit": "mm",
  "weight": 50,
  "weight_unit": "g"
};

export function positive(v){if(!Number.isSafeInteger(v)||v<=0)throw Error("Некорректный идентификатор");return v;}

export function categories(nodes,parent=0,trail=[],out=[]){if(!Array.isArray(nodes))throw Error("Неизвестный формат дерева Ozon");for(const n of nodes){if(n.disabled)continue;const category=n.description_category_id||parent;const path=[...trail,n.category_name||n.type_name||""].filter(Boolean);if(n.type_id&&category)out.push({description_category_id:category,type_id:n.type_id,label:path.join(" / ")});if(Array.isArray(n.children))categories(n.children,category,path,out);}return out;}

export function requiredMissing(attrs,values){const filled=new Map(values.map(x=>[x.id,x]));return attrs.filter(a=>a.is_required&&!filled.get(a.id)?.values?.length).map(a=>a.name);}

export function buildItem(draft,category,attributes,images,vat){if(!Array.isArray(images)||images.length<1||images.length>15||images.some(x=>typeof x!=="string"||!/^https:\/\/[^\s]+$/.test(x)))throw Error("Нужны прямые HTTPS-ссылки на корректные фото товара");if(!["0","0.05","0.07","0.1","0.2","0.22"].includes(vat))throw Error("Не подтверждена ставка НДС");const {description,...item}=draft;return {...item,description_category_id:positive(category.description_category_id),type_id:positive(category.type_id),attributes,images,primary_image:images[0],vat};}

export function normalizeMarking(attributes){return attributes.map(a=>{if(a.id!==23536)return a;if(a.values.length!==1)throw Error("Для маркировки выберите одно значение: да или нет");const raw=a.values[0].value;const v=String(raw).trim().toLowerCase();if(!["true","false","да","нет","yes","no"].includes(v))throw Error("Для маркировки выберите да или нет");return {...a,values:[{value:["true","да","yes"].includes(v)?"true":"false"}]};});}
export function markingPatch(offer,rows,value){if(!Array.isArray(rows)||rows.length!==1||rows[0].offer_id!==offer)throw Error("Не найден единственный товар с этим артикулом");if(!["true","false"].includes(value))throw Error("Не подтверждено значение маркировки");return {items:[{offer_id:offer,attributes:[{id:23536,complex_id:0,values:[{value}]}]}]};}
