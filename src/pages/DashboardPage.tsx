import React, { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import DashboardFbsTasks from "./DashboardFbsTasks";
import DashboardFbsPickupReturns from "./DashboardFbsPickupReturns";
import type {FbsPickupFeed} from "./useFbsPickupReturns";
import DashboardChzSignatureQueue from "./DashboardChzSignatureQueue";
import type {SignaturePriorityFeed} from "./useSignaturePriority";
import DashboardReorder from "./DashboardReorder";
import WebsiteOrdersReadOnly from "./warehouse/WebsiteOrdersReadOnly";
import DashboardActiveOperation from "./DashboardActiveOperation";
import type {ActiveOperationTarget} from "./activeOperationTarget";
import DashboardBatchLabels from "./DashboardBatchLabels";
import DashboardPrintConsumption from "./DashboardPrintConsumption";

type Employee = {
  id: string;
  full_name: string | null;
  role: string | null;
  phone: string | null;
  telegram: string | null;
  payment_type: string | null;
  bank_name?: string | null;
  weekly_salary_amount?: number | null;
  is_active: boolean | null;
  notes: string | null;
  created_at: string | null;
};

type DashboardPageProps = {
  view?: "production" | "payroll";
  onOpenFbs?: () => void;
  onOpenReturns?:()=>void;
  fbsPickupFeed?:FbsPickupFeed;
  onOpenShift?: (target?:ActiveOperationTarget)=>void;
  dashboardUserId?:string|null;
  showSignatureQueue?:boolean;
  showPrintConsumption?:boolean;
  signaturePriority?:SignaturePriorityFeed;
  signatureOpenRequest?:number;
  onOpenIncomingEdo?:()=>void;
  onOpenDashboardScanner?:()=>void;
  onStartDashboardCutting?:()=>void;
  showBatchLabels?: boolean;
  showWebsiteOrders?: boolean;
  alerts?: string[];
  alertsOpen?: boolean;
  setAlertsOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  employeesOpen?: boolean;
  setEmployeesOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  employees?: Employee[];
  employeesLoading?: boolean;
  employeesError?: string;
};

type ProductionOrder = {
  id: string;
  status: string;
  quantity: number;
  created_at: string | null;
};

type ProductionBatch = {
  id: string;
  batch_number: string;
  production_order_id: string;
  quantity: number;
  completed_quantity: number | null;
  status: string | null;
  current_operation_order: number | null;
  product_name: string | null;
  product_article: string | null;
  assigned_user_id: string | null;
  assigned_at: string | null;
  started_at: string | null;
  created_at: string | null;
};

type ProductionOperation = {
  id: string;
  production_order_id: string;
  operation_name: string;
  sort_order: number;
  status: string;
  completed_quantity: number;
};

type ProductionLog = {
  id: string;
  user_id: string | null;
  operation_name: string | null;
  quantity: number | null;
  earned_amount: number | null;
  duration_seconds: number | null;
  finished_at: string | null;
};

type EmployeeShift = {
  id: string;
  user_id: string;
  opened_at: string;
  closed_at: string | null;
  status: string;
  total_quantity: number | null;
  total_earned: number | null;
  is_paid: boolean | null;
  paid_at: string | null;
  paid_by: string | null;
};

type OperationQueueItem = {
  operationName: string;
  waiting: number;
  partial: number;
  inProgress: number;
};

type FinanceAccount = {
  id: string;
  name: string;
  type: string | null;
  currency: string | null;
  current_balance: number | string;
};

type SalaryPayment = {
  id: string;
  employee_id: string;
  week_start: string;
  amount: number | string;
  paid_at: string | null;
  paid_by: string | null;
  finance_account_id: string | null;
};

type SalaryPayoutEmployee = {
  employee: Employee;
  weekStart: string;
  salaryAmount: number;
  pieceAmount: number;
  totalAmount: number;
  unpaidShiftIds: string[];
};


type EmployeeTodayStats = {
  userId: string;
  name: string;
  operationsCount: number;
  quantity: number;
  earned: number;
  durationSeconds: number;
};

type PayableEmployeeStats = {
  userId: string;
  name: string;
  unpaidShiftIds: string[];
  unpaidShiftsCount: number;
  totalQuantity: number;
  payableAmount: number;
  firstOpenedAt: string | null;
  lastClosedAt: string | null;
};

type EmployeePaymentRow = {
  userId: string;
  name: string;
  operationsCount: number;
  todayQuantity: number;
  todayEarned: number;
  durationSeconds: number;
  unpaidShiftIds: string[];
  unpaidShiftsCount: number;
  payableQuantity: number;
  payableAmount: number;
  firstOpenedAt: string | null;
  lastClosedAt: string | null;
};

type EmployeeOnShiftCard = {
  userId: string;
  name: string;
  employee: Employee | null;
  shift: EmployeeShift;
  operationsCount: number;
  quantity: number;
  earned: number;
  shiftDurationSeconds: number;
};


type RecentAction = {
  id: string;
  text: string;
  time: string;
};

function formatMoney(value: number | null | undefined) {
  return `${Number(value || 0).toFixed(2)} ₽`;
}

// ТЕСТ ВЫПЛАТ: оставь null для обычной работы.
// Чтобы проверить четверг без ожидания недели, укажи дату четверга, например "2026-09-03".
const PAYOUT_TEST_DATE: string | null = null;

function getPayoutReferenceDate() {
  if (!PAYOUT_TEST_DATE) return new Date();
  return new Date(`${PAYOUT_TEST_DATE}T12:00:00`);
}


// Salary weeks and shift dates are calculated in the ERP's business timezone
// rather than the browser timezone (which can be different on another device).
function getBusinessDateKey(date = getPayoutReferenceDate()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Moscow",
    day: "2-digit", month: "2-digit", year: "numeric",
  }).formatToParts(date);
  const value = (part: string) => parts.find((item) => item.type === part)?.value || "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function shiftDateKey(key: string, days: number): string {
  const result = new Date(`${key}T12:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

function getWeekStartForDateKey(key: string): string {
  const date = new Date(`${key}T12:00:00Z`);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return shiftDateKey(key, -daysSinceMonday);
}

function getCurrentWeekStart() {
  return getWeekStartForDateKey(getBusinessDateKey());
}

function isPayrollThursday() {
  const today = getBusinessDateKey();
  return new Date(`${today}T12:00:00Z`).getUTCDay() === 4;
}

function getLastPayrollThursdayKey() {
  const today = getBusinessDateKey();
  const day = new Date(`${today}T12:00:00Z`).getUTCDay();
  return shiftDateKey(today, -((day - 4 + 7) % 7));
}

function getNextThursdayLabel() {
  const today = getBusinessDateKey();
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  return formatPayoutDate(shiftDateKey(today, (4 - weekday + 7) % 7));
}

function formatPayoutDate(dateKey: string) {
  return new Date(`${dateKey}T12:00:00Z`).toLocaleDateString("ru-RU", {
    timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric",
  });
}


function formatPaymentType(value: string | null | undefined) {
  const normalized = value || "";

  if (normalized.includes("salary") && normalized.includes("piece")) {
    return "Оклад + сдельно";
  }

  switch (normalized) {
    case "salary":
      return "Оклад";
    case "piece":
      return "Сдельно";
    case "percent":
      return "Процент";
    default:
      return value || "—";
  }
}

function formatBankName(value: string | null | undefined) {
  switch (value) {
    case "sber":
      return "Сбер";
    case "alfa":
      return "Альфа";
    case "tbank":
      return "ТБанк";
    case "ozon":
      return "Озон";
    default:
      return value || "—";
  }
}

function formatWeeklySalary(value: number | null | undefined) {
  const amount = Number(value || 0);
  if (amount <= 0) return "—";
  return `${amount.toFixed(2)} ₽`;
}

function formatTimer(seconds: number) {
  const safeSeconds = Math.max(0, seconds || 0);
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const restSeconds = safeSeconds % 60;

  return [hours, minutes, restSeconds]
    .map((item) => String(item).padStart(2, "0"))
    .join(":");
}

function formatDateTime(value: string | null) {
  if (!value) return "—";

  return new Date(value).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getStatusLabel(status: string | null | undefined) {
  switch (status) {
    case "draft":
      return "Черновик";
    case "pending":
      return "Ожидает";
    case "waiting":
      return "Ожидает";
    case "partial":
      return "Пауза";
    case "in_progress":
      return "В работе";
    case "done":
      return "Готово";
    case "cancelled":
      return "Отменён";
    case "archived":
      return "Архив";
    default:
      return status || "—";
  }
}

function getHoursFromNow(value: string | null) {
  if (!value) return 0;
  return (Date.now() - new Date(value).getTime()) / 1000 / 60 / 60;
}

export default function DashboardPage({
  view = "production",
  onOpenFbs,
  onOpenReturns,fbsPickupFeed,
  onOpenShift,
  dashboardUserId,
  showSignatureQueue=false,
  showPrintConsumption=false,
  signaturePriority,signatureOpenRequest=0,onOpenIncomingEdo,
  onOpenDashboardScanner,
  onStartDashboardCutting,
  showBatchLabels = false,
  showWebsiteOrders = false,
  alerts = [],
  alertsOpen: externalAlertsOpen,
  setAlertsOpen: externalSetAlertsOpen,
  employeesOpen: externalEmployeesOpen,
  setEmployeesOpen: externalSetEmployeesOpen,
  employees = [],
  employeesLoading = false,
  employeesError = "",
}: DashboardPageProps) {
  const isPayroll = view === "payroll";
  const [localAlertsOpen, setLocalAlertsOpen] = useState(false);
  const [localEmployeesOpen, setLocalEmployeesOpen] = useState(false);

  const alertsOpen = externalAlertsOpen ?? localAlertsOpen;
  const setAlertsOpen = externalSetAlertsOpen ?? setLocalAlertsOpen;
  const employeesOpen = externalEmployeesOpen ?? localEmployeesOpen;
  const setEmployeesOpen = externalSetEmployeesOpen ?? setLocalEmployeesOpen;
  const [orders, setOrders] = useState<ProductionOrder[]>([]);
  const [batches, setBatches] = useState<ProductionBatch[]>([]);
  const [operations, setOperations] = useState<ProductionOperation[]>([]);
  const [logs, setLogs] = useState<ProductionLog[]>([]);
  const [shifts, setShifts] = useState<EmployeeShift[]>([]);
  const [openShifts, setOpenShifts] = useState<EmployeeShift[]>([]);

  const [loading, setLoading] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [payingUserId, setPayingUserId] = useState<string | null>(null);
  const [selectedPayoutEmployee, setSelectedPayoutEmployee] =
    useState<PayableEmployeeStats | null>(null);
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
  const [selectedShiftEmployee, setSelectedShiftEmployee] = useState<EmployeeOnShiftCard | null>(null);
  const [financeAccounts, setFinanceAccounts] = useState<FinanceAccount[]>([]);
  const [salaryPayments, setSalaryPayments] = useState<SalaryPayment[]>([]);
  const [selectedFinanceAccountId, setSelectedFinanceAccountId] = useState("");
  const [selectedSalaryPayout, setSelectedSalaryPayout] =
    useState<SalaryPayoutEmployee | null>(null);
  const [salaryPayingEmployeeId, setSalaryPayingEmployeeId] =
    useState<string | null>(null);
  const [dashboardError, setDashboardError] = useState("");
  const [payrollAccess, setPayrollAccess] = useState<{
    is_admin: boolean;
    is_thursday: boolean;
    unlocked: boolean;
    expires_at: string | null;
  }>({ is_admin: false, is_thursday: isPayrollThursday(), unlocked: false, expires_at: null });
  const [payrollUnlocking, setPayrollUnlocking] = useState(false);
  const payrollCanPay = payrollAccess.is_admin &&
    (payrollAccess.is_thursday || (payrollAccess.unlocked &&
      payrollAccess.expires_at !== null &&
      Date.parse(payrollAccess.expires_at) > Date.now()));

  useEffect(() => {
    void loadDashboardData();
    if (!isPayroll) return;
    void refreshPayrollAccess();
    // Keep the Thursday switch and one-time unlock synced across open tabs.
    const refresh = window.setInterval(() => { void refreshPayrollAccess(); }, 60000);
    return () => window.clearInterval(refresh);
  }, [isPayroll]);

  // Re-lock the screen after the short manual override expires.
  useEffect(() => {
    if (!payrollAccess.unlocked || !payrollAccess.expires_at) return;
    const timer = window.setInterval(() => {
      if (Date.now() >= Date.parse(payrollAccess.expires_at!)) {
        setPayrollAccess((prev) => ({ ...prev, unlocked: false, expires_at: null }));
      }
    }, 10000);
    return () => window.clearInterval(timer);
  }, [payrollAccess.unlocked, payrollAccess.expires_at]);

  async function refreshPayrollAccess() {
    const { data, error } = await supabase.rpc("payroll_unlock_state");
    if (error) {
      setPayrollAccess({ is_admin: false, is_thursday: isPayrollThursday(), unlocked: false, expires_at: null });
      setDashboardError(`Не удалось проверить доступ к зарплате: ${error.message}`);
      return;
    }
    setPayrollAccess({
      is_admin: Boolean(data?.is_admin),
      is_thursday: Boolean(data?.is_thursday),
      unlocked: Boolean(data?.unlocked),
      expires_at: data?.expires_at || null,
    });
  }

  async function unlockPayrollOnce() {
    if (!payrollAccess.is_admin || payrollAccess.is_thursday || payrollUnlocking) return;
    if (!window.confirm(
      "Разблокировать зарплату на ОДНУ выплату? Доступ действует 20 минут и выключится после подтверждённой выплаты."
    )) return;
    try {
      setPayrollUnlocking(true);
      setDashboardError("");
      const { error } = await supabase.rpc("unlock_payroll_once");
      if (error) throw error;
      await refreshPayrollAccess();
    } catch (cause) {
      setDashboardError(cause instanceof Error ? cause.message : "Не удалось разблокировать выплату");
    } finally {
      setPayrollUnlocking(false);
    }
  }

  async function loadDashboardData() {
    try {
      setLoading(true);
      setDashboardError("");

      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);

      const [
        ordersResult,
        batchesResult,
        operationsResult,
        logsResult,
        shiftsResult,
        openShiftsResult,
        financeAccountsResult,
        salaryPaymentsResult,
      ] = await Promise.all([
          !isPayroll ? supabase
            .from("production_orders")
            .select("id, status, quantity, created_at")
            .order("created_at", { ascending: false }) : { data: [], error: null },

          !isPayroll ? supabase
            .from("production_batches")
            .select(
              "id, batch_number, production_order_id, quantity, completed_quantity, status, current_operation_order, product_name, product_article, assigned_user_id, assigned_at, started_at, created_at"
            )
            .order("created_at", { ascending: false }) : { data: [], error: null },

          !isPayroll ? supabase
            .from("production_order_operations")
            .select(
              "id, production_order_id, operation_name, sort_order, status, completed_quantity"
            )
            .order("sort_order", { ascending: true }) : { data: [], error: null },

          supabase
            .from("production_operation_logs")
            .select(
              "id, user_id, operation_name, quantity, earned_amount, duration_seconds, finished_at"
            )
            .gte("finished_at", startOfDay.toISOString())
            .order("finished_at", { ascending: false }),

          supabase
            .from("employee_shifts")
            .select(
              "id, user_id, opened_at, closed_at, status, total_quantity, total_earned, is_paid, paid_at, paid_by"
            )
            .eq("status", "closed")
            .or("is_paid.eq.false,is_paid.is.null")
            .order("closed_at", { ascending: false }),

          supabase
            .from("employee_shifts")
            .select(
              "id, user_id, opened_at, closed_at, status, total_quantity, total_earned, is_paid, paid_at, paid_by"
            )
            .eq("status", "open")
            .order("opened_at", { ascending: true }),

          isPayroll ? supabase
            .from("finance_accounts")
            .select("id, name, type, currency, current_balance")
            .eq("is_active", true)
            .order("created_at", { ascending: true }) : { data: [], error: null },

          isPayroll ? supabase
            .from("employee_salary_payments")
            .select(
              "id, employee_id, week_start, amount, paid_at, paid_by, finance_account_id"
            )
            .order("week_start", { ascending: false }) : { data: [], error: null },
        ]);

      if (ordersResult.error) throw ordersResult.error;
      if (batchesResult.error) throw batchesResult.error;
      if (operationsResult.error) throw operationsResult.error;
      if (logsResult.error) throw logsResult.error;
      if (shiftsResult.error) throw shiftsResult.error;
      if (openShiftsResult.error) throw openShiftsResult.error;
      if (financeAccountsResult.error) throw financeAccountsResult.error;
      if (salaryPaymentsResult.error) throw salaryPaymentsResult.error;

      setFinanceAccounts((financeAccountsResult.data as FinanceAccount[]) || []);
      setSalaryPayments((salaryPaymentsResult.data as SalaryPayment[]) || []);

      setOrders((ordersResult.data as ProductionOrder[]) || []);
      setBatches((batchesResult.data as ProductionBatch[]) || []);
      setOperations((operationsResult.data as ProductionOperation[]) || []);
      setLogs((logsResult.data as ProductionLog[]) || []);
      setShifts((shiftsResult.data as EmployeeShift[]) || []);
      setOpenShifts((openShiftsResult.data as EmployeeShift[]) || []);
      setLastUpdated(new Date().toISOString());
    } catch (error) {
      setDashboardError(
        error instanceof Error ? error.message : "Ошибка загрузки дашборда"
      );
    } finally {
      setLoading(false);
    }
  }

  function openEmployeePayoutModal(item: PayableEmployeeStats) {
    if (!payrollCanPay) return;
    const cutoff = getLastPayrollThursdayKey();
    const eligible = shifts.filter((shift) =>
      shift.user_id === item.userId &&
      shift.status === "closed" &&
      !shift.is_paid &&
      Boolean(shift.closed_at) &&
      getBusinessDateKey(new Date(shift.closed_at!)) <= cutoff
    );
    if (eligible.length === 0) {
      setDashboardError("Нет закрытых неоплаченных смен к прошедшему четвергу.");
      return;
    }
    setSelectedPayoutEmployee({
      ...item,
      unpaidShiftIds: eligible.map((shift) => shift.id),
      unpaidShiftsCount: eligible.length,
      totalQuantity: eligible.reduce((sum, shift) => sum + Number(shift.total_quantity || 0), 0),
      payableAmount: Math.round(eligible.reduce((sum, shift) =>
        sum + Number(shift.total_earned || 0), 0) * 100) / 100,
    });
    setSelectedFinanceAccountId(financeAccounts[0]?.id || "");
  }

  function openEmployeeCard(userId: string) {
    const employee = employees.find((item) => item.id === userId);
    if (!employee) return;

    setSelectedEmployee(employee);
  }

  async function handlePayEmployeeShifts(
    item: PayableEmployeeStats,
    financeAccountId: string,
  ) {
    if (item.unpaidShiftIds.length === 0 || !payrollCanPay) return;
    try {
      setPayingUserId(item.userId);
      setDashboardError("");
      // One server transaction: finance debit, ledger and shift flags.
      const { error: payoutError } = await supabase.rpc("pay_employee_compensation", {
        p_employee_id: item.userId,
        p_account_id: financeAccountId,
        p_week_start: null,
        p_shift_ids: item.unpaidShiftIds,
      });
      if (payoutError) throw payoutError;
      setSelectedPayoutEmployee(null);
      setPayrollAccess((prev) => ({ ...prev, unlocked: false, expires_at: null }));
      await loadDashboardData();
      await refreshPayrollAccess();
    } catch (error) {
      setDashboardError(
        error instanceof Error ? error.message : "Не удалось провести выплату смен"
      );
    } finally {
      setPayingUserId(null);
    }
  }

  async function confirmEmployeePayout() {
    if (!selectedPayoutEmployee) return;

    await handlePayEmployeeShifts(
      selectedPayoutEmployee,
      selectedFinanceAccountId,
    );
  }

  function employeeHasSalary(employee: Employee | null | undefined) {
    return Boolean(
      employee &&
      employee.is_active !== false &&
      employee.payment_type?.includes("salary") &&
      Number(employee.weekly_salary_amount || 0) > 0
    );
  }

  function employeeHasPiece(employee: Employee | null | undefined) {
    return Boolean(employee?.payment_type?.includes("piece"));
  }

  function getDueSalaryWeeks(employee: Employee): string[] {
    const today = getBusinessDateKey();
    const currentWeek = getCurrentWeekStart();
    const paidWeeks = salaryPayments
      .filter((payment) => payment.employee_id === employee.id)
      .map((payment) => payment.week_start)
      .sort();
    const paid = new Set(paidWeeks);
    // Normal catch-up starts after the last paid week. First-time employees
    // see a limited recent window, never unverified years of old salaries.
    const earliest = paidWeeks.length
      ? shiftDateKey(paidWeeks[paidWeeks.length - 1], 7)
      : shiftDateKey(currentWeek, -7 * 7);
    const createdWeek = employee.created_at
      ? getWeekStartForDateKey(getBusinessDateKey(new Date(employee.created_at)))
      : earliest;
    const lowerBound = earliest > createdWeek ? earliest : createdWeek;
    const unpaid: string[] = [];
    for (let weeksAgo = 0; weeksAgo < 16; weeksAgo += 1) {
      const week = shiftDateKey(currentWeek, -7 * weeksAgo);
      if (week < lowerBound) break;
      // Thursday of the target week must already have arrived.
      if (shiftDateKey(week, 3) > today || paid.has(week)) continue;
      unpaid.push(week);
    }
    return unpaid;
  }

  function makeSalaryPayout(employee: Employee, weekStart: string): SalaryPayoutEmployee {
    const cutoff = shiftDateKey(weekStart, 3);
    // Include ALL older unpaid shifts through the selected Thursday. The
    // weekly salary stays assigned only to the chosen calculation week.
    const selectedShifts = shifts.filter((shift) =>
      shift.user_id === employee.id &&
      shift.status === "closed" &&
      !shift.is_paid &&
      Boolean(shift.closed_at) &&
      getBusinessDateKey(new Date(shift.closed_at!)) <= cutoff
    );
    const salaryAmount = Number(employee.weekly_salary_amount || 0);
    const pieceAmount = Math.round(
      selectedShifts.reduce((total, shift) => total + Number(shift.total_earned || 0), 0) * 100
    ) / 100;
    return {
      employee, weekStart, salaryAmount, pieceAmount,
      totalAmount: Math.round((salaryAmount + pieceAmount) * 100) / 100,
      unpaidShiftIds: selectedShifts.map((shift) => shift.id),
    };
  }

  function openSalaryPayoutModal(employee: Employee) {
    if (!payrollCanPay) return;
    const dueWeeks = getDueSalaryWeeks(employee);
    if (dueWeeks.length === 0) {
      setDashboardError("Нет просроченных или доступных к выплате недель оклада.");
      return;
    }
    setSelectedSalaryPayout(makeSalaryPayout(employee, dueWeeks[0]));
    setSelectedFinanceAccountId(financeAccounts[0]?.id || "");
  }

  async function confirmSalaryPayout() {
    if (!selectedSalaryPayout || salaryPayingEmployeeId || !payrollCanPay) return;
    const { employee, weekStart, unpaidShiftIds } = selectedSalaryPayout;
    try {
      setSalaryPayingEmployeeId(employee.id);
      setDashboardError("");
      if (!getDueSalaryWeeks(employee).includes(weekStart)) {
        throw new Error("Неделя уже выплачена либо её срок ещё не наступил. Обнови дашборд.");
      }
      // The server calculates and posts salary + selected shifts atomically.
      const { error: payoutError } = await supabase.rpc("pay_employee_compensation", {
        p_employee_id: employee.id,
        p_account_id: selectedFinanceAccountId,
        p_week_start: weekStart,
        p_shift_ids: unpaidShiftIds,
      });
      if (payoutError) throw payoutError;
      setSelectedSalaryPayout(null);
      setPayrollAccess((prev) => ({ ...prev, unlocked: false, expires_at: null }));
      await loadDashboardData();
      await refreshPayrollAccess();
    } catch (error) {
      setDashboardError(
        error instanceof Error ? error.message : "Не удалось провести выплату оклада"
      );
    } finally {
      setSalaryPayingEmployeeId(null);
    }
  }

  const activeOrders = orders.filter(
    (order) => !["done", "cancelled", "archived"].includes(order.status)
  );

  const waitingBatches = batches.filter(
    (batch) => batch.status === "waiting" || batch.status === "pending"
  );

  const partialBatches = batches.filter((batch) => batch.status === "partial");

  const inProgressBatches = batches.filter(
    (batch) => batch.status === "in_progress"
  );

  const doneTodayQuantity = logs.reduce(
    (sum, item) => sum + Number(item.quantity || 0),
    0
  );

  const earnedToday = logs.reduce(
    (sum, item) => sum + Number(item.earned_amount || 0),
    0
  );

  const operationQueue: OperationQueueItem[] = useMemo(() => {
    const map = new Map<string, OperationQueueItem>();

    batches.forEach((batch) => {
      const operation = operations.find(
        (item) =>
          item.production_order_id === batch.production_order_id &&
          item.sort_order === Number(batch.current_operation_order || 0)
      );

      const operationName = operation?.operation_name || "Операция не найдена";

      if (!map.has(operationName)) {
        map.set(operationName, {
          operationName,
          waiting: 0,
          partial: 0,
          inProgress: 0,
        });
      }

      const item = map.get(operationName);
      if (!item) return;

      if (batch.status === "waiting" || batch.status === "pending") {
        item.waiting += 1;
      }

      if (batch.status === "partial") {
        item.partial += 1;
      }

      if (batch.status === "in_progress") {
        item.inProgress += 1;
      }
    });

    return Array.from(map.values()).filter(
      (item) => item.waiting > 0 || item.partial > 0 || item.inProgress > 0
    );
  }, [batches, operations]);

  const employeeStats: EmployeeTodayStats[] = useMemo(() => {
    const map = new Map<string, EmployeeTodayStats>();

    logs.forEach((log) => {
      const userId = log.user_id || "unknown";
      const employee = employees.find((item) => item.id === userId);

      if (!map.has(userId)) {
        map.set(userId, {
          userId,
          name: employee?.full_name || "Сотрудник",
          operationsCount: 0,
          quantity: 0,
          earned: 0,
          durationSeconds: 0,
        });
      }

      const item = map.get(userId);
      if (!item) return;

      item.operationsCount += 1;
      item.quantity += Number(log.quantity || 0);
      item.earned += Number(log.earned_amount || 0);
      item.durationSeconds += Number(log.duration_seconds || 0);
    });

    return Array.from(map.values()).sort((a, b) => b.earned - a.earned);
  }, [logs, employees]);

  const payableEmployees: PayableEmployeeStats[] = useMemo(() => {
    const map = new Map<string, PayableEmployeeStats>();

    shifts.forEach((shift) => {
      if (shift.is_paid) return;

      const userId = shift.user_id;
      const employee = employees.find((item) => item.id === userId);

      if (!map.has(userId)) {
        map.set(userId, {
          userId,
          name: employee?.full_name || "Сотрудник",
          unpaidShiftIds: [],
          unpaidShiftsCount: 0,
          totalQuantity: 0,
          payableAmount: 0,
          firstOpenedAt: shift.opened_at || null,
          lastClosedAt: shift.closed_at || null,
        });
      }

      const item = map.get(userId);
      if (!item) return;

      item.unpaidShiftIds.push(shift.id);
      item.unpaidShiftsCount += 1;
      item.totalQuantity += Number(shift.total_quantity || 0);
      item.payableAmount += Number(shift.total_earned || 0);

      if (
        shift.opened_at &&
        (!item.firstOpenedAt || new Date(shift.opened_at) < new Date(item.firstOpenedAt))
      ) {
        item.firstOpenedAt = shift.opened_at;
      }

      if (
        shift.closed_at &&
        (!item.lastClosedAt || new Date(shift.closed_at) > new Date(item.lastClosedAt))
      ) {
        item.lastClosedAt = shift.closed_at;
      }
    });

    return Array.from(map.values()).sort(
      (a, b) => b.payableAmount - a.payableAmount
    );
  }, [shifts, employees]);

  const employeePaymentRows: EmployeePaymentRow[] = useMemo(() => {
    const map = new Map<string, EmployeePaymentRow>();

    function ensureRow(userId: string, name: string) {
      if (!map.has(userId)) {
        map.set(userId, {
          userId,
          name,
          operationsCount: 0,
          todayQuantity: 0,
          todayEarned: 0,
          durationSeconds: 0,
          unpaidShiftIds: [],
          unpaidShiftsCount: 0,
          payableQuantity: 0,
          payableAmount: 0,
          firstOpenedAt: null,
          lastClosedAt: null,
        });
      }

      return map.get(userId)!;
    }

    employeeStats.forEach((item) => {
      const row = ensureRow(item.userId, item.name);

      row.operationsCount = item.operationsCount;
      row.todayQuantity = item.quantity;
      row.todayEarned = item.earned;
      row.durationSeconds = item.durationSeconds;
    });

    payableEmployees.forEach((item) => {
      const row = ensureRow(item.userId, item.name);

      row.unpaidShiftIds = item.unpaidShiftIds;
      row.unpaidShiftsCount = item.unpaidShiftsCount;
      row.payableQuantity = item.totalQuantity;
      row.payableAmount = item.payableAmount;
      row.firstOpenedAt = item.firstOpenedAt;
      row.lastClosedAt = item.lastClosedAt;
    });

    return Array.from(map.values()).sort((a, b) => {
      if (b.payableAmount !== a.payableAmount) {
        return b.payableAmount - a.payableAmount;
      }

      return b.todayEarned - a.todayEarned;
    });
  }, [employeeStats, payableEmployees]);


  const salaryEmployees = useMemo(() => {
    return employees
      .filter((employee) => employeeHasSalary(employee))
      .sort((a, b) => {
        return (a.full_name || "").localeCompare(b.full_name || "", "ru");
      });
  }, [employees]);

  const salaryOnlyEmployees = useMemo(() => {
    return salaryEmployees.filter((employee) => {
      const paymentRow = employeePaymentRows.find(
        (row) => row.userId === employee.id
      );

      const hasUnpaidPiecework =
        Boolean(paymentRow) &&
        paymentRow!.unpaidShiftIds.length > 0 &&
        paymentRow!.payableAmount > 0;

      return !hasUnpaidPiecework;
    });
  }, [salaryEmployees, employeePaymentRows]);

  const problemBatches = useMemo(() => {
    return batches
      .filter((batch) => {
        if (batch.status === "in_progress") {
          return getHoursFromNow(batch.started_at || batch.assigned_at) >= 2;
        }

        if (batch.status === "partial") {
          return getHoursFromNow(batch.started_at || batch.assigned_at) >= 8;
        }

        if (batch.status === "waiting") {
          return getHoursFromNow(batch.created_at) >= 24;
        }

        return false;
      })
      .slice(0, 8);
  }, [batches]);


  const employeesOnShift: EmployeeOnShiftCard[] = useMemo(() => {
    return openShifts.map((shift) => {
      const employee = employees.find((item) => item.id === shift.user_id) || null;
      const todayStats = employeeStats.find((item) => item.userId === shift.user_id);
      const openedAt = shift.opened_at ? new Date(shift.opened_at).getTime() : Date.now();

      return {
        userId: shift.user_id,
        name: employee?.full_name || "Без имени",
        employee,
        shift,
        operationsCount: todayStats?.operationsCount || 0,
        quantity: todayStats?.quantity || 0,
        earned: todayStats?.earned || 0,
        shiftDurationSeconds: Math.max(0, Math.floor((Date.now() - openedAt) / 1000)),
      };
    });
  }, [openShifts, employees, employeeStats]);

  const recentActions: RecentAction[] = useMemo(() => {
    return logs.slice(0, 8).map((log) => ({
      id: log.id,
      time: formatDateTime(log.finished_at),
      text: `${log.operation_name || "Операция"} · ${Number(
        log.quantity || 0
      )} шт`,
    }));
  }, [logs]);

  return (
    <>
      {dashboardError && (
        <div
          style={{
            padding: 14,
            borderRadius: 14,
            background: "#fef2f2",
            border: "1px solid #fecaca",
            color: "#991b1b",
            fontWeight: 700,
          }}
        >
          Ошибка дашборда: {dashboardError}
        </div>
      )}

      {isPayroll && PAYOUT_TEST_DATE && (
        <div
          style={{
            padding: 12,
            borderRadius: 12,
            background: "#fffbeb",
            border: "1px solid #f59e0b",
            color: "#92400e",
            fontWeight: 800,
          }}
        >
          ТЕСТ ВЫПЛАТ: ERP считает датой выплаты {PAYOUT_TEST_DATE}. Не забудь вернуть
          PAYOUT_TEST_DATE = null после проверки.
        </div>
      )}


      {!isPayroll && <div className="production-dashboard">
        <DashboardReorder userId={dashboardUserId??null} blocks={[
          ...(showSignatureQueue&&signaturePriority?[{id:"signature",label:"На подпись",content:<DashboardChzSignatureQueue priority={signaturePriority} openRequest={signatureOpenRequest} onOpenIncomingEdo={onOpenIncomingEdo}/>}]:[]),
          ...(onOpenFbs?[{id:"fbs",label:"Ozon ФБС",content:<DashboardFbsTasks openOrders={onOpenFbs} refreshed={lastUpdated} />}]:[]),
          ...(onOpenReturns&&fbsPickupFeed?[{id:"fbs-returns",label:"Возвраты ФБС",content:<DashboardFbsPickupReturns feed={fbsPickupFeed} onOpen={onOpenReturns}/>}]:[]),
          ...(showWebsiteOrders?[{id:"website-orders",label:"Заказы с сайта",content:<WebsiteOrdersReadOnly compact />}]:[]),
          ...(onOpenShift?[{id:"active",label:"Моя операция",content:<DashboardActiveOperation openShift={onOpenShift} openScanner={onOpenDashboardScanner??(()=>onOpenShift())} startCutting={onStartDashboardCutting??(()=>onOpenShift())} />}]:[]),
          ...(showBatchLabels?[{id:"labels",label:"Пачки",content:<DashboardBatchLabels />}]:[]),
          ...(showPrintConsumption&&dashboardUserId?[{id:"print-consumption",label:"Расход этикеток",content:<DashboardPrintConsumption key={dashboardUserId} ownerId={dashboardUserId} />}]:[]),
          {id:"overview",label:"Производство",content:<Panel title="Дашборд производства" action={
          <button type="button" onClick={() => void loadDashboardData()} disabled={loading} style={secondaryButtonStyle}>
            {loading ? "Обновляю…" : "Обновить"}
          </button>
        }>
          <p style={{ color: "#64748b", fontSize: 13, marginBottom: 12 }}>
            {lastUpdated ? `Обновлено: ${formatDateTime(lastUpdated)}` : loading ? "Загружаю данные цеха…" : "Данные ещё не обновлены"}
          </p>
          <div className="production-dashboard-stats">
            <StatCard label="Активные заказы" value={lastUpdated ? String(activeOrders.length) : "—"} />
            <StatCard label="Пачки в очереди" value={lastUpdated ? String(waitingBatches.length) : "—"} />
            <StatCard label="Пачки в работе" value={lastUpdated ? String(inProgressBatches.length) : "—"} />
            <StatCard label="Пачки на паузе" value={lastUpdated ? String(partialBatches.length) : "—"} />
          </div>
        </Panel>},
          {id:"staff",label:"Операции и смены",content:<div className="production-dashboard-columns">
          <Panel title="Очередь по операциям">
            {operationQueue.length === 0 && (
              <EmptyText text={lastUpdated ? "Очередь по операциям пока пустая" : "Данные очереди ещё не загружены"} />
            )}

            {operationQueue.length > 0 && (
              <div style={{ display: "grid", gap: 10 }}>
                {operationQueue.map((item) => (
                  <div key={item.operationName} style={queueRowStyle}>
                    <div style={{ fontWeight: 800, color: "#111827" }}>
                      {item.operationName}
                    </div>

                    <div
                      style={{
                        display: "flex",
                        gap: 8,
                        flexWrap: "wrap",
                        justifyContent: "flex-end",
                      }}
                    >
                      <Badge label={`Ждёт: ${item.waiting}`} />
                      <Badge label={`Пауза: ${item.partial}`} />
                      <Badge label={`В работе: ${item.inProgress}`} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
          <Panel title="На смене сейчас">
            {employeesOnShift.length === 0 && (
              <EmptyText text={lastUpdated ? "Сейчас нет сотрудников с открытой сменой" : "Данные смен ещё не загружены"} />
            )}

            {employeesOnShift.length > 0 && (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))",
                  gap: 12,
                }}
              >
                {employeesOnShift.map((item) => (
                  <button
                    key={item.shift.id}
                    type="button"
                    onClick={() => setSelectedShiftEmployee(item)}
                    style={shiftEmployeeCardStyle}
                  >
                    <div style={shiftEmployeeNameStyle}>{item.name}</div>
                    <div style={shiftEmployeeMetaStyle}>
                      Смена открыта: {formatDateTime(item.shift.opened_at)}
                    </div>
                    <div style={shiftEmployeeStatsStyle}>
                      <span>{item.operationsCount} опер.</span>
                      <span>{item.quantity} шт</span>
                        </div>
                  </button>
                ))}
              </div>
            )}
          </Panel>
        </div>},
          {id:"recent",label:"Последние действия",content:<details className="production-dashboard-details">
          <summary>Последние действия <small>· {recentActions.length}</small></summary>
          <div className="production-dashboard-details-body">
            {recentActions.length === 0
              ? <EmptyText text="Сегодня пока нет действий" />
              : recentActions.map(item => (
                <div key={item.id} style={recentRowStyle}>
                  <div style={{ color: "#64748b", fontSize: 13 }}>{item.time}</div>
                  <div style={{ fontWeight: 700, color: "#111827" }}>{item.text}</div>
                </div>
              ))}
          </div>
        </details>}
        ]}/>
      </div>}

      {isPayroll && (
        <div className="production-dashboard">
          <header className="production-dashboard-panel-header">
            <h2>Выплаты сотрудникам</h2>
            <button type="button" onClick={() => void loadDashboardData()} disabled={loading} style={secondaryButtonStyle}>
              {loading ? "Обновляю…" : "Обновить"}
            </button>
          </header>
        <Panel title="Сдельные и совмещённые выплаты">
          <div style={{
            border: "1px solid #dbeafe", background: "#f8fafc",
            borderRadius: 12, padding: 12, marginBottom: 14,
            display: "flex", alignItems: "center", justifyContent: "space-between",
            gap: 12, flexWrap: "wrap"
          }}>
            <div style={{ color: "#334155", fontSize: 13, fontWeight: 750 }}>
              {payrollAccess.is_thursday
                ? "Четверг — день выплаты зарплаты"
                : payrollCanPay
                  ? "Разовая выплата разблокирована. После одной выплаты доступ закроется."
                  : `Выплаты закрыты до четверга (${getNextThursdayLabel()}).`}
              {payrollCanPay && !payrollAccess.is_thursday && payrollAccess.expires_at && (
                <div style={{ fontSize: 12, fontWeight: 500, color: "#64748b" }}>
                  Разблокировка действует до {new Date(payrollAccess.expires_at).toLocaleTimeString("ru-RU", {
                    timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit"
                  })} (МСК)
                </div>
              )}
            </div>
            {payrollAccess.is_admin && !payrollAccess.is_thursday && !payrollCanPay && (
              <button type="button" onClick={() => void unlockPayrollOnce()}
                disabled={payrollUnlocking || loading}
                style={{ ...secondaryButtonStyle, opacity: payrollUnlocking || loading ? 0.55 : 1 }}>
                {payrollUnlocking ? "Разблокирую…" : "Разблокировать пропущенную выплату"}
              </button>
            )}
          </div>
          {employeesLoading && <EmptyText text="Загрузка сотрудников..." />}

          {employeesError && (
            <div
              style={{
                padding: 12,
                borderRadius: 12,
                background: "#fef2f2",
                border: "1px solid #fecaca",
                color: "#991b1b",
              }}
            >
              Ошибка: {employeesError}
            </div>
          )}

          {!employeesLoading &&
            !employeesError &&
            employeePaymentRows.length === 0 && (
              <EmptyText text="Сегодня пока нет закрытых операций и неоплаченных смен" />
            )}

          {employeePaymentRows.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  minWidth: 980,
                }}
              >
                <thead>
                  <tr>
                    <TableHead text="Сотрудник" />
                    <TableHead text="Операций сегодня" />
                    <TableHead text="Кол-во сегодня" />
                    <TableHead text="Заработано сегодня" />
                    <TableHead text="Время" />
                    <TableHead text="Смен к оплате" />
                    <TableHead text="Кол-во к оплате" />
                    <TableHead text="Сдельно к выплате" />
                    <TableHead text="Действие" />
                  </tr>
                </thead>

                <tbody>
                  {employeePaymentRows.map((item) => {
                    const payableItem: PayableEmployeeStats = {
                      userId: item.userId,
                      name: item.name,
                      unpaidShiftIds: item.unpaidShiftIds,
                      unpaidShiftsCount: item.unpaidShiftsCount,
                      totalQuantity: item.payableQuantity,
                      payableAmount: item.payableAmount,
                      firstOpenedAt: item.firstOpenedAt,
                      lastClosedAt: item.lastClosedAt,
                    };

                    return (
                      <tr key={item.userId}>
                        <EmployeeNameCell
                          name={item.name}
                          onClick={() => openEmployeeCard(item.userId)}
                        />
                        <TableCell text={`${item.operationsCount}`} />
                        <TableCell text={`${item.todayQuantity} шт`} />
                        <TableCell text={formatMoney(item.todayEarned)} strong />
                        <TableCell text={formatTimer(item.durationSeconds)} />
                        <TableCell text={`${item.unpaidShiftsCount}`} />
                        <TableCell text={`${item.payableQuantity} шт`} />
                        <TableCell text={formatMoney(item.payableAmount)} strong />
                        {(() => {
                          const employee = employees.find(
                            (employeeItem) => employeeItem.id === item.userId
                          );
                          const dueWeeks = employee && employeeHasSalary(employee)
                            ? getDueSalaryWeeks(employee)
                            : [];
                          // Include overdue piece work from all earlier unpaid shifts
                          // through the chosen Thursday, plus the week's salary.
                          if (employee && dueWeeks.length > 0 && item.unpaidShiftIds.length > 0) {
                            const preview = makeSalaryPayout(employee, dueWeeks[0]);
                            return (
                              <td style={tableCellStyle}>
                                <button
                                  type="button"
                                  onClick={() => openSalaryPayoutModal(employee)}
                                  disabled={!payrollCanPay || salaryPayingEmployeeId === employee.id || loading}
                                  style={{
                                    border: "none",
                                    borderRadius: 10,
                                    padding: "8px 10px",
                                    background: !payrollCanPay || salaryPayingEmployeeId === employee.id || loading
                                      ? "#94a3b8" : "#16a34a",
                                    color: "#ffffff",
                                    fontWeight: 800,
                                    cursor: !payrollCanPay || salaryPayingEmployeeId === employee.id || loading
                                      ? "not-allowed" : "pointer",
                                  }}
                                >
                                  {salaryPayingEmployeeId === employee.id
                                    ? "Провожу..."
                                    : `Выплатить ${formatMoney(preview.totalAmount)} · неделя с ${formatPayoutDate(preview.weekStart)}`}
                                </button>
                              </td>
                            );
                          }

                          if (item.unpaidShiftIds.length > 0) {
                            return (
                              <PayableActionCell
                                item={payableItem}
                                disabled={!payrollCanPay || payingUserId === item.userId || loading}
                                locked={!payrollCanPay}
                                onPay={openEmployeePayoutModal}
                              />
                            );
                          }

                          return (
                            <td style={tableCellStyle}>
                              <span
                                style={{
                                  display: "inline-flex",
                                  borderRadius: 999,
                                  padding: "8px 12px",
                                  background: "#eff6ff",
                                  color: "#1d4ed8",
                                  fontWeight: 800,
                                  whiteSpace: "nowrap",
                                }}
                              >
                                Нет к выплате
                              </span>
                            </td>
                          );
                        })()}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>


        {salaryOnlyEmployees.length > 0 && (
          <Panel title="Выплаты по окладу">
            <div style={{ overflowX: "auto" }}>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  minWidth: 760,
                }}
              >
                <thead>
                  <tr>
                    <TableHead text="Сотрудник" />
                    <TableHead text="Банк" />
                    <TableHead text="Оклад в неделю" />
                    <TableHead text="Ближайшая выплата" />
                    <TableHead text="Статус" />
                  </tr>
                </thead>

                <tbody>
                  {salaryOnlyEmployees.map((employee) => {
                    const dueSalaryWeeks = getDueSalaryWeeks(employee);
                    const currentWeekStart = getCurrentWeekStart();
                    const salaryPaid = salaryPayments.some(
                      (payment) => payment.employee_id === employee.id &&
                        payment.week_start === currentWeekStart
                    );
                    const canPaySalary = dueSalaryWeeks.length > 0;
                    const dateLabel = canPaySalary
                      ? `Не выплачено с ${formatPayoutDate(shiftDateKey(dueSalaryWeeks[dueSalaryWeeks.length - 1], 3))}`
                      : getNextThursdayLabel();
                    return (
                      <tr key={employee.id}>
                        <td style={tableCellStyle}>
                          <button
                            type="button"
                            onClick={() => openEmployeeCard(employee.id)}
                            style={employeeNameButtonStyle}
                          >
                            {employee.full_name || "Без имени"}
                          </button>
                        </td>
                        <TableCell text={formatBankName(employee.bank_name)} />
                        <TableCell
                          text={formatMoney(Number(employee.weekly_salary_amount || 0))}
                          strong
                        />
                        <TableCell text={dateLabel} />
                        <td style={tableCellStyle}>
                          {salaryPaid ? (
                            <span
                              style={{
                                display: "inline-flex",
                                borderRadius: 999,
                                padding: "8px 12px",
                                background: "#ecfdf5",
                                color: "#047857",
                                fontWeight: 800,
                                whiteSpace: "nowrap",
                              }}
                            >
                              Выплачено
                            </span>
                          ) : canPaySalary ? (
                            <button
                              type="button"
                              onClick={() => openSalaryPayoutModal(employee)}
                              disabled={!payrollCanPay || salaryPayingEmployeeId === employee.id || loading}
                              style={{
                                border: "none",
                                borderRadius: 10,
                                padding: "8px 12px",
                                background:
                                  !payrollCanPay || salaryPayingEmployeeId === employee.id || loading
                                    ? "#94a3b8"
                                    : "#16a34a",
                                color: "#ffffff",
                                fontWeight: 800,
                                cursor:
                                  !payrollCanPay || salaryPayingEmployeeId === employee.id || loading
                                    ? "not-allowed"
                                    : "pointer",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {salaryPayingEmployeeId === employee.id
                                ? "Провожу..."
                                : !payrollCanPay ? "Выплата заблокирована" : "Выплатить"}
                            </button>
                          ) : (
                            <span
                              style={{
                                display: "inline-flex",
                                borderRadius: 999,
                                padding: "8px 12px",
                                background: "#fff7ed",
                                color: "#b45309",
                                fontWeight: 800,
                                whiteSpace: "nowrap",
                              }}
                            >
                              Ожидает четверга
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
        </div>
      )}

      {selectedShiftEmployee && (
        <div
          onClick={() => setSelectedShiftEmployee(null)}
          style={employeeModalOverlayStyle}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            style={employeeModalStyle}
          >
            <div style={employeeModalHeaderStyle}>
              <div>
                <div style={employeeModalTitleStyle}>Сотрудник на смене</div>
                <div style={employeeModalSubtitleStyle}>
                  {selectedShiftEmployee.name}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedShiftEmployee(null)}
                style={payoutCloseButtonStyle}
              >
                ×
              </button>
            </div>

            <div style={employeeCardGridStyle}>
              <EmployeeInfoRow label="ФИО" value={selectedShiftEmployee.name} />
              <EmployeeInfoRow
                label="Смена открыта"
                value={formatDateTime(selectedShiftEmployee.shift.opened_at)}
              />
              <EmployeeInfoRow
                label="Время на смене"
                value={formatTimer(selectedShiftEmployee.shiftDurationSeconds)}
              />
              <EmployeeInfoRow
                label="Операций сегодня"
                value={`${selectedShiftEmployee.operationsCount}`}
              />
              <EmployeeInfoRow
                label="Кол-во сегодня"
                value={`${selectedShiftEmployee.quantity} шт`}
              />
              <EmployeeInfoRow
                label="Телефон"
                value={selectedShiftEmployee.employee?.phone}
              />
            </div>
          </div>
        </div>
      )}

      {selectedEmployee && (
        <div
          onClick={() => setSelectedEmployee(null)}
          style={employeeModalOverlayStyle}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            style={employeeModalStyle}
          >
            <div style={employeeModalHeaderStyle}>
              <div>
                <div style={employeeModalTitleStyle}>Карточка сотрудника</div>
                <div style={employeeModalSubtitleStyle}>
                  {selectedEmployee.full_name || "Без имени"}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedEmployee(null)}
                style={payoutCloseButtonStyle}
              >
                ×
              </button>
            </div>

            <div style={employeeCardGridStyle}>
              <EmployeeInfoRow label="ФИО" value={selectedEmployee.full_name} />
              <EmployeeInfoRow label="Роль" value={selectedEmployee.role} />
              <EmployeeInfoRow label="Телефон" value={selectedEmployee.phone} />
              <EmployeeInfoRow label="Telegram" value={selectedEmployee.telegram} />
              <EmployeeInfoRow
                label="Тип оплаты"
                value={formatPaymentType(selectedEmployee.payment_type)}
              />
              <EmployeeInfoRow
                label="Банк"
                value={formatBankName(selectedEmployee.bank_name)}
              />
              <EmployeeInfoRow
                label="Оклад в неделю"
                value={formatWeeklySalary(selectedEmployee.weekly_salary_amount)}
              />
              <EmployeeInfoRow
                label="Статус"
                value={selectedEmployee.is_active ? "Активен" : "Неактивен"}
              />
              <EmployeeInfoRow
                label="Создан"
                value={formatDateTime(selectedEmployee.created_at)}
              />
              <EmployeeInfoRow label="Заметки" value={selectedEmployee.notes} wide />
            </div>
          </div>
        </div>
      )}

      {selectedSalaryPayout && (
        <div
          onClick={() => setSelectedSalaryPayout(null)}
          style={payoutModalOverlayStyle}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            style={payoutModalStyle}
          >
            <div style={payoutModalHeaderStyle}>
              <div>
                <div style={payoutModalTitleStyle}>Выплата оклада</div>
                <div style={payoutModalSubtitleStyle}>
                  {selectedSalaryPayout.employee.full_name || "Без имени"}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedSalaryPayout(null)}
                style={payoutCloseButtonStyle}
              >
                ×
              </button>
            </div>

            <label style={{ ...payoutLabelStyle, marginBottom: 16 }}>
              <span style={payoutLabelTextStyle}>За какую неделю выплачиваем</span>
              <select
                value={selectedSalaryPayout.weekStart}
                disabled={salaryPayingEmployeeId === selectedSalaryPayout.employee.id}
                onChange={(event) => setSelectedSalaryPayout(
                  makeSalaryPayout(selectedSalaryPayout.employee, event.target.value)
                )}
                style={payoutSelectStyle}
              >
                {getDueSalaryWeeks(selectedSalaryPayout.employee).map((week) => (
                  <option key={week} value={week}>
                    {formatPayoutDate(week)} — {formatPayoutDate(shiftDateKey(week, 6))}
                  </option>
                ))}
              </select>
              <span style={{ fontSize: 12, color: "#64748b" }}>
                Пропущенный четверг не переносит начисления на другую неделю.
              </span>
            </label>

            <div style={payoutInfoGridStyle}>
              <div style={payoutInfoCardStyle}>
                <div style={payoutInfoLabelStyle}>Неделя с</div>
                <div style={payoutInfoValueStyle}>
                  {formatPayoutDate(selectedSalaryPayout.weekStart)}
                </div>
              </div>

              <div style={payoutInfoCardStyle}>
                <div style={payoutInfoLabelStyle}>Оклад</div>
                <div style={payoutInfoValueStyle}>
                  {formatMoney(selectedSalaryPayout.salaryAmount)}
                </div>
              </div>

              {selectedSalaryPayout.pieceAmount > 0 && (
                <div style={payoutInfoCardStyle}>
                  <div style={payoutInfoLabelStyle}>Сдельно</div>
                  <div style={payoutInfoValueStyle}>
                    {formatMoney(selectedSalaryPayout.pieceAmount)}
                  </div>
                </div>
              )}

              <div style={payoutInfoCardStyle}>
                <div style={payoutInfoLabelStyle}>Итого</div>
                <div style={payoutInfoValueStyle}>
                  {formatMoney(selectedSalaryPayout.totalAmount)}
                </div>
              </div>
            </div>

            <label style={payoutLabelStyle}>
              <span style={payoutLabelTextStyle}>Счёт списания</span>
              <select
                value={selectedFinanceAccountId}
                onChange={(event) =>
                  setSelectedFinanceAccountId(event.target.value)
                }
                style={payoutSelectStyle}
              >
                <option value="">Выбери счёт</option>
                {financeAccounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name} · {formatMoney(Number(account.current_balance || 0))}
                  </option>
                ))}
              </select>
            </label>

            <div style={payoutHintStyle}>
              {selectedSalaryPayout.pieceAmount > 0
                ? "Оклад за выбранную неделю и ВСЕ ранее неоплаченные смены, закрытые не позже её четверга, будут выплачены одной суммой. Повторно провести оклад или оплатить те же смены нельзя."
                : "Будет создана выплата оклада именно за выбранную неделю и расход в финансах. Повторная выплата этой недели блокируется."}
            </div>

            <div style={payoutActionsStyle}>
              <button
                type="button"
                onClick={() => setSelectedSalaryPayout(null)}
                style={payoutCancelButtonStyle}
              >
                Отмена
              </button>

              <button
                type="button"
                onClick={confirmSalaryPayout}
                disabled={
                  !payrollCanPay ||
                  !selectedFinanceAccountId ||
                  salaryPayingEmployeeId === selectedSalaryPayout.employee.id
                }
                style={{
                  ...payoutConfirmButtonStyle,
                  opacity:
                    !payrollCanPay ||
                    !selectedFinanceAccountId ||
                    salaryPayingEmployeeId === selectedSalaryPayout.employee.id
                      ? 0.65
                      : 1,
                  cursor:
                    !payrollCanPay ||
                    !selectedFinanceAccountId ||
                    salaryPayingEmployeeId === selectedSalaryPayout.employee.id
                      ? "not-allowed"
                      : "pointer",
                }}
              >
                {salaryPayingEmployeeId === selectedSalaryPayout.employee.id
                  ? "Провожу..."
                  : `Выплатить ${formatMoney(selectedSalaryPayout.totalAmount)}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedPayoutEmployee && (
        <div
          onClick={() => setSelectedPayoutEmployee(null)}
          style={payoutModalOverlayStyle}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            style={payoutModalStyle}
          >
            <div style={payoutModalHeaderStyle}>
              <div>
                <div style={payoutModalTitleStyle}>Выплата сотруднику</div>
                <div style={payoutModalSubtitleStyle}>
                  {selectedPayoutEmployee.name} ·{" "}
                  {selectedPayoutEmployee.unpaidShiftsCount} смен(ы)
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedPayoutEmployee(null)}
                style={payoutCloseButtonStyle}
              >
                ×
              </button>
            </div>

            <div style={payoutInfoGridStyle}>
              <div style={payoutInfoCardStyle}>
                <div style={payoutInfoLabelStyle}>Количество</div>
                <div style={payoutInfoValueStyle}>
                  {selectedPayoutEmployee.payableQuantity} шт
                </div>
              </div>

              <div style={payoutInfoCardStyle}>
                <div style={payoutInfoLabelStyle}>К выплате</div>
                <div style={payoutInfoValueStyle}>
                  {formatMoney(selectedPayoutEmployee.payableAmount)}
                </div>
              </div>
            </div>

            <label style={payoutLabelStyle}>
              <span style={payoutLabelTextStyle}>Счёт списания</span>
              <select
                value={selectedFinanceAccountId}
                onChange={(event) =>
                  setSelectedFinanceAccountId(event.target.value)
                }
                style={payoutSelectStyle}
              >
                <option value="">Выбери счёт</option>
                {financeAccounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name} · {formatMoney(Number(account.current_balance || 0))}
                  </option>
                ))}
              </select>
            </label>

            <div style={payoutHintStyle}>
              Будет создана финансовая операция “Выплата сотруднику”, деньги
              спишутся с выбранного счёта, а смены будут отмечены как
              выплаченные.
            </div>

            <div style={payoutActionsStyle}>
              <button
                type="button"
                onClick={() => setSelectedPayoutEmployee(null)}
                style={payoutCancelButtonStyle}
              >
                Отмена
              </button>

              <button
                type="button"
                onClick={confirmEmployeePayout}
                disabled={
                  !payrollCanPay ||
                  !selectedFinanceAccountId ||
                  payingUserId === selectedPayoutEmployee.userId
                }
                style={{
                  ...payoutConfirmButtonStyle,
                  opacity:
                    !payrollCanPay ||
                    !selectedFinanceAccountId ||
                    payingUserId === selectedPayoutEmployee.userId
                      ? 0.65
                      : 1,
                  cursor:
                    !payrollCanPay ||
                    !selectedFinanceAccountId ||
                    payingUserId === selectedPayoutEmployee.userId
                      ? "not-allowed"
                      : "pointer",
                }}
              >
                {payingUserId === selectedPayoutEmployee.userId
                  ? "Провожу..."
                  : "Выплатить"}
              </button>
            </div>
          </div>
        </div>
      )}

    </>
  );
}


