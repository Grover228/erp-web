// Seller API request presets; one SKU and a bounded date window.
export const METHODS = [
  [
    "stocks",
    "Остатки FBO",
    "/v1/analytics/stocks"
  ],
  [
    "clusters",
    "Кластеры",
    "/v1/cluster/list"
  ],
  [
    "locality-total",
    "Общая локальность",
    "/v1/analytics/local-sale/total"
  ],
  [
    "locality-by-cluster",
    "Локальность по кластерам",
    "/v1/analytics/local-sale/clusters-items/info"
  ],
  [
    "locality-by-item",
    "Локальность по товарам",
    "/v1/analytics/local-sale/items-clusters/info"
  ],
  [
    "turnover",
    "Оборачиваемость",
    "/v1/analytics/turnover/stocks"
  ],
  [
    "fbo-postings",
    "Заказы FBO",
    "/v3/posting/fbo/list"
  ],
  [
    "finance-types",
    "Виды начислений",
    "/v1/finance/accrual/types"
  ],
  [
    "finance-day",
    "Начисления за день",
    "/v1/finance/accrual/by-day"
  ]
];
function buildProbePayloads(from,to,sku,cluster,now=new Date()){
  const parse=v=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(v))throw Error("Неверный период аудита");const d=new Date(v+"T00:00:00Z");if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==v)throw Error("Неверный период аудита");return d};
  if(!/^[1-9]\d{0,19}$/.test(sku)||!/^[1-9]\d{0,19}$/.test(cluster))throw Error("Введите числовые SKU и ID кластера");
  const start=parse(from), end=parse(to);if(start>end)throw Error("Начало периода позже окончания");
  const yesterday=new Date(now);yesterday.setUTCHours(0,0,0,0);yesterday.setUTCDate(yesterday.getUTCDate()-1);
  const last=new Date(Math.min(end.getTime(),yesterday.getTime()));
  if(last<start)throw Error("Выберите период, включающий завершённый день");
  const first=new Date(Math.max(start.getTime(),last.getTime()-29*86400000));
  const date=d=>d.toISOString().slice(0,10);
  const period={from:date(first),to:date(last)};
  const filter={period,delivery_schema:"FBO",skus:[sku]};
  return {
    "stocks":{skus:[sku]},
    "clusters":{cluster_type:"CLUSTER_TYPE_OZON"},
    "locality-total":{period},
    "locality-by-cluster":{filter:{...filter,macrolocal_cluster_to_ids:[cluster]},limit:10,offset:0},
    "locality-by-item":{filter,limit:10,offset:0},
    "turnover":{sku:[sku],limit:5,offset:0},
    "fbo-postings":{cursor:"",sort_dir:"DESC",filter:{since:date(first)+"T00:00:00Z",to:date(last)+"T23:59:59Z"},limit:5,translit:false,with:{analytics_data:true,financial_data:true,legal_info:false}},
    "finance-types":{},
    "finance-day":{date:date(last),last_id:""}
  };
}
export { buildProbePayloads };
