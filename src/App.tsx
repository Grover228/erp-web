import {installScanFeedbackUnlock} from "./integrations/scanFeedback";
import {dismissStartupSplash,startupReady,withDeadline} from "./pwaStartup";
import { useEffect, useMemo, useRef, useState } from "react";
import { useErpTheme } from "./theme/erpTheme";
import ErpThemeSelector from "./theme/ErpThemeSelector";
import "./theme/erp-dark.css";
import "./theme/legacy-dark.generated.css";
import "./theme/mobile-header.css";
import Production, { type ProductionTab } from "./Production";
import QRScanner from "./QRScanner";
import AuthPage from "./AuthPage";
import DashboardPage from "./pages/DashboardPage";
import DirectoriesPage from "./pages/DirectoriesPage";
import ProcurementStatusesPage from "./pages/ProcurementStatusesPage";
import WarehouseStatusesPage from "./pages/WarehouseStatusesPage";
import WebsiteOrderStatusesPage from "./pages/WebsiteOrderStatusesPage";
import WebsiteNotificationBell from "./components/WebsiteNotificationBell";
import {useSignaturePriority} from "./pages/useSignaturePriority";
import {useFbsPickupReturns} from "./pages/useFbsPickupReturns";
import type {ActiveOperationTarget} from "./pages/activeOperationTarget";
import EmployeeMobilePage from "./pages/EmployeeMobilePage";
import PushNotificationsPanel from "./components/PushNotificationsPanel";
import FinancePage from "./pages/FinancePage";
import OzonPage from "./pages/OzonPage";
import YandexMarketPage from "./pages/YandexMarketPage";
import MarketplaceTabs from "./pages/MarketplaceTabs";
import ConnectionsCenter from "./pages/ConnectionsCenter";
import {canOpenConnections,previousConnectionScreen,integrationChildScreen,edoAuthorizationGate,type ConnectionSection} from "./pages/connectionsNavigation.mjs";
import {isMarketplaceScreen,isMarketplaceMenuActive,marketplaceMenuTarget,marketplaceLaunchScreen,type MarketplaceScreen} from "./pages/marketplaceNavigation.mjs";
import FboMobilePage from "./pages/FboMobilePage";
import BusinessManagementPage from "./pages/BusinessManagementPage";
import DashboardBatchLabels from "./pages/DashboardBatchLabels";
import ChestnyZnakPage from "./pages/ChestnyZnakPage";
import ChestnyZnakTabs from "./pages/ChestnyZnakTabs";
import EdoXmlSelfTest from "./pages/EdoXmlSelfTest";
import ChestnyZnakAuthTestPage from "./pages/ChestnyZnakAuthTestPage";
import WarehousePage from "./pages/WarehousePage";
import WebsitePage from "./pages/WebsitePage";
import { OzonShipmentStatuses } from "./pages/warehouse/OzonShipmentJournal";
import StatusesDirectory from "./directories/StatusesDirectory";
import VariantsDirectory from "./directories/VariantsDirectory";
import EmployeesDirectory from "./directories/EmployeesDirectory";
import UnitsDirectory from "./directories/UnitsDirectory";
import MaterialsDirectory from "./directories/MaterialsDirectory";
import ConsumablesDirectory from "./directories/ConsumablesDirectory";
import ProductsDirectory from "./directories/ProductsDirectory";
import ResaleProductsDirectory from "./directories/ResaleProductsDirectory";
import AssetsDirectory from "./directories/AssetsDirectory";
import { supabase } from "./supabase";
import CounterpartiesDirectory from "./directories/CounterpartiesDirectory";
import ValeraPage from "./valera/ValeraPage";
import { readValeraLaunchContext } from "./valera/bridge";

type Screen =
  | "business-management"
  | "dashboard"
  | "production"
  | "production-planning"
  | "warehouse"
  | "website"
  | "finance"
  | "ozon"
  | "yandex-market"
  | "fbo-mobile"
  | "chestny-znak"
  | "chestny-znak-test"
  | "scanner"
  | "valera"
  | "employee-home"
  | "notifications"
  | "connections"
  | "directories"
  | "directory-employees"
  | "directory-suppliers"
  | "directory-counterparties"
  | "directory-products"
  | "directory-resale-products"
  | "directory-assets"
  | "directory-materials"
  | "directory-consumables"
  | "directory-operations"
  | "directory-variants"
  | "directory-units"
  | "directory-statuses"
  | "procurement-statuses"
  | "warehouse-statuses"
  | "website-order-statuses"
  | "ozon-shipment-statuses";

type Employee = {
  id: string;
  auth_user_id?: string | null;
  full_name: string | null;
  role: string | null;
  phone: string | null;
  telegram: string | null;
  payment_type: string | null;
  is_active: boolean | null;
  constructor_admin?: boolean;
  notes: string | null;
  created_at: string | null;
  app_role?: string | null;
  business_app_role?: string | null;
  can_use_scanner?: boolean | null;
  can_manage_production?: boolean | null;
  can_manage_directories?: boolean | null;
  can_view_dashboard?: boolean | null;
};

const SCREEN_STORAGE_KEY = "erp:last-screen";
const APP_BUILD = "2026.12.30-363";

function StartupScreen({label}:{label:string}) {
  return <div className="stream-startup" role="status" aria-label={label}>
    <span aria-hidden="true" className="stream-startup__brand" />
  </div>;
}

function isScreen(value: string | null): value is Screen {
  return value === "business-management" || value === "dashboard" ||
    value === "production" ||
    value === "production-planning" ||
    value === "warehouse" || value === "website" ||
    value === "finance" ||
    value === "ozon" || value === "yandex-market" || value === "fbo-mobile" ||
    value === "chestny-znak" ||
    value === "chestny-znak-test" ||
    value === "scanner" ||
    value === "valera" ||
    value === "employee-home" ||
    value === "notifications" || value === "connections" ||
    value === "directories" ||
    value === "directory-employees" ||
    value === "directory-suppliers" ||
    value === "directory-counterparties" ||
    value === "directory-products" ||
    value === "directory-resale-products" ||
    value === "directory-assets" ||
    value === "directory-materials" ||
    value === "directory-consumables" ||
    value === "directory-operations" ||
    value === "directory-variants" ||
    value === "directory-units" ||
    value === "directory-statuses" ||
    value === "procurement-statuses" ||
    value === "warehouse-statuses" || value === "website-order-statuses" || value === "ozon-shipment-statuses";
}

