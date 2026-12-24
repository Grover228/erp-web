import type { ReactNode } from "react";
import "./directories-page.css";
import DirectorySearch from "./DirectorySearch";

type DirectoriesPageProps = {
  onOpenDirectory: (directoryKey: string, recordId?: string) => void;
  showWebsiteStatuses?: boolean;
};

type IconName = "catalog" | "sheet" | "equipment" | "people";
const iconPaths: Record<IconName, ReactNode> = {
  catalog: <><path d="m3 7 9-4 9 4v10l-9 4-9-4z"/><path d="m3 7 9 5 9-5M12 12v9m-4.5-16L17 10"/></>,
  sheet: <><rect x="5.5" y="3" width="13" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/></>,
  equipment: <><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18m-10 0v2h2v-2"/></>,
  people: <><circle cx="9" cy="7" r="3"/><path d="M2.5 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2M17 4a3 3 0 0 1 0 6m1 3a5 5 0 0 1 3.5 5v2"/></>,
};
const catalog = [
  ["products", "Изделия"],
  ["resale-products", "Товары на перепродажу"],
  ["materials", "Материалы"],
  ["consumables", "Расходники"],
] as const;
const settings = [
  ["variants", "Цвета и размеры"],
  ["units", "Единицы измерения"],
  ["procurement-statuses", "Статусы закупок"],
  ["warehouse-statuses", "Статусы склада"],
  ["ozon-shipment-statuses", "Статусы Ozon"],
] as const;

function Chevron() {
  return <svg aria-hidden="true" className="dir-chevron" viewBox="0 0 16 16" fill="none"><path d="m6 3.5 4.5 4.5L6 12.5" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"/></svg>;
}

function CardHeader({ icon, title, subtitle, id }: { icon: IconName; title: string; subtitle: string; id: string }) {
  return <header className="dir-card-header">
    <span className="dir-icon">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">{iconPaths[icon]}</svg>
    </span>
    <div><h2 id={id}>{title}</h2><p>{subtitle}</p></div>
  </header>;
}

export default function DirectoriesPage({ onOpenDirectory,showWebsiteStatuses=false }: DirectoriesPageProps) {
  function row(key: string, label: string, detail?: string) {
    return <button key={key} type="button" className="dir-row" onClick={() => onOpenDirectory(key)}>
      <span className="dir-row-copy"><span className="dir-row-label">{label}</span>{detail && <small>{detail}</small>}</span>
      <Chevron />
    </button>;
  }

  return <div className="dir-home">
    <header className="dir-intro">
      <h1>Справочники</h1>
      <p>Начните с того, что хотите найти или изменить</p>
    </header>
    <DirectorySearch onOpen={onOpenDirectory}/>
    <div className="dir-grid">
      <section className="dir-card dir-catalog" aria-labelledby="dir-catalog-title">
        <CardHeader icon="catalog" title="Изделия и материалы" subtitle="Что производим, закупаем и храним" id="dir-catalog-title"/>
        <div className="dir-card-rows">{catalog.map(([key,label])=>row(key,label))}</div>
      </section>
      <section className="dir-card dir-tech" aria-labelledby="dir-tech-title">
        <CardHeader icon="sheet" title="Техкарты" subtitle="Технология, материалы и операции по изделию" id="dir-tech-title"/>
        <div className="dir-card-rows">{row("products","Открыть список изделий")}</div>
      </section>
      <section className="dir-card dir-assets" aria-labelledby="dir-assets-title">
        <CardHeader icon="equipment" title="Имущество" subtitle="Оборудование, принтеры и мебель" id="dir-assets-title"/>
        <div className="dir-card-rows">{row("assets","Открыть реестр имущества")}</div>
      </section>
      <section className="dir-card dir-people" aria-labelledby="dir-people-title">
        <CardHeader icon="people" title="Люди и компании" subtitle="Два отдельных справочника" id="dir-people-title"/>
        <div className="dir-people-rows">
          {row("employees","Сотрудники","Команда, роли и доступ")}
          {row("counterparties","Контрагенты","Поставщики, покупатели, партнёры")}
        </div>
      </section>
    </div>
    <section className="dir-settings" aria-labelledby="dir-settings-title">
      <h2 id="dir-settings-title">Настройки справочников</h2>
      <div className="dir-settings-links">
        {[...settings,...(showWebsiteStatuses?[["website-order-statuses","Статусы сайта"]] as const:[])].map(([key,label])=><button type="button" key={key} onClick={()=>onOpenDirectory(key)}>
          {label}<Chevron />
        </button>)}
      </div>
    </section>
  </div>;
}

