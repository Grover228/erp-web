import { isPackageLabelCandidate, type PackageLabelData } from "./pages/production/packageLabelPrint.mjs";
import { preparePackageLabelData, reservePackageLabelPopup } from "./pages/production/packageLabelPrintData";
import { printUnifiedChzLabels, showPackageLabelGroup } from "./pages/production/chzLabelPrint";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import QRCode from "qrcode";
import { supabase } from "./supabase";
import ProductionOrderModal from "./pages/production/ProductionOrderModal";
import ProductionCreateOrderModal from "./pages/production/ProductionCreateOrderModal";
import { hasAlternativeRoll } from "./pages/production/FabricSourcePicker";
import type { FabricSource } from "./pages/production/createProductionOrder";
import ProductionJobsList from "./pages/production/ProductionJobsList";
import ProductionActiveBatches from "./pages/production/ProductionActiveBatches";
import ProductionFinishOperationModal from "./pages/production/ProductionFinishOperationModal";
import ProductionPlanningPage from "./pages/ProductionPlanningPage";
import GarmentConstructor from "./pages/constructor/GarmentConstructor";
import type {
  ActiveBatchItem,
  GeneratedQr,
  Job,
  ProductItem,
  ProductionBatch,
  ProductionOperationLog,
  ProductionOrder,
  ProductionOrderOperation,
  ProductionTab,
  ShiftStats,
  StockAvailableRow,
  TechCardItem,
} from "./pages/production/productionTypes";
export type {
  Job,
  ProductItem,
  ProductionBatch,
  ProductionOperationLog,
  ProductionOrder,
  ProductionOrderOperation,
  ProductionTab,
  TechCardItem,
} from "./pages/production/productionTypes";
import {
  convertProductionUnitsToStockUnits,
  formatDate,
  formatMoney,
  formatQuantity,
  formatTime,
  formatTimer,
  getElapsedSeconds,
  getProgress,
  getStatusLabel,
  getStockKey,
} from "./pages/production/productionUtils";
import { createProductionOrder } from "./pages/production/createProductionOrder";
import {
  Field,
  InfoBox,
  QrCard,
  closeButtonStyle,
  emptyStyle,
  inputStyle,
  modalBoxStyle,
  modalHeaderStyle,
  modalTitleStyle,
  primaryBlueButtonStyle,
  primaryGreenButtonStyle,
  secondaryBlueButtonStyle,
  stackedModalOverlayStyle,
  tabButtonStyle,
} from "./pages/production/ProductionUi";

const productionKpiCardStyle: CSSProperties = {
  border: "1px solid #dbeafe",
  borderRadius: 16,
  background: "#ffffff",
  padding: "16px 18px",
  boxShadow: "0 6px 18px rgba(15, 23, 42, 0.04)",
};

const productionKpiLabelStyle: CSSProperties = {
  fontSize: 13,
  color: "#64748b",
  fontWeight: 700,
};

const productionKpiValueStyle: CSSProperties = {
  marginTop: 6,
  fontSize: 28,
  lineHeight: 1,
  color: "#0f172a",
  fontWeight: 900,
};

const productionKpiHintStyle: CSSProperties = {
  marginTop: 6,
  fontSize: 12,
  color: "#64748b",
};

async function loadWarehouseAvailableMap() {
  const availableMap = new Map<string, number>();

  const { data: stockRows, error: stockError } = await supabase
    .from("stock_available")
    .select(
      "item_type, product_id, material_id, consumable_id, quantity_available",
    );

  if (stockError) {
    throw stockError;
  }

  ((stockRows as StockAvailableRow[]) || []).forEach((row) => {
    availableMap.set(getStockKey(row), Number(row.quantity_available || 0));
  });

  return availableMap;
}