function App() {
  const { preference, chooseTheme } = useErpTheme();
  useEffect(() => installScanFeedbackUnlock(), []);
  const [dashboardStartCutting,setDashboardStartCutting]=useState(false);
  const [dashboardFinishTarget,setDashboardFinishTarget]=useState<ActiveOperationTarget|null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [chzPrintOpen,setChzPrintOpen]=useState(false);
  const [dashboardPrintRequest,setDashboardPrintRequest]=useState(0);
  const [chzTestOpen,setChzTestOpen]=useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [employeesOpen, setEmployeesOpen] = useState(true);
  const [currentScreen, setCurrentScreen] = useState<Screen>(() => {
    const launch = readValeraLaunchContext();

    if (typeof window !== "undefined") {
      if (new URL(window.location.href).searchParams.get("erp_screen") === "employee-home") {
        return "employee-home";
      }
      const launchParams = new URL(window.location.href).searchParams;
      if(launchParams.get("erp_screen")==="website")return "website";
      if(launchParams.get("erp_screen")==="connections")return "connections";
      const marketplaceLaunch = marketplaceLaunchScreen(launchParams.get("erp_screen"),launchParams.get("marketplace"));
      if (marketplaceLaunch) return marketplaceLaunch;
      if (new URL(window.location.href).searchParams.get("erp_screen") === "dashboard") return "dashboard";
      const saved = window.localStorage.getItem(SCREEN_STORAGE_KEY);

      if (launch.requested && launch.source === "android") {
        return "valera";
      }

      if (isScreen(saved)) {
        return saved;
      }

      if (launch.requested) {
        return "valera";
      }
    }

    return "dashboard";
  });
  const connectionsPrevious=useRef<Screen>("dashboard");
  const connectionsChild=useRef<Screen|null>(null);
  const lastMarketplace = useRef<MarketplaceScreen>(isMarketplaceScreen(currentScreen)?currentScreen:"ozon");
  const [directoryRecord, setDirectoryRecord] = useState<{ key: string; id: string } | null>(null);
  const directoryRecordId = (key: string) => directoryRecord?.key === key ? directoryRecord.id : undefined;
  const [productionInitialTab, setProductionInitialTab] =
    useState<ProductionTab>("jobs");
  const [websiteRequest,setWebsiteRequest]=useState(()=>({tab: typeof window!=="undefined"&&new URL(window.location.href).searchParams.get("website_tab")==="messages"?"messages" as const:"orders" as const,event:typeof window!=="undefined"&&/^[1-9][0-9]{0,18}$/.test(new URL(window.location.href).searchParams.get("support_event")||"")?new URL(window.location.href).searchParams.get("support_event"):null,seq:0}));
  const [ozonVisited, setOzonVisited] = useState(false);
  const [ozonFbsRequest, setOzonFbsRequest] = useState(0);
  const [ozonReturnsRequest,setOzonReturnsRequest]=useState(0);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const [session, setSession] = useState<any>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authStartupError,setAuthStartupError]=useState("");
  const [startupAttempt,setStartupAttempt]=useState(0);
  const [profileLoadedId,setProfileLoadedId]=useState<string|null>(null);
  const [profileStartupError,setProfileStartupError]=useState("");
  const profileEpoch=useRef(0);

  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState("");

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeesLoading, setEmployeesLoading] = useState(false);
  const [employeesError, setEmployeesError] = useState("");

  const [currentEmployee, setCurrentEmployee] = useState<Employee | null>(null);
  const [currentEmployeeLoading, setCurrentEmployeeLoading] = useState(false);

  const userMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isMarketplaceScreen(currentScreen)) lastMarketplace.current=currentScreen;
    if (currentScreen === "ozon") {
      setOzonVisited(true);
    }
  }, [currentScreen]);

  const alerts = [
    "Пачка №124 зависла",
    "Заказ ORD-018 просрочен",
    "Сообщение от сотрудника",
  ];

  const currentRoleCode =
    currentEmployee?.app_role || currentEmployee?.role || "employee";
  const isAdmin = currentRoleCode === "admin";
  const isManager = currentRoleCode === "manager";
  const canManageBusiness = isAdmin && currentEmployee?.business_app_role === "admin";
  const hasFullLayout = isAdmin || isManager;

  const canViewDashboard =
    isAdmin || isManager || currentEmployee?.can_view_dashboard === true;
  const canManageProduction =
    isAdmin || isManager || currentEmployee?.can_manage_production === true;
  const canManageDirectories =
    isAdmin || isManager || currentEmployee?.can_manage_directories === true;
  const canUseScanner =
    isAdmin || isManager || currentEmployee?.can_use_scanner !== false;
  const canViewWarehouse = isAdmin || isManager;
  const canViewFinance = isAdmin;
  const canViewOzon = isAdmin;
  const canViewChestnyZnak = isAdmin;
  const canViewConnections=canOpenConnections(currentRoleCode,currentEmployee?.is_active);
  const canViewPickupReturns=currentEmployee?.app_role==="admin"&&currentEmployee?.is_active===true;
  const fbsPickupFeed=useFbsPickupReturns(canViewPickupReturns&&Boolean(session?.user?.id)&&!currentEmployeeLoading);
  const signaturePriority=useSignaturePriority(isAdmin&&Boolean(session?.user?.id)&&!currentEmployeeLoading,session?.user?.id??null);
  const [signatureOpenRequest,setSignatureOpenRequest]=useState(0);
  const [incomingEdoRequest,setIncomingEdoRequest]=useState(0);
  useEffect(()=>{if(currentScreen!=="dashboard")setSignatureOpenRequest(0);if(currentScreen!=="chestny-znak"){setIncomingEdoRequest(0);setDashboardPrintRequest(0);}},[currentScreen]);

  const menuItems = [
    canViewDashboard && { key: "dashboard" as Screen, label: "Дашборд 📊" },
    canManageBusiness && { key: "business-management" as Screen, label: "Управление бизнесом 🧭" },
    canManageProduction && {
      key: "production" as Screen,
      label: "Производство 🏭",
    },
    canViewWarehouse && { key: "warehouse" as Screen, label: "Склад 📦" },
    canViewFinance && { key: "finance" as Screen, label: "Финансы 💰" },
    canViewOzon && { key: "ozon" as Screen, label: "Маркетплейсы" },
    isAdmin && { key: "website" as Screen, label: "Сайт 🌐" },
    canViewChestnyZnak && { key: "chestny-znak" as Screen, label: "Честный ЗНАК 🟨" },
    { key: "employee-home" as Screen, label: "Моя смена 👤" },
    canManageDirectories && {
      key: "directories" as Screen,
      label: "Справочники 📚",
    },
  ].filter(Boolean) as { key: Screen; label: string }[];

  const pageTitle =
    currentScreen === "valera"
      ? "Валера"
      : currentScreen === "employee-home"
      ? "Моя смена"
      : currentScreen === "connections"
      ? "Подключения"
      : currentScreen === "notifications"
      ? "Уведомления"
      : currentScreen === "dashboard"
      ? "Дашборд"
      : currentScreen === "business-management"
      ? "Управление бизнесом"
      : currentScreen === "production"
      ? "Производство"
      : currentScreen === "production-planning"
      ? "План производства"
      : currentScreen === "website"
      ? "Сайт"
      : currentScreen === "warehouse"
      ? "Склад"
      : currentScreen === "finance"
      ? "Финансы"
      : currentScreen === "fbo-mobile"
      ? "Быстрая комплектация FBO"
      : isMarketplaceScreen(currentScreen)
      ? "Маркетплейсы"
      : currentScreen === "chestny-znak-test"
      ? "Честный ЗНАК — тест"
      : currentScreen === "chestny-znak"
      ? "Честный ЗНАК"
      : currentScreen === "directories"
      ? "Справочники"
      : currentScreen === "directory-employees"
      ? "Сотрудники"
      : currentScreen === "directory-suppliers"
      ? "Поставщики"
      : currentScreen === "directory-counterparties"
      ? "Контрагенты"
      : currentScreen === "directory-products"
      ? "Изделия"
      : currentScreen === "directory-resale-products"
      ? "Товары на перепродажу"
      : currentScreen === "directory-assets"
      ? "Имущество и оборудование"
      : currentScreen === "directory-materials"
      ? "Материалы"
      : currentScreen === "directory-consumables"
      ? "Расходники"
      : currentScreen === "directory-operations"
      ? "Операции"
      : currentScreen === "directory-variants"
      ? "Цвета и размеры"
      : currentScreen === "directory-units"
      ? "Единицы измерения"
      : currentScreen === "directory-statuses"
      ? "Статусы"
      : currentScreen === "procurement-statuses"
      ? "Закупки и поступления"
      : currentScreen === "ozon-shipment-statuses"
      ? "Статусы Ozon"
      : currentScreen === "website-order-statuses"
      ? "Статусы сайта"
      : currentScreen === "warehouse-statuses"
      ? "Складские статусы"
      : "Сканер QR";

  const pageSubtitle =
    currentScreen === "valera"
      ? "Голосовой помощник, навыки и маршрутизация команд"
      : currentScreen === "employee-home"
      ? "Рабочий экран сотрудника"
      : currentScreen === "connections"
      ? "Интеграции и защищённые подключения"
      : currentScreen === "notifications"
      ? "Подключение телефона и тест push-уведомлений"
      : currentScreen === "dashboard"
      ? "Главный экран ERP"
      : currentScreen === "business-management"
      ? "Стратегия, сроки, план-факт и решения"
      : currentScreen === "production"
      ? "Управление производством"
      : currentScreen === "production-planning"
      ? "Сезонный план, прогресс и календарь производства"
      : currentScreen === "warehouse"
      ? "Закупки, поступления, остатки и отгрузки"
      : currentScreen === "website"
      ? "Заказы, сообщения и корзины интернет-магазина"
      : currentScreen === "finance"
      ? "Счета, платежи и движение средств"
      : currentScreen === "fbo-mobile"
      ? "Сканирование пачек и сбор коробок"
      : currentScreen === "yandex-market"
      ? "Сверка каталога и остатков"
      : currentScreen === "ozon"
      ? "Начисления, удержания, себестоимость и прибыль"
      : currentScreen === "chestny-znak-test"
      ? "Проверка УКЭП и чтение рабочего кабинета"
      : currentScreen === "chestny-znak"
      ? "Маркировка, СУЗ и коды идентификации"
      : currentScreen === "directories"
      ? "Выбор нужного справочника"
      : currentScreen === "directory-employees"
      ? "Справочник сотрудников и входящие заявки"
      : currentScreen === "directory-suppliers"
      ? "Справочник поставщиков"
      : currentScreen === "directory-counterparties"
      ? "Справочник контрагентов"
      : currentScreen === "directory-products"
      ? "Справочник изделий"
      : currentScreen === "directory-resale-products"
      ? "Справочник товаров на перепродажу"
      : currentScreen === "directory-assets"
      ? "Справочник имущества и оборудования"
      : currentScreen === "directory-materials"
      ? "Справочник материалов"
      : currentScreen === "directory-consumables"
      ? "Справочник расходников"
      : currentScreen === "directory-operations"
      ? "Справочник производственных операций"
      : currentScreen === "directory-variants"
      ? "Справочник цветов и размеров"
      : currentScreen === "directory-units"
      ? "Справочник единиц измерения"
      : currentScreen === "website-order-statuses"
      ? "Названия и цвета статусов заказов сайта"
      : currentScreen === "directory-statuses"
      ? "Справочник статусов"
      : "Сканирование кодов";

  const canGoBack = useMemo(() => {
    return (canViewConnections&&connectionsChild.current===currentScreen)||(currentScreen !== getDefaultScreen() && currentScreen !== "scanner");
  }, [currentScreen, isAdmin, isManager,canViewConnections]);

  const userEmail = session?.user?.email || "";
  const userInitial = userEmail ? userEmail[0].toUpperCase() : "U";

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(SCREEN_STORAGE_KEY, currentScreen);
      const launchUrl = new URL(window.location.href);
      if (launchUrl.searchParams.has("erp_screen")) {
        if(launchUrl.searchParams.get("erp_screen")==="marketplaces")launchUrl.searchParams.delete("marketplace");
        if(launchUrl.searchParams.get("erp_screen")==="website"){launchUrl.searchParams.delete("website_tab");launchUrl.searchParams.delete("support_event")}
        launchUrl.searchParams.delete("erp_screen");
        window.history.replaceState(null, "", launchUrl.toString());
      }

      if (currentScreen !== "valera") {
        const url = new URL(window.location.href);
        const hadValeraFlag =
          url.searchParams.get("valera") === "1" ||
          url.searchParams.get("assistant") === "valera" ||
          url.hash === "#valera";

        if (hadValeraFlag) {
          url.searchParams.delete("valera");
          url.searchParams.delete("assistant");
          if (url.hash === "#valera") url.hash = "";
          window.history.replaceState(null, "", url.toString());
        }
      }
    }
  }, [currentScreen]);

  useEffect(() => {
    document.body.style.overflow = menuOpen ? "hidden" : "auto";

    return () => {
      document.body.style.overflow = "auto";
    };
  }, [menuOpen]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        userMenuRef.current &&
        !userMenuRef.current.contains(event.target as Node)
      ) {
        setUserMenuOpen(false);
      }
    }

    if (userMenuOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [userMenuOpen]);

  useEffect(()=>{
    let alive=true,authEventSeen=false;
    setAuthLoading(true);setAuthStartupError("");setProfileStartupError("");
    const settle=(value:any)=>{if(!alive)return;setSession(value);setAuthStartupError("");setAuthLoading(false);};
    const {data:{subscription}}=supabase.auth.onAuthStateChange((event,newSession)=>{
      // Initial session is confirmed by the bounded getSession call below.
      if(event==="INITIAL_SESSION")return;
      authEventSeen=true;settle(newSession);
    });
    void withDeadline(supabase.auth.getSession()).then(({data,error})=>{
      if(error)throw error;if(!authEventSeen)settle(data.session);
    }).catch(()=>{if(alive&&!authEventSeen){setAuthStartupError("Не удалось подключиться к ERP.");setAuthLoading(false);}});
    return()=>{alive=false;subscription.unsubscribe();};
  },[startupAttempt]);

  const startupUserId=session?.user?.id??null;
  useEffect(()=>{
    const epoch=++profileEpoch.current;
    setProfileStartupError("");setProfileLoadedId(null);
    if(startupUserId&&!authLoading&&!authStartupError){void loadEmployees();void loadCurrentEmployee(startupUserId,epoch);return;}
    setEmployees([]);setCurrentEmployee(null);setCurrentEmployeeLoading(false);
  },[startupUserId,authLoading,authStartupError,startupAttempt]);
  useEffect(()=>{if(startupReady(authLoading,authStartupError,startupUserId,profileLoadedId,profileStartupError))dismissStartupSplash();},[authLoading,authStartupError,startupUserId,profileLoadedId,profileStartupError]);

  useEffect(() => {
    if (!session || currentEmployeeLoading) return;
    if (!currentEmployee) return;

    if (currentScreen === "valera") return;
    if (currentScreen === "employee-home") return;
    if(currentScreen==="connections"&&!canViewConnections){setCurrentScreen("employee-home");return;}

    if (currentScreen === "scanner") {
      if (!canUseScanner) setCurrentScreen("employee-home");
      return;
    }

    if (currentScreen === "business-management" && !canManageBusiness) {
      setCurrentScreen("employee-home");
      return;
    }
    if (currentScreen === "dashboard" && !canViewDashboard) {
      setCurrentScreen("employee-home");
      return;
    }

    if (
      (currentScreen === "production" ||
        currentScreen === "production-planning") &&
      !canManageProduction
    ) {
      setCurrentScreen("employee-home");
      return;
    }

    if ((currentScreen === "website" || currentScreen === "website-order-statuses" || currentScreen === "yandex-market") && !isAdmin) {
      setCurrentScreen("employee-home");
      return;
    }

    if (currentScreen === "warehouse" && !canViewWarehouse) {
      setCurrentScreen("employee-home");
      return;
    }

    if (currentScreen === "finance" && !canViewFinance) {
      setCurrentScreen("employee-home");
      return;
    }

    if ((currentScreen === "ozon" || currentScreen === "fbo-mobile") && !canViewOzon) {
      setCurrentScreen("employee-home");
      return;
    }

    if ((currentScreen === "chestny-znak" || currentScreen === "chestny-znak-test") && !canViewChestnyZnak) {
      setCurrentScreen("employee-home");
      return;
    }

    if (
      (currentScreen === "directories" ||
        currentScreen === "directory-employees" ||
        currentScreen === "directory-suppliers" ||
        currentScreen === "directory-counterparties" ||
        currentScreen === "directory-products" ||
        currentScreen === "directory-resale-products" ||
        currentScreen === "directory-assets" ||
        currentScreen === "directory-materials" ||
        currentScreen === "directory-consumables" ||
        currentScreen === "directory-operations" ||
        currentScreen === "directory-variants" ||
        currentScreen === "directory-units" ||
        currentScreen === "directory-statuses" ||
        currentScreen === "procurement-statuses" ||
        currentScreen === "warehouse-statuses" || currentScreen === "website-order-statuses" || currentScreen === "ozon-shipment-statuses") &&
      !canManageDirectories
    ) {
      setCurrentScreen("employee-home");
    }
  }, [
    session,
    currentEmployee,
    currentEmployeeLoading,
    currentScreen,
    canUseScanner,
    canViewDashboard,
    canManageBusiness,
    canManageProduction,
    canViewWarehouse,
    isAdmin,
    canViewFinance,
    canViewOzon,
    canViewConnections,
    canViewChestnyZnak,
    canManageDirectories,
  ]);

  async function loadCurrentEmployee(userId:string,epoch:number) {
    try {
      setCurrentEmployeeLoading(true);

      if (!userId) {
        setCurrentEmployee(null);
        return;
      }

      const { data, error } = await withDeadline(supabase
        .from("employees")
        .select("*")
        .eq("auth_user_id", userId)
        .maybeSingle());
      if(epoch!==profileEpoch.current)return;

      if (error) {
        throw error;
      }

      const employee = (data as Employee | null) || null;

      if (!employee) {
        setCurrentEmployee(null);
        return;
      }

      const { data: profileData, error: profileError } = await withDeadline(supabase
        .from("user_profiles")
        .select("role_code, role")
        .eq("id", userId)
        .maybeSingle());
      if(epoch!==profileEpoch.current)return;

      if (profileError) {
        console.error("Ошибка получения роли пользователя", profileError);
      }

      const profileRole =
        (profileData as { role_code?: string | null; role?: string | null } | null)
          ?.role_code ||
        (profileData as { role_code?: string | null; role?: string | null } | null)
          ?.role ||
        null;

      setCurrentEmployee({
        ...employee,
        business_app_role: employee.app_role || employee.role || "employee",
        constructor_admin: employee.app_role === "admin" && employee.is_active === true,
        app_role: profileRole || employee.app_role || employee.role || "employee",
      });
    } catch (error) {
      if(epoch===profileEpoch.current){setProfileStartupError("Не удалось загрузить профиль сотрудника.");setCurrentEmployee(null);}
    } finally {
      if(epoch===profileEpoch.current){setProfileLoadedId(userId);setCurrentEmployeeLoading(false);}
    }
  }

  async function loadEmployees() {
    try {
      setEmployeesLoading(true);
      setEmployeesError("");

      const { data, error } = await supabase
        .from("employees")
        .select("*")
        .order("created_at", { ascending: true });

      if (error) {
        throw error;
      }

      setEmployees((data as Employee[]) || []);
    } catch (error) {
      setEmployeesError(
        error instanceof Error ? error.message : "Ошибка загрузки сотрудников"
      );
    } finally {
      setEmployeesLoading(false);
    }
  }

  async function handleLogin(email: string, password: string) {
    try {
      setLoginLoading(true);
      setLoginError("");

      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        throw error;
      }
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "Ошибка входа");
    } finally {
      setLoginLoading(false);
    }
  }

  async function handleLogout() {
    setUserMenuOpen(false);
    setCurrentEmployee(null);
    await supabase.auth.signOut();
  }

  function handleOpenDirectory(directoryKey: string, recordId?: string) {
    if (!canManageDirectories) {
      setCurrentScreen("scanner");
      return;
    }

    setDirectoryRecord(recordId ? { key: directoryKey, id: recordId } : null);
    switch (directoryKey) {
      case "employees":
        setCurrentScreen("directory-employees");
        break;
      case "suppliers":
        setCurrentScreen("directory-suppliers");
        break;
      case "counterparties":
        setCurrentScreen("directory-counterparties");
        break;
      case "products":
        setCurrentScreen("directory-products");
        break;
      case "resale-products":
        setCurrentScreen("directory-resale-products");
        break;
      case "assets":
        setCurrentScreen("directory-assets");
        break;
      case "materials":
        setCurrentScreen("directory-materials");
        break;
      case "consumables":
        setCurrentScreen("directory-consumables");
        break;
      case "operations":
        setCurrentScreen("directory-operations");
        break;
      case "variants":
        setCurrentScreen("directory-variants");
        break;
      case "units":
        setCurrentScreen("directory-units");
        break;
      case "statuses":
        setCurrentScreen("directory-statuses");
        break;
      case "procurement-statuses":
        setCurrentScreen("procurement-statuses");
        break;
      case "ozon-shipment-statuses":
        setCurrentScreen("ozon-shipment-statuses");
        break;
      case "website-order-statuses":
        setCurrentScreen(isAdmin ? "website-order-statuses" : "directories");
        break;
      case "warehouse-statuses":
        setCurrentScreen("warehouse-statuses");
        break;
      default:
        setCurrentScreen("directories");
        break;
    }
  }

  function getDefaultScreen(): Screen {
    if (isAdmin || isManager) return "dashboard";
    return "employee-home";
  }

  function openConnections(){
    if(!canViewConnections)return;
    connectionsPrevious.current=previousConnectionScreen(currentScreen,connectionsPrevious.current,connectionsChild.current);
    connectionsChild.current=null;setUserMenuOpen(false);setCurrentScreen("connections");
  }
  function openConnectedIntegration(section:ConnectionSection){
    if(!canViewConnections)return;
    const target=integrationChildScreen(section);connectionsChild.current=target;
    if(section==="edo")setSignatureOpenRequest(x=>x+1);
    setCurrentScreen(target);
  }
  useEffect(()=>{if(currentScreen!=="connections"&&currentScreen!==connectionsChild.current)connectionsChild.current=null;},[currentScreen]);
  function handleGoBack() {
    if(currentScreen==="connections"){setCurrentScreen(connectionsPrevious.current);return;}
    if(canViewConnections&&connectionsChild.current===currentScreen){connectionsChild.current=null;setCurrentScreen("connections");return;}
    if (directoryRecord) setDirectoryRecord(null);
    if (currentScreen === "production") {
      setProductionInitialTab("jobs");
      setCurrentScreen(getDefaultScreen());
      return;
    }

    if (currentScreen === "production-planning") {
      setCurrentScreen(getDefaultScreen());
      return;
    }

    if (
      currentScreen === "warehouse" ||
      currentScreen === "website" ||
      currentScreen === "finance" ||
      currentScreen === "fbo-mobile" ||
      currentScreen === "ozon" || currentScreen === "yandex-market"
    ) {
      setCurrentScreen(getDefaultScreen());
      return;
    }

    if (currentScreen === "scanner") {
      setCurrentScreen(getDefaultScreen());
      return;
    }

    if (currentScreen === "directories") {
      setCurrentScreen(getDefaultScreen());
      return;
    }

    if (
      currentScreen === "directory-employees" ||
      currentScreen === "directory-suppliers" ||
      currentScreen === "directory-counterparties" ||
      currentScreen === "directory-products" ||
      currentScreen === "directory-resale-products" ||
      currentScreen === "directory-assets" ||
      currentScreen === "directory-materials" ||
      currentScreen === "directory-consumables" ||
      currentScreen === "directory-operations" ||
      currentScreen === "directory-variants" ||
      currentScreen === "directory-units" ||
      currentScreen === "directory-statuses" ||
      currentScreen === "procurement-statuses" ||
      currentScreen === "warehouse-statuses" || currentScreen === "website-order-statuses" || currentScreen === "ozon-shipment-statuses"
    ) {
      setCurrentScreen("directories");
      return;
    }

    setCurrentScreen(getDefaultScreen());
  }

  function renderStubDirectory(title: string) {
    return (
      <div
        style={{
          background: "#ffffff",
          borderRadius: 20,
          padding: 24,
          border: "1px solid #dbe4f0",
          boxShadow: "0 10px 24px rgba(15, 23, 42, 0.06)",
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        <div
          style={{
            fontSize: 24,
            fontWeight: 700,
            color: "#0f172a",
          }}
        >
          {title}
        </div>

        <div
          style={{
            color: "#64748b",
            lineHeight: 1.6,
          }}
        >
          Этот справочник ещё не настроен. Дальше будем добавлять его отдельно.
        </div>

        <div>
          <button
            onClick={() => setCurrentScreen("directories")}
            style={{
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              borderRadius: 12,
              padding: "10px 14px",
              cursor: "pointer",
              fontWeight: 600,
              color: "#0f172a",
            }}
          >
            Назад к справочникам
          </button>
        </div>
      </div>
    );
  }

  function renderAccessDenied() {
    return (
      <div
        style={{
          background: "#ffffff",
          borderRadius: 20,
          padding: 24,
          border: "1px solid #fecaca",
          boxShadow: "0 10px 24px rgba(15, 23, 42, 0.06)",
        }}
      >
        <div
          style={{
            fontSize: 24,
            fontWeight: 800,
            color: "#991b1b",
          }}
        >
          Нет доступа
        </div>

        <div
          style={{
            marginTop: 8,
            color: "#64748b",
            lineHeight: 1.6,
          }}
        >
          Для этого раздела у пользователя нет прав. Обратись к администратору.
        </div>
      </div>
    );
  }

  function renderContent() {
    if (currentEmployeeLoading) return <StartupScreen label="Загружаю профиль сотрудника" />;

    if (!currentEmployee) {
      return (
        <div
          style={{
            background: "#ffffff",
            borderRadius: 20,
            padding: 24,
            border: "1px solid #fde68a",
            boxShadow: "0 10px 24px rgba(15, 23, 42, 0.06)",
          }}
        >
          <div
            style={{
              fontSize: 24,
              fontWeight: 800,
              color: "#92400e",
            }}
          >
            Пользователь не привязан к сотруднику
          </div>

          <div
            style={{
              marginTop: 8,
              color: "#64748b",
              lineHeight: 1.6,
            }}
          >
            В Supabase Auth пользователь есть, но в таблице employees не найден
            сотрудник с таким auth_user_id.
          </div>
        </div>
      );
    }

    if (currentScreen === "valera") {
      return (
        <ValeraPage
          userName={currentEmployee.full_name}
          roleCode={currentRoleCode}
          access={{
            isAdmin,
            isManager,
            canViewDashboard,
            canManageProduction,
            canViewWarehouse,
            canViewFinance,
            canUseScanner,
          }}
        />
      );
    }

    if (currentScreen === "employee-home") {
      return (
        <EmployeeMobilePage
          onOpenScanner={() => setCurrentScreen("scanner")}
          dashboardFinishTarget={dashboardFinishTarget}
          dashboardStartCutting={dashboardStartCutting}
          onDashboardStartConsumed={()=>setDashboardStartCutting(false)}
          onDashboardFinishConsumed={()=>setDashboardFinishTarget(null)}
        />
      );
    }

    if(currentScreen==="connections")return canViewConnections?<ConnectionsCenter authEnabled={signaturePriority.edo.error?null:edoAuthorizationGate(signaturePriority.edo.result)} onRenewed={async()=>{}} onOpenIntegration={openConnectedIntegration}/>:renderAccessDenied();

    if (currentScreen === "notifications") {
      return (
        <div style={{ maxWidth: 640, margin: "0 auto", padding: 16 }}>
          <PushNotificationsPanel />
        </div>
      );
    }

    if (currentScreen === "dashboard") {
      if (!canViewDashboard) return renderAccessDenied();

      return (
        <DashboardPage
          showWebsiteOrders={isAdmin}
          showSignatureQueue={isAdmin}
          showPrintConsumption={canManageBusiness&&currentEmployee?.is_active===true}
          signaturePriority={signaturePriority}
          signatureOpenRequest={signatureOpenRequest}
          onOpenIncomingEdo={isAdmin?()=>{setIncomingEdoRequest(v=>v+1);setCurrentScreen("chestny-znak")}:undefined}
          dashboardUserId={session?.user?.id??null}
          onOpenYandex={isAdmin?()=>setCurrentScreen("yandex-market"):undefined}
          onOpenLabelPrint={canViewChestnyZnak?()=>{setDashboardPrintRequest(v=>v+1);setChzPrintOpen(true);setCurrentScreen("chestny-znak");}:undefined}
          fbsPickupFeed={fbsPickupFeed}
          onOpenReturns={canViewPickupReturns?()=>{setOzonReturnsRequest(x=>x+1);setCurrentScreen("ozon");}:undefined}
          onOpenFbs={canViewOzon ? () => {
            setOzonFbsRequest(previous => previous + 1);
            setCurrentScreen("ozon");
          } : undefined}
          alerts={alerts}
          alertsOpen={alertsOpen}
          setAlertsOpen={setAlertsOpen}
          employeesOpen={employeesOpen}
          setEmployeesOpen={setEmployeesOpen}
          employees={employees}
          employeesLoading={employeesLoading}
          employeesError={employeesError}
        />
      );
    }

    if (currentScreen === "business-management") return canManageBusiness ? <BusinessManagementPage /> : renderAccessDenied();

    if (currentScreen === "production") {
      if (!canManageProduction) return renderAccessDenied();

      return <Production initialTab={productionInitialTab} canViewConstructor={currentEmployee?.constructor_admin === true} />;
    }

    if (currentScreen === "production-planning") {
      if (!canManageProduction) return renderAccessDenied();

      return <Production initialTab="plan" />;
    }

    if (currentScreen === "website") return isAdmin ? <WebsitePage request={websiteRequest} userId={session?.user?.id??null} /> : renderAccessDenied();
    if (currentScreen === "yandex-market") return isAdmin ? <section id="marketplace-panel-yandex-market" role="tabpanel" aria-labelledby="marketplace-tab-yandex-market"><YandexMarketPage /></section> : renderAccessDenied();

    if (currentScreen === "warehouse") {
      if (!canViewWarehouse) return renderAccessDenied();

      return <WarehousePage />;
    }

    if (currentScreen === "finance") {
      if (!canViewFinance) return renderAccessDenied();

      return <FinancePage payroll={
        <DashboardPage view="payroll" employees={employees}
          employeesLoading={employeesLoading} employeesError={employeesError} />
      } />;
    }

    if (currentScreen === "fbo-mobile") return canViewOzon ? <FboMobilePage/> : renderAccessDenied();

    if (currentScreen === "ozon") {
      if (!canViewOzon) return renderAccessDenied();

      return null;
    }

    if (currentScreen === "chestny-znak-test") {
      if (!canViewChestnyZnak) return renderAccessDenied();
      return <ChestnyZnakAuthTestPage ownerDiagnostics={Boolean(canManageBusiness&&currentEmployee?.is_active===true)} />;
    }

    if (currentScreen === "chestny-znak") {
      if (!canViewChestnyZnak) return renderAccessDenied();

      return <ChestnyZnakTabs signaturePriority={isAdmin?signaturePriority:undefined} edoRequest={incomingEdoRequest} printRequest={dashboardPrintRequest} authEnabled={signaturePriority.edo.error?null:edoAuthorizationGate(signaturePriority.edo.result)} serviceTools={<>{canManageBusiness&&currentEmployee?.is_active===true&&session?.user?.id&&<EdoXmlSelfTest key={session.user.id} userId={session.user.id}/>}<details open={chzPrintOpen} onToggle={e=>setChzPrintOpen(e.currentTarget.open)} style={{padding:16,background:"#fff",border:"1px solid #e2e8f0",borderRadius:14}}><summary style={{cursor:"pointer",fontWeight:800}}>Ручная печать этикеток (резерв)</summary>{chzPrintOpen&&<DashboardBatchLabels />}</details><details open={chzTestOpen} onToggle={e=>setChzTestOpen(e.currentTarget.open)} style={{padding:16,background:"#fff",border:"1px solid #e2e8f0",borderRadius:14}}><summary style={{cursor:"pointer",fontWeight:800}}>Диагностика подключения Честного знака</summary>{chzTestOpen&&<ChestnyZnakAuthTestPage ownerDiagnostics={Boolean(canManageBusiness&&currentEmployee?.is_active===true)} />}</details></>}>{serviceMode=><ChestnyZnakPage serviceMode={serviceMode}/>}</ChestnyZnakTabs>;
    }

    if (currentScreen === "directories") {
      if (!canManageDirectories) return renderAccessDenied();

      return <DirectoriesPage onOpenDirectory={handleOpenDirectory} showWebsiteStatuses={isAdmin} />;
    }

    if (currentScreen === "directory-employees") {
      if (!canManageDirectories) return renderAccessDenied();

      return <EmployeesDirectory initialViewId={directoryRecordId("employees")} />;
    }

    if (currentScreen === "directory-units") {
      if (!canManageDirectories) return renderAccessDenied();

      return <UnitsDirectory />;
    }

    if (currentScreen === "directory-materials") {
      if (!canManageDirectories) return renderAccessDenied();

      return <MaterialsDirectory initialViewId={directoryRecordId("materials")} />;
    }

    if (currentScreen === "directory-consumables") {
      if (!canManageDirectories) return renderAccessDenied();

      return <ConsumablesDirectory initialViewId={directoryRecordId("consumables")} />;
    }

    if (currentScreen === "directory-suppliers") {
      if (!canManageDirectories) return renderAccessDenied();

      return renderStubDirectory("Поставщики");
    }

    if (currentScreen === "directory-counterparties") {
      if (!canManageDirectories) return renderAccessDenied();

       return <CounterpartiesDirectory initialViewId={directoryRecordId("counterparties")} />;
    }

    if (currentScreen === "directory-products") {
      if (!canManageDirectories) return renderAccessDenied();

      return <ProductsDirectory initialViewId={directoryRecordId("products")} />;
    }

    if (currentScreen === "directory-resale-products") {
      if (!canManageDirectories) return renderAccessDenied();

      return <ResaleProductsDirectory initialViewId={directoryRecordId("resale-products")} />;
    }

    if (currentScreen === "directory-assets") {
      if (!canManageDirectories) return renderAccessDenied();

      return <AssetsDirectory initialViewId={directoryRecordId("assets")} />;
    }

    if (currentScreen === "directory-operations") {
      if (!canManageDirectories) return renderAccessDenied();

      return renderStubDirectory("Операции");
    }

    if (currentScreen === "directory-variants") {
      if (!canManageDirectories) return renderAccessDenied();

      return <VariantsDirectory />;
    }

    if (currentScreen === "directory-statuses") {
      if (!canManageDirectories) return renderAccessDenied();

      return (
        <StatusesDirectory
          onOpenProcurement={() => setCurrentScreen("procurement-statuses")}
          onOpenWarehouse={() => setCurrentScreen("warehouse-statuses")}
          onOpenWebsite={isAdmin?()=>setCurrentScreen("website-order-statuses"):undefined}
        />
      );
    }

    if (currentScreen === "procurement-statuses") {
      if (!canManageDirectories) return renderAccessDenied();

      return <ProcurementStatusesPage />;
    }

    if (currentScreen === "ozon-shipment-statuses") {
      if (!canManageDirectories) return renderAccessDenied();
      return <OzonShipmentStatuses />;
    }

    if (currentScreen === "website-order-statuses") return isAdmin ? <WebsiteOrderStatusesPage /> : renderAccessDenied();

    if (currentScreen === "warehouse-statuses") {
      if (!canManageDirectories) return renderAccessDenied();

      return <WarehouseStatusesPage />;
    }

    if (currentScreen === "scanner") {
      if (!canUseScanner) return renderAccessDenied();

      return (
        <QRScanner
          onTakenToWork={() => {
            if (canManageProduction) {
              setCurrentScreen("employee-home");
              return;
            }

            setCurrentScreen("employee-home");
          }}
        />
      );
    }

    return null;
  }

  if(authStartupError||profileStartupError)return <div style={{minHeight:"100dvh",background:"#090b0c",color:"#fff",display:"grid",placeContent:"center",padding:16,textAlign:"center",gap:12}} role="alert"><strong>{authStartupError||profileStartupError}</strong><button type="button" onClick={()=>setStartupAttempt(x=>x+1)}>Повторить</button></div>;
  if(authLoading||(startupUserId&&profileLoadedId!==startupUserId))return <StartupScreen label="Загружаю Стритстрим" />;

  if (!session) {
    return (
      <AuthPage
        onLogin={handleLogin}
        loginLoading={loginLoading}
        loginError={loginError}
      />
    );
  }

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "linear-gradient(180deg, #eef4ff 0%, #f8fafc 100%)",
        fontFamily: "Arial, sans-serif",
      }}
    >
      {menuOpen && (
        <div
          onClick={() => setMenuOpen(false)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15, 23, 42, 0.42)",
            zIndex: 9999,
            display: "flex",
            justifyContent: "flex-start",
            alignItems: "stretch",
            backdropFilter: "blur(2px)",
          }}
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 300,
              maxWidth: "84vw",
              height: "100%",
              background: "linear-gradient(180deg, #0f172a 0%, #172554 100%)",
              color: "#fff",
              padding: 20,
              boxSizing: "border-box",
              overflowY: "auto",
              boxShadow: "0 18px 40px rgba(0,0,0,0.35)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 20,
              }}
            >
              <div>
                <div style={{ fontSize: 22, fontWeight: 700 }}>
                  ERP-система
                </div>

                {currentEmployee && (
                  <div
                    style={{
                      marginTop: 4,
                      color: "rgba(255,255,255,0.72)",
                      fontSize: 13,
                    }}
                  >
                    {currentEmployee.app_role === "admin"
                      ? "Администратор"
                      : currentEmployee.app_role === "manager"
                      ? "Менеджер"
                      : "Сотрудник"}
                  </div>
                )}
              </div>

              <button
                onClick={() => setMenuOpen(false)}
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 12,
                  border: "1px solid rgba(255,255,255,0.14)",
                  background: "rgba(255,255,255,0.08)",
                  color: "#fff",
                  cursor: "pointer",
                  fontSize: 18,
                }}
              >
                ×
              </button>
            </div>

            <div style={{ display: "grid", gap: 10 }}>
              {menuItems.length === 0 && (
                <div
                  style={{
                    background: "rgba(255,255,255,0.07)",
                    borderRadius: 14,
                    padding: 14,
                    color: "rgba(255,255,255,0.78)",
                    lineHeight: 1.5,
                  }}
                >
                  Для пользователя не настроены права доступа.
                </div>
              )}

              {menuItems.map((item) => {
                const isActive =
                  (item.key === "dashboard" && currentScreen === "dashboard") ||
                  (item.key === "business-management" && currentScreen === "business-management") ||
                  (item.key === "production" &&
                    currentScreen === "production") ||
                  (item.key === "production-planning" &&
                    currentScreen === "production-planning") ||
                  (item.key === "warehouse" &&
                    currentScreen === "warehouse") ||
                  (item.key === "website" && currentScreen === "website") ||
                  (item.key === "finance" && currentScreen === "finance") ||
                  (item.key === "ozon" && isMarketplaceMenuActive(currentScreen)) ||
                  (item.key === "chestny-znak" && (currentScreen === "chestny-znak" || currentScreen === "chestny-znak-test")) ||
                  (item.key === "fbo-mobile" && currentScreen === "fbo-mobile") ||
                  (item.key === "valera" && currentScreen === "valera") ||
                  (item.key === "directories" &&
                    (currentScreen === "directories" ||
                      currentScreen === "directory-employees" ||
                      currentScreen === "directory-suppliers" ||
                      currentScreen === "directory-counterparties" ||
                      currentScreen === "directory-products" ||
        currentScreen === "directory-resale-products" ||
                      currentScreen === "directory-assets" ||
                      currentScreen === "directory-materials" ||
                      currentScreen === "directory-consumables" ||
                      currentScreen === "directory-operations" ||
                      currentScreen === "directory-variants" ||
                      currentScreen === "directory-units" ||
                      currentScreen === "directory-statuses" ||
                      currentScreen === "procurement-statuses" ||
                      currentScreen === "warehouse-statuses" || currentScreen === "website-order-statuses" || currentScreen === "ozon-shipment-statuses")) ||
                  (item.key === "scanner" && currentScreen === "scanner") ||
                  (item.key === "employee-home" &&
                    currentScreen === "employee-home") ||
                  (item.key === "notifications" &&
                    currentScreen === "notifications");

                return (
                  <button
                    key={item.key}
                    onClick={() => {
                      switch (item.key) {
                        case "business-management":
                          setCurrentScreen("business-management");
                          break;
                        case "dashboard":
                          setCurrentScreen("dashboard");
                          break;
                        case "production":
                          setProductionInitialTab("jobs");
                          setCurrentScreen("production");
                          break;
                        case "production-planning":
                          setCurrentScreen("production-planning");
                          break;
                        case "warehouse":
                          setCurrentScreen("warehouse");
                          break;
                        case "website":
                          setCurrentScreen("website");
                          break;
                        case "finance":
                          setCurrentScreen("finance");
                          break;
                        case "fbo-mobile":
                          setCurrentScreen("fbo-mobile");
                          break;
                        case "yandex-market":
                          setCurrentScreen("yandex-market");
                          break;
                        case "ozon":
                          setCurrentScreen(marketplaceMenuTarget(currentScreen,lastMarketplace.current));
                          break;
                        case "chestny-znak":
                          setCurrentScreen("chestny-znak");
                          break;
                        case "chestny-znak-test":
                          setCurrentScreen("chestny-znak-test");
                          break;
                        case "valera":
                          setCurrentScreen("valera");
                          break;
                        case "directories":
                          setCurrentScreen("directories");
                          break;
                        case "scanner":
                          setCurrentScreen("scanner");
                          break;
                        case "employee-home":
                          setCurrentScreen("employee-home");
                          break;
                        case "notifications":
                          setCurrentScreen("notifications");
                          break;
                        default:
                          break;
                      }

                      setMenuOpen(false);
                    }}
                    style={{
                      background: isActive
                        ? "linear-gradient(135deg, #2563eb 0%, #3b82f6 100%)"
                        : "rgba(255,255,255,0.07)",
                      color: "#fff",
                      border: isActive
                        ? "1px solid rgba(147, 197, 253, 0.7)"
                        : "1px solid rgba(255,255,255,0.04)",
                      borderRadius: 14,
                      padding: "14px 16px",
                      textAlign: "left",
                      cursor: "pointer",
                      fontSize: 16,
                      fontWeight: isActive ? 700 : 500,
                      boxShadow: isActive
                        ? "0 8px 18px rgba(37, 99, 235, 0.28)"
                        : "none",
                    }}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            <ErpThemeSelector preference={preference} onChoose={chooseTheme} />
            <div className="erp-menu-build">Сборка {APP_BUILD}</div>
          </aside>
        </div>
      )}

      <main
        className="erp-workspace"
        style={{
          padding: hasFullLayout ? (currentScreen === "scanner" ? 8 : 16) : 0,
        }}
      >
        <div
          className="erp-workspace-frame"
          style={{
            // Keep the camera screen compact; regular workspaces use the full viewport.
            maxWidth: hasFullLayout && currentScreen === "scanner" ? 1200 : undefined,
            width: "100%",
            minWidth: 0,
            margin: "0 auto",
            display: "flex",
            flexDirection: "column",
            gap: hasFullLayout ? (currentScreen === "scanner" ? 8 : 16) : 0,
          }}
        >
          {hasFullLayout && (
            <div className="erp-topbar"
              style={{
                background: "#ffffff",
                borderRadius: 22,
                padding: currentScreen === "scanner" ? "6px 8px" : 18,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: currentScreen === "scanner" ? 8 : 12,
                border: "1px solid #dbe4f0",
                boxShadow: "0 10px 24px rgba(15, 23, 42, 0.06)",
                flexWrap: currentScreen === "scanner" ? "nowrap" : "wrap",
              }}
            >
              <div className="erp-topbar-main"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: currentScreen === "scanner" ? 8 : 12,
                  minWidth: 0,
                  flex: currentScreen === "scanner" ? "1 1 0" : "1 1 380px",
                }}
              >
                <button
                  className="erp-topbar-icon" aria-label="Открыть меню"
                  onClick={() => setMenuOpen(true)}
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 14,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 4,
                    padding: 0,
                    flexShrink: 0,
                    boxShadow: "0 6px 14px rgba(15, 23, 42, 0.06)",
                  }}
                >
                  <span
                    style={{
                      display: "block",
                      width: 18,
                      height: 2,
                      background: "#0f172a",
                      borderRadius: 2,
                    }}
                  />
                  <span
                    style={{
                      display: "block",
                      width: 18,
                      height: 2,
                      background: "#0f172a",
                      borderRadius: 2,
                    }}
                  />
                  <span
                    style={{
                      display: "block",
                      width: 18,
                      height: 2,
                      background: "#0f172a",
                      borderRadius: 2,
                    }}
                  />
                </button>

                {canGoBack && (
                  <button className="erp-topbar-icon"
                    aria-label="Назад" onClick={handleGoBack}
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: 14,
                      border: "1px solid #cbd5e1",
                      background: "#ffffff",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                      boxShadow: "0 6px 14px rgba(15, 23, 42, 0.06)",
                      fontSize: 22,
                      color: "#0f172a",
                      fontWeight: 700,
                    }}
                    title="Назад"
                  >
                    ←
                  </button>
                )}

                <div className="erp-topbar-title-wrap" style={{ minWidth: 0 }}>
                  <div className="erp-topbar-title" title={pageTitle}
                    style={{
                      fontSize: currentScreen === "scanner" ? 18 : 28,
                      fontWeight: 700,
                      color: "#0f172a",
                      lineHeight: 1.1,
                      wordBreak: "break-word",
                    }}
                  >
                    {pageTitle}
                  </div>

                  {currentScreen !== "scanner" && (
                    <div className="erp-topbar-subtitle"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        flexWrap: "wrap",
                        fontSize: 15,
                        color: "#64748b",
                        marginTop: 4,
                        lineHeight: 1.4,
                        wordBreak: "break-word",
                      }}
                    >
                      <span>{pageSubtitle}</span>
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          borderRadius: 999,
                          background: "#eff6ff",
                          color: "#2563eb",
                          border: "1px solid #bfdbfe",
                          padding: "2px 7px",
                          fontSize: 11,
                          fontWeight: 800,
                          whiteSpace: "nowrap",
                        }}
                      >
                        Сборка {APP_BUILD}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {isAdmin&&<WebsiteNotificationBell pickup={fbsPickupFeed.summary} onOpenReturns={canViewPickupReturns?()=>{setUserMenuOpen(false);setOzonReturnsRequest(x=>x+1);setCurrentScreen("ozon");}:undefined} userId={session?.user?.id??null} onOpenFbs={()=>{setUserMenuOpen(false);setCurrentScreen("dashboard");}} onOpenShift={()=>{setUserMenuOpen(false);setCurrentScreen("employee-home");}} signature={signaturePriority.summary} onOpenDocumentReview={()=>{setUserMenuOpen(false);setIncomingEdoRequest(v=>v+1);setCurrentScreen("chestny-znak")}} onOpenSignature={()=>{setUserMenuOpen(false);setSignatureOpenRequest(x=>x+1);setCurrentScreen("dashboard");}} onOpenOrders={()=>{setWebsiteRequest(x=>({tab:"orders",event:null,seq:x.seq+1}));setUserMenuOpen(false);setCurrentScreen("website")}} onOpenMessages={()=>{setWebsiteRequest(x=>({tab:"messages",event:null,seq:x.seq+1}));setUserMenuOpen(false);setCurrentScreen("website")}} onOpenSettings={()=>{setUserMenuOpen(false);setCurrentScreen("notifications")}}/>}
              <div
                ref={userMenuRef} className="erp-topbar-user"
                style={{
                  position: "relative",
                  display: "flex",
                  alignItems: "center",
                  flexShrink: 0,
                  marginLeft: "auto",
                }}
              >
                <button className={"erp-topbar-profile"+(canManageBusiness?" erp-owner-brand-avatar":"")}
                  aria-label="Профиль пользователя" title={userEmail}
                  onClick={() => setUserMenuOpen((prev) => !prev)}
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 999,
                    border: "1px solid #bfdbfe",
                    background:
                      "linear-gradient(135deg, #dbeafe 0%, #eff6ff 100%)",
                    color: "#1d4ed8",
                    fontSize: 20,
                    fontWeight: 700,
                    cursor: "pointer",
                    boxShadow: "0 6px 14px rgba(37, 99, 235, 0.08)",
                    flexShrink: 0,
                  }}
                >
                  {canManageBusiness?<img className="erp-owner-brand-mark" src="/masked-icon.svg" alt="" aria-hidden="true"/>:userInitial}
                </button>

                {userMenuOpen && (
                  <div className="erp-topbar-user-menu"
                    style={{
                      position: "absolute",
                      top: 58,
                      right: 0,
                      minWidth: 220,
                      background: "#ffffff",
                      border: "1px solid #dbe4f0",
                      borderRadius: 14,
                      boxShadow: "0 14px 30px rgba(15, 23, 42, 0.12)",
                      padding: 8,
                      zIndex: 1000,
                    }}
                  >
                    <div
                      style={{
                        padding: "8px 10px 10px 10px",
                        borderBottom: "1px solid #eef2f7",
                        marginBottom: 8,
                      }}
                    >
                      <div
                        style={{
                          fontSize: 12,
                          color: "#64748b",
                          marginBottom: 4,
                        }}
                      >
                        Пользователь
                      </div>

                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          color: "#0f172a",
                          wordBreak: "break-word",
                        }}
                      >
                        {userEmail}
                      </div>

                      {currentEmployee && (
                        <div
                          style={{
                            marginTop: 8,
                            fontSize: 13,
                            color: "#64748b",
                            lineHeight: 1.4,
                          }}
                        >
                          {currentEmployee.full_name || "Без имени"} ·{" "}
                          {currentEmployee.app_role === "admin"
                            ? "Администратор"
                            : currentEmployee.app_role === "manager"
                            ? "Менеджер"
                            : "Сотрудник"}
                        </div>
                      )}
                    </div>

                    {canViewConnections&&<button className="erp-profile-connections" type="button" onClick={openConnections}>Подключения</button>}
                    <button
                      onClick={handleLogout}
                      style={{
                        width: "100%",
                        border: "none",
                        background: "#ffffff",
                        borderRadius: 10,
                        padding: "10px 12px",
                        cursor: "pointer",
                        fontSize: 14,
                        fontWeight: 700,
                        color: "#dc2626",
                        textAlign: "left",
                      }}
                    >
                      Выйти
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {!hasFullLayout && currentEmployee && (
            <div className="erp-topbar erp-topbar--employee"
              style={{
                background: "#ffffff",
                borderRadius: 18,
                padding: "10px 12px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                border: "1px solid #dbeafe",
                boxShadow: "0 8px 18px rgba(15, 23, 42, 0.06)",
                margin: currentScreen === "scanner" ? "8px 8px 4px" : "10px 10px 0 10px",
              }}
            >
              <button
                className="erp-topbar-icon" aria-label="Открыть меню"
                onClick={() => setMenuOpen(true)}
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 14,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 4,
                  padding: 0,
                  flexShrink: 0,
                }}
              >
                <span style={{ width: 18, height: 2, background: "#0f172a", borderRadius: 2 }} />
                <span style={{ width: 18, height: 2, background: "#0f172a", borderRadius: 2 }} />
                <span style={{ width: 18, height: 2, background: "#0f172a", borderRadius: 2 }} />
              </button>

              <div className="erp-topbar-title-wrap" style={{ minWidth: 0, flex: 1 }}>
                <div className="erp-topbar-title" title={pageTitle}
                  style={{
                    fontSize: 20,
                    fontWeight: 900,
                    color: "#0f172a",
                    lineHeight: 1.1,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {pageTitle}
                </div>
                {currentScreen !== "scanner" && (
                  <div className="erp-topbar-subtitle"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 12,
                      color: "#64748b",
                      marginTop: 3,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                    }}
                  >
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{pageSubtitle}</span>
                    <span
                      style={{
                        flexShrink: 0,
                        borderRadius: 999,
                        background: "#eff6ff",
                        color: "#2563eb",
                        border: "1px solid #bfdbfe",
                        padding: "1px 5px",
                        fontSize: 9,
                        fontWeight: 800,
                      }}
                    >
                      {APP_BUILD}
                    </span>
                  </div>
                )}
              </div>

              <button className={"erp-topbar-profile"+(canManageBusiness?" erp-owner-brand-avatar":"")}
                aria-label="Профиль пользователя" title={userEmail}
                onClick={() => setUserMenuOpen((prev) => !prev)}
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 999,
                  border: "1px solid #bfdbfe",
                  background: "linear-gradient(135deg, #dbeafe 0%, #eff6ff 100%)",
                  color: "#1d4ed8",
                  fontSize: 18,
                  fontWeight: 900,
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                {canManageBusiness?<img className="erp-owner-brand-mark" src="/masked-icon.svg" alt="" aria-hidden="true"/>:userInitial}
              </button>

              {userMenuOpen && (
                <div className="erp-topbar-user-menu"
                  style={{
                    position: "fixed",
                    top: 66,
                    right: 10,
                    minWidth: 220,
                    background: "#ffffff",
                    border: "1px solid #dbe4f0",
                    borderRadius: 14,
                    boxShadow: "0 14px 30px rgba(15, 23, 42, 0.12)",
                    padding: 8,
                    zIndex: 1000,
                  }}
                >
                  <div style={{ padding: "8px 10px 10px 10px", borderBottom: "1px solid #eef2f7", marginBottom: 8 }}>
                    <div style={{ fontSize: 12, color: "#64748b", marginBottom: 4 }}>Пользователь</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a", wordBreak: "break-word" }}>{userEmail}</div>
                  </div>
                  {canViewConnections&&<button className="erp-profile-connections" type="button" onClick={openConnections}>Подключения</button>}
                  <button
                    onClick={handleLogout}
                    style={{
                      width: "100%",
                      border: "none",
                      background: "#ffffff",
                      borderRadius: 10,
                      padding: "10px 12px",
                      cursor: "pointer",
                      fontSize: 14,
                      fontWeight: 800,
                      color: "#dc2626",
                      textAlign: "left",
                    }}
                  >
                    Выйти
                  </button>
                </div>
              )}
            </div>
          )}

          {canViewOzon && isMarketplaceScreen(currentScreen) && (
            <MarketplaceTabs active={currentScreen} onChange={screen=>setCurrentScreen(screen)} />
          )}
          {canViewOzon && (ozonVisited || isMarketplaceScreen(currentScreen)) && (
            <div id="marketplace-panel-ozon" role="tabpanel" aria-labelledby="marketplace-tab-ozon" hidden={currentScreen!=="ozon"} style={{ display: currentScreen === "ozon" ? "block" : "none", minWidth: 0 }}>
              {ozonVisited && <OzonPage openFbsRequest={ozonFbsRequest} ownerDiagnostics={Boolean(canManageBusiness&&currentEmployee?.is_active===true)} openReturnsRequest={ozonReturnsRequest} fbsPickupFeed={canViewPickupReturns?fbsPickupFeed:undefined}/>}
            </div>
          )}

          {canViewOzon && currentScreen === "ozon" && <section id="marketplace-panel-yandex-market" role="tabpanel" aria-labelledby="marketplace-tab-yandex-market" hidden />}
          {currentScreen !== "ozon" && renderContent()}
        </div>
      </main>
    </div>
  );
}

export default App;
