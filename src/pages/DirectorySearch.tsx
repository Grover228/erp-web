import { useEffect, useState } from "react";
import { supabase } from "../supabase";

export type DirectorySearchKey = "products" | "resale-products" | "materials" | "consumables" | "assets" | "employees" | "counterparties";
type Hit = { id: string; key: DirectorySearchKey; group: string; name: string; detail?: string };
type Raw = Record<string, unknown>;
const common = [
  { key: "products", group: "Изделия", table: "products" },
  { key: "resale-products", group: "Товары на перепродажу", table: "items" },
  { key: "materials", group: "Материалы", table: "materials" },
  { key: "consumables", group: "Расходники", table: "consumables" },
] as const;
const string = (v: unknown): string => typeof v === "string" ? v.trim() : "";
const pattern = (term: string) => "%" + term.replace(/[\\%_*]/g, x=>"\\"+x) + "%";
const order = new Intl.Collator("ru",{sensitivity:"base",numeric:true});

export default function DirectorySearch({ onOpen }: { onOpen: (key: DirectorySearchKey, id: string) => void }) {
  const [query,setQuery] = useState("");
  const [result,setResult] = useState<{ query:string; hits:Hit[]; failures:number } | null>(null);
  const value = query.trim();
  useEffect(() => {
    if (value.length<2) return;
    const controller = new AbortController();
    const terms = value.split(/\s+/u).slice(0,6);
    const timer = window.setTimeout(async () => {
      const catalogQueries = common.flatMap(({ table, key, group }) => (["name","article"] as const).map(async field=>{
        let q = supabase.from(table).select("id,name,article");
        if (table==="items") q=q.eq("item_type","resale_product");
        for (const term of terms) q=q.ilike(field,pattern(term));
        const {data,error}=await q.order(field).limit(10).abortSignal(controller.signal);
        if(error) throw error;
        return (data??[]).map((item):Hit=>({id:item.id,key,group,name:item.name||item.article||"Без названия",detail:item.article??undefined}));
      }));
      async function matchingAssets(field: "inventory_number" | "items.name" | "items.article"): Promise<Hit[]> {
        let q=supabase.from("assets").select(field==="inventory_number"?"id,inventory_number,items(name,article)":"id,inventory_number,items!inner(name,article)");
        for (const term of terms) q=q.ilike(field,pattern(term));
        const {data,error}=await q.order("inventory_number").limit(10).abortSignal(controller.signal);
        if(error) throw error;
        return ((data??[]) as unknown as Raw[]).map(row=>{
          const i = Array.isArray(row.items) ? row.items[0] : row.items;
          return {id:string(row.id),key:"assets",group:"Имущество",name:string((i as Raw | null)?.name)||string(row.inventory_number),detail:string(row.inventory_number)};
        });
      }
      async function people(table:"employees"|"counterparties"): Promise<Hit[]> {
        const field=table==="employees"?"full_name":"name";
        let q=supabase.from(table).select("id,"+field);
        for(const term of terms)q=q.ilike(field,pattern(term));
        const {data,error}=await q.order(field).limit(10).abortSignal(controller.signal);
        if(error) throw error;
        return ((data??[]) as unknown as Raw[]).map(row=>({id:string(row.id),key:table,group:table==="employees"?"Сотрудники":"Контрагенты",name:string(row[field])}));
      }
      const batch=await Promise.allSettled([...catalogQueries,matchingAssets("inventory_number"),matchingAssets("items.name"),matchingAssets("items.article"),people("employees"),people("counterparties")]);
      if(controller.signal.aborted)return;
      const map=new Map<string,Hit>();
      let failures=0;
      for(const q of batch) {
        if(q.status==="rejected"){failures++;continue;}
        for(const hit of q.value) if(hit.id&&hit.name)map.set(hit.key+":"+hit.id,hit);
      }
      const normalized=value.toLocaleLowerCase("ru");
      const score=(x:Hit)=>x.detail?.toLocaleLowerCase("ru")===normalized?0:x.name.toLocaleLowerCase("ru")===normalized?1:2;
      setResult({query:value,hits:[...map.values()].sort((a,b)=>score(a)-score(b)||order.compare(a.name,b.name)).slice(0,14),failures});
    },320);
    return ()=>{window.clearTimeout(timer);controller.abort();};
  },[value]);
  const active = result?.query===value ? result : null;
  return <section className="dir-search" aria-label="Поиск по справочникам">
    <div className="dir-search-field">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/></svg>
      <input type="search" aria-label="Поиск по названию или артикулу" placeholder="Название или артикул" maxLength={100} value={query} onChange={e=>setQuery(e.target.value)} />
    </div>
    {value.length>=2 && <div className="dir-search-results">
      {!active ? <p role="status">Ищу в справочниках…</p> : <>
        {active.failures>0 && <p role="status">Часть справочников не ответила.</p>}
        {!active.hits.length && active.failures===0 && <p role="status">Ничего не найдено. Попробуйте другое название или артикул.</p>}
        {active.hits.length>0 && <ul aria-label="Результаты поиска">
          {active.hits.map(hit=><li key={hit.key+":"+hit.id}><button type="button" onClick={()=>onOpen(hit.key,hit.id)}>
            <span><strong>{hit.name}</strong>{hit.detail&&<small>{hit.detail}</small>}</span>
            <small>{hit.group}</small>
          </button></li>)}
        </ul>}
      </>}
    </div>}
  </section>;
}