export default function Production({
  initialTab = "jobs",
  canViewConstructor = false,
}: {
  initialTab?: ProductionTab;
  canViewConstructor?: boolean;
}) {
  const [tab, setTab] = useState<ProductionTab>(initialTab);

  const [orders, setOrders] = useState<ProductionOrder[]>([]);
  const [operations, setOperations] = useState<ProductionOrderOperation[]>([]);
  const [operationLogs, setOperationLogs] = useState<ProductionOperationLog[]>([]);
  const [batches, setBatches] = useState<ProductionBatch[]>([]);
  const [qrPrintLogs, setQrPrintLogs] = useState<
    Array<{
      id: string;
      batch_id: string;
      production_order_id: string;
      printed_at: string;
      printed_by: string | null;
      printer_name: string;
      batch_number: string | null;
      quantity: number | null;
    }>
  >([]);
  const [defects, setDefects] = useState<Array<{ production_order_id: string; production_order_operation_id: string | null; quantity: number }>>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);

  const [shiftStats, setShiftStats] = useState<ShiftStats>({
    operationsCount: 0,
    totalQuantity: 0,
    totalEarned: 0,
    totalDurationSeconds: 0,
  });

  const [products, setProducts] = useState<ProductItem[]>([]);
  const [techCards, setTechCards] = useState<TechCardItem[]>([]);

  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const finishingBatchRef = useRef(false);
  const [deletingOrderId, setDeletingOrderId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [chzPrintConfirmation, setChzPrintConfirmation] = useState<{
    batchId: string;
    batchNumber: string;
    quantity: number;
    source: "preview" | "historical";
  } | null>(null);
  const [chzPrintConfirmLoading, setChzPrintConfirmLoading] = useState(false);
  const [chzPrintConfirmError, setChzPrintConfirmError] = useState("");

  const [openJobs, setOpenJobs] = useState<Record<string, boolean>>({});
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [comment, setComment] = useState("");
  const [fabricSource, setFabricSource] = useState<FabricSource>("sleeve");
  const [chzOrderEnabled, setChzOrderEnabled] = useState(true);
  const [chzMappingLoading, setChzMappingLoading] = useState(false);
  const [chzMapping, setChzMapping] = useState<{
    gtin: string;
    good_name?: string | null;
    good_status?: string | null;
  } | null>(null);

  const [finishOperation, setFinishOperation] =
    useState<ProductionOrderOperation | null>(null);
  const [finishQuantity, setFinishQuantity] = useState("");
  const [finishComment, setFinishComment] = useState("");
  const [finishError, setFinishError] = useState("");

  const [finishBatchItem, setFinishBatchItem] =
    useState<ActiveBatchItem | null>(null);
  const [finishBatchQuantity, setFinishBatchQuantity] = useState("");
  const [finishBatchComment, setFinishBatchComment] = useState("");
  const [finishBatchError, setFinishBatchError] = useState("");

  const [defectBatch, setDefectBatch] = useState<ProductionBatch | null>(null);
  const [defectQuantity, setDefectQuantity] = useState("");
  const [defectReason, setDefectReason] = useState("");
  const [defectComment, setDefectComment] = useState("");
  const [defectError, setDefectError] = useState("");

  const [generatedQr, setGeneratedQr] = useState<GeneratedQr | null>(null);
  const finishingCuttingRef=useRef(false);
  const [generatedProductLabel,setGeneratedProductLabel]=useState<{data:PackageLabelData;opened:boolean}|null>(null);
  const [generatedBatchChz, setGeneratedBatchChz] = useState<{
    gtin: string | null;
    allocated: number;
    required: number;
    warning?: string;
  } | null>(null);
  const [qrHistoryOrder, setQrHistoryOrder] =
    useState<ProductionOrder | null>(null);
  const [qrHistoryItems, setQrHistoryItems] = useState<GeneratedQr[]>([]);
  const [qrHistoryLoading, setQrHistoryLoading] = useState(false);

  const [nowTick, setNowTick] = useState(Date.now());

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowTick(Date.now());
    }, 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, []);

  async function loadAll() {
    await Promise.all([
      loadCurrentUser(),
      loadProductionOrders(),
      loadProductsAndTechCards(),
      loadTodayShiftStats(),
    ]);
  }

  async function loadCurrentUser() {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    setCurrentUserId(user?.id || null);
  }

  async function loadTodayShiftStats() {
    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;

      if (!user) {
        setShiftStats({
          operationsCount: 0,
          totalQuantity: 0,
          totalEarned: 0,
          totalDurationSeconds: 0,
        });
        return;
      }

      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);

      const { data, error } = await supabase
        .from("production_operation_logs")
        .select("quantity, earned_amount, duration_seconds")
        .eq("user_id", user.id)
        .gte("finished_at", startOfDay.toISOString());

      if (error) throw error;

      const logs = data || [];

      setShiftStats({
        operationsCount: logs.length,
        totalQuantity: logs.reduce(
          (sum, item) => sum + Number(item.quantity || 0),
          0
        ),
        totalEarned: logs.reduce(
          (sum, item) => sum + Number(item.earned_amount || 0),
          0
        ),
        totalDurationSeconds: logs.reduce(
          (sum, item) => sum + Number(item.duration_seconds || 0),
          0
        ),
      });
    } catch (error) {
      console.error("Ошибка загрузки статистики смены", error);
    }
  }

  async function loadProductsAndTechCards() {
    const [productsResult, techCardsResult] = await Promise.all([
      supabase
        .from("products")
        .select("id, name, article")
        .eq("is_active", true)
        .order("name", { ascending: true }),

      supabase
        .from("tech_cards")
        .select("id, product_id, name, version, is_active")
        .eq("is_active", true)
        .order("version", { ascending: false }),
    ]);

    if (productsResult.error) {
      setError(productsResult.error.message);
      return;
    }

    if (techCardsResult.error) {
      setError(techCardsResult.error.message);
      return;
    }

    const safeProducts = (productsResult.data as ProductItem[]) || [];
    const safeTechCards = (techCardsResult.data as TechCardItem[]) || [];

    setProducts(safeProducts);
    setTechCards(safeTechCards);

    if (!selectedProductId && safeProducts.length > 0) {
      setSelectedProductId(safeProducts[0].id);
    }
  }

  async function loadOperationLogsForOrders(orderIds: string[]) {
    if (orderIds.length === 0) {
      setOperationLogs([]);
      return;
    }

    const { data: logsData, error: logsError } = await supabase
      .from("production_operation_logs")
      .select("*")
      .in("production_order_id", orderIds)
      .order("finished_at", { ascending: false });

    if (logsError) {
      console.error("Ошибка загрузки логов операций", logsError);
      setOperationLogs([]);
      return;
    }

    const safeLogs = ((logsData as ProductionOperationLog[]) || []).map((log) => ({
      ...log,
      user_name: null,
    }));

    const userIds = Array.from(
      new Set(
        safeLogs
          .map((log) => log.user_id)
          .filter((value): value is string => Boolean(value)),
      ),
    );

    if (userIds.length === 0) {
      setOperationLogs(safeLogs);
      return;
    }

    try {
      const { data: usersData, error: usersError } = await supabase
        .from("user_profiles")
        .select("*")
        .in("id", userIds);

      if (usersError) throw usersError;

      const userNameById = new Map<string, string>();

      ((usersData as any[]) || []).forEach((user) => {
        const name =
          user.full_name ||
          user.name ||
          user.display_name ||
          user.email ||
          user.id;

        if (user.id) {
          userNameById.set(user.id, String(name));
        }
      });

      setOperationLogs(
        safeLogs.map((log) => ({
          ...log,
          user_name: log.user_id ? userNameById.get(log.user_id) || log.user_id : null,
        })),
      );
    } catch (error) {
      console.error("Не удалось подтянуть имена сотрудников", error);

      setOperationLogs(
        safeLogs.map((log) => ({
          ...log,
          user_name: log.user_id || null,
        })),
      );
    }
  }

  async function loadProductionOrders() {
    try {
      setLoading(true);
      setError("");

      const { data: ordersData, error: ordersError } = await supabase
        .from("production_orders")
        .select(
          `
          *,
          product:products (
            name,
            article, category, gtin, label_name, brand, size_name, composition, barcode
          )
        `
        )
        .order("created_at", { ascending: false });

      if (ordersError) throw ordersError;

      const safeOrders = (ordersData as ProductionOrder[]) || [];
      setOrders(safeOrders);

      const orderIds = safeOrders.map((item) => item.id);

      if (orderIds.length === 0) {
        setOperations([]);
        setOperationLogs([]);
        setBatches([]);
        setQrPrintLogs([]);
        setDefects([]);
        return;
      }

      await loadOperationLogsForOrders(orderIds);

      const [operationsResult, batchesResult, qrPrintLogsResult] = await Promise.all([
        supabase
          .from("production_order_operations")
          .select("*")
          .in("production_order_id", orderIds)
          .order("sort_order", { ascending: true }),

        supabase
          .from("production_batches")
          .select("*")
          .in("production_order_id", orderIds)
          .order("created_at", { ascending: false }),

        supabase
          .from("production_qr_print_logs")
          .select("*")
          .in("production_order_id", orderIds)
          .order("printed_at", { ascending: false }),
      ]);

      if (operationsResult.error) throw operationsResult.error;
      if (batchesResult.error) throw batchesResult.error;
      if (qrPrintLogsResult.error) throw qrPrintLogsResult.error;

      const safeOperations =
        (operationsResult.data as ProductionOrderOperation[]) || [];
      const safeBatches = (batchesResult.data as ProductionBatch[]) || [];
      const safeQrPrintLogs =
        (qrPrintLogsResult.data as typeof qrPrintLogs) || [];

      /*
        ВАЖНО: загрузка списка заказов не должна сама проводить производство.
        Готовая продукция ставится на склад только при закрытии конкретной QR-пачки
        на последней операции через finalizeProductionBatchStock().
      */
      setOperations(safeOperations);
      setBatches(safeBatches);
      setQrPrintLogs(safeQrPrintLogs);

      // Если все QR-пачки заказа уже закрыты, брак считается учтённым исходом,
      // но completed_quantity остаётся только количеством годной продукции.
      const { data: defectRows, error: defectRowsError } = await supabase
        .from("production_defects")
        .select("production_order_id, production_order_operation_id, quantity")
        .in("production_order_id", orderIds);

      if (defectRowsError) throw defectRowsError;

      setDefects(
        ((defectRows || []) as Array<{
          production_order_id: string;
          production_order_operation_id: string | null;
          quantity: number;
        }>),
      );

      for (const order of safeOrders) {
        if (["done", "cancelled", "archived"].includes(order.status)) continue;

        const orderBatches = safeBatches.filter(
          (batch) => batch.production_order_id === order.id
        );
        if (orderBatches.length === 0 || !orderBatches.every((batch) => batch.status === "done")) continue;

        const orderOperations = safeOperations
          .filter((operation) => operation.production_order_id === order.id)
          .sort((a, b) => a.sort_order - b.sort_order);
        if (orderOperations.length === 0) continue;

        let previousGood = Number(order.quantity || 0);
        let allAccounted = true;

        for (const operation of orderOperations) {
          const defects = (defectRows || [])
            .filter((row) => row.production_order_operation_id === operation.id)
            .reduce((sum, row) => sum + Number(row.quantity || 0), 0);
          const good = Number(operation.completed_quantity || 0);
          const target = operation.sort_order === 1 ? Number(order.quantity || 0) : previousGood;

          if (good + defects < target) {
            allAccounted = false;
          } else if (operation.status !== "done") {
            const { error: closeOperationError } = await supabase
              .from("production_order_operations")
              .update({ status: "done", completed_at: operation.completed_at || new Date().toISOString() })
              .eq("id", operation.id);
            if (closeOperationError) throw closeOperationError;
            operation.status = "done";
          }

          previousGood = good;
        }

        if (allAccounted) {
          const goodQuantity = orderBatches.reduce(
            (sum, batch) => sum + Number(batch.completed_quantity || 0),
            0,
          );
          await assertProductionOrderStockReceived(order.id, goodQuantity);

          const { error: closeOrderError } = await supabase
            .from("production_orders")
            .update({ status: "done" })
            .eq("id", order.id);
          if (closeOrderError) throw closeOrderError;
          order.status = "done";
        }
      }

      setOpenJobs((prev) => {
        const next = { ...prev };

        safeOrders.forEach((order, index) => {
          if (next[order.id] === undefined) {
            next[order.id] = index === 0;
          }
        });

        return next;
      });
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Ошибка загрузки производственных заказов"
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!isCreateOpen || !selectedProductId) {
      setChzMapping(null);
      setChzMappingLoading(false);
      return;
    }

    let cancelled = false;

    async function loadChzMapping() {
      try {
        setChzMappingLoading(true);
        const { data, error: invokeError } = await supabase.functions.invoke(
          "chestny-znak-auth",
          {
            body: {
              action: "production_chz_info",
              productId: selectedProductId,
            },
          },
        );

        if (invokeError) throw invokeError;
        if (data?.error) throw new Error(String(data.error));
        if (cancelled) return;

        const mapping = data?.mapping;
        if (data?.mapped && mapping?.gtin) {
          setChzMapping({
            gtin: String(mapping.gtin),
            good_name: mapping.good_name ? String(mapping.good_name) : null,
            good_status: mapping.good_status ? String(mapping.good_status) : null,
          });
          setChzOrderEnabled(true);
        } else {
          setChzMapping(null);
          setChzOrderEnabled(false);
        }
      } catch {
        if (!cancelled) {
          setChzMapping(null);
          setChzOrderEnabled(false);
        }
      } finally {
        if (!cancelled) setChzMappingLoading(false);
      }
    }

    void loadChzMapping();

    return () => {
      cancelled = true;
    };
  }, [isCreateOpen, selectedProductId]);

  async function handleCreateProductionOrder(e: React.FormEvent) {
    e.preventDefault();

    const product = products.find((item) => item.id === selectedProductId);
    const techCard = techCards.find(
      (item) => item.product_id === selectedProductId,
    );

    if (!product) {
      setError("Выбери изделие");
      return;
    }

    if (!techCard) {
      setError("У выбранного изделия нет активной техкарты");
      return;
    }

    if (!quantity || Number(quantity) <= 0) {
      setError("Укажи количество больше 0");
      return;
    }

    try {
      setCreating(true);
      setError("");
      setMessage("");

      const { orderId, orderNumber } = await createProductionOrder({
        product,
        techCard,
        quantity: Number(quantity),
        comment,
        fabricSource: hasAlternativeRoll(product) ? fabricSource : "sleeve",
      });

      let chzSuffix = "";
      if (chzOrderEnabled && chzMapping?.gtin) {
        try {
          const { data, error: invokeError } = await supabase.functions.invoke(
            "chestny-znak-auth",
            {
              body: {
                action: "prepare_production_code_order",
                productionOrderId: orderId,
              },
            },
          );
          if (invokeError) throw invokeError;
          if (data?.error) throw new Error(String(data.error));

          chzSuffix = data?.covered
            ? " Свободных кодов ЧЗ достаточно, новый заказ не нужен."
            : ` Заказ ЧЗ подготовлен: ${Number(data?.item?.requested_quantity || 0)} недостающих кодов. Подпишите его в карточке заказа.`;
        } catch (chzError) {
          setError(
            `Производственный заказ ${orderNumber} создан, но заказ ЧЗ не подготовлен: ${
              chzError instanceof Error ? chzError.message : "неизвестная ошибка"
            }`,
          );
        }
      }

      setMessage(
        `Производственный заказ ${orderNumber} создан. Материалы зарезервированы.${chzSuffix}`,
      );
      setIsCreateOpen(false);
      setQuantity("");
      setComment("");
      setFabricSource("sleeve");

      await loadProductionOrders();
      setTab("jobs");
      setSelectedJobId(orderId);
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Не удалось создать производственный заказ",
      );
    } finally {
      setCreating(false);
    }
  }

  function getOperationLimit(
    order: ProductionOrder,
    orderOperations: ProductionOrderOperation[],
    operation: ProductionOrderOperation
  ) {
    const sortedOperations = [...orderOperations].sort(
      (a, b) => a.sort_order - b.sort_order
    );

    const currentCompleted = Number(operation.completed_quantity || 0);

    if (operation.sort_order === 1) {
      return Math.max(0, Number(order.quantity || 0) - currentCompleted);
    }

    const previousOperation = [...sortedOperations]
      .reverse()
      .find((item) => item.sort_order < operation.sort_order);

    if (!previousOperation) return 0;

    return Math.max(
      0,
      Number(previousOperation.completed_quantity || 0) - currentCompleted
    );
  }

  function getOperationTarget(
    order: ProductionOrder,
    orderOperations: ProductionOrderOperation[],
    operation: ProductionOrderOperation
  ) {
    if (operation.sort_order === 1) {
      return Number(order.quantity || 0);
    }

    const previousOperation = [...orderOperations]
      .sort((a, b) => b.sort_order - a.sort_order)
      .find((item) => item.sort_order < operation.sort_order);

    return Number(previousOperation?.completed_quantity || 0);
  }

  function canStartOperation(
    order: ProductionOrder,
    orderOperations: ProductionOrderOperation[],
    operation: ProductionOrderOperation
  ) {
    if (operation.status === "in_progress") {
      return false;
    }

    return getOperationLimit(order, orderOperations, operation) > 0;
  }

  async function handleStartOperation(
    order: ProductionOrder,
    operation: ProductionOrderOperation
  ) {
    try {
      setActionLoading(true);
      setError("");
      setMessage("");

      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;

      const now = new Date().toISOString();

      const { error: operationError } = await supabase
        .from("production_order_operations")
        .update({
          status: "in_progress",
          assigned_user_id: user?.id || null,
          assigned_at: now,
          started_at: now,
        })
        .eq("id", operation.id);

      if (operationError) throw operationError;

      if (order.status === "draft") {
        const { error: orderError } = await supabase
          .from("production_orders")
          .update({
            status: "in_progress",
          })
          .eq("id", order.id);

        if (orderError) throw orderError;
      }

      setMessage(`Операция "${operation.operation_name}" взята в работу.`);
      await loadProductionOrders();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Не удалось взять операцию в работу"
      );
    } finally {
      setActionLoading(false);
    }
  }

  async function handleDeleteOrder(order: ProductionOrder) {
    const title = order.order_number || order.id.slice(0, 8);
    const productName = order.product?.name || "Без названия";

    const confirmed = window.confirm(
      `Удалить производственное задание ${title}?\n\nИзделие: ${productName}\n\nБудут удалены операции, пачки, материалы, расходники и статистика по этому заданию. Это действие нельзя отменить.`
    );

    if (!confirmed) return;

    try {
      setDeletingOrderId(order.id);
      setError("");
      setMessage("");

      const deleteSteps = [
        supabase
          .from("stock_reservations")
          .delete()
          .eq("production_order_id", order.id),

        supabase
          .from("stock_movements")
          .delete()
          .eq("production_order_id", order.id),

        supabase
          .from("production_operation_logs")
          .delete()
          .eq("production_order_id", order.id),

        supabase
          .from("production_defects")
          .delete()
          .eq("production_order_id", order.id),

        supabase
          .from("production_batches")
          .delete()
          .eq("production_order_id", order.id),

        supabase
          .from("production_order_operations")
          .delete()
          .eq("production_order_id", order.id),

        supabase
          .from("production_order_materials")
          .delete()
          .eq("production_order_id", order.id),

        supabase
          .from("production_order_consumables")
          .delete()
          .eq("production_order_id", order.id),
      ];

      for (const step of deleteSteps) {
        const { error } = await step;
        if (error) throw error;
      }

      const { error: orderError } = await supabase
        .from("production_orders")
        .delete()
        .eq("id", order.id);

      if (orderError) throw orderError;

      setMessage(`Задание ${title} удалено.`);
      await loadAll();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Не удалось удалить задание"
      );
    } finally {
      setDeletingOrderId("");
    }
  }

  function openFinishOperation(operation: ProductionOrderOperation) {
    setFinishOperation(operation);
    setFinishQuantity("");
    setFinishComment("");
    setFinishError("");
    setError("");
    setMessage("");
    setGeneratedQr(null);
    setGeneratedBatchChz(null);
    setGeneratedProductLabel(null);
  }

  function openFinishBatch(item: ActiveBatchItem) {
    setFinishBatchItem(item);
    setFinishBatchQuantity("");
    setFinishBatchComment("");
    setFinishBatchError("");
    setError("");
    setMessage("");
  }

  function openDefectWriteOff(batch: ProductionBatch) {
    setDefectBatch(batch);
    setDefectQuantity("");
    setDefectReason("");
    setDefectComment("");
    setDefectError("");
    setError("");
    setMessage("");
  }

  async function handleDefectWriteOff(e: React.FormEvent) {
    e.preventDefault();

    if (!defectBatch) return;

    const order = orders.find(
      (item) => item.id === defectBatch.production_order_id
    );

    if (!order) {
      setDefectError("Не найден производственный заказ");
      return;
    }

    const operation = operations.find(
      (item) =>
        item.production_order_id === defectBatch.production_order_id &&
        item.sort_order === Number(defectBatch.current_operation_order || 0)
    );

    if (!operation) {
      setDefectError("Не найдена текущая операция пачки");
      return;
    }

    const quantityNumber = Number(defectQuantity);

    if (!defectQuantity || quantityNumber <= 0) {
      setDefectError("Укажи количество брака больше 0");
      return;
    }

    if (!Number.isInteger(quantityNumber)) {
      setDefectError("Количество брака должно быть целым числом");
      return;
    }

    if (!defectReason.trim()) {
      setDefectError("Укажи причину брака");
      return;
    }

    try {
      setActionLoading(true);
      setDefectError("");
      setError("");
      setMessage("");

      const { data: existingDefects, error: defectsLoadError } = await supabase
        .from("production_defects")
        .select("quantity")
        .eq("batch_id", defectBatch.id);

      if (defectsLoadError) throw defectsLoadError;

      const alreadyDefective = (existingDefects || []).reduce(
        (sum, item) => sum + Number(item.quantity || 0),
        0
      );

      const batchQuantity = Number(defectBatch.quantity || 0);
      const goodQuantity = Number(defectBatch.completed_quantity || 0);
      const availableToWriteOff = Math.max(
        0,
        batchQuantity - goodQuantity - alreadyDefective
      );

      if (quantityNumber > availableToWriteOff) {
        throw new Error(
          `Нельзя списать ${quantityNumber} шт. В пачке доступно к списанию только ${availableToWriteOff} шт.`
        );
      }

      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;

      const { data: createdDefect, error: defectInsertError } = await supabase
        .from("production_defects")
        .insert({
          batch_id: defectBatch.id,
          production_order_id: order.id,
          production_order_operation_id: operation.id,
          quantity: quantityNumber,
          reason: defectReason.trim(),
          comment: defectComment.trim() || null,
          created_by: user?.id || null,
        })
        .select("id")
        .single();

      if (defectInsertError) throw defectInsertError;

      const totalDefective = alreadyDefective + quantityNumber;
      const isBatchAccounted =
        goodQuantity + totalDefective >= batchQuantity;

      if (isBatchAccounted) {
        const orderOperations = operations
          .filter((item) => item.production_order_id === order.id)
          .sort((a, b) => a.sort_order - b.sort_order);

        const nextOperation = orderOperations.find(
          (item) =>
            item.sort_order > Number(defectBatch.current_operation_order || 0)
        );

        const now = new Date().toISOString();
        let nextBatchData: Record<string, unknown>;

        if (nextOperation) {
          nextBatchData = {
            status: "waiting",
            completed_quantity: 0,
            current_operation_order: nextOperation.sort_order,
            assigned_user_id: null,
            assigned_at: null,
            started_at: null,
            completed_at: null,
          };
        } else {
          nextBatchData = {
            status: "done",
            completed_quantity: goodQuantity,
            assigned_user_id: null,
            assigned_at: null,
            started_at: null,
            completed_at: now,
          };
        }

        const { data: updatedBatch, error: batchUpdateError } = await supabase
          .from("production_batches")
          .update(nextBatchData)
          .eq("id", defectBatch.id)
          .select("id")
          .maybeSingle();

        if (batchUpdateError || !updatedBatch) {
          await supabase
            .from("production_defects")
            .delete()
            .eq("id", createdDefect.id);

          if (batchUpdateError) throw batchUpdateError;
          throw new Error("Пачка не обновилась после списания брака");
        }

        if (!nextOperation && goodQuantity > 0) {
          try {
            await finalizeProductionBatchStock(
              order,
              defectBatch,
              goodQuantity
            );
          } catch (stockError) {
            setError(
              stockError instanceof Error
                ? `Брак записан, пачка закрыта, но склад не проведён: ${stockError.message}`
                : "Брак записан, пачка закрыта, но склад не проведён"
            );
          }
        }
      }

      setMessage(
        `Пачка ${defectBatch.batch_number}: списано в брак ${quantityNumber} шт.${isBatchAccounted ? " Остаток пачки закрыт." : ""}`
      );

      setDefectBatch(null);
      setDefectQuantity("");
      setDefectReason("");
      setDefectComment("");

      await loadAll();
    } catch (error) {
      setDefectError(
        error instanceof Error ? error.message : "Не удалось списать брак"
      );
    } finally {
      setActionLoading(false);
    }
  }

  async function waitForPrintJob(jobId: string, timeoutMs = 12000) {
    const startedAt = Date.now();

    while (Date.now() - startedAt < timeoutMs) {
      const { data, error: jobError } = await supabase
        .from("print_jobs")
        .select("status, error")
        .eq("id", jobId)
        .single();

      if (jobError) throw jobError;

      if (data.status === "printed" || data.status === "failed") {
        return data as { status: "printed" | "failed"; error: string | null };
      }

      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 600);
      });
    }

    return null;
  }

  async function printChzLabelsForBatch(batchNumber: string): Promise<string | null> {
    try {
      setActionLoading(true);
      setMessage("");
      setError("");

      const batch =
        batches.find((itemBatch) => itemBatch.batch_number === batchNumber) ||
        null;

      if (!batch) {
        throw new Error(`Пачка ${batchNumber} не найдена`);
      }

      const required = Number(batch.quantity || 0);
      if (!Number.isSafeInteger(required) || required <= 0) {
        throw new Error("Некорректное количество изделий в пачке.");
      }

      // A print job already claimed by the agent must not be submitted again.
      const { data: pendingJobs, error: pendingError } = await supabase
        .from("print_jobs")
        .select("id,status")
        .eq("job_type", "chz_labels")
        .contains("payload", { batchId: batch.id })
        .in("status", ["pending", "claimed"])
        .limit(1);
      if (pendingError) throw pendingError;
      if (pendingJobs?.length) {
        throw new Error("Этикетки ЧЗ этой пачки уже находятся в очереди печати.");
      }

      const { data: labelRows, error: labelsError } = await supabase.rpc(
        "get_chz_batch_label_payloads",
        { p_batch_id: batch.id },
      );
      if (labelsError) throw labelsError;

      let rows = Array.isArray(labelRows) ? labelRows : [];
      if (rows.length < required) {
        // Assign only missing codes from the shared GTIN pool, if available.
        // The DB function locks selected codes and preserves existing allocations.
        const { error: allocateError } = await supabase.rpc(
          "allocate_chz_codes_to_batch",
          { p_batch_id: batch.id, p_quantity: required },
        );
        if (allocateError) throw allocateError;
        const { data: refreshed, error: refreshedError } = await supabase.rpc(
          "get_chz_batch_label_payloads",
          { p_batch_id: batch.id },
        );
        if (refreshedError) throw refreshedError;
        rows = Array.isArray(refreshed) ? refreshed : [];
      }
      if (rows.length !== required) {
        throw new Error(
          "В пачке закреплено " + rows.length + " из " + required +
          " кодов ЧЗ. Печать неполного набора остановлена.",
        );
      }
      const gtins = new Set(rows.map((row: any) => String(row.gtin || "")));
      if (gtins.size !== 1 || gtins.has("")) {
        throw new Error("В пачке найдены коды разных GTIN. Печать остановлена.");
      }

      const alreadyPrinted = rows.filter((row: any) => row.printed_at).length;
      if (alreadyPrinted > 0 || batch.chz_labels_printed_at) {
        const confirmed = window.confirm(
          `У этой пачки уже печаталось этикеток: ${alreadyPrinted}. Повторно будут напечатаны те же самые коды, новые коды не выделяются. Продолжить?`,
        );
        if (!confirmed) return null;
      }

      const labels = rows.map((row: any) => ({
        code: String(row.code || ""),
        brand: String(row.brand || "СТРИТСТРИМ"),
        productName: String(row.label_name || row.product_name || "Изделие"),
        color: String(row.color_name || ""),
        size: String(row.size_name || ""),
        composition: String(row.composition || ""),
        barcode: String(row.barcode || ""),
      }));
      if (labels.some((label) => !label.code)) throw new Error("Есть пустые коды ЧЗ.");
      const first = labels[0];
      if (labels.some((label) => label.brand !== first.brand || label.productName !== first.productName || label.color !== first.color || label.size !== first.size || label.composition !== first.composition || label.barcode !== first.barcode)) {
        throw new Error("В пачке разные данные этикеток. Печать остановлена.");
      }
      const count = printUnifiedChzLabels(labels.map((label) => label.code), first, batchNumber);
      // Opening the browser preview does NOT prove that the printer produced labels.
      // Only explicit human confirmation may update the CHZ print fields.
      if (!batch.chz_labels_printed_at || alreadyPrinted < required) {
        setChzPrintConfirmError("");
        setChzPrintConfirmation({
          batchId: batch.id,
          batchNumber,
          quantity: count,
          source: "preview",
        });
      }
      const message = `Открыто окно печати ${count} этикеток ЧЗ для пачки ${batchNumber}. ` +
        `Коды закреплены за пачкой. ` +
        (!batch.chz_labels_printed_at || alreadyPrinted < required
          ? "После печати подтвердите результат в ERP."
          : "Печать этой пачки уже подтверждена ранее.");
      setMessage(message);
      return message;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Ошибка подготовки этикеток ЧЗ";
      setError(message);
      throw cause;
    } finally {
      setActionLoading(false);
    }
  }

  function requestHistoricalChzPrintConfirmation(batch: ProductionBatch) {
    if (chzPrintConfirmLoading) return;
    const quantity = Number(batch.quantity || 0);
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      setError("У пачки некорректное количество изделий.");
      return;
    }
    setChzPrintConfirmError("");
    setChzPrintConfirmation({
      batchId: batch.id,
      batchNumber: batch.batch_number,
      quantity,
      source: "historical",
    });
  }

  async function confirmChzPrinted() {
    if (!chzPrintConfirmation || chzPrintConfirmLoading) return;
    const pending = chzPrintConfirmation;
    try {
      setChzPrintConfirmLoading(true);
      setChzPrintConfirmError("");
      const { data, error: confirmError } = await supabase.rpc("confirm_chz_batch_print", {
        p_batch_id: pending.batchId,
        p_source: pending.source,
      });
      if (confirmError) throw confirmError;
      if (!data || Number(data.count) !== pending.quantity) {
        throw new Error("Сервер вернул несовпадающее количество подтверждённых кодов.");
      }
      await loadProductionOrders();
      setChzPrintConfirmation(null);
      setMessage(`Печать ЧЗ подтверждена: ${pending.batchNumber}, ${pending.quantity} этикеток. Новые коды не выделялись.`);
    } catch (cause) {
      setChzPrintConfirmError(
        cause instanceof Error ? cause.message : "Не удалось подтвердить печать ЧЗ.",
      );
    } finally {
      setChzPrintConfirmLoading(false);
    }
  }

  // Universal rule: exactly one automatic print job per new batch and kind.
  // A deterministic id keeps a retry from generating a second label set.
  async function automaticPrintJobId(batchId: string, kind: "qr" | "chz_labels") {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`erp-auto-print:${batchId}:${kind}`)));
    hash[6] = (hash[6] & 15) | 80;
    hash[8] = (hash[8] & 63) | 128;
    const hex = Array.from(hash.slice(0, 16), b => b.toString(16).padStart(2, "0")).join("");
    return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20,32)].join("-");
  }
  async function enqueueAutomaticBatchPrint(batchId: string, kind: "qr" | "chz_labels", payload: Record<string, unknown>) {
    const id = await automaticPrintJobId(batchId, kind);
    const existing = await supabase.from("print_jobs").select("id,status,payload").eq("job_type", kind).contains("payload",{batchId}).limit(10);
    if (existing.error) throw existing.error;
    if (existing.data?.length) {
      if (existing.data.some(row => row.status === "pending" || row.status === "claimed" || row.status === "printed")) return;
      throw new Error("Предыдущая печать не подтверждена; проверьте очередь.");
    }
    const job = await supabase.from("print_jobs").insert({id,printer_code:"xprinter-main",job_type:kind,payload}).select("id,status").single();
    if (job.error || !job.data?.id) {
      // Check one exact id after an uncertain response; never repeat POST automatically.
      const retry = await supabase.from("print_jobs").select("id,status,payload").eq("id",id).maybeSingle();
      if(retry.error || retry.data?.payload?.batchId !== batchId || !["pending","claimed","printed"].includes(String(retry.data.status)))
        throw new Error("Очередь печати не подтвердила задание; проверьте журнал.");
    }
  }
  async function enqueueNewBatchQr(item: GeneratedQr, batchId:string, orderId:string) {
    await enqueueAutomaticBatchPrint(batchId,"qr",{
      printerName:"Xprinter XP-365B",batchNumber:item.batchNumber,productName:item.payload.product_name,
      article:item.payload.product_article||"",quantity:item.payload.quantity,qrDataUrl:item.dataUrl,
      batchId,productionOrderId:orderId,
    });
  }
  async function enqueueNewBatchChz(batchId:string,orderId:string,batchNumber:string,required:number,expectedGtin:string) {
    const result=await supabase.rpc("get_chz_batch_label_payloads",{p_batch_id:batchId});
    if(result.error)throw result.error;
    const rows=Array.isArray(result.data)?result.data:[];
    if(rows.length!==required || rows.some((r:any)=>!r.code_id||!r.code||r.gtin!==expectedGtin||r.batch_id!==batchId||r.production_order_id!==orderId||r.printed_at))
      throw new Error("Полный набор новых этикеток ЧЗ не подтверждён; печать остановлена.");
    const codeIds=rows.map((r:any)=>String(r.code_id));
    if(new Set(codeIds).size!==required || new Set(rows.map((r:any)=>String(r.code))).size!==required)throw new Error("Найдены повторяющиеся коды ЧЗ.");
    const labels=rows.map((r:any)=>({codeId:String(r.code_id),code:String(r.code),gtin:String(r.gtin),article:String(r.article||""),brand:String(r.brand||"СТРИТСТРИМ"),productName:String(r.label_name||r.product_name||"Изделие"),color:String(r.color_name||""),size:String(r.size_name||""),composition:String(r.composition||""),barcode:String(r.barcode||"")}));
    const first=labels[0];
    if(!first||labels.some((x:any)=>x.article!==first.article||x.brand!==first.brand||x.productName!==first.productName||x.color!==first.color||x.size!==first.size||x.composition!==first.composition||x.barcode!==first.barcode))
      throw new Error("Данные этикеток ЧЗ не совпадают; печать остановлена.");
    await enqueueAutomaticBatchPrint(batchId,"chz_labels",{printerName:"Xprinter XP-365B",batchNumber,batchId,productionOrderId:orderId,codeIds,labels});
  }

  async function printQrLabel(item: GeneratedQr) {
    try {
      setMessage("");
      setError("");

      const batch =
        batches.find((itemBatch) => itemBatch.batch_number === item.batchNumber) ||
        null;

      if (!batch) {
        throw new Error(
          `Пачка ${item.batchNumber} не найдена, задание на печать не создано`,
        );
      }

      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;
      if (!user) throw new Error("Для печати нужно войти в ERP");

      const existing = await supabase.from("print_jobs").select("id,status").eq("job_type","qr").contains("payload",{batchId:batch.id}).limit(10);
      if(existing.error)throw existing.error;
      if(existing.data?.some(x=>x.status==="pending"||x.status==="claimed")){
        setMessage("QR пачки уже в очереди печати.");return;
      }
      if(existing.data?.some(x=>x.status==="printed")&&!window.confirm("QR этой пачки уже напечатан. Напечатать повторно?"))return;
      const { data: job, error: queueError } = await supabase
        .from("print_jobs")
        .insert({
          printer_code: "xprinter-main",
          job_type: "qr",
          payload: {
            printerName: "Xprinter XP-365B",
            batchNumber: item.batchNumber,
            productName: item.payload.product_name,
            article: item.payload.product_article || "",
            quantity: item.payload.quantity,
            qrDataUrl: item.dataUrl,
            batchId: batch.id,
            productionOrderId: batch.production_order_id,
          },
        })
        .select("id, status")
        .single();

      if (queueError) throw queueError;
      if (!job?.id) throw new Error("Не удалось создать задание печати");

      const result = await waitForPrintJob(job.id);

      if (result?.status === "failed") {
        throw new Error(result.error || "Принтер не смог выполнить задание");
      }

      if (result?.status === "printed") {
        setMessage(`QR пачки ${item.batchNumber} напечатан и записан в журнал`);
        await loadProductionOrders();
        return;
      }

      setMessage(
        `QR пачки ${item.batchNumber} поставлен в очередь. Ноутбук распечатает его автоматически`,
      );
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Ошибка печати QR"
      );
    }
  }

  async function printBatchQr(batch: ProductionBatch) {
    const order =
      orders.find((item) => item.id === batch.production_order_id) || null;

    if (!order) {
      setError("Не найден производственный заказ для этой пачки");
      return;
    }

    const fallbackPayload: GeneratedQr["payload"] = {
      batch_number: batch.batch_number,
      order_number: order.order_number || order.id.slice(0, 8),
      product_name:
        batch.product_name || order.product?.name || "Без названия",
      product_article:
        batch.product_article || order.product?.article || null,
      color_name: batch.color_name || null,
      quantity: Number(batch.quantity || 0),
    };

    const qrItem = await makeQrFromPayload(batch.qr_payload || fallbackPayload);
    await printQrLabel(qrItem);
  }

  async function handleTestPrint() {
    try {
      setMessage("");
      setError("");

      const { data: job, error: queueError } = await supabase
        .from("print_jobs")
        .insert({
          printer_code: "xprinter-main",
          job_type: "test",
          payload: {
            printerName: "Xprinter XP-365B",
            batchNumber: "PK-TEST-001",
            productName: "Шапка бини",
            article: "bini-black-52",
            quantity: 15,
            operation: "Стачивание",
          },
        })
        .select("id, status")
        .single();

      if (queueError) throw queueError;
      if (!job?.id) throw new Error("Не удалось создать тестовое задание печати");

      const result = await waitForPrintJob(job.id);

      if (result?.status === "failed") {
        throw new Error(result.error || "Ошибка тестовой печати");
      }

      if (result?.status === "printed") {
        setMessage("Тестовая этикетка напечатана");
        return;
      }

      setMessage("Тестовая этикетка поставлена в очередь печати");
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Ошибка тестовой печати"
      );
    }
  }
  async function makeQrFromPayload(payload: GeneratedQr["payload"]) {
    const qrDataUrl = await QRCode.toDataURL(JSON.stringify(payload), {
      width: 600,
      margin: 2,
    });

    return {
      batchNumber: payload.batch_number,
      dataUrl: qrDataUrl,
      payload,
    };
  }

  async function openQrHistory(order: ProductionOrder) {
    try {
      setQrHistoryLoading(true);
      setQrHistoryOrder(order);
      setQrHistoryItems([]);
      setError("");
      setMessage("");

      const orderBatches = batches
        .filter((batch) => batch.production_order_id === order.id)
        .sort(
          (a, b) =>
            new Date(b.created_at || 0).getTime() -
            new Date(a.created_at || 0).getTime()
        );

      const qrItems = await Promise.all(
        orderBatches.map(async (batch) => {
          const fallbackPayload: GeneratedQr["payload"] = {
            batch_number: batch.batch_number,
            order_number: order.order_number || order.id.slice(0, 8),
            product_name:
              batch.product_name || order.product?.name || "Без названия",
            product_article:
              batch.product_article || order.product?.article || null,
            color_name: batch.color_name || null,
            quantity: Number(batch.quantity || 0),
          };

          return makeQrFromPayload(batch.qr_payload || fallbackPayload);
        })
      );

      setQrHistoryItems(qrItems);
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Не удалось открыть историю QR"
      );
    } finally {
      setQrHistoryLoading(false);
    }
  }


  // Database RPC owns stock posting; never insert movements from the browser.
  async function finalizeProductionBatchStock(
    _order: ProductionOrder,
    batch: ProductionBatch,
    _finishedQuantity: number,
  ) {
    const { error } = await supabase.rpc("finalize_production_batch_stock_safe", {
      p_batch_id: batch.id,
    });
    if (error) throw error;
  }

  async function assertProductionOrderStockReceived(
    orderId: string,
    goodQuantity: number,
  ) {
    const { data: receipts, error: receiptsError } = await supabase
      .from("stock_movements")
      .select("quantity")
      .eq("production_order_id", orderId)
      .eq("movement_type", "production_receipt")
      .eq("item_type", "product");

    if (receiptsError) throw receiptsError;

    const receivedQuantity = (receipts || []).reduce(
      (sum, movement) => sum + Number(movement.quantity || 0),
      0,
    );
    if (receivedQuantity !== goodQuantity) {
      throw new Error(
        `Заказ не закрыт: на склад поступило ${receivedQuantity} из ${goodQuantity} годных изделий. Проверь движения по завершённым QR-пачкам.`,
      );
    }
  }

  async function isProductionOrderFullyDone(orderId: string, orderQuantity: number) {
    const { data: freshOperations, error: freshOperationsError } = await supabase
      .from("production_order_operations")
      .select("id, completed_quantity")
      .eq("production_order_id", orderId);

    if (freshOperationsError) throw freshOperationsError;

    return (
      ((freshOperations as Array<{ completed_quantity: number | null }>) || [])
        .length > 0 &&
      ((freshOperations as Array<{ completed_quantity: number | null }>) || [])
        .every(
          (item) =>
            Number(item.completed_quantity || 0) >= Number(orderQuantity || 0),
        )
    );
  }

  async function handleFinishOperation(e: React.FormEvent) {
    e.preventDefault();

    if (!finishOperation || finishingCuttingRef.current) return;

    const order = orders.find(
      (item) => item.id === finishOperation.production_order_id
    );

    if (!order) {
      setFinishError("Не найден производственный заказ");
      return;
    }

    const orderOperations = operations.filter(
      (item) => item.production_order_id === order.id
    );

    const availableQuantity = getOperationLimit(
      order,
      orderOperations,
      finishOperation
    );

    const finishQuantityNumber = Number(finishQuantity);

    if (!finishQuantity || finishQuantityNumber <= 0) {
      setFinishError("Укажи количество выполненных изделий больше 0");
      return;
    }

    if (!Number.isInteger(finishQuantityNumber)) {
      setFinishError("Количество должно быть целым числом");
      return;
    }

    if (finishQuantityNumber > availableQuantity) {
      setFinishError(
        `Нельзя выполнить ${finishQuantityNumber} шт. Доступно только ${availableQuantity} шт с предыдущего этапа.`
      );
      return;
    }

    finishingCuttingRef.current=true;
    const packagePopup=finishOperation.sort_order===1?reservePackageLabelPopup(order.product):null;
    let packageOpened=false;
    setGeneratedProductLabel(null);
    try {
      setActionLoading(true);
      setFinishError("");
      setError("");
      setMessage("");

      const addedQuantity = finishQuantityNumber;
      const newCompletedQuantity =
        Number(finishOperation.completed_quantity || 0) + addedQuantity;

      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;
      if (!user) throw new Error("Пользователь не найден");

      const { data: currentShift, error: currentShiftError } = await supabase
        .from("employee_shifts")
        .select("id, total_quantity, total_earned, status")
        .eq("user_id", user.id)
        .eq("status", "open")
        .order("opened_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (currentShiftError) throw currentShiftError;

      if (!currentShift) {
        throw new Error(
          "Сначала нужно открыть смену в разделе «Моя смена». Без открытой смены нельзя завершать операции."
        );
      }

      const finishedAt = new Date().toISOString();
      const durationSeconds = finishOperation.started_at
        ? Math.max(
            0,
            Math.floor(
              (new Date(finishedAt).getTime() -
                new Date(finishOperation.started_at).getTime()) /
                1000
            )
          )
        : 0;

      const operationTarget = getOperationTarget(
        order,
        orderOperations,
        finishOperation
      );

      const nextStatus =
        newCompletedQuantity >= operationTarget ? "done" : "pending";

      const earned = addedQuantity * Number(finishOperation.price_per_unit || 0);

      const { error: operationError } = await supabase
        .from("production_order_operations")
        .update({
          status: nextStatus,
          completed_quantity: newCompletedQuantity,
          completed_at: nextStatus === "done" ? finishedAt : null,
          comment: finishComment.trim() || finishOperation.operation_name,
        })
        .eq("id", finishOperation.id);

      if (operationError) throw operationError;

      const { error: logError } = await supabase
        .from("production_operation_logs")
        .insert({
          production_order_id: order.id,
          production_order_operation_id: finishOperation.id,
          user_id: user?.id || null,
          operation_name: finishOperation.operation_name,
          quantity: addedQuantity,
          price_per_unit: Number(finishOperation.price_per_unit || 0),
          earned_amount: earned,
          started_at: finishOperation.started_at,
          finished_at: finishedAt,
          duration_seconds: durationSeconds,
          comment: finishComment.trim() || null,
        });

      if (logError) throw logError;

      const newShiftQuantity =
        Number(currentShift.total_quantity || 0) + finishQuantityNumber;
      const newShiftEarned = Number(currentShift.total_earned || 0) + earned;

      const { error: shiftUpdateError } = await supabase
        .from("employee_shifts")
        .update({
          total_quantity: newShiftQuantity,
          total_earned: newShiftEarned,
        })
        .eq("id", currentShift.id);

      if (shiftUpdateError) throw shiftUpdateError;

      const refreshedOperations = orderOperations.map((item) =>
        item.id === finishOperation.id
          ? {
              ...item,
              status: nextStatus,
              completed_quantity: newCompletedQuantity,
            }
          : item
      );

      const allDone = refreshedOperations.every(
        (item) =>
          Number(item.completed_quantity || 0) >= Number(order.quantity || 0)
      );

      /*
        Здесь НЕ ставим готовую продукцию на склад по заказу целиком.
        Производственный заказ может быть полностью закрыт по операциям,
        но складской приход создаётся только по QR-пачкам после последней операции.
      */

      let chzAllocationNote = "";

      if (finishOperation.sort_order === 1) {
        const batchNumber = `PK-${String(Date.now()).slice(-6)}`;

        const payload: GeneratedQr["payload"] = {
          batch_number: batchNumber,
          order_number: order.order_number || order.id.slice(0, 8),
          product_name: order.product?.name || "Без названия",
          product_article: order.product?.article || null,
          color_name: null,
          quantity: addedQuantity,
        };

        const qrItem = await makeQrFromPayload(payload);

        const { data: createdBatch, error: batchError } = await supabase
          .from("production_batches")
          .insert({
            production_order_id: order.id,
            source_operation_id: finishOperation.id,
            batch_number: batchNumber,
            quantity: addedQuantity,
            completed_quantity: 0,
            current_operation_order: 2,
            status: "waiting",
            qr_code: batchNumber,
            product_name: payload.product_name,
            product_article: payload.product_article,
            color_name: payload.color_name,
            qr_payload: payload,
            comment: finishComment.trim() || null,
          })
          .select("id,batch_number,quantity,chz_gtin,chz_codes_allocated")
          .single();

        if (batchError) throw batchError;
        if (!createdBatch?.id) {
          throw new Error("Пачка создана без идентификатора. Коды ЧЗ не могут быть закреплены.");
        }

        let qrQueueNote="";
        try {
          await enqueueNewBatchQr(qrItem,createdBatch.id,order.id);
          qrQueueNote=" QR пачки поставлен в очередь.";
        } catch (printCause) {
          qrQueueNote=" QR в очереди не подтверждён; проверьте журнал, при необходимости напечатайте вручную.";
        }
        try {
          const { data: allocatedCodes, error: allocationError } = await supabase.rpc(
            "allocate_chz_codes_to_batch",
            {
              p_batch_id: createdBatch.id,
              p_quantity: addedQuantity,
            },
          );

          if (allocationError) throw allocationError;

          const allocatedRows = Array.isArray(allocatedCodes) ? allocatedCodes : [];
          const gtin = allocatedRows[0]?.gtin ? String(allocatedRows[0].gtin) : null;

          if (allocatedRows.length > 0) {
            setGeneratedBatchChz({
              gtin,
              allocated: allocatedRows.length,
              required: addedQuantity,
            });
            chzAllocationNote = ` Коды ЧЗ закреплены за пачкой: ${allocatedRows.length} шт.`;
            if(allocatedRows.length===addedQuantity && gtin){
              try {
                await enqueueNewBatchChz(createdBatch.id,order.id,batchNumber,addedQuantity,gtin);
                chzAllocationNote+=" Этикетки ЧЗ поставлены в очередь.";
              } catch {
                chzAllocationNote+=" Автопечать ЧЗ не подтверждена; проверьте очередь, не повторяйте вслепую.";
              }
            } else chzAllocationNote+=" Полное количество кодов не подтверждено, автопечать остановлена.";
          } else {
            setGeneratedBatchChz(null);
            // Product-only browser print for approved non-marked pack categories.
            // The CHZ RPC must have returned a known empty array, not errored.
            if(Array.isArray(allocatedCodes)&&isPackageLabelCandidate(order.product)){
              try{
                const data=await preparePackageLabelData(order,batchNumber,addedQuantity,0,true);
                if(data){
                  try{packageOpened=showPackageLabelGroup(packagePopup,data,true)}catch{packageOpened=false;}
                  setGeneratedProductLabel({data,opened:packageOpened});
                  chzAllocationNote+=packageOpened?` Открыта печать товарных этикеток: ${addedQuantity} шт.`:` Товарные этикетки готовы: ${addedQuantity} шт. Нажмите кнопку печати.`;
                }
              }catch(cause){
                chzAllocationNote+=" Товарные этикетки не готовы: "+(cause instanceof Error?cause.message:"проверьте данные товара и техкарту")+".";
              }
            }
          }
        } catch (allocationCause) {
          const allocationMessage =
            allocationCause instanceof Error
              ? allocationCause.message
              : "не удалось выделить коды ЧЗ";

          setGeneratedBatchChz({
            gtin: null,
            allocated: 0,
            required: addedQuantity,
            warning: allocationMessage,
          });
          chzAllocationNote = ` Пачка создана, но коды ЧЗ не выделены: ${allocationMessage}`;
        }

        chzAllocationNote=qrQueueNote+chzAllocationNote;
        setGeneratedQr(qrItem);
      }

      setMessage(
        `Операция сохранена. Выполнено: ${addedQuantity} шт. Заработано: ${formatMoney(earned)}.${chzAllocationNote}`
      );
      setFinishOperation(null);
      setFinishQuantity("");
      setFinishComment("");

      await loadProductionOrders();
      await loadTodayShiftStats();
    } catch (error) {
      setFinishError(
        error instanceof Error ? error.message : "Не удалось завершить операцию"
      );
    } finally {
      if(!packageOpened&&packagePopup&&!packagePopup.closed)packagePopup.close();
      finishingCuttingRef.current=false;
      setActionLoading(false);
    }
  }

  function printGeneratedProductLabels(){
    if(!generatedProductLabel)return;
    if(generatedProductLabel.opened&&!window.confirm("Повторить печать? Проверьте уже напечатанные этикетки."))return;
    const popup=window.open("","_blank","width=900,height=700");
    if(!showPackageLabelGroup(popup,generatedProductLabel.data,true)){setError("Разрешите открыть окно печати.");return;}
    setGeneratedProductLabel({...generatedProductLabel,opened:true});
  }

  async function handleFinishBatch(e: React.FormEvent) {
    e.preventDefault();

    if (finishingBatchRef.current || !finishBatchItem) return;
    finishingBatchRef.current = true;

    const { batch, order, operation } = finishBatchItem;

    if (!order) {
      setFinishBatchError("Не найден производственный заказ");
      return;
    }

    if (!operation) {
      setFinishBatchError("Не найдена операция для пачки");
      return;
    }

    const batchQuantity = Number(batch.quantity || 0);
    const batchCompleted = Number(batch.completed_quantity || 0);
    const batchLeft = Math.max(0, batchQuantity - batchCompleted);
    const finishQuantityNumber = Number(finishBatchQuantity);

    if (!finishBatchQuantity || finishQuantityNumber <= 0) {
      setFinishBatchError("Укажи количество больше 0");
      return;
    }

    if (!Number.isInteger(finishQuantityNumber)) {
      setFinishBatchError("Количество должно быть целым числом");
      return;
    }

    if (finishQuantityNumber > batchLeft) {
      setFinishBatchError(
        `Нельзя закрыть ${finishQuantityNumber} шт. В пачке осталось только ${batchLeft} шт.`
      );
      return;
    }

    try {
      setActionLoading(true);
      setFinishBatchError("");
      setError("");
      setMessage("");

      // Reject stale QR forms before changing operation totals or payroll logs.
      const { data: currentBatch, error: currentBatchError } = await supabase
        .from("production_batches")
        .select("status, completed_quantity, current_operation_order")
        .eq("id", batch.id)
        .single();
      if (currentBatchError) throw currentBatchError;
      if (
        currentBatch.status !== batch.status ||
        Number(currentBatch.completed_quantity || 0) !== batchCompleted ||
        Number(currentBatch.current_operation_order || 0) !== Number(batch.current_operation_order || 0)
      ) {
        throw new Error("Пачка уже изменена другим действием. Обнови данные перед завершением.");
      }

      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;

      const finishedAt = new Date().toISOString();
      const startedAt = batch.started_at || operation.started_at;
      const durationSeconds = startedAt
        ? Math.max(
            0,
            Math.floor(
              (new Date(finishedAt).getTime() -
                new Date(startedAt).getTime()) /
                1000
            )
          )
        : 0;

      const pricePerUnit = Number(operation.price_per_unit || 0);
      const earned = finishQuantityNumber * pricePerUnit;
      const newBatchCompleted = batchCompleted + finishQuantityNumber;
      const isBatchOperationDone = newBatchCompleted >= batchQuantity;

      const orderOperations = operations
        .filter((item) => item.production_order_id === order.id)
        .sort((a, b) => a.sort_order - b.sort_order);

      const newOperationCompleted =
        Number(operation.completed_quantity || 0) + finishQuantityNumber;

      const operationTarget = getOperationTarget(
        order,
        orderOperations,
        operation
      );

      const operationNextStatus =
        newOperationCompleted >= operationTarget ? "done" : "pending";

      // One RPC commits the operation, batch, payroll log and stock together.
      // A stale scan or stock error rolls the entire transaction back.
      const { error: completionError } = await supabase.rpc(
        "complete_production_batch_operation",
        {
          p_batch_id: batch.id,
          p_operation_id: operation.id,
          p_quantity: finishQuantityNumber,
          p_expected_completed: batchCompleted,
          p_expected_operation_order: Number(batch.current_operation_order || 0),
          p_comment: finishBatchComment.trim() || null,
        },
      );
      if (completionError) throw completionError;

      const nextOperation = orderOperations.find(
        (item) => item.sort_order > Number(batch.current_operation_order || 0)
      );
      const nextBatchStatusMessage = isBatchOperationDone
        ? nextOperation
          ? `Пачка передана на операцию ${nextOperation.sort_order}. ${nextOperation.operation_name}.`
          : "Пачка полностью завершена."
        : `Пачка выполнена частично. Осталось: ${Math.max(0, batchQuantity - newBatchCompleted)} шт.`;

      setMessage(
        `Пачка ${batch.batch_number} сохранена. Сделано: ${finishQuantityNumber} шт. Заработано: ${formatMoney(earned)} ${nextBatchStatusMessage}`
      );

      setFinishBatchItem(null);
      setFinishBatchQuantity("");
      setFinishBatchComment("");

      await loadAll();
    } catch (error) {
      setFinishBatchError(
        error instanceof Error ? error.message : "Не удалось завершить пачку"
      );
    } finally {
      finishingBatchRef.current = false;
      setActionLoading(false);
    }
  }

  const jobs: Job[] = useMemo(() => {
    return orders.map((order) => {
      const orderOperations = operations
        .filter((operation) => operation.production_order_id === order.id)
        .sort((a, b) => a.sort_order - b.sort_order);

      const completedQuantity =
        orderOperations.length > 0
          ? order.status === "done"
            ? Number(
                [...orderOperations]
                  .sort((a, b) => b.sort_order - a.sort_order)[0]
                  ?.completed_quantity || 0,
              )
            : Math.min(
                ...orderOperations.map((operation) =>
                  Number(operation.completed_quantity || 0)
                ),
              )
          : order.status === "done"
            ? Number(order.quantity || 0)
            : 0;

      return {
        id: order.order_number || order.id.slice(0, 8),
        realId: order.id,
        product: order.product?.name || "Без названия",
        issuedAt: formatDate(order.created_at),
        qty: Number(order.quantity || 0),
        completed: completedQuantity,
        status: getStatusLabel(order.status),
        rawStatus: order.status,
        cost: Number(order.planned_total_cost || 0),
        timeMin: Number(order.planned_time_min || 0),
        operations: orderOperations,
      };
    });
  }, [orders, operations]);

  const activeJobs = jobs.filter((job) => {
    return !["done", "cancelled", "archived"].includes(job.rawStatus);
  });

  const historyJobs = jobs.filter((job) => {
    return ["done", "cancelled", "archived"].includes(job.rawStatus);
  });

  const activeBatchItems: ActiveBatchItem[] = useMemo(() => {
    return batches
      .filter((batch) => {
        if (batch.status !== "in_progress") return false;

        if (currentUserId && batch.assigned_user_id) {
          return batch.assigned_user_id === currentUserId;
        }

        return true;
      })
      .map((batch) => {
        const order =
          orders.find((item) => item.id === batch.production_order_id) || null;

        const operation =
          operations.find(
            (item) =>
              item.production_order_id === batch.production_order_id &&
              item.sort_order === Number(batch.current_operation_order || 0)
          ) || null;

        return {
          batch,
          order,
          operation,
        };
      })
      .sort((a, b) => {
        return (
          new Date(b.batch.started_at || b.batch.assigned_at || 0).getTime() -
          new Date(a.batch.started_at || a.batch.assigned_at || 0).getTime()
        );
      });
  }, [batches, operations, orders, currentUserId]);

  const techcards = useMemo(() => {
    return techCards.map((card) => {
      const product = products.find((item) => item.id === card.product_id);

      return {
        id: card.id,
        name: product?.name || card.name,
        version: card.version,
      };
    });
  }, [products, techCards]);

  function toggleJob(jobId: string) {
    setOpenJobs((prev) => ({
      ...prev,
      [jobId]: !prev[jobId],
    }));
  }

  function collapseAllJobs() {
    const next: Record<string, boolean> = {};
    orders.forEach((order) => {
      next[order.id] = false;
    });
    setOpenJobs(next);
  }

  function expandAllJobs() {
    const next: Record<string, boolean> = {};
    orders.forEach((order) => {
      next[order.id] = true;
    });
    setOpenJobs(next);
  }

  const finishOrder = finishOperation
    ? orders.find((item) => item.id === finishOperation.production_order_id)
    : null;

  const finishOrderOperations = finishOrder
    ? operations.filter((item) => item.production_order_id === finishOrder.id)
    : [];

  const finishAvailableQuantity =
    finishOrder && finishOperation
      ? getOperationLimit(finishOrder, finishOrderOperations, finishOperation)
      : 0;

  const finishBatchTotal = Number(finishBatchItem?.batch.quantity || 0);
  const finishBatchCompleted = Number(
    finishBatchItem?.batch.completed_quantity || 0
  );
  const finishBatchLeft = Math.max(0, finishBatchTotal - finishBatchCompleted);
  const finishBatchEarned =
    Number(finishBatchQuantity || 0) *
    Number(finishBatchItem?.operation?.price_per_unit || 0);

  function getJobOperationProgress(job: Job) {
    if (job.operations.length === 0 || job.qty <= 0) {
      return getProgress(job.completed, job.qty);
    }

    if (job.rawStatus === "done") {
      return 100;
    }

    const sortedOperations = [...job.operations].sort(
      (a, b) => a.sort_order - b.sort_order,
    );

    let previousGood = Number(job.qty || 0);

    const totalProgress = sortedOperations.reduce((sum, operation) => {
      const target =
        operation.sort_order === 1
          ? Number(job.qty || 0)
          : previousGood;

      const completed = Number(operation.completed_quantity || 0);
      const defective = defects
        .filter(
          (item) =>
            item.production_order_id === job.realId &&
            item.production_order_operation_id === operation.id,
        )
        .reduce((defectSum, item) => defectSum + Number(item.quantity || 0), 0);

      const accounted = Math.min(target, completed + defective);
      // Нулевой target у последующей операции означает, что до неё
      // ещё не дошло ни одного годного изделия, а не то, что она выполнена.
      const operationProgress = target > 0 ? accounted / target : 0;

      previousGood = completed;

      return sum + operationProgress;
    }, 0);

    return Math.round((totalProgress / sortedOperations.length) * 100);
  }

  function getJobCurrentOperation(job: Job) {
    const sortedOperations = [...job.operations].sort(
      (a, b) => a.sort_order - b.sort_order,
    );

    return (
      sortedOperations.find((operation) => operation.status === "in_progress") ||
      sortedOperations.find(
        (operation) =>
          !["done", "cancelled", "archived"].includes(operation.status),
      ) ||
      sortedOperations[sortedOperations.length - 1] ||
      null
    );
  }

  function getJobFactStats(job: Job) {
    const logs = operationLogs.filter((log) => log.production_order_id === job.realId);

    const totalDurationSeconds = logs.reduce(
      (sum, log) => sum + Number(log.duration_seconds || 0),
      0,
    );

    const totalQuantity = logs.reduce(
      (sum, log) => sum + Number(log.quantity || 0),
      0,
    );

    const averageSeconds =
      totalQuantity > 0 ? totalDurationSeconds / totalQuantity : 0;

    return {
      totalDurationSeconds,
      totalQuantity,
      averageSeconds,
    };
  }

  function getJobBatchesStats(job: Job) {
    const jobBatches = batches.filter(
      (batch) => batch.production_order_id === job.realId,
    );

    return {
      total: jobBatches.length,
      inProgress: jobBatches.filter((batch) => batch.status === "in_progress").length,
      done: jobBatches.filter((batch) => batch.status === "done").length,
    };
  }

  const productionDashboardStats = useMemo(() => {
    const activeOrders = orders.filter(
      (order) => !["done", "cancelled", "archived"].includes(order.status),
    );

    const plannedQuantity = activeOrders.reduce(
      (sum, order) => sum + Number(order.quantity || 0),
      0,
    );

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const doneTodayOrders = orders.filter((order) => {
      if (order.status !== "done") return false;

      const finishedAt = (order as any).finished_goods_received_at;
      if (!finishedAt) return false;

      return new Date(finishedAt).getTime() >= startOfToday.getTime();
    });

    const doneTodayQuantity = doneTodayOrders.reduce((sum, order) => {
      const orderOperations = operations
        .filter((operation) => operation.production_order_id === order.id)
        .sort((a, b) => b.sort_order - a.sort_order);

      return sum + Number(orderOperations[0]?.completed_quantity || 0);
    }, 0);

    const problemOrderIds = new Set(
      defects
        .filter((defect) => Number(defect.quantity || 0) > 0)
        .map((defect) => defect.production_order_id),
    );

    const problemOrders = activeOrders.filter((order) =>
      problemOrderIds.has(order.id),
    );

    return {
      activeOrdersCount: activeOrders.length,
      plannedQuantity,
      doneTodayOrdersCount: doneTodayOrders.length,
      doneTodayQuantity,
      problemOrdersCount: problemOrders.length,
    };
  }, [orders, operations, defects]);


  return (
    <div
      style={{
        background: "#fff",
        borderRadius: 16,
        padding: 16,
      }}
    >
      <div
        style={{
          display: "flex",
          gap: 10,
          marginBottom: 16,
          flexWrap: "wrap",
        }}
      >
        <button
          onClick={() => setTab("jobs")}
          style={tabButtonStyle(tab === "jobs")}
        >
          Задания
        </button>

        <button
          onClick={() => setTab("active")}
          style={tabButtonStyle(tab === "active")}
        >
          В работе
        </button>

        <button
          onClick={() => setTab("history")}
          style={tabButtonStyle(tab === "history")}
        >
          История
        </button>

        <div
          style={{
            width: 1,
            alignSelf: "stretch",
            background: "#dbeafe",
            margin: "0 2px",
          }}
        />

        <button
          onClick={() => setTab("plan")}
          style={tabButtonStyle(tab === "plan")}
        >
          Общий план
        </button>
        {canViewConstructor && <button onClick={() => setTab("constructor")} style={tabButtonStyle(tab === "constructor")}>Конструктор</button>}

      </div>

      {(message || error) && (
        <div
          style={{
            background: message ? "#dcfce7" : "#fef2f2",
            border: message ? "1px solid #86efac" : "1px solid #fecaca",
            color: message ? "#166534" : "#991b1b",
            borderRadius: 14,
            padding: 14,
            fontWeight: 600,
            marginBottom: 14,
          }}
        >
          {message || error}
        </div>
      )}

      {tab === "constructor" ? (canViewConstructor ? <GarmentConstructor /> : <p>Доступ только активному администратору.</p>) : tab === "plan" ? (
        <ProductionPlanningPage />
      ) : (
        <>
      {generatedQr && (
        <div
          style={{
            border: "1px solid #bfdbfe",
            background: "#eff6ff",
            borderRadius: 16,
            padding: 16,
            marginBottom: 14,
            display: "grid",
            gap: 12,
          }}
        >
          <div style={{ fontSize: 18, fontWeight: 700, color: "#111827" }}>
            QR-код для пачки {generatedQr.batchNumber}
          </div>

          <QrCard item={generatedQr} onPrint={printQrLabel} />
          {generatedProductLabel&&<button type="button" style={primaryBlueButtonStyle} disabled={actionLoading} onClick={printGeneratedProductLabels}>{generatedProductLabel.opened?"Повторить товарные этикетки":"Печать товарных этикеток"} · {generatedProductLabel.data.quantity} шт.</button>}

          {generatedBatchChz && (
            <div
              style={{
                border: generatedBatchChz.warning
                  ? "1px solid #fecaca"
                  : "1px solid #86efac",
                background: generatedBatchChz.warning ? "#fef2f2" : "#f0fdf4",
                borderRadius: 12,
                padding: 12,
                color: generatedBatchChz.warning ? "#991b1b" : "#166534",
                fontWeight: 700,
              }}
            >
              {generatedBatchChz.warning ? (
                <>
                  Пачка создана, но коды Честного ЗНАКа пока не выделены.
                  <div style={{ marginTop: 5, fontSize: 13, fontWeight: 600 }}>
                    {generatedBatchChz.warning}
                  </div>
                </>
              ) : (
                <>
                  Честный ЗНАК: закреплено {generatedBatchChz.allocated} из{" "}
                  {generatedBatchChz.required} кодов
                  {generatedBatchChz.gtin ? ` · GTIN ${generatedBatchChz.gtin}` : ""}.
                  <div style={{ marginTop: 5, fontSize: 13, fontWeight: 600 }}>
                    Эти коды принадлежат именно этой QR-пачке и не будут повторно
                    выданы другой пачке.
                  </div>

                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() => void printChzLabelsForBatch(generatedQr.batchNumber).catch(() => undefined)}
                    style={{
                      marginTop: 10,
                      border: 0,
                      borderRadius: 10,
                      padding: "10px 14px",
                      background: "#166534",
                      color: "#fff",
                      fontWeight: 850,
                      cursor: actionLoading ? "wait" : "pointer",
                      opacity: actionLoading ? 0.7 : 1,
                    }}
                  >
                    {actionLoading
                      ? "Отправляю на печать…"
                      : `Печатать товарные этикетки · ${generatedBatchChz.allocated} шт.`}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
          gap: 12,
          marginBottom: 18,
        }}
      >
        <div style={productionKpiCardStyle}>
          <div style={productionKpiLabelStyle}>В производстве</div>
          <div style={productionKpiValueStyle}>
            {productionDashboardStats.activeOrdersCount}
          </div>
          <div style={productionKpiHintStyle}>заказа</div>
        </div>

        <div style={productionKpiCardStyle}>
          <div style={productionKpiLabelStyle}>Запланировано</div>
          <div style={productionKpiValueStyle}>
            {formatQuantity(productionDashboardStats.plannedQuantity)}
          </div>
          <div style={productionKpiHintStyle}>шт · по активным заказам</div>
        </div>

        <div style={productionKpiCardStyle}>
          <div style={productionKpiLabelStyle}>Готово сегодня</div>
          <div style={{ ...productionKpiValueStyle, color: "#15803d" }}>
            {formatQuantity(productionDashboardStats.doneTodayQuantity)}
          </div>
          <div style={productionKpiHintStyle}>
            {productionDashboardStats.doneTodayOrdersCount} заказа
          </div>
        </div>

        <div style={productionKpiCardStyle}>
          <div style={productionKpiLabelStyle}>Проблемы</div>
          <div
            style={{
              ...productionKpiValueStyle,
              color:
                productionDashboardStats.problemOrdersCount > 0
                  ? "#dc2626"
                  : "#0f172a",
            }}
          >
            {productionDashboardStats.problemOrdersCount}
          </div>
          <div style={productionKpiHintStyle}>заказа с браком</div>
        </div>
      </div>

      {tab === "jobs" && (
        <ProductionJobsList
          items={activeJobs}
          variant="active"
          selectedJobId={selectedJobId}
          loading={loading}
          orders={orders}
          batches={batches}
          operationLogs={operationLogs}
          qrPrintLogs={qrPrintLogs}
          defects={defects}
          nowTick={nowTick}
          actionLoading={actionLoading}
          deletingOrderId={deletingOrderId}
          onSelectJob={setSelectedJobId}
          onReload={loadAll}
          onOpenCreate={() => {
            setError("");
            setMessage("");
            setSelectedProductId("");
            setQuantity("");
            setComment("");
            setFabricSource("sleeve");
            setIsCreateOpen(true);
          }}
          onOpenQrHistory={openQrHistory}
          onPrintBatchQr={printBatchQr}
          onPrintChzLabels={(batch) => printChzLabelsForBatch(batch.batch_number)}
          onRequestChzPrintConfirmation={requestHistoricalChzPrintConfirmation}
          onDeleteOrder={handleDeleteOrder}
          onStartOperation={handleStartOperation}
          onOpenFinishOperation={openFinishOperation}
          onWriteOffDefect={openDefectWriteOff}
          getOperationLimit={getOperationLimit}
          canStartOperation={canStartOperation}
          getJobOperationProgress={getJobOperationProgress}
          getJobCurrentOperation={getJobCurrentOperation}
          getJobFactStats={getJobFactStats}
          getJobBatchesStats={getJobBatchesStats}
        />
      )}

      {tab === "history" && (
        <ProductionJobsList
          items={historyJobs}
          variant="history"
          selectedJobId={selectedJobId}
          loading={loading}
          orders={orders}
          batches={batches}
          operationLogs={operationLogs}
          qrPrintLogs={qrPrintLogs}
          defects={defects}
          nowTick={nowTick}
          actionLoading={actionLoading}
          deletingOrderId={deletingOrderId}
          onSelectJob={setSelectedJobId}
          onReload={loadAll}
          onOpenCreate={() => {
            setError("");
            setMessage("");
            setSelectedProductId("");
            setQuantity("");
            setComment("");
            setFabricSource("sleeve");
            setIsCreateOpen(true);
          }}
          onOpenQrHistory={openQrHistory}
          onPrintBatchQr={printBatchQr}
          onPrintChzLabels={(batch) => printChzLabelsForBatch(batch.batch_number)}
          onRequestChzPrintConfirmation={requestHistoricalChzPrintConfirmation}
          onDeleteOrder={handleDeleteOrder}
          onStartOperation={handleStartOperation}
          onOpenFinishOperation={openFinishOperation}
          onWriteOffDefect={openDefectWriteOff}
          getOperationLimit={getOperationLimit}
          canStartOperation={canStartOperation}
          getJobOperationProgress={getJobOperationProgress}
          getJobCurrentOperation={getJobCurrentOperation}
          getJobFactStats={getJobFactStats}
          getJobBatchesStats={getJobBatchesStats}
        />
      )}

      {tab === "active" && (
        <ProductionActiveBatches
          items={activeBatchItems}
          nowTick={nowTick}
          actionLoading={actionLoading}
          onOpenFinishBatch={openFinishBatch}
        />
      )}

      {tab === "techcards" && (
        <div style={{ display: "grid", gap: 12 }}>
          <div>
            <div style={{ fontSize: 22, fontWeight: 700, color: "#111827" }}>
              Технологические карты
            </div>
            <div style={{ fontSize: 14, color: "#6b7280", marginTop: 4 }}>
              Активные техкарты изделий
            </div>
          </div>

          {techcards.length === 0 && (
            <div style={emptyStyle}>Активных техкарт пока нет</div>
          )}

          {techcards.map((card) => (
            <div
              key={card.id}
              style={{
                border: "1px solid #dbeafe",
                borderRadius: 14,
                padding: 14,
              }}
            >
              <div style={{ fontSize: 16, fontWeight: 700, color: "#111827" }}>
                {card.name}
              </div>
              <div style={{ fontSize: 13, color: "#6b7280", marginTop: 4 }}>
                Версия: {card.version}
              </div>
            </div>
          ))}
        </div>
      )}
        </>
      )}

      {isCreateOpen && (
        <ProductionCreateOrderModal
          products={products}
          techCards={techCards}
          selectedProductId={selectedProductId}
          quantity={quantity}
          comment={comment}
          fabricSource={fabricSource}
          onFabricSourceChange={setFabricSource}
          creating={creating}
          chzOrderEnabled={chzOrderEnabled}
          chzMappingLoading={chzMappingLoading}
          chzMapping={chzMapping}
          onClose={() => setIsCreateOpen(false)}
          onSubmit={handleCreateProductionOrder}
          onProductChange={(id) => {
            setSelectedProductId(id);
            setFabricSource("sleeve");
          }}
          onQuantityChange={setQuantity}
          onCommentChange={setComment}
          onChzOrderEnabledChange={setChzOrderEnabled}
        />
      )}

      {finishOperation && (
        <ProductionFinishOperationModal
          operation={finishOperation}
          availableQuantity={finishAvailableQuantity}
          quantity={finishQuantity}
          comment={finishComment}
          error={finishError}
          actionLoading={actionLoading}
          onClose={() => setFinishOperation(null)}
          onSubmit={handleFinishOperation}
          onQuantityChange={(value) => {
            setFinishQuantity(value);
            setFinishError("");
          }}
          onCommentChange={setFinishComment}
          onUseFullRemainder={() => {
            setFinishQuantity(String(finishAvailableQuantity));
            setFinishError("");
          }}
        />
      )}

      {finishBatchItem && (
        <div onClick={() => setFinishBatchItem(null)} style={stackedModalOverlayStyle}>
          <div onClick={(e) => e.stopPropagation()} style={modalBoxStyle}>
            <div style={modalHeaderStyle}>
              <div>
                <div style={modalTitleStyle}>Закончить работу по пачке</div>
                <div style={{ marginTop: 4, color: "#64748b" }}>
                  Пачка {finishBatchItem.batch.batch_number} ·{" "}
                  {finishBatchItem.operation?.operation_name || "Операция"}
                </div>
              </div>

              <button
                onClick={() => setFinishBatchItem(null)}
                style={closeButtonStyle}
              >
                ×
              </button>
            </div>

            <form
              onSubmit={handleFinishBatch}
              style={{ display: "grid", gap: 12 }}
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                  gap: 10,
                }}
              >
                <InfoBox label="Всего в пачке" value={`${finishBatchTotal} шт`} />
                <InfoBox
                  label="Уже сделано"
                  value={`${finishBatchCompleted} шт`}
                />
                <InfoBox label="Осталось" value={`${finishBatchLeft} шт`} />
              </div>

              {finishBatchError && (
                <div
                  style={{
                    padding: 12,
                    borderRadius: 12,
                    border: "1px solid #fecaca",
                    background: "#fef2f2",
                    color: "#991b1b",
                    fontWeight: 700,
                  }}
                >
                  {finishBatchError}
                </div>
              )}

              <Field label="Сколько изделий сделал сейчас?">
                <input
                  value={finishBatchQuantity}
                  onChange={(e) => {
                    setFinishBatchQuantity(e.target.value);
                    setFinishBatchError("");
                  }}
                  type="number"
                  step="1"
                  min="1"
                  max={finishBatchLeft || undefined}
                  placeholder="Например: 20"
                  style={inputStyle}
                />
              </Field>

              <div
                style={{
                  padding: 12,
                  borderRadius: 12,
                  border: "1px solid #dbeafe",
                  background: "#f8fbff",
                  color: "#0f172a",
                  fontWeight: 700,
                }}
              >
                Ставка:{" "}
                {formatMoney(finishBatchItem.operation?.price_per_unit || 0)} /
                шт
                <br />
                Заработано: {formatMoney(finishBatchEarned)}
              </div>

              <Field label="Комментарий">
                <input
                  value={finishBatchComment}
                  onChange={(e) => setFinishBatchComment(e.target.value)}
                  placeholder="Необязательно"
                  style={inputStyle}
                />
              </Field>

              <div
                style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}
              >
                <button
                  type="button"
                  onClick={() => setFinishBatchItem(null)}
                  style={secondaryBlueButtonStyle()}
                >
                  Отмена
                </button>

                <button
                  type="submit"
                  disabled={actionLoading}
                  style={{
                    ...primaryGreenButtonStyle,
                    opacity: actionLoading ? 0.7 : 1,
                  }}
                >
                  {actionLoading ? "Сохранение..." : "Сохранить результат"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {defectBatch && (
        <div onClick={() => setDefectBatch(null)} style={stackedModalOverlayStyle}>
          <div onClick={(e) => e.stopPropagation()} style={modalBoxStyle}>
            <div style={modalHeaderStyle}>
              <div>
                <div style={modalTitleStyle}>Списать брак</div>
                <div style={{ marginTop: 4, color: "#64748b" }}>
                  Пачка {defectBatch.batch_number}
                </div>
              </div>

              <button
                onClick={() => setDefectBatch(null)}
                style={closeButtonStyle}
              >
                ×
              </button>
            </div>

            <form onSubmit={handleDefectWriteOff} style={{ display: "grid", gap: 12 }}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                  gap: 10,
                }}
              >
                <InfoBox
                  label="Всего в пачке"
                  value={`${Number(defectBatch.quantity || 0)} шт`}
                />
                <InfoBox
                  label="Годно на текущей операции"
                  value={`${Number(defectBatch.completed_quantity || 0)} шт`}
                />
              </div>

              {defectError && (
                <div
                  style={{
                    padding: 12,
                    borderRadius: 12,
                    border: "1px solid #fecaca",
                    background: "#fef2f2",
                    color: "#991b1b",
                    fontWeight: 700,
                  }}
                >
                  {defectError}
                </div>
              )}

              <Field label="Количество брака">
                <input
                  value={defectQuantity}
                  onChange={(e) => {
                    setDefectQuantity(e.target.value);
                    setDefectError("");
                  }}
                  type="number"
                  step="1"
                  min="1"
                  placeholder="Например: 1"
                  style={inputStyle}
                />
              </Field>

              <Field label="Причина брака">
                <input
                  value={defectReason}
                  onChange={(e) => {
                    setDefectReason(e.target.value);
                    setDefectError("");
                  }}
                  placeholder="Например: повреждение при упаковке"
                  style={inputStyle}
                />
              </Field>

              <Field label="Комментарий">
                <input
                  value={defectComment}
                  onChange={(e) => setDefectComment(e.target.value)}
                  placeholder="Необязательно"
                  style={inputStyle}
                />
              </Field>

              <div
                style={{
                  padding: 12,
                  borderRadius: 12,
                  border: "1px solid #fed7aa",
                  background: "#fff7ed",
                  color: "#9a3412",
                  fontWeight: 700,
                }}
              >
                Брак не увеличивает количество годной продукции. Если годное
                количество вместе с браком закроют весь остаток пачки, пачка
                будет передана дальше или завершена.
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
                <button
                  type="button"
                  onClick={() => setDefectBatch(null)}
                  style={secondaryBlueButtonStyle()}
                >
                  Отмена
                </button>

                <button
                  type="submit"
                  disabled={actionLoading}
                  style={{
                    background: "#dc2626",
                    color: "#fff",
                    border: "none",
                    borderRadius: 10,
                    padding: "12px 16px",
                    cursor: "pointer",
                    fontWeight: 700,
                    opacity: actionLoading ? 0.7 : 1,
                  }}
                >
                  {actionLoading ? "Списание..." : "Списать брак"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {qrHistoryOrder && (
        <div onClick={() => setQrHistoryOrder(null)} style={stackedModalOverlayStyle}>
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ ...modalBoxStyle, maxWidth: 760 }}
          >
            <div style={modalHeaderStyle}>
              <div>
                <div style={modalTitleStyle}>История QR / пачки</div>
                <div style={{ marginTop: 4, color: "#64748b" }}>
                  Заказ:{" "}
                  {qrHistoryOrder.order_number ||
                    qrHistoryOrder.id.slice(0, 8)}{" "}
                  · {qrHistoryOrder.product?.name || "Без названия"}
                </div>
              </div>

              <button
                onClick={() => setQrHistoryOrder(null)}
                style={closeButtonStyle}
              >
                ×
              </button>
            </div>

            {qrHistoryLoading && (
              <div style={emptyStyle}>Загрузка QR-кодов...</div>
            )}

            {!qrHistoryLoading && qrHistoryItems.length === 0 && (
              <div style={emptyStyle}>
                По этому заказу пока нет распечатанных QR-пачек.
              </div>
            )}

            {!qrHistoryLoading && qrHistoryItems.length > 0 && (
              <div
                style={{
                  display: "grid",
                  gap: 12,
                  maxHeight: "70vh",
                  overflow: "auto",
                }}
              >
                {qrHistoryItems.map((item) => (
                  <div
                    key={item.batchNumber}
                    style={{
                      border: "1px solid #dbeafe",
                      borderRadius: 14,
                      padding: 12,
                      background: "#f8fbff",
                    }}
                  >
                    <QrCard item={item} onPrint={printQrLabel} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {chzPrintConfirmation && (
        <div style={{ ...stackedModalOverlayStyle, zIndex: 15000 }}>
          <div role="dialog" aria-modal="true" aria-labelledby="chz-confirm-heading"
            style={{ ...modalBoxStyle, maxWidth: 540 }}>
            <div style={modalHeaderStyle}>
              <div>
                <div id="chz-confirm-heading" style={modalTitleStyle}>
                  Подтверждение печати Честного ЗНАКа
                </div>
                <div style={{ marginTop: 5, fontWeight: 800, color: "#334155" }}>
                  {chzPrintConfirmation.batchNumber} · {chzPrintConfirmation.quantity} этикеток
                </div>
              </div>
            </div>
            <div style={{ color: "#334155", lineHeight: 1.55, marginBottom: 14 }}>
              {chzPrintConfirmation.source === "preview"
                ? "Окно предпросмотра открылось. Все этикетки действительно вышли из принтера?"
                : "Эти этикетки уже были физически напечатаны ранее? Подтвердите только если все этикетки готовы."}
              <div style={{ marginTop: 8, fontSize: 13, color: "#64748b" }}>
                Открытие окна печати не считается подтверждением. Новые коды ЧЗ не выделяются.
              </div>
            </div>
            {chzPrintConfirmError && (
              <div role="alert" style={{ marginBottom: 12, color: "#b91c1c", fontWeight: 700 }}>
                {chzPrintConfirmError}
              </div>
            )}
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button type="button" disabled={chzPrintConfirmLoading}
                style={{ ...primaryGreenButtonStyle, flex: "1 1 220px" }}
                onClick={() => void confirmChzPrinted()}>
                {chzPrintConfirmLoading ? "Сохраняю…" : "Да, все этикетки напечатаны"}
              </button>
              <button type="button" disabled={chzPrintConfirmLoading}
                style={{ ...secondaryBlueButtonStyle(), flex: "1 1 130px" }}
                onClick={() => { setChzPrintConfirmation(null); setChzPrintConfirmError(""); }}>
                Нет / пока не напечатаны
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/*
  CHANGELOG ERP PRODUCTION FIX
  1. Частично выполненная пачка теперь сохраняется как status = "partial".
  2. completed_quantity у пачки обновляется сразу после закрытия части пачки.
  3. current_operation_order сохраняется на текущей операции при частичном выполнении.
  4. После update production_batches выполняется select, чтобы увидеть ошибку RLS/доступа.
  5. Это нужно для повторного сканирования QR и кнопки продолжения работы.
*/