const shiftEmployeeCardStyle: React.CSSProperties = {
  textAlign: "left",
  border: "1px solid #dbeafe",
  background: "#f8fbff",
  borderRadius: 14,
  padding: 14,
  cursor: "pointer",
};

const shiftEmployeeNameStyle: React.CSSProperties = {
  color: "#0f172a",
  fontSize: 17,
  fontWeight: 900,
  marginBottom: 8,
};

const shiftEmployeeMetaStyle: React.CSSProperties = {
  color: "#64748b",
  fontSize: 13,
  fontWeight: 700,
  marginBottom: 12,
};

const shiftEmployeeStatsStyle: React.CSSProperties = {
  display: "flex",
  gap: 8,
  flexWrap: "wrap",
  color: "#1d4ed8",
  fontSize: 13,
  fontWeight: 800,
};

const employeeNameButtonStyle: React.CSSProperties = {
  padding: 0,
  border: "none",
  background: "transparent",
  color: "#0f172a",
  fontWeight: 800,
  cursor: "pointer",
  textDecoration: "underline",
  textUnderlineOffset: 3,
};

const employeeModalOverlayStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(15, 23, 42, 0.45)",
  zIndex: 10080,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 16,
};

const employeeModalStyle: React.CSSProperties = {
  width: "min(620px, 96vw)",
  background: "#ffffff",
  borderRadius: 22,
  boxShadow: "0 24px 60px rgba(15, 23, 42, 0.22)",
  padding: 20,
};

const employeeModalHeaderStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 16,
  alignItems: "flex-start",
  marginBottom: 18,
};

const employeeModalTitleStyle: React.CSSProperties = {
  fontSize: 22,
  fontWeight: 900,
  color: "#0f172a",
};

const employeeModalSubtitleStyle: React.CSSProperties = {
  marginTop: 4,
  color: "#64748b",
  fontWeight: 700,
};

const employeeCardGridStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
  gap: 12,
};

const employeeInfoRowStyle: React.CSSProperties = {
  border: "1px solid #e5edf7",
  background: "#f8fbff",
  borderRadius: 14,
  padding: 12,
};

const employeeInfoLabelStyle: React.CSSProperties = {
  color: "#64748b",
  fontSize: 13,
  fontWeight: 700,
  marginBottom: 5,
};

const employeeInfoValueStyle: React.CSSProperties = {
  color: "#0f172a",
  fontSize: 16,
  fontWeight: 800,
  whiteSpace: "pre-wrap",
};

const payoutModalOverlayStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(15, 23, 42, 0.45)",
  zIndex: 10090,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 16,
};

const payoutModalStyle: React.CSSProperties = {
  width: "min(560px, 96vw)",
  background: "#ffffff",
  borderRadius: 22,
  padding: 18,
  border: "1px solid #dbe4f0",
  boxShadow: "0 24px 60px rgba(15, 23, 42, 0.32)",
  display: "grid",
  gap: 14,
};

const payoutModalHeaderStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 12,
  alignItems: "flex-start",
};

const payoutModalTitleStyle: React.CSSProperties = {
  color: "#0f172a",
  fontSize: 22,
  fontWeight: 900,
};

const payoutModalSubtitleStyle: React.CSSProperties = {
  color: "#64748b",
  marginTop: 4,
};

const payoutCloseButtonStyle: React.CSSProperties = {
  width: 40,
  height: 40,
  borderRadius: 14,
  border: "1px solid #cbd5e1",
  background: "#ffffff",
  color: "#0f172a",
  cursor: "pointer",
  fontSize: 22,
  fontWeight: 900,
};

const payoutInfoGridStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
  gap: 10,
};

const payoutInfoCardStyle: React.CSSProperties = {
  border: "1px solid #dbe4f0",
  background: "#f8fafc",
  borderRadius: 14,
  padding: 12,
};

const payoutInfoLabelStyle: React.CSSProperties = {
  color: "#64748b",
  fontSize: 13,
  fontWeight: 900,
  marginBottom: 5,
};

const payoutInfoValueStyle: React.CSSProperties = {
  color: "#0f172a",
  fontSize: 18,
  fontWeight: 900,
};

const payoutLabelStyle: React.CSSProperties = {
  display: "grid",
  gap: 6,
};

