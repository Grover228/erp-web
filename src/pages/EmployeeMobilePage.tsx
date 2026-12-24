import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { supabase } from "../supabase";
import {sameTarget,type ActiveOperationTarget} from "./activeOperationTarget";
import CuttingQuickStart, { type ActiveCutting } from "./production/CuttingQuickStart";

const EMPLOYEE_MOBILE_VERSION = "v0.9.3";

type Shift = {
  id: string;
  user_id: string;
  opened_at: string;
  closed_at: string | null;
  status: "open" | "closed";
  total_quantity: number;
  total_earned: number;
  is_paused: boolean | null;
  paused_at: string | null;
};

type ProductionBatch = {
  id: string;
  production_order_id: string;
  batch_number: string;
  quantity: number;
  completed_quantity: number | null;
  status: string | null;
  product_name: string | null;
  product_article: string | null;
  color_name: string | null;
  current_operation_order: number | null;
  started_at: string | null;
};

type ProductionOperation = {
  id: string;
  production_order_id: string;
  operation_name: string;
  sort_order: number;
  status: string;
  completed_quantity: number;
  price_per_unit: number | null;
  planned_time_min_per_unit: number | null;
  started_at: string | null;
};

type ProductionOrder = {
  id: string;
  quantity: number;
};

export default function EmployeeMobilePage({
  onOpenScanner,
  dashboardFinishTarget,
  dashboardStartCutting,
  onDashboardStartConsumed,
  onDashboardFinishConsumed,
}: {
  onOpenScanner: () => void;
  dashboardFinishTarget?: ActiveOperationTarget|null;
  dashboardStartCutting?:boolean;
  onDashboardStartConsumed?:()=>void;
  onDashboardFinishConsumed?:()=>void;
}) {
  const [userId, setUserId] = useState<string | null>(null);
  const [employeeName, setEmployeeName] = useState("Сотрудник");

  const [shift, setShift] = useState<Shift | null>(null);
  const [shiftLoading, setShiftLoading] = useState(true);
  const [shiftError, setShiftError] = useState("");

  const [closingResult, setClosingResult] = useState<{
    quantity: number;
    earned: number;
    hours: number;
    operations: Record<string, number>;
  } | null>(null);

  const [batches, setBatches] = useState<ProductionBatch[]>([]);
  const [batchOperations, setBatchOperations] = useState<
    Record<string, ProductionOperation | null>
  >({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [closingBatch, setClosingBatch] = useState<ProductionBatch | null>(null);
  const [partialMode, setPartialMode] = useState(false);
  const [confirmNextOperation, setConfirmNextOperation] = useState(false);
  const [nextOperationPreview, setNextOperationPreview] = useState<ProductionOperation | null>(null);
  const [lastOperationReady, setLastOperationReady] = useState(false);
  const [pendingNextAfterSummary, setPendingNextAfterSummary] = useState<{batchId:string;batchNumber:string;nextOperation:ProductionOperation}|null>(null);
  const [operationSummary, setOperationSummary] = useState<{batchNumber:string;operationName:string;quantity:number;defects:number;seconds:number;plannedSeconds:number|null;earned:number}|null>(null);
  const [finishedFinalBatch, setFinishedFinalBatch] = useState<{ batchNumber: string } | null>(null);
  const [postOperationAction, setPostOperationAction] = useState<{
    batchId: string;
    batchNumber: string;
    goodQuantity: number;
    defectQuantity: number;
    nextOperation: ProductionOperation | null;
  } | null>(null);
  const [partialQty, setPartialQty] = useState("");
  const [partialDecisionMode, setPartialDecisionMode] = useState(false);
  const [partialGoodQty, setPartialGoodQty] = useState(0);
  const [defectMode, setDefectMode] = useState<"all" | "part" | null>(null);
  const [defectQty, setDefectQty] = useState("");
  const [defectReason, setDefectReason] = useState("");
  const finishLock=useRef(false);
  const [closingLoading, setClosingLoading] = useState(false);
  const [closingError, setClosingError] = useState("");
  const [batchesExpanded, setBatchesExpanded] = useState(true);
  const [activeCutting, setActiveCutting] = useState<ActiveCutting | null>(null);
  const [batchOperationTargets, setBatchOperationTargets] = useState<
    Record<string, number>
  >({});

  useEffect(() => {
    initEmployeePage();
  }, []);

  async function initEmployeePage() {
    try {
      setShiftLoading(true);
      setShiftError("");

      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;
      if (!user) throw new Error("Пользователь не найден");

      setUserId(user.id);

      const { data: profile } = await supabase
        .from("user_profiles")
        .select("full_name")
        .eq("id", user.id)
        .maybeSingle();

      setEmployeeName(profile?.full_name || "Сотрудник");

      const currentShift = await loadCurrentShift(user.id);

      if (currentShift) {
        await loadMyBatches(user.id);
      }
    } catch (error) {
      setShiftError(
        error instanceof Error ? error.message : "Ошибка загрузки экрана"
      );
    } finally {
      setShiftLoading(false);
    }
  }

  async function loadCurrentShift(uid: string) {
    const { data, error } = await supabase
      .from("employee_shifts")
      .select("*")
      .eq("user_id", uid)
      .eq("status", "open")
      .order("opened_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw error;

    const currentShift = (data as Shift | null) || null;
    setShift(currentShift);

    return currentShift;
  }

  async function openShift() {
    try {
      if (!userId) throw new Error("Пользователь не найден");

      setShiftLoading(true);
      setShiftError("");
      setClosingResult(null);

      const { data, error } = await supabase
        .from("employee_shifts")
        .insert({
          user_id: userId,
          opened_at: new Date().toISOString(),
          status: "open",
          total_quantity: 0,
          total_earned: 0,
          is_paused: false,
          paused_at: null,
        })
        .select("*")
        .single();

      if (error) throw error;

      setShift(data as Shift);
      await loadMyBatches(userId);
    } catch (error) {
      setShiftError(
        error instanceof Error ? error.message : "Не удалось открыть смену"
      );
    } finally {
      setShiftLoading(false);
    }
  }

  async function closeShift() {
    try {
      if (!shift) return;

      setShiftLoading(true);
      setShiftError("");

      const opened = new Date(shift.opened_at).getTime();
      const closedAt = new Date().toISOString();
      const closed = new Date(closedAt).getTime();
      const hours = Math.max((closed - opened) / 1000 / 60 / 60, 0);

      const { data: shiftLogs, error: logsError } = await supabase
        .from("production_operation_logs")
        .select("operation_name, quantity")
        .eq("user_id", userId)
        .gte("finished_at", shift.opened_at)
        .lte("finished_at", closedAt);

      if (logsError) throw logsError;

      const operationsSummary: Record<string, number> = {};

      (shiftLogs || []).forEach((log) => {
        const operationName = String(log.operation_name || "Операция");
        const quantity = Number(log.quantity || 0);

        operationsSummary[operationName] =
          (operationsSummary[operationName] || 0) + quantity;
      });

      const { data, error } = await supabase
        .from("employee_shifts")
        .update({
          closed_at: closedAt,
          status: "closed",
        })
        .eq("id", shift.id)
        .select("*")
        .single();

      if (error) throw error;

      const closedShift = data as Shift;

      setClosingResult({
        quantity: Number(closedShift.total_quantity || 0),
        earned: Number(closedShift.total_earned || 0),
        hours,
        operations: operationsSummary,
      });

      setShift(null);
      setBatches([]);
      setBatchOperations({});
      setBatchOperationTargets({});
    } catch (error) {
      setShiftError(
        error instanceof Error ? error.message : "Не удалось закрыть смену"
      );
    } finally {
      setShiftLoading(false);
    }
  }

  async function togglePause() {
    try {
      if (!shift) return;

      setShiftError("");

      const isPaused = !shift.is_paused;
      const pausedAt = isPaused ? new Date().toISOString() : null;

      const { error } = await supabase
        .from("employee_shifts")
        .update({
          is_paused: isPaused,
          paused_at: pausedAt,
        })
        .eq("id", shift.id);

      if (error) throw error;

      setShift({
        ...shift,
        is_paused: isPaused,
        paused_at: pausedAt,
      });
    } catch (error) {
      setShiftError(
        error instanceof Error ? error.message : "Не удалось изменить паузу"
      );
    }
  }

  async function loadMyBatches(uidFromArg?: string) {
    try {
      setLoading(true);
      setError("");

      let uid = uidFromArg || userId;

      if (!uid) {
        const {
          data: { user },
          error: userError,
        } = await supabase.auth.getUser();

        if (userError) throw userError;
        if (!user) throw new Error("Пользователь не найден");

        uid = user.id;
        setUserId(user.id);
      }

      const { data, error } = await supabase
        .from("production_batches")
        .select("*")
        .eq("assigned_user_id", uid)
        .eq("status", "in_progress")
        .order("started_at", { ascending: false });

      if (error) throw error;

      const list = (data as ProductionBatch[]) || [];
      setBatches(list);

      const operationsMap: Record<string, ProductionOperation | null> = {};
      const targetsMap: Record<string, number> = {};

      await Promise.all(
        list.map(async (batch) => {
          if (!batch.production_order_id || !batch.current_operation_order) {
            operationsMap[batch.id] = null;
            targetsMap[batch.id] = Number(batch.quantity || 0);
            return;
          }

          const { data: orderOperations, error: operationsError } = await supabase
            .from("production_order_operations")
            .select("*")
            .eq("production_order_id", batch.production_order_id)
            .order("sort_order", { ascending: true });

          if (operationsError) {
            operationsMap[batch.id] = null;
            targetsMap[batch.id] = Number(batch.quantity || 0);
            return;
          }

          const safeOperations =
            (orderOperations as ProductionOperation[]) || [];
          const currentOperation =
            safeOperations.find(
              (item) =>
                item.sort_order === Number(batch.current_operation_order || 0)
            ) || null;

          operationsMap[batch.id] = currentOperation;

          const previousOperationIds = safeOperations
            .filter(
              (item) =>
                item.sort_order < Number(batch.current_operation_order || 0)
            )
            .map((item) => item.id);

          if (previousOperationIds.length === 0) {
            targetsMap[batch.id] = Number(batch.quantity || 0);
            return;
          }

          const { data: previousDefects, error: defectsError } = await supabase
            .from("production_defects")
            .select("quantity")
            .eq("batch_id", batch.id)
            .in("production_order_operation_id", previousOperationIds);

          if (defectsError) {
            targetsMap[batch.id] = Number(batch.quantity || 0);
            return;
          }

          const previousDefectQty = (previousDefects || []).reduce(
            (sum, item) => sum + Number(item.quantity || 0),
            0
          );

          targetsMap[batch.id] = Math.max(
            0,
            Number(batch.quantity || 0) - previousDefectQty
          );
        })
      );

      setBatchOperations(operationsMap);
      setBatchOperationTargets(targetsMap);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Ошибка загрузки пачек");
    } finally {
      setLoading(false);
    }
  }

  function openCloseModal(batch: ProductionBatch) {
    setClosingBatch(batch);
    setPartialMode(false);
    setConfirmNextOperation(false);
    setNextOperationPreview(null);
    setLastOperationReady(false);
    setPartialQty("");
    setPartialDecisionMode(false);
    setPartialGoodQty(0);
    setDefectMode(null);
    setDefectQty("");
    setDefectReason("");
    setClosingError("");
  }

  function closeModal() {
    if (closingLoading) return;

    setClosingBatch(null);
    setPartialMode(false);
    setConfirmNextOperation(false);
    setNextOperationPreview(null);
    setLastOperationReady(false);
    setPartialQty("");
    setPartialDecisionMode(false);
    setPartialGoodQty(0);
    setDefectMode(null);
    setDefectQty("");
    setDefectReason("");
    setClosingError("");
  }

  async function prepareCompleteCurrentOperation(batch: ProductionBatch) {
    try {
      setClosingLoading(true);
      setClosingError("");

      const currentOperationOrder = Number(batch.current_operation_order || 0);

      const { data, error } = await supabase
        .from("production_order_operations")
        .select("*")
        .eq("production_order_id", batch.production_order_id)
        .gt("sort_order", currentOperationOrder)
        .order("sort_order", { ascending: true })
        .limit(1)
        .maybeSingle();

      if (error) throw error;

      const nextOperation = (data as ProductionOperation | null) || null;
      setNextOperationPreview(nextOperation);

      if (nextOperation) {
        setConfirmNextOperation(true);
        setLastOperationReady(false);
      } else {
        setConfirmNextOperation(false);
        setLastOperationReady(true);
      }
    } catch (error) {
      setClosingError(
        error instanceof Error
          ? error.message
          : "Не удалось проверить следующую операцию"
      );
    } finally {
      setClosingLoading(false);
    }
  }

  function preparePartialDecision(batch: ProductionBatch) {
    setClosingError("");

    const total =
      batchOperationTargets[batch.id] ?? Number(batch.quantity || 0);
    const completed = Number(batch.completed_quantity || 0);
    const left = Math.max(0, total - completed);
    const goodQty = Number(String(partialQty).replace(",", "."));

    if (!goodQty || goodQty <= 0) {
      setClosingError("Укажи количество больше 0");
      return;
    }

    if (!Number.isInteger(goodQty)) {
      setClosingError("Количество должно быть целым числом");
      return;
    }

    if (goodQty > left) {
      setClosingError(`Нельзя закрыть ${goodQty} шт. Осталось только ${left} шт.`);
      return;
    }

    if (goodQty === left) {
      prepareCompleteCurrentOperation(batch);
      return;
    }

    setPartialGoodQty(goodQty);
    setPartialDecisionMode(true);
    setDefectMode(null);
    setDefectQty("");
    setDefectReason("");
  }

  async function finishBatch(
    batch: ProductionBatch,
    mode: "all" | "partial",
    nextAction: "self" | "waiting" = "waiting",
    goodQtyOverride?: number,
    defectQtyOverride = 0
  ) {
    if(finishLock.current)return;
    finishLock.current=true;
    try {
      setClosingLoading(true);
      setClosingError("");

      if (!shift) {
        throw new Error("Сначала нужно открыть смену");
      }

      const defectQuantity = Number(defectQtyOverride || 0);

      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;
      if (!user) throw new Error("Пользователь не найден");

      const current=await supabase.from("production_batches").select("id,status,assigned_user_id,current_operation_order,started_at,completed_quantity").eq("id",batch.id).maybeSingle();
      if(current.error)throw current.error;
      if(!current.data||current.data.status!=="in_progress"||current.data.assigned_user_id!==user.id||current.data.current_operation_order!==batch.current_operation_order||current.data.started_at!==batch.started_at||Number(current.data.completed_quantity||0)!==Number(batch.completed_quantity||0))throw Error("Операция уже изменилась. Обнови смену.");
      const [orderResult, operationsResult] = await Promise.all([
        supabase
          .from("production_orders")
          .select("id, quantity")
          .eq("id", batch.production_order_id)
          .maybeSingle(),

        supabase
          .from("production_order_operations")
          .select("*")
          .eq("production_order_id", batch.production_order_id)
          .order("sort_order", { ascending: true }),
      ]);

      if (orderResult.error) throw orderResult.error;
      if (operationsResult.error) throw operationsResult.error;

      const order = orderResult.data as ProductionOrder | null;
      const operations = (operationsResult.data as ProductionOperation[]) || [];

      if (!order) throw new Error("Производственный заказ не найден");

      const currentOperationOrder = Number(batch.current_operation_order || 0);
      const operation =
        operations.find((item) => item.sort_order === currentOperationOrder) ||
        null;

      if (!operation) throw new Error("Операция для пачки не найдена");

      const previousOperationIds = operations
        .filter((item) => item.sort_order < currentOperationOrder)
        .map((item) => item.id);

      const { data: batchDefects, error: batchDefectsError } = await supabase
        .from("production_defects")
        .select("production_order_operation_id, quantity")
        .eq("batch_id", batch.id);

      if (batchDefectsError) throw batchDefectsError;

      const previousDefectQuantity = (batchDefects || [])
        .filter((item) =>
          previousOperationIds.includes(
            String(item.production_order_operation_id || "")
          )
        )
        .reduce((sum, item) => sum + Number(item.quantity || 0), 0);

      const existingCurrentDefectQuantity = (batchDefects || [])
        .filter(
          (item) =>
            String(item.production_order_operation_id || "") === operation.id
        )
        .reduce((sum, item) => sum + Number(item.quantity || 0), 0);

      const total = Math.max(
        0,
        Number(batch.quantity || 0) - previousDefectQuantity
      );
      const completed = Number(batch.completed_quantity || 0);
      const left = Math.max(
        0,
        total - completed - existingCurrentDefectQuantity
      );

      const finishQty =
        mode === "all"
          ? left
          : goodQtyOverride ?? Number(String(partialQty).replace(",", "."));

      if (!finishQty || finishQty <= 0) {
        throw new Error("Укажи количество больше 0");
      }

      if (!Number.isInteger(finishQty)) {
        throw new Error("Количество должно быть целым числом");
      }

      if (finishQty > left) {
        throw new Error(`Нельзя закрыть ${finishQty} шт. Осталось только ${left} шт.`);
      }

      if (!Number.isInteger(defectQuantity) || defectQuantity < 0) {
        throw new Error("Количество брака должно быть целым числом");
      }

      if (finishQty + defectQuantity > left) {
        throw new Error(
          `Годно + брак не могут превышать остаток ${left} шт.`
        );
      }

      if (defectQuantity > 0 && !defectReason) {
        throw new Error("Выбери причину брака");
      }

      const finishedAt = new Date().toISOString();
      const startedAt = batch.started_at || operation.started_at;

      const durationSeconds = startedAt
        ? Math.max(
            0,
            Math.floor(
              (new Date(finishedAt).getTime() - new Date(startedAt).getTime()) /
                1000
            )
          )
        : 0;

      const newBatchCompleted = completed + finishQty;
      const isCurrentBatchOperationDone =
        newBatchCompleted +
          existingCurrentDefectQuantity +
          defectQuantity >=
        total;

      const newOperationCompleted =
        Number(operation.completed_quantity || 0) + finishQty;

      const previousOperation = [...operations]
        .sort((a, b) => b.sort_order - a.sort_order)
        .find((item) => item.sort_order < operation.sort_order);

      const operationTarget =
        operation.sort_order === 1
          ? Number(order.quantity || 0)
          : Number(previousOperation?.completed_quantity || 0);

      const { data: operationDefects, error: operationDefectsError } =
        await supabase
          .from("production_defects")
          .select("quantity")
          .eq("production_order_operation_id", operation.id);

      if (operationDefectsError) throw operationDefectsError;

      const existingOperationDefectQuantity = (operationDefects || []).reduce(
        (sum, item) => sum + Number(item.quantity || 0),
        0
      );

      const operationNextStatus =
        newOperationCompleted +
          existingOperationDefectQuantity +
          defectQuantity >=
        operationTarget
          ? "done"
          : "pending";

      const { error: operationError } = await supabase
        .from("production_order_operations")
        .update({
          status: operationNextStatus,
          completed_quantity: newOperationCompleted,
          completed_at: operationNextStatus === "done" ? finishedAt : null,
        })
        .eq("id", operation.id);

      if (operationError) throw operationError;

      if (defectQuantity > 0) {
        const { error: defectError } = await supabase
          .from("production_defects")
          .insert({
            batch_id: batch.id,
            production_order_id: batch.production_order_id,
            production_order_operation_id: operation.id,
            quantity: defectQuantity,
            reason: defectReason,
            comment: null,
            created_by: user.id,
          });

        if (defectError) throw defectError;
      }

      const nextOperation = operations.find(
        (item) => item.sort_order > currentOperationOrder
      );

      let nextBatchData: Record<string, unknown>;

      if (isCurrentBatchOperationDone && nextOperation) {
        const takeNextBySelf = false;

        nextBatchData = {
          status: takeNextBySelf ? "in_progress" : "waiting",
          completed_quantity: 0,
          current_operation_order: nextOperation.sort_order,
          assigned_user_id: takeNextBySelf ? user.id : null,
          assigned_at: takeNextBySelf ? finishedAt : null,
          started_at: takeNextBySelf ? finishedAt : null,
          completed_at: null,
        };
      } else if (isCurrentBatchOperationDone && !nextOperation) {
        nextBatchData = {
          status: "done",
          completed_quantity: newBatchCompleted,
          assigned_user_id: null,
          assigned_at: null,
          completed_at: finishedAt,
        };
      } else {
        nextBatchData = {
          status: "partial",
          completed_quantity: newBatchCompleted,
          assigned_user_id: null,
          assigned_at: null,
          started_at: null,
          completed_at: null,
        };
      }

      const { error: batchError } = await supabase
        .from("production_batches")
        .update(nextBatchData)
        .eq("id", batch.id);

      if (batchError) throw batchError;
      if (isCurrentBatchOperationDone && operation.operation_name === "Стачивание" && nextOperation) {
        const {error:transferError} = await supabase.rpc("complete_stitching_container_transfer",{p_batch_id:batch.id});
        if (transferError) throw transferError;
      }

      const pricePerUnit = Number(operation.price_per_unit || 0);
      const earnedAmount = finishQty * pricePerUnit;

      const { error: logError } = await supabase
        .from("production_operation_logs")
        .insert({
          production_order_id: batch.production_order_id,
          production_order_operation_id: operation.id,
          user_id: user.id,
          operation_name: operation.operation_name,
          quantity: finishQty,
          price_per_unit: pricePerUnit,
          earned_amount: earnedAmount,
          started_at: startedAt,
          finished_at: finishedAt,
          duration_seconds: durationSeconds,
          comment:
            defectQuantity > 0
              ? `Годно: ${finishQty}. Брак: ${defectQuantity}. ${defectReason}`
              : mode === "all"
                ? "Всё готово"
                : "Готово частично",
        });

      if (logError) throw logError;

      const newShiftQuantity = Number(shift.total_quantity || 0) + finishQty;
      const newShiftEarned = Number(shift.total_earned || 0) + earnedAmount;

      const { error: shiftUpdateError } = await supabase
        .from("employee_shifts")
        .update({
          total_quantity: newShiftQuantity,
          total_earned: newShiftEarned,
        })
        .eq("id", shift.id);

      if (shiftUpdateError) throw shiftUpdateError;

      // A completed production route releases its basket for reuse.
      if (isCurrentBatchOperationDone && !nextOperation) {
        const { error: releaseError } = await supabase.rpc("release_completed_batch_containers", { p_batch_id: batch.id });
        if (releaseError) throw releaseError;
      }

      setShift({
        ...shift,
        total_quantity: newShiftQuantity,
        total_earned: newShiftEarned,
      });

      const shouldAskTakeAnother =
        mode === "all" && isCurrentBatchOperationDone && !nextOperation;

      const shouldShowPostOperationAction =
        defectQuantity > 0 && isCurrentBatchOperationDone;

      const planPerUnit = Number(operation.planned_time_min_per_unit);
      const plannedSeconds = operation.planned_time_min_per_unit != null && Number.isFinite(planPerUnit) && planPerUnit > 0 ? Math.round(planPerUnit * finishQty * 60) : null;
      setClosingBatch(null);
      setConfirmNextOperation(false);
      setLastOperationReady(false);
      setOperationSummary({batchNumber:batch.batch_number,operationName:operation.operation_name,quantity:finishQty,defects:defectQuantity,seconds:durationSeconds,plannedSeconds,earned:earnedAmount});
      setPendingNextAfterSummary(isCurrentBatchOperationDone && nextOperation && defectQuantity === 0 ? {batchId:batch.id,batchNumber:batch.batch_number,nextOperation} : null);
      await loadMyBatches(user.id);

      if (shouldShowPostOperationAction) {
        setPostOperationAction({
          batchId: batch.id,
          batchNumber: batch.batch_number,
          goodQuantity: finishQty,
          defectQuantity,
          nextOperation: nextOperation || null,
        });
      } else if (shouldAskTakeAnother) {
        setFinishedFinalBatch({ batchNumber: batch.batch_number });
      }
    } catch (error) {
      setClosingError(
        error instanceof Error ? error.message : "Не удалось закрыть пачку"
      );
    } finally {
      finishLock.current=false;
      setClosingLoading(false);
    }
  }

  function startNextAfterSummary() {
    setPendingNextAfterSummary(null);
    onOpenScanner();
  }

  function takeNextOperationFromPostAction() {
    setPostOperationAction(null);
    onOpenScanner();
  }

  function handleOpenScanner() {
    if (activeCutting) {
      setError("Сначала заверши раскрой по заказу " + activeCutting.orderNumber + ".");
      return;
    }
    if (batches.length > 0) {
      setError(
        "Сначала завершите текущую операцию. Нельзя взять новую пачку, пока старая находится в работе."
      );
      return;
    }

    onOpenScanner();
  }

  function handleCloseShift() {
    if (activeCutting) {
      setError("Сначала заверши раскрой по заказу " + activeCutting.orderNumber + ".");
      return;
    }
    if (batches.length > 0) {
      setError(
        "Сначала завершите текущую операцию. Нельзя закрыть смену, пока есть пачка в работе."
      );
      return;
    }

    closeShift();
  }

  const activeBatch =
    batches.find((batch) => batch.status === "in_progress") || batches[0] || null;

  const activeOperation = activeBatch
    ? batchOperations[activeBatch.id] || null
    : null;

  const currentOperationText = activeBatch
    ? activeOperation?.operation_name ||
      `Операция №${activeBatch.current_operation_order || "?"}`
    : activeCutting
      ? "Раскрой: " + activeCutting.name
      : "Нет операции в работе";

  useEffect(()=>{
    if(!dashboardFinishTarget||shiftLoading||loading)return;
    if(!shift||shift.is_paused||shiftError||error){onDashboardFinishConsumed?.();return;}
    if(dashboardFinishTarget.kind==="batch"){
      if(activeBatch&&sameTarget(dashboardFinishTarget,{kind:"batch",id:activeBatch.id,startedAt:activeBatch.started_at,operationOrder:activeBatch.current_operation_order}))openCloseModal(activeBatch);
      else setError("Операция уже изменилась, проверь текущее задание.");
      onDashboardFinishConsumed?.();
    }
  },[dashboardFinishTarget,shiftLoading,loading,shift?.id,shift?.is_paused,activeBatch?.id]);

  const shiftDuration = getShiftDuration(shift?.opened_at || null);

  if (shiftLoading) {
    return (
      <div style={pageStyle}>
        <div style={emptyBoxStyle}>Загрузка...</div>
      </div>
    );
  }

  if (!shift) {
    return (
      <div style={closedShiftPageStyle}>
        <div style={closedShiftBoxStyle}>
          <div style={{ fontSize: 16, color: "#64748b", fontWeight: 800 }}>
            {employeeName}
          </div>

          {closingResult && (
            <div style={shiftResultStyle}>
              <div style={{ fontSize: 20, fontWeight: 900, color: "#14532d" }}>
                Итог смены
              </div>

              <div style={{ marginTop: 8 }}>Выполнено операций:</div>

              {Object.entries(closingResult.operations).length === 0 ? (
                <div style={{ fontSize: 16, color: "#166534" }}>
                  Нет выполненных операций
                </div>
              ) : (
                <div style={{ display: "grid", gap: 4, marginTop: 6 }}>
                  {Object.entries(closingResult.operations).map(([name, qty]) => (
                    <div key={name}>
                      {name}: <b>{qty} шт</b>
                    </div>
                  ))}
                </div>
              )}

              <div style={{ marginTop: 10 }}>
                Заработано: <b>{closingResult.earned.toFixed(2)} ₽</b>
              </div>
              <div>Время: <b>{closingResult.hours.toFixed(1)} ч</b></div>
            </div>
          )}

          {shiftError && <div style={errorBoxStyle}>{shiftError}</div>}

          <button onClick={openShift} style={openShiftButtonStyle}>
            Открыть смену
          </button>
        </div>
      </div>
    );
  }

  if (shift.is_paused) {
    return (
      <div style={pausedPageStyle}>
        <div style={pausedBoxStyle}>
          <div style={{ fontSize: 18, color: "#64748b", fontWeight: 800 }}>
            Смена на паузе
          </div>

          <div style={{ fontSize: 30, fontWeight: 900, color: "#111827" }}>
            {employeeName}
          </div>

          <div style={pauseInfoStyle}>
            Работа остановлена. Сканер и пачки временно недоступны.
          </div>

          {shiftError && <div style={errorBoxStyle}>{shiftError}</div>}

          <button onClick={togglePause} style={resumeButtonStyle}>
            Продолжить работу
          </button>

          <button onClick={handleCloseShift} style={closeShiftButtonStyle}>
            Закрыть смену
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={pageStyle}>
      <div
        style={{
          position: "fixed",
          right: 8,
          bottom: 6,
          zIndex: 999,
          fontSize: 10,
          fontWeight: 700,
          color: "#94a3b8",
          opacity: 0.75,
          pointerEvents: "none",
        }}
      >
        {EMPLOYEE_MOBILE_VERSION}
      </div>

      <div style={employeeStripStyle}>
        <div>
          <div style={{ fontSize: 15, color: "#64748b", fontWeight: 800 }}>
            {employeeName}
          </div>
          <div style={{ marginTop: 2, fontSize: 13, color: "#16a34a", fontWeight: 900 }}>
            Смена открыта
          </div>
        </div>

        <div style={{ textAlign: "right" }}>
          <div style={{ fontSize: 12, color: "#64748b", fontWeight: 800 }}>
            В работе
          </div>
          <div style={{ marginTop: 2, fontSize: 16, color: "#111827", fontWeight: 900 }}>
            {shiftDuration}
          </div>
        </div>
      </div>


      <div style={currentOperationCardStyle}>
        <div style={currentOperationTopRowStyle}>
          <div>
            <div style={{ fontSize: 13, color: "#64748b", fontWeight: 800 }}>
              Текущая операция
            </div>

            <div
              style={{
                marginTop: 4,
                fontSize: 22,
                fontWeight: 900,
                color: activeBatch || activeCutting ? "#111827" : "#94a3b8",
                lineHeight: 1.15,
              }}
            >
              {currentOperationText}
            </div>

            {activeBatch && (
              <div style={{ marginTop: 4, fontSize: 14, color: "#64748b", fontWeight: 800 }}>
                Пачка {activeBatch.batch_number}
              </div>
            )}
            {!activeBatch && activeCutting && (
              <div style={{ marginTop: 4, fontSize: 14, color: "#64748b", fontWeight: 800 }}>
                Заказ {activeCutting.orderNumber} · завершить раскрой можно в карточке ниже
              </div>
            )}
          </div>

          <div style={activeBatch || activeCutting ? activeStatusStyle : idleStatusStyle}>
            {activeBatch || activeCutting ? "В работе" : "Свободно"}
          </div>
        </div>

        {activeBatch && (
          <>
            <div style={currentOperationProgressRowStyle}>
              <span>
                Осталось{" "}
                <b>
                  {Math.max(
                    0,
                    (batchOperationTargets[activeBatch.id] ??
                      Number(activeBatch.quantity || 0)) -
                      Number(activeBatch.completed_quantity || 0)
                  )}{" "}
                  из{" "}
                  {batchOperationTargets[activeBatch.id] ??
                    Number(activeBatch.quantity || 0)}
                </b>
              </span>
              <span>
                Сделано <b>{Number(activeBatch.completed_quantity || 0)}</b>
              </span>
            </div>

            <button
              onClick={() => openCloseModal(activeBatch)}
              style={currentOperationFinishButtonStyle}
            >
              ✓ Закончить работу
            </button>
          </>
        )}
      </div>

      <div style={compactStatsGridStyle}>
        <StatCard
          label="за смену"
          value={`${shift.total_quantity || 0} шт`}
          icon="📦"
        />
        <StatCard
          label="заработано"
          value={`${Number(shift.total_earned || 0).toFixed(0)} ₽`}
          icon="💰"
        />
        <StatCard
          label="в работе"
          value={shiftDuration}
          icon="⏱️"
        />
      </div>

      <div style={quickActionsStyle}>
        <button onClick={handleOpenScanner} style={scanButtonStyle}>
          <span style={actionIconStyle}>📷</span>
          <span>Сканировать QR</span>
        </button>

        <button onClick={togglePause} style={pauseButtonStyle}>
          <span style={actionIconStyle}>⏸️</span>
          <span>Пауза / перерыв</span>
        </button>
      </div>

      <CuttingQuickStart
        userId={userId}
        shiftId={shift.id}
        hasActiveBatch={batches.length > 0}
        onActiveChange={setActiveCutting}
        onRefreshShift={async () => { if (userId) await loadCurrentShift(userId); }}
        onOpenScanner={handleOpenScanner}
        dashboardFinishTarget={dashboardFinishTarget?.kind==="cutting"?dashboardFinishTarget:null}
        dashboardStartCutting={dashboardStartCutting}
        onDashboardStartConsumed={onDashboardStartConsumed}
        onDashboardFinishConsumed={onDashboardFinishConsumed}
      />

      <div style={sectionCardStyle}>
        <button
          type="button"
          onClick={() => setBatchesExpanded((value) => !value)}
          style={sectionHeaderButtonStyle}
        >
          <span style={{ fontSize: 18, fontWeight: 900, color: "#111827" }}>
            Мои пачки в работе
          </span>

          <span style={sectionHeaderRightStyle}>
            <span style={countBadgeStyle}>{batches.length}</span>
            <span style={{ fontSize: 18 }}>{batchesExpanded ? "⌃" : "⌄"}</span>
          </span>
        </button>

        {batchesExpanded && (
          <>
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
              <button onClick={() => loadMyBatches()} style={refreshButtonStyle}>
                Обновить
              </button>
            </div>

            {loading && <div style={emptyBoxStyle}>Загружаю пачки...</div>}

            {error && (
              <div
                style={{
                  ...emptyBoxStyle,
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                  color: "#991b1b",
                }}
              >
                {error}
              </div>
            )}

            {!loading && !error && batches.length === 0 && (
              <div style={emptyBoxStyle}>
                Пока нет пачек в работе. Нажми «Сканировать QR», чтобы взять пачку.
              </div>
            )}

            {!loading && !error && batches.length > 0 && (
              <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
                {batches.map((batch) => {
                  const total =
                    batchOperationTargets[batch.id] ?? Number(batch.quantity || 0);
                  const completed = Number(batch.completed_quantity || 0);
                  const left = Math.max(0, total - completed);

                  return (
                    <div key={batch.id} style={batchCardStyle}>
                      <div
                        style={{
                          fontSize: 18,
                          fontWeight: 900,
                          color: "#111827",
                        }}
                      >
                        Пачка {batch.batch_number}
                      </div>

                      <div style={{ color: "#64748b", fontWeight: 700, fontSize: 14 }}>
                        {batch.product_name || "Изделие не указано"}
                      </div>

                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "1fr 1fr 1fr",
                          gap: 6,
                        }}
                      >
                        <MiniBox label="Всего" value={`${total}`} />
                        <MiniBox label="Сделано" value={`${completed}`} />
                        <MiniBox label="Осталось" value={`${left}`} />
                      </div>

                      <button
                        onClick={() => openCloseModal(batch)}
                        style={compactFinishButtonStyle}
                      >
                        ✓ Закончить работу
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      <button onClick={handleCloseShift} style={closeShiftButtonStyle}>
        Закрыть смену
      </button>

      {closingBatch && (
        <div onClick={closeModal} style={modalOverlayStyle}>
          <div onClick={(e) => e.stopPropagation()} style={modalBoxStyle}>
            <div style={{ fontSize: 24, fontWeight: 900, color: "#111827" }}>
              {lastOperationReady
                ? "Пачка готова"
                : confirmNextOperation
                  ? "Следующая операция"
                  : "Что сделано?"}
            </div>

            <div style={{ color: "#64748b", fontWeight: 700 }}>
              Пачка {closingBatch.batch_number}
            </div>

            {closingError && <div style={errorBoxStyle}>{closingError}</div>}

            {!partialMode && !confirmNextOperation && !lastOperationReady && (
              <>
                <button
                  onClick={() => finishBatch(closingBatch, "all", "waiting")}
                  disabled={closingLoading}
                  style={bigGreenButtonStyle}
                >
                  {closingLoading ? "Проверяю..." : "Всё готово"}
                </button>

                <button
                  onClick={() => setPartialMode(true)}
                  disabled={closingLoading}
                  style={bigYellowButtonStyle}
                >
                  Готово, но не всё
                </button>
              </>
            )}

            {confirmNextOperation && nextOperationPreview && (
              <>
                <div style={infoBoxStyle}>
                  Текущая операция завершена полностью. Следующая операция:
                  <div style={{ marginTop: 8, fontSize: 22, fontWeight: 900 }}>
                    {nextOperationPreview.operation_name}
                  </div>
                  <div style={{ marginTop: 8 }}>
                    Будете выполнять следующую операцию самостоятельно?
                  </div>
                </div>

                <button
                  onClick={() => finishBatch(closingBatch, "all", "self")}
                  disabled={closingLoading}
                  style={bigGreenButtonStyle}
                >
                  {closingLoading
                    ? "Сохраняю..."
                    : "Да, я буду делать эту операцию"}
                </button>

                <button
                  onClick={() => finishBatch(closingBatch, "all", "waiting")}
                  disabled={closingLoading}
                  style={bigYellowButtonStyle}
                >
                  {closingLoading ? "Сохраняю..." : "Нет, я не буду делать эту операцию"}
                </button>

                <button
                  onClick={() => {
                    setConfirmNextOperation(false);
                    setNextOperationPreview(null);
                    setPartialMode(true);
                  }}
                  disabled={closingLoading}
                  style={cancelButtonStyle}
                >
                  Вернуться: готово не всё
                </button>
              </>
            )}

            {lastOperationReady && (
              <>
                <div style={infoBoxStyle}>
                  Это последняя операция по техкарте. После сохранения пачка
                  будет полностью готова.
                </div>

                <button
                  onClick={() => finishBatch(closingBatch, "all", "waiting")}
                  disabled={closingLoading}
                  style={bigGreenButtonStyle}
                >
                  {closingLoading ? "Сохраняю..." : "Да, пачка готова"}
                </button>

                <button
                  onClick={() => {
                    setLastOperationReady(false);
                    setPartialMode(true);
                  }}
                  disabled={closingLoading}
                  style={bigYellowButtonStyle}
                >
                  Нет, готово не всё
                </button>
              </>
            )}

            {partialMode && !partialDecisionMode && (
              <>
                <input
                  value={partialQty}
                  onChange={(e) => setPartialQty(e.target.value)}
                  type="number"
                  inputMode="numeric"
                  placeholder="Сколько штук готово?"
                  style={inputStyle}
                />

                <button
                  onClick={() => preparePartialDecision(closingBatch)}
                  disabled={closingLoading}
                  style={bigYellowButtonStyle}
                >
                  Далее
                </button>
              </>
            )}

            {partialDecisionMode && (
              <>
                <div style={infoBoxStyle}>
                  Годно: <b>{partialGoodQty} шт.</b>
                  <br />
                  Осталось:{" "}
                  <b>
                    {Math.max(
                      0,
                      Number(closingBatch.quantity || 0) -
                        Number(closingBatch.completed_quantity || 0) -
                        partialGoodQty
                    )}{" "}
                    шт.
                  </b>
                  <div style={{ marginTop: 8 }}>
                    Что с оставшимися изделиями?
                  </div>
                </div>

                {!defectMode && (
                  <>
                    <button
                      onClick={() =>
                        finishBatch(
                          closingBatch,
                          "partial",
                          "waiting",
                          partialGoodQty,
                          0
                        )
                      }
                      disabled={closingLoading}
                      style={bigYellowButtonStyle}
                    >
                      {closingLoading ? "Сохраняю..." : "Продолжу позже"}
                    </button>

                    <button
                      onClick={() => {
                        const remaining = Math.max(
                          0,
                          Number(closingBatch.quantity || 0) -
                            Number(closingBatch.completed_quantity || 0) -
                            partialGoodQty
                        );
                        setDefectMode("all");
                        setDefectQty(String(remaining));
                        setClosingError("");
                      }}
                      disabled={closingLoading}
                      style={defectButtonStyle}
                    >
                      Весь остаток — брак
                    </button>

                    <button
                      onClick={() => {
                        setDefectMode("part");
                        setDefectQty("");
                        setClosingError("");
                      }}
                      disabled={closingLoading}
                      style={defectButtonStyle}
                    >
                      Часть остатка — брак
                    </button>
                  </>
                )}

                {defectMode && (
                  <>
                    {defectMode === "part" && (
                      <input
                        value={defectQty}
                        onChange={(e) => setDefectQty(e.target.value)}
                        type="number"
                        inputMode="numeric"
                        placeholder="Сколько штук брак?"
                        style={inputStyle}
                      />
                    )}

                    <div style={infoBoxStyle}>
                      <div style={{ marginBottom: 10, fontWeight: 900 }}>
                        Причина брака
                      </div>

                      <div style={{ display: "grid", gap: 8 }}>
                        {[
                          "Дефект ткани",
                          "Ошибка закроя",
                          "Ошибка при пошиве",
                        ].map((reason) => (
                          <button
                            key={reason}
                            type="button"
                            onClick={() => {
                              setDefectReason(reason);
                              setClosingError("");
                            }}
                            style={
                              defectReason === reason
                                ? defectReasonSelectedStyle
                                : defectReasonButtonStyle
                            }
                          >
                            {reason}
                          </button>
                        ))}
                      </div>
                    </div>

                    <button
                      onClick={() => {
                        const remaining = Math.max(
                          0,
                          Number(closingBatch.quantity || 0) -
                            Number(closingBatch.completed_quantity || 0) -
                            partialGoodQty
                        );
                        const defectQuantity =
                          defectMode === "all"
                            ? remaining
                            : Number(String(defectQty).replace(",", "."));

                        if (!defectQuantity || defectQuantity <= 0) {
                          setClosingError("Укажи количество брака больше 0");
                          return;
                        }

                        if (!Number.isInteger(defectQuantity)) {
                          setClosingError("Количество брака должно быть целым числом");
                          return;
                        }

                        if (defectQuantity > remaining) {
                          setClosingError(
                            `Нельзя списать ${defectQuantity} шт. Остаток только ${remaining} шт.`
                          );
                          return;
                        }

                        if (!defectReason) {
                          setClosingError("Выбери причину брака");
                          return;
                        }

                        finishBatch(
                          closingBatch,
                          "partial",
                          "waiting",
                          partialGoodQty,
                          defectQuantity
                        );
                      }}
                      disabled={closingLoading}
                      style={defectButtonStyle}
                    >
                      {closingLoading ? "Сохраняю..." : "Сохранить годное и брак"}
                    </button>

                    <button
                      onClick={() => {
                        setDefectMode(null);
                        setDefectQty("");
                        setDefectReason("");
                                            setClosingError("");
                      }}
                      disabled={closingLoading}
                      style={cancelButtonStyle}
                    >
                      Назад
                    </button>
                  </>
                )}
              </>
            )}

            <button
              onClick={closeModal}
              disabled={closingLoading}
              style={cancelButtonStyle}
            >
              Отмена
            </button>
          </div>
        </div>
      )}

      {operationSummary && (
        <div style={modalOverlayStyle}>
          <div style={modalBoxStyle}>
            <div style={{fontSize:24,fontWeight:900,color:"#111827"}}>Операция завершена</div>
            <div style={{color:"#64748b"}}>{operationSummary.operationName} · {operationSummary.batchNumber}</div>
            <div style={infoBoxStyle}>
              <div>Готово: <b>{operationSummary.quantity} шт.</b></div>
              {operationSummary.defects > 0 && <div>Брак: <b>{operationSummary.defects} шт.</b></div>}
              <div>Фактически: <b>{formatOperationTime(operationSummary.seconds)}</b></div>
              <div>План: <b>{operationSummary.plannedSeconds === null ? "Не задан" : formatOperationTime(operationSummary.plannedSeconds)}</b></div>
              {operationSummary.plannedSeconds !== null && <div>Отклонение: <b style={{color:operationSummary.seconds > operationSummary.plannedSeconds ? "#b91c1c" : "#15803d"}}>{operationSummary.seconds > operationSummary.plannedSeconds ? "+" : operationSummary.seconds < operationSummary.plannedSeconds ? "−" : ""}{formatOperationTime(Math.abs(operationSummary.seconds - operationSummary.plannedSeconds))}</b> ({Math.round(100 * Math.abs(operationSummary.seconds - operationSummary.plannedSeconds) / operationSummary.plannedSeconds)}%)</div>}
              <div>На изделие: <b>{formatOperationTime(operationSummary.seconds / operationSummary.quantity)}</b></div>
              <div>Начислено: <b>{operationSummary.earned.toLocaleString("ru-RU",{maximumFractionDigits:2})} ₽</b></div>
            </div>
            <button style={bigGreenButtonStyle} onClick={()=>setOperationSummary(null)}>Продолжить</button>
          </div>
        </div>
      )}
      {!operationSummary && pendingNextAfterSummary && (
        <div style={modalOverlayStyle}>
          <div style={modalBoxStyle}>
            <div style={{fontSize:24,fontWeight:900,color:"#111827"}}>Следующая операция</div>
            <div style={{color:"#64748b"}}>Пачка {pendingNextAfterSummary.batchNumber}</div>
            <div style={infoBoxStyle}>
              Текущая операция уже сохранена. Следующая: <b>{pendingNextAfterSummary.nextOperation.operation_name}</b>.
              <div style={{marginTop:8}}>Будете выполнять её самостоятельно?</div>
            </div>
            <button style={bigGreenButtonStyle} onClick={() => void startNextAfterSummary()}>Да, буду делать</button>
            <button style={bigYellowButtonStyle} onClick={() => setPendingNextAfterSummary(null)}>Нет, оставить в ожидании</button>
          </div>
        </div>
      )}
      {!operationSummary && postOperationAction && (
        <div style={modalOverlayStyle}>
          <div style={modalBoxStyle}>
            <div style={{ fontSize: 24, fontWeight: 900, color: "#111827" }}>
              ✓ Операция завершена
            </div>

            <div style={{ color: "#64748b", fontWeight: 700 }}>
              Пачка {postOperationAction.batchNumber}
            </div>

            <div style={infoBoxStyle}>
              Годно: <b>{postOperationAction.goodQuantity} шт.</b>
              <br />
              Брак: <b>{postOperationAction.defectQuantity} шт.</b>
              {postOperationAction.nextOperation && (
                <>
                  <div style={{ marginTop: 12, color: "#64748b" }}>
                    Следующая операция по этой пачке:
                  </div>
                  <div
                    style={{
                      marginTop: 4,
                      fontSize: 21,
                      fontWeight: 900,
                      color: "#111827",
                    }}
                  >
                    {postOperationAction.nextOperation.operation_name}
                  </div>
                </>
              )}
            </div>

            <div style={{ fontSize: 18, fontWeight: 900, color: "#111827" }}>
              Что делаем дальше?
            </div>

            {closingError && <div style={errorBoxStyle}>{closingError}</div>}

            {postOperationAction.nextOperation && (
              <button
                onClick={takeNextOperationFromPostAction}
                disabled={closingLoading}
                style={bigGreenButtonStyle}
              >
                {closingLoading
                  ? "Начинаю..."
                  : `▶ Начать: ${postOperationAction.nextOperation.operation_name}`}
              </button>
            )}

            <button
              onClick={() => {
                setPostOperationAction(null);
                handleOpenScanner();
              }}
              disabled={closingLoading}
              style={scanButtonStyle}
            >
              <span style={actionIconStyle}>📷</span>
              <span>Сканировать другую пачку</span>
            </button>

            <button
              onClick={async () => {
                setPostOperationAction(null);
                await togglePause();
              }}
              disabled={closingLoading}
              style={pauseButtonStyle}
            >
              <span style={actionIconStyle}>⏸️</span>
              <span>Перерыв</span>
            </button>

            <button
              onClick={() => setPostOperationAction(null)}
              disabled={closingLoading}
              style={cancelButtonStyle}
            >
              Вернуться к смене
            </button>
          </div>
        </div>
      )}

      {!operationSummary && finishedFinalBatch && (
        <div style={modalOverlayStyle}>
          <div style={modalBoxStyle}>
            <div style={{ fontSize: 24, fontWeight: 900, color: "#111827" }}>
              Пачка готова
            </div>

            <div style={{ color: "#64748b", fontWeight: 700 }}>
              Пачка {finishedFinalBatch.batchNumber} полностью завершена.
            </div>

            <div style={infoBoxStyle}>
              Будете брать другую пачку в работу?
            </div>

            <button
              onClick={() => {
                setFinishedFinalBatch(null);
                handleOpenScanner();
              }}
              style={bigGreenButtonStyle}
            >
              Да, сканировать QR
            </button>

            <button
              onClick={() => setFinishedFinalBatch(null)}
              style={bigYellowButtonStyle}
            >
              Нет, пока не буду
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function formatOperationTime(seconds:number) {
  const value=Math.max(0,Math.round(seconds));
  const h=Math.floor(value/3600),m=Math.floor((value%3600)/60),sec=value%60;
  return h>0 ? `${h} ч ${m} мин ${sec} сек` : `${m} мин ${sec} сек`;
}
function getShiftDuration(openedAt: string | null) {
  if (!openedAt) return "0 мин";

  const opened = new Date(openedAt).getTime();
  const now = Date.now();
  const minutes = Math.max(Math.floor((now - opened) / 1000 / 60), 0);

  const h = Math.floor(minutes / 60);
  const m = minutes % 60;

  if (h <= 0) return `${m} мин`;
  return `${h} ч ${m} мин`;
}

function StatCard({
  label,
  value,
  icon,
}: {
  label: string;
  value: string;
  icon?: string;
}) {
  return (
    <div style={statCardStyle}>
      {icon && (
        <div style={{ fontSize: 18, color: "#64748b", fontWeight: 900 }}>
          {icon}
        </div>
      )}

      <div
        style={{
          marginTop: icon ? 4 : 0,
          fontSize: 20,
          fontWeight: 900,
          color: "#111827",
          whiteSpace: "nowrap",
        }}
      >
        {value}
      </div>

      <div style={{ marginTop: 2, fontSize: 11, color: "#64748b", lineHeight: 1.25 }}>
        {label}
      </div>
    </div>
  );
}

function MiniBox({ label, value }: { label: string; value: string }) {
  return (
    <div style={miniBoxStyle}>
      <div style={{ fontSize: 12, color: "#64748b" }}>{label}</div>
      <div style={{ marginTop: 4, fontSize: 18, fontWeight: 900 }}>{value}</div>
    </div>
  );
}

const pageStyle: CSSProperties = {
  minHeight: "100vh",
  background: "linear-gradient(180deg, #eff6ff 0%, #f8fafc 100%)",
  padding: 12,
  display: "grid",
  gap: 10,
  alignContent: "start",
};

const closedShiftPageStyle: CSSProperties = {
  minHeight: "100vh",
  background: "linear-gradient(180deg, #eff6ff 0%, #f8fafc 100%)",
  padding: 18,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const closedShiftBoxStyle: CSSProperties = {
  width: "100%",
  maxWidth: 520,
  display: "grid",
  gap: 18,
  textAlign: "center",
};

const shiftResultStyle: CSSProperties = {
  padding: 18,
  borderRadius: 22,
  background: "#dcfce7",
  border: "1px solid #86efac",
  color: "#14532d",
  fontSize: 17,
  fontWeight: 800,
  lineHeight: 1.7,
};

const openShiftButtonStyle: CSSProperties = {
  width: "100%",
  minHeight: 120,
  border: "none",
  borderRadius: 28,
  background: "#16a34a",
  color: "#ffffff",
  fontSize: 30,
  fontWeight: 900,
  cursor: "pointer",
  boxShadow: "0 16px 32px rgba(22, 163, 74, 0.28)",
};

const headerCardStyle: CSSProperties = {
  background: "#ffffff",
  borderRadius: 24,
  padding: 18,
  border: "1px solid #dbeafe",
  boxShadow: "0 10px 24px rgba(15, 23, 42, 0.06)",
};

const employeeStripStyle: CSSProperties = {
  background: "#ffffff",
  borderRadius: 18,
  padding: "10px 12px",
  border: "1px solid #dbeafe",
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
};

const currentOperationCardStyle: CSSProperties = {
  background: "#eff6ff",
  borderRadius: 22,
  padding: 14,
  border: "1px solid #bfdbfe",
  display: "grid",
  gap: 10,
};

const currentOperationTopRowStyle: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 12,
  alignItems: "flex-start",
};

const currentOperationProgressRowStyle: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 10,
  color: "#64748b",
  fontSize: 13,
  fontWeight: 800,
};

const currentOperationFinishButtonStyle: CSSProperties = {
  width: "100%",
  minHeight: 52,
  border: "none",
  borderRadius: 16,
  background: "#16a34a",
  color: "#ffffff",
  fontSize: 18,
  fontWeight: 900,
  cursor: "pointer",
  boxShadow: "0 8px 18px rgba(22, 163, 74, 0.18)",
};

const activeStatusStyle: CSSProperties = {
  flexShrink: 0,
  borderRadius: 999,
  padding: "7px 10px",
  background: "#dbeafe",
  color: "#1d4ed8",
  fontSize: 12,
  fontWeight: 900,
};

const idleStatusStyle: CSSProperties = {
  ...activeStatusStyle,
  background: "#f1f5f9",
  color: "#64748b",
};

const compactStatsGridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
  gap: 8,
};

const quickActionsStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: 8,
};

const actionIconStyle: CSSProperties = {
  fontSize: 20,
  lineHeight: 1,
};

const sectionHeaderButtonStyle: CSSProperties = {
  width: "100%",
  border: "none",
  background: "transparent",
  padding: 0,
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 10,
  cursor: "pointer",
  textAlign: "left",
};

const sectionHeaderRightStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  color: "#64748b",
};

const countBadgeStyle: CSSProperties = {
  minWidth: 28,
  height: 28,
  padding: "0 8px",
  borderRadius: 999,
  background: "#e2e8f0",
  color: "#334155",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  fontWeight: 900,
  fontSize: 13,
};

const shiftSummaryCardStyle: CSSProperties = {
  background: "#ffffff",
  borderRadius: 24,
  padding: 16,
  border: "1px solid #dbeafe",
  boxShadow: "0 10px 24px rgba(15, 23, 42, 0.06)",
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: 12,
  alignItems: "stretch",
};

const shiftSummaryLeftStyle: CSSProperties = {
  minHeight: 104,
  borderRadius: 20,
  background: "#f8fafc",
  border: "1px solid #e5e7eb",
  padding: 14,
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
};

const shiftSummaryRightStyle: CSSProperties = {
  minHeight: 104,
  borderRadius: 20,
  background: "#eff6ff",
  border: "1px solid #bfdbfe",
  padding: 14,
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
  textAlign: "right",
};

const scanButtonStyle: CSSProperties = {
  width: "100%",
  minHeight: 66,
  border: "none",
  borderRadius: 18,
  background: "#2563eb",
  color: "#ffffff",
  fontSize: 16,
  fontWeight: 900,
  cursor: "pointer",
  boxShadow: "0 10px 22px rgba(37, 99, 235, 0.18)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  padding: "8px 10px",
};

const pauseButtonStyle: CSSProperties = {
  width: "100%",
  minHeight: 66,
  border: "none",
  borderRadius: 18,
  background: "#f59e0b",
  color: "#ffffff",
  fontSize: 16,
  fontWeight: 900,
  cursor: "pointer",
  boxShadow: "0 10px 22px rgba(245, 158, 11, 0.18)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  padding: "8px 10px",
};

const pausedPageStyle: CSSProperties = {
  minHeight: "100vh",
  background: "linear-gradient(180deg, #fffbeb 0%, #f8fafc 100%)",
  padding: 18,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const pausedBoxStyle: CSSProperties = {
  width: "100%",
  maxWidth: 520,
  display: "grid",
  gap: 16,
  textAlign: "center",
};

const pauseInfoStyle: CSSProperties = {
  padding: 16,
  borderRadius: 20,
  background: "#fef3c7",
  border: "1px solid #fcd34d",
  color: "#92400e",
  fontSize: 17,
  fontWeight: 800,
  lineHeight: 1.5,
};

const resumeButtonStyle: CSSProperties = {
  width: "100%",
  minHeight: 96,
  border: "none",
  borderRadius: 26,
  background: "#16a34a",
  color: "#ffffff",
  fontSize: 26,
  fontWeight: 900,
  cursor: "pointer",
  boxShadow: "0 16px 32px rgba(22, 163, 74, 0.28)",
};

const closeShiftButtonStyle: CSSProperties = {
  width: "100%",
  minHeight: 64,
  border: "none",
  borderRadius: 24,
  background: "#dc2626",
  color: "#ffffff",
  fontSize: 22,
  fontWeight: 900,
  cursor: "pointer",
  boxShadow: "0 14px 28px rgba(220, 38, 38, 0.22)",
};

const sectionCardStyle: CSSProperties = {
  background: "#ffffff",
  borderRadius: 20,
  padding: 12,
  border: "1px solid #dbeafe",
  boxShadow: "0 8px 18px rgba(15, 23, 42, 0.05)",
};

const refreshButtonStyle: CSSProperties = {
  border: "1px solid #bfdbfe",
  background: "#eff6ff",
  color: "#1d4ed8",
  borderRadius: 12,
  padding: "8px 10px",
  fontWeight: 800,
  cursor: "pointer",
};

const batchCardStyle: CSSProperties = {
  border: "1px solid #dbeafe",
  borderRadius: 18,
  padding: 12,
  background: "#f8fbff",
  display: "grid",
  gap: 8,
};

const finishButtonStyle: CSSProperties = {
  width: "100%",
  minHeight: 58,
  border: "none",
  borderRadius: 16,
  background: "#16a34a",
  color: "#ffffff",
  fontSize: 18,
  fontWeight: 900,
  cursor: "pointer",
};

const compactFinishButtonStyle: CSSProperties = {
  width: "100%",
  minHeight: 44,
  border: "none",
  borderRadius: 14,
  background: "#16a34a",
  color: "#ffffff",
  fontSize: 15,
  fontWeight: 900,
  cursor: "pointer",
};

const emptyBoxStyle: CSSProperties = {
  marginTop: 12,
  padding: 16,
  borderRadius: 18,
  background: "#f8fafc",
  border: "1px solid #e5e7eb",
  color: "#64748b",
  fontWeight: 700,
  lineHeight: 1.5,
};

const statCardStyle: CSSProperties = {
  minWidth: 0,
  background: "#ffffff",
  borderRadius: 18,
  padding: "10px 8px",
  border: "1px solid #dbeafe",
  boxShadow: "0 6px 14px rgba(15, 23, 42, 0.04)",
  textAlign: "center",
};

const miniBoxStyle: CSSProperties = {
  background: "#ffffff",
  borderRadius: 12,
  padding: 8,
  textAlign: "center",
  border: "1px solid #e5e7eb",
};

const modalOverlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(15, 23, 42, 0.45)",
  zIndex: 10000,
  display: "flex",
  alignItems: "flex-end",
  justifyContent: "center",
};

const modalBoxStyle: CSSProperties = {
  width: "100%",
  maxWidth: 520,
  background: "#ffffff",
  borderTopLeftRadius: 28,
  borderTopRightRadius: 28,
  padding: 18,
  display: "grid",
  gap: 12,
  boxShadow: "0 -18px 40px rgba(15, 23, 42, 0.22)",
};

const errorBoxStyle: CSSProperties = {
  padding: 12,
  borderRadius: 14,
  background: "#fef2f2",
  border: "1px solid #fecaca",
  color: "#991b1b",
  fontWeight: 800,
};

const infoBoxStyle: CSSProperties = {
  padding: 14,
  borderRadius: 16,
  background: "#f8fafc",
  border: "1px solid #e5e7eb",
  color: "#334155",
  fontWeight: 800,
  lineHeight: 1.5,
};

const inputStyle: CSSProperties = {
  height: 58,
  borderRadius: 16,
  border: "1px solid #cbd5e1",
  padding: "0 14px",
  fontSize: 18,
  fontWeight: 800,
  outline: "none",
};

const bigGreenButtonStyle: CSSProperties = {
  minHeight: 72,
  border: "none",
  borderRadius: 20,
  background: "#16a34a",
  color: "#ffffff",
  fontSize: 22,
  fontWeight: 900,
  cursor: "pointer",
};

const bigYellowButtonStyle: CSSProperties = {
  minHeight: 72,
  border: "none",
  borderRadius: 20,
  background: "#f59e0b",
  color: "#ffffff",
  fontSize: 22,
  fontWeight: 900,
  cursor: "pointer",
};

const cancelButtonStyle: CSSProperties = {
  minHeight: 52,
  border: "none",
  borderRadius: 16,
  background: "#f1f5f9",
  color: "#0f172a",
  fontSize: 17,
  fontWeight: 900,
  cursor: "pointer",
};
const defectReasonButtonStyle: CSSProperties = {
  minHeight: 54,
  border: "1px solid #cbd5e1",
  borderRadius: 16,
  background: "#ffffff",
  color: "#0f172a",
  fontSize: 17,
  fontWeight: 900,
  cursor: "pointer",
  padding: "10px 12px",
};

const defectReasonSelectedStyle: CSSProperties = {
  ...defectReasonButtonStyle,
  border: "2px solid #dc2626",
  background: "#fef2f2",
  color: "#991b1b",
};

const defectButtonStyle: CSSProperties = {
  minHeight: 64,
  border: "none",
  borderRadius: 20,
  background: "#dc2626",
  color: "#ffffff",
  fontSize: 20,
  fontWeight: 900,
  cursor: "pointer",
};
