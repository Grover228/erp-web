// Stable section identifiers; old deep links remain valid.
export const groups=[
 {id:"home",label:"Обзор",tabs:[{id:"dashboard",label:"Главная",description:"Состояние бизнеса и свежесть данных"}]},
 {id:"sales",label:"Заказы",tabs:[{id:"fbs",label:"Сборка FBS",description:"Работа с отправлениями и этикетками"},{id:"orders",label:"Все заказы",description:"История FBO и FBS за 30 дней"}]},
 {id:"money",label:"Финансы",tabs:[{id:"finance-control",label:"Начисления",description:"Автоматическая финансовая сверка"},{id:"analytics",label:"Прибыльность",description:"Действующая аналитика по товарам"},{id:"settlements",label:"Выплаты",description:"Баланс и взаиморасчёты"},{id:"overview",label:"Отчёты ERP",description:"Прежняя схема проведения отчётов"}]},
 {id:"inventory",label:"Запасы",tabs:[{id:"current",label:"Остатки FBO",description:"Серверные снимки и оперативный кэш"},{id:"stocks",label:"Склады FBO/FBS",description:"Детальный поиск остатков"},{id:"locality",label:"Локальность",description:"Спрос по кластерам и оборачиваемость"},{id:"fbo",label:"Поставки FBO",description:"Создание и оформление поставок"}]},
 {id:"products",label:"Товары",tabs:[{id:"matching",label:"Сопоставление",description:"Связи артикулов и ERP"},{id:"card-import",label:"Карточки",description:"Импорт карточек"},{id:"promotions",label:"Акции",description:"Управление акциями"}]},
 {id:"service",label:"Сервис",tabs:[{id:"audit",label:"Аудит финансов",description:"Расшифровка расходов и контроль расхождений"},{id:"diagnostics",label:"Диагностика API",description:"Проверка методов и подключения"},{id:"transfer",label:"Перенос (тест)",description:"Подготовка будущей схемы без движений"}]}
];
export function resolveTab(value){return groups.some(g=>g.tabs.some(t=>t.id===value))?value:"dashboard";}
export function sectionFor(value){return groups.find(g=>g.tabs.some(t=>t.id===resolveTab(value)));}
export function needsLegacyFinance(tab){return ["overview","analytics"].includes(tab);}
export function needsLegacyStock(tab){return ["overview","stocks","matching","fbo","transfer"].includes(tab);}
export function freshness(at,maxMinutes,now=Date.now()){
 if(!at||!Number.isFinite(Date.parse(at)))return "missing";
 const age=(now-Date.parse(at))/60000;
 return age< -5||age>maxMinutes?"stale":"fresh";
}
export function financeTotals(days){
 if(!Array.isArray(days)||!days.length)return null;
 const keys=["net","sales","commission","services","residual"];
 const totals={count:0,net:0,sales:0,commission:0,services:0,residual:0,bonus:0,missing:0,changed:0,absent:0};
 let hasBonus=true;
 for(const d of days){const s=d?.summary;if(!s||!keys.every(k=>Number.isSafeInteger(s[k]))||!Number.isSafeInteger(s.count))return null;
  for(const k of [...keys,"count"])totals[k]+=s[k];
  if(Number.isSafeInteger(s.bonus))totals.bonus+=s.bonus;else hasBonus=false;
  totals.missing+=Number(d.missing_in_erp??0);totals.changed+=Number(d.changed_in_erp??0);totals.absent+=Number(d.absent_from_api??0);
 }
 return {...totals,bonus:hasBonus?totals.bonus:null};
}