const payoutLabelTextStyle: React.CSSProperties = {
  color: "#334155",
  fontSize: 13,
  fontWeight: 900,
};

const payoutSelectStyle: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  border: "1px solid #cbd5e1",
  borderRadius: 12,
  padding: "11px 12px",
  background: "#ffffff",
  color: "#0f172a",
  outline: "none",
  fontSize: 14,
};

const payoutHintStyle: React.CSSProperties = {
  border: "1px solid #bfdbfe",
  background: "#eff6ff",
  color: "#1e3a8a",
  borderRadius: 14,
  padding: 12,
  lineHeight: 1.5,
  fontWeight: 700,
};

const payoutActionsStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 10,
  flexWrap: "wrap",
};

const payoutCancelButtonStyle: React.CSSProperties = {
  border: "1px solid #cbd5e1",
  background: "#ffffff",
  color: "#0f172a",
  borderRadius: 12,
  padding: "11px 15px",
  cursor: "pointer",
  fontWeight: 900,
};

const payoutConfirmButtonStyle: React.CSSProperties = {
  border: "none",
  background: "#16a34a",
  color: "#ffffff",
  borderRadius: 12,
  padding: "11px 16px",
  cursor: "pointer",
  fontWeight: 900,
};


function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div
      className="production-dashboard-stat-card"
      style={{
        background: "#fff",
        borderRadius: 16,
        padding: 18,
        border: "1px solid #e5edf7",
        boxShadow: "0 10px 24px rgba(15, 23, 42, 0.04)",
      }}
    >
      <div style={{ fontSize: 14, color: "#6b7280" }}>{label}</div>
      <div
        style={{
          fontSize: 28,
          fontWeight: 800,
          color: "#111827",
          marginTop: 8,
        }}
      >
        {value}
      </div>
    </div>
  );
}

