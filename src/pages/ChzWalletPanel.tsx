import {useState} from "react";
import {supabase} from "../supabase";
import {lightIndustryBalance,OFFICIAL_TARIFF_OBSERVATION,type ChzBalanceRow} from "../integrations/chzWalletPricing";
const money=(kopecks:number)=>new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB"}).format(kopecks/100);
type External={rows:ChzBalanceRow[]|null;checkedAt:string|null;busy:boolean;disabled:boolean;refresh:()=>void};
export default function ChzWalletPanel({external}:{external?:External}){
  const [quoteBusy,setQuoteBusy]=useState(false),[quoteStatus,setQuoteStatus]=useState("");
  const [rows,setRows]=useState<ChzBalanceRow[]|null>(null),[checkedAt,setCheckedAt]=useState<string|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  async function refresh(){
    if(busy)return;setBusy(true);setError("");
    try{
      const {data,error}=await supabase.functions.invoke("chz-working-connection",{body:{action:"balance"}});
      if(error||data?.error||lightIndustryBalance(data?.balances)===null)throw Error("Баланс лёгкой промышленности не подтверждён. Проверьте подключение в Честном знаке.");
      setRows(data.balances);setCheckedAt(new Date().toISOString());
    }catch(e){setError(e instanceof Error?e.message:"Не удалось обновить баланс.");}
    finally{setBusy(false);}
  }
  async function verifyExampleTariff(){
    if(quoteBusy)return;setQuoteBusy(true);setQuoteStatus("");
    try{
      const {data:products,error:productError}=await supabase.from("products").select("id,article").eq("article","bini-black-56").eq("is_active",true).limit(2);
      if(productError||!Array.isArray(products)||products.length!==1||products[0].article!=="bini-black-56")throw Error("scope");
      const productId=products[0].id;
      const {data:cards,error:cardError}=await supabase.from("tech_cards").select("id,product_id").eq("product_id",productId).eq("is_active",true).limit(2);
      if(cardError||!Array.isArray(cards)||cards.length!==1||cards[0].product_id!==productId)throw Error("scope");
      const techCardId=cards[0].id;
      const {data,error}=await supabase.functions.invoke("chz-planned-hat-tariff",{body:{productId,techCardId}});
      const q=data?.tariff;
      if(error||data?.readOnly!==true||data.eligible!==true||data.productId!==productId||data.techCardId!==techCardId||data.codesPerUnit!==1||q?.groupId!==1||q.sourceKind!=="dated_official_observation"||q.source!==OFFICIAL_TARIFF_OBSERVATION.source||!Number.isSafeInteger(q.unitKopecks)||q.unitKopecks<=0||!(Date.parse(q.expiresAt)>Date.now()))throw Error("quote");
      setQuoteStatus(`Подтверждено для чёрных бини 56: ${money(q.unitKopecks)} за код. Плановая ставка, проверена ${q.checkedAt}. Наряд не создавался.`);
    }catch{setQuoteStatus("Ставка для примера не подтверждена. Новый наряд сохраняет справочную цену.");}
    finally{setQuoteBusy(false);}
  }
  const balance=lightIndustryBalance(external?external.rows:rows),observed=external?external.checkedAt:checkedAt,waiting=external?external.busy:busy;
  const stale=Date.now()-Date.parse(OFFICIAL_TARIFF_OBSERVATION.checkedAt)>30*86400000;
  return <section aria-label="Лицевой счёт Честного знака" style={{display:"grid",gap:10,minWidth:0,padding:14,border:"1px solid #cbd5e1",borderRadius:14}}>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,flexWrap:"wrap"}}><b>Лицевой счёт Честного знака</b><button type="button" disabled={waiting||Boolean(external?.disabled)} onClick={external?external.refresh:()=>void refresh()}>{waiting?"Проверяю…":"Обновить баланс"}</button></div>
    <div><small>Лёгкая промышленность · ответ ГИС МТ</small><div style={{fontSize:28,fontWeight:900}}>{balance===null?"—":money(balance)}</div>{observed&&<small>Последняя проверка: {new Date(observed).toLocaleString("ru-RU")}</small>}{error&&<p role="alert" style={{color:"#b91c1c"}}>{error}</p>}</div>
    <div><b>Плановая стоимость КМ: {money(OFFICIAL_TARIFF_OBSERVATION.unitKopecks)}</b><div style={{fontSize:13}}>{OFFICIAL_TARIFF_OBSERVATION.label} · <a href={OFFICIAL_TARIFF_OBSERVATION.source} target="_blank" rel="noreferrer">официальный тариф</a> · проверен 26.12.2026{stale?" (обновление требуется)":""}</div><small>Не фактическое списание по заказу; данные тарифа не поступают из API автоматически.</small></div>
    <div><button type="button" disabled={quoteBusy} onClick={()=>void verifyExampleTariff()}>{quoteBusy?"Проверяю…":"Проверить тариф на бини 56"}</button>{quoteStatus&&<p role="status">{quoteStatus}</p>}</div>
    <div style={{fontSize:13}}>В новых нарядах подтверждённых бини применяется проверенный плановый тариф; если подтверждения нет, сохраняется цена справочника · остаток ЧЗ не входит в доступные деньги банка. Сальдо ERP будет открыто после свежей сверки. Списания по заказам учитываются только по подтверждению оператора.</div>
  </section>;
}
