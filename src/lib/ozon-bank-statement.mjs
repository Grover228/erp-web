// Ozon Bank XLSX preview. No writes to the bank or ERP ledgers.
const dayPattern=/^(\d{2})\.(\d{2})\.(\d{4})$/;
const text=v=>String(v??"").replace(/\u00a0/g," ").trim();
const cells=r=>r.map(text);
function date(v){
 const m=dayPattern.exec(text(v));
 if(!m)throw Error("Некорректная дата в выписке.");
 const d=m[3]+"-"+m[2]+"-"+m[1], t=new Date(d+"T00:00:00Z");
 if(!Number.isFinite(+t)||t.toISOString().slice(0,10)!==d)throw Error("Некорректная дата в выписке.");
 return d;
}
export function statementMoney(v){
 const s=text(v).replace(/[ \u202f]/g,"").replace(",",".");
 if(!/^-?\d{1,12}(?:\.\d{1,2})?$/.test(s))throw Error("Некорректная сумма в выписке.");
 const [int,frac=""]=s.replace(/^-/,"").split(".");
 return (s.startsWith("-")?-1:1)*(Number(int)*100+Number(frac.padEnd(2,"0")));
}
export function parseOzonBankStatement(rows){
 if(!Array.isArray(rows)||rows.length>6000||!rows.slice(0,3).some(r=>cells(r).some(x=>/ОЗОН БАНК/i.test(x))))throw Error("Выберите Excel-выписку по счёту из Ozon Банка.");
 const header=rows.slice(0,40).map(cells), field=name=>header.find(r=>r.includes(name))?.filter(Boolean)[1];
 if(!["RUR","RUB","₽"].includes(field("Валюта:")))throw Error("Поддерживаются только рублёвые выписки.");
 const account=field("Счет:")??field("Счёт:");
 if(!/^\d{20}$/.test(account??""))throw Error("Не удалось определить счёт выписки.");
 const period=header.flat().map(x=>/Выписка по сч[её]ту с (\d{2}\.\d{2}\.\d{4}) по (\d{2}\.\d{2}\.\d{4})/i.exec(x)).find(Boolean);
 if(!period)throw Error("В выписке не найден период.");
 const from=date(period[1]),to=date(period[2]);
 if(from>to)throw Error("Некорректный период выписки.");
 const open=statementMoney(field("Входящий остаток:")),close=statementMoney(field("Исходящий остаток:"));
 const incoming=statementMoney(field("Поступления:")),outgoing=statementMoney(field("Расходы:"));
 const start=header.findIndex(r=>["Дата","Номер документа","Дебет","Кредит","Контрагент","Назначение платежа"].every(v=>r.includes(v)));
 if(start<0)throw Error("В файле не найдены колонки банковских операций.");
 const get=(r,n)=>r[header[start].indexOf(n)];
 const entries=[], seen=new Set();
 for(const r of rows.slice(start+1)){
  const raw=text(get(r,"Дата"));
  if(!dayPattern.test(raw)){
   if(!raw||/^(всего документов|итого|исходящий остаток)/i.test(raw))continue;
   throw Error("Не удалось прочитать строку банковской операции.");
  }
  const posted=date(raw),doc=text(get(r,"Номер документа"));
  if(!doc||posted<from||posted>to)throw Error("Строка вне периода или без номера документа.");
  const debit=statementMoney(text(get(r,"Дебет"))||0),credit=statementMoney(text(get(r,"Кредит"))||0);
  if(debit<0||credit<0||Boolean(debit)===Boolean(credit))throw Error("В строке должна быть одна сумма: приход или расход.");
  const amount=credit-debit,payer=text(get(r,"Контрагент")),description=text(get(r,"Назначение платежа"));
  const id=JSON.stringify([posted,doc,amount]);
  if(seen.has(id))throw Error("В выписке есть повтор строки. Суммы не приняты.");
  seen.add(id);
  const ozon=credit>0&&/(?:^|\D)7704217370(?:\D|$)/.test(payer)&&/интернет решения/i.test(payer);
  const own=debit>0&&/перевод собственных средств|пополнение накопительного сч[её]та/i.test(description);
  const refs=(/сч(?:[её]т(?:а|у)?)?\.?\s*№+[\s:]*(\d{6,20}(?:[\s,;]+\d{6,20})*)/i.exec(description)?.[1]??"").match(/\b\d{6,20}\b/g)??[];
  entries.push({id,posted,doc,amount,kind:ozon?"ozon":own?"own":credit?"otherIncome":"expense",refs});
 }
 if(incoming<0||outgoing<0||entries.reduce((a,r)=>a+Math.max(0,r.amount),0)!==incoming||entries.reduce((a,r)=>a+Math.max(0,-r.amount),0)!==outgoing||open+incoming-outgoing!==close)throw Error("Обороты выписки не сходятся с остатком. Файл не принят.");
 return {account,from,to,open,close,incoming,outgoing,entries};
}
const plus=(day,n)=>new Date(Date.parse(day+"T00:00:00Z")+n*86400000).toISOString().slice(0,10);
export function mergeOzonBankStatements(statements){
 if(!statements.length)return null;
 const sorted=[...statements].sort((a,b)=>a.from.localeCompare(b.from)||b.to.localeCompare(a.to)),first=sorted[0],seen=new Map();
 let latest=first,duplicates=0,gap=false;
 for(let i=0;i<sorted.length;i++){
  const s=sorted[i];
  if(s.account!==first.account)throw Error("Файлы относятся к разным счетам. Загружайте один счёт за раз.");
  for(const p of sorted.slice(0,i)){
   if(p.to<s.from)continue;
   const a=new Map(p.entries.filter(r=>r.posted>=s.from&&r.posted<=s.to).map(r=>[r.id,r]));
   const b=s.entries.filter(r=>r.posted>=p.from&&r.posted<=p.to);
   if(b.length!==a.size||b.some(r=>JSON.stringify(a.get(r.id))!==JSON.stringify(r)))throw Error("Выписки расходятся на пересекающихся датах.");
   const expected=p.open+p.entries.filter(r=>r.posted<s.from).reduce((m,r)=>m+r.amount,0);
   if(expected!==s.open)throw Error("Выписки расходятся по входящему остатку.");
  }
  if(i>0&&s.from>latest.to){
   if(s.from===plus(latest.to,1)&&s.open!==latest.close)throw Error("Соседние выписки не сходятся по остатку.");
   if(s.from>plus(latest.to,1))gap=true;
  }
  if(s.to>latest.to)latest=s;
  for(const r of s.entries){if(seen.has(r.id))duplicates++;else seen.set(r.id,r);}
 }
 return {account:first.account,from:first.from,to:latest.to,close:latest.close,duplicates,gap,entries:[...seen.values()].sort((a,b)=>a.posted.localeCompare(b.posted))};
}
export function cashCalendar(statement,items,today){
 const from=today,until=plus(today,13),dates=[];
 if(!statement||statement.to>today)return null;
 let balance=statement.close;
 for(let i=0;i<14;i++){
  const day=plus(from,i),entries=items.filter(x=>x.day===day),delta=entries.reduce((s,p)=>s+p.amount,0);
  balance+=delta;dates.push({day,entries,balance});
 }
 return {from,until,sourceDate:statement.to,dates};
}