function Panel({
  title,
  children,
  action,
}: {
  title: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <section
      className="production-dashboard-overview-panel"
      aria-label={title}
      style={{
        minWidth: 0,
        background: "#fff",
        borderRadius: 16,
        padding: 16,
        border: "1px solid #e5edf7",
        boxShadow: "0 10px 24px rgba(15, 23, 42, 0.04)",
      }}
    >
      <header className="production-dashboard-panel-header">
        <h2>{title}</h2>
        {action}
      </header>

      {children}
    </section>
  );
}

function Badge({ label }: { label: string }) {
  return (
    <div
      style={{
        background: "#eff6ff",
        border: "1px solid #bfdbfe",
        color: "#1d4ed8",
        borderRadius: 999,
        padding: "6px 10px",
        fontSize: 13,
        fontWeight: 800,
      }}
    >
      {label}
    </div>
  );
}

function EmptyText({ text }: { text: string }) {
  return (
    <div
      style={{
        padding: 14,
        background: "#f8fbff",
        borderRadius: 12,
        border: "1px solid #e5edf7",
        color: "#64748b",
        fontWeight: 600,
      }}
    >
      {text}
    </div>
  );
}

function EmployeeNameCell({
  name,
  onClick,
}: {
  name: string;
  onClick: () => void;
}) {
  return (
    <td style={tableCellStyle}>
      <button type="button" onClick={onClick} style={employeeNameButtonStyle}>
        {name}
      </button>
    </td>
  );
}

function EmployeeInfoRow({
  label,
  value,
  wide = false,
}: {
  label: string;
  value: string | null | undefined;
  wide?: boolean;
}) {
  return (
    <div
      style={{
        ...employeeInfoRowStyle,
        gridColumn: wide ? "1 / -1" : undefined,
      }}
    >
      <div style={employeeInfoLabelStyle}>{label}</div>
      <div style={employeeInfoValueStyle}>{value || "—"}</div>
    </div>
  );
}

function TableHead({ text }: { text: string }) {
  return (
    <th
      style={{
        textAlign: "left",
        padding: "10px 8px",
        borderBottom: "1px solid #e5e7eb",
        color: "#64748b",
        fontSize: 13,
      }}
    >
      {text}
    </th>
  );
}

function TableCell({ text, strong }: { text: string; strong?: boolean }) {
  return (
    <td
      style={{
        padding: "10px 8px",
        borderBottom: "1px solid #f1f5f9",
        color: "#111827",
        fontWeight: strong ? 800 : 500,
      }}
    >
      {text}
    </td>
  );
}

function PayableActionCell({
  item,
  disabled,
  locked = false,
  onPay,
}: {
  item: PayableEmployeeStats;
  disabled: boolean;
  locked?: boolean;
  onPay: (item: PayableEmployeeStats) => void;
}) {
  return (
    <td
      style={{
        padding: "10px 8px",
        borderBottom: "1px solid #f1f5f9",
      }}
    >
      <button
        onClick={() => onPay(item)}
        disabled={disabled}
        style={{
          border: "none",
          borderRadius: 10,
          padding: "8px 10px",
          background: disabled ? "#94a3b8" : "#16a34a",
          color: "#ffffff",
          fontWeight: 800,
          cursor: disabled ? "not-allowed" : "pointer",
          whiteSpace: "nowrap",
        }}
      >
        {locked ? "Выплата заблокирована" : disabled ? "Сохраняю..." : "Отметить выплаченным"}
      </button>
    </td>
  );
}


const secondaryButtonStyle: React.CSSProperties = {
  background: "#eff6ff",
  color: "#1d4ed8",
  border: "1px solid #bfdbfe",
  borderRadius: 12,
  padding: "12px 14px",
  cursor: "pointer",
  fontWeight: 800,
};

const gridTwoColumnsStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
  gap: 16,
};

const queueRowStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 12,
  alignItems: "center",
  flexWrap: "wrap",
  padding: 12,
  borderRadius: 12,
  border: "1px solid #e5edf7",
  background: "#f8fbff",
};

const problemRowStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 12,
  alignItems: "center",
  padding: 12,
  borderRadius: 12,
  border: "1px solid #fde68a",
  background: "#fffbeb",
};

const recentRowStyle: React.CSSProperties = {
  padding: 12,
  borderRadius: 12,
  border: "1px solid #e5edf7",
  background: "#f8fbff",
};
// --- ДОБАВЬ ЭТО ---
const tableHeaderStyle: React.CSSProperties = {
  padding: "12px 8px",
  borderBottom: "1px solid #e5e7eb",
  color: "#64748b",
  fontSize: 13,
  fontWeight: 800,
  textAlign: "left",
};

const tableCellStyle: React.CSSProperties = {
  padding: "14px 8px",
  borderBottom: "1px solid #e5e7eb",
  color: "#0f172a",
  fontWeight: 700,
};