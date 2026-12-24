import {readCurrent} from "./pages/activeOperationRead";
import {unlockScanFeedback,playScanFeedback,requestScanVibrationDetailed,describeScanVibration} from "./integrations/scanFeedback";
import { useEffect, useMemo, useRef, useState } from "react";
import { Html5Qrcode, Html5QrcodeScannerState } from "html5-qrcode";
import { supabase } from "./supabase";

type QrPayload = {
  batch_number?: string;
  order_number?: string;
  product_name?: string;
  product_article?: string | null;
  color_name?: string | null;
  quantity?: number;
};

type BatchInfo = {
  id: string;
  production_order_id: string;
  source_operation_id: string | null;
  batch_number: string;
  quantity: number;
  completed_quantity: number | null;
  current_operation_order: number | null;
  status: string | null;
  qr_code: string | null;
  product_name: string | null;
  product_article: string | null;
  color_name: string | null;
  qr_payload: QrPayload | null;
  comment: string | null;
  assigned_user_id: string | null;
  assigned_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string | null;
};

type ProductionOrderInfo = {
  id: string;
  order_number: string | null;
  quantity: number;
  status: string;
  product?: {
    name: string;
    article: string | null;
  } | null;
};

type OperationInfo = {
  id: string;
  production_order_id: string;
  operation_name: string;
  sort_order: number;
  status: string;
  assigned_user_id: string | null;
  assigned_at: string | null;
  started_at: string | null;
  completed_quantity: number;
  price_per_unit: number | null;
  planned_time_min_per_unit?: number | null;
  planned_total_time_min?: number | null;
  planned_total_price?: number | null;
};

type ScannedBatchData = {
  batch: BatchInfo;
  order: ProductionOrderInfo | null;
  operation: OperationInfo | null;
};

function parseQrText(text: string): QrPayload {
  try {
    return JSON.parse(text) as QrPayload;
  } catch {
    return {
      batch_number: text.trim(),
    };
  }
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
      return "Частично выполнено";
    case "in_progress":
      return "В работе";
    case "done":
      return "Готово";
    case "cancelled":
      return "Отменён";
    default:
      return status || "—";
  }
}

function canResumeBatch(status: string | null | undefined) {
  return (
    status === null ||
    status === undefined ||
    status === "waiting" ||
    status === "partial" ||
    status === "pending"
  );
}

function getTakeBatchButtonText(status: string | null | undefined) {
  if (status === "partial") {
    return "Продолжить работу над пачкой";
  }

  return "Взять пачку в работу";
}

function formatMoney(value: number) {
  return `${Number(value || 0).toFixed(2)} ₽`;
}

function formatPlannedTime(minutes: number) {
  const safeMinutes = Math.max(0, Math.round(Number(minutes || 0)));

  if (safeMinutes <= 0) return "не указано";

  const hours = Math.floor(safeMinutes / 60);
  const restMinutes = safeMinutes % 60;

  if (hours <= 0) return `${restMinutes} мин`;
  if (restMinutes <= 0) return `${hours} ч`;

  return `${hours} ч ${restMinutes} мин`;
}

function getPlannedTimeForQuantity(
  operation: OperationInfo | null,
  quantity: number,
  orderQuantity?: number | null
) {
  if (!operation) return 0;

  const plannedTimePerUnit = Number(operation.planned_time_min_per_unit || 0);

  if (plannedTimePerUnit > 0) {
    return plannedTimePerUnit * quantity;
  }

  const plannedTotalTime = Number(operation.planned_total_time_min || 0);
  const totalQuantity = Number(orderQuantity || 0);

  if (plannedTotalTime > 0 && totalQuantity > 0) {
    return (plannedTotalTime / totalQuantity) * quantity;
  }

  return 0;
}

export default function QRScanner({
  onTakenToWork,
}: {
  onTakenToWork?: () => void;
}) {
  const scannerRegionId = useMemo(
    () => `qr-reader-${Math.random().toString(36).slice(2, 9)}`,
    []
  );

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const lastScannedRef = useRef("");
  const processingScanRef=useRef(false);
  const lastRejectedBasketRef=useRef({text:"",time:0});
  const isStartingRef = useRef(false);

  const [isStarting, setIsStarting] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [soundUnavailable,setSoundUnavailable] = useState(false);
  const [vibrationTestResult,setVibrationTestResult] = useState("");
  const [scanVibrationResult,setScanVibrationResult] = useState("");
  function testVibration(){setVibrationTestResult(describeScanVibration(requestScanVibrationDetailed("success")));}
  function vibrationDiagnostics(){return <details style={{marginTop:8,fontSize:12,color:"#475569"}}><summary>Проверка вибрации</summary><button type="button" style={{marginTop:6,padding:6,borderRadius:6,border:"1px solid #cbd5e1",background:"#fff"}} onClick={testVibration}>Проверить вибрацию (1 сек)</button>{vibrationTestResult&&<div role="status" style={{marginTop:4}}>Тест: {vibrationTestResult}</div>}</details>;}
  const [needsCameraActivation,setNeedsCameraActivation] = useState(()=>typeof navigator!=="undefined" && typeof navigator.vibrate==="function" && navigator.userActivation?.hasBeenActive===false);
  function feedback(kind:"success"|"error"){if(!playScanFeedback(kind,result=>setScanVibrationResult(describeScanVibration(result))))setSoundUnavailable(true);}
  function scanError(message:string){setErrorMessage(message);feedback("error");}
  const [successMessage, setSuccessMessage] = useState("");

  const [basketStep, setBasketStep] = useState<"none"|"scan"|"ready">("none");
  const basketStepRef = useRef<"none"|"scan"|"ready">("none");
  function changeBasketStep(step: "none"|"scan"|"ready") { basketStepRef.current = step; setBasketStep(step); }
  const [basketCode, setBasketCode] = useState("");
  const [loadingBatch, setLoadingBatch] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [scannedBatchData, setScannedBatchData] =
    useState<ScannedBatchData | null>(null);

  async function ensureScannerInstance() {
    if (!scannerRef.current) {
      scannerRef.current = new Html5Qrcode(scannerRegionId);
    }

    return scannerRef.current;
  }

  async function stopAndClearScanner() {
    if (!scannerRef.current) return;

    try {
      const state = scannerRef.current.getState();

      if (
        state === Html5QrcodeScannerState.SCANNING ||
        state === Html5QrcodeScannerState.PAUSED
      ) {
        await scannerRef.current.stop();
      }
    } catch {
      // игнорируем
    }

    try {
      await scannerRef.current.clear();
    } catch {
      // игнорируем
    }

    scannerRef.current = null;
    setIsScanning(false);
  }

  async function pauseScannerAfterScan() {
    try {
      if (!scannerRef.current) return;

      const state = scannerRef.current.getState();

      if (state === Html5QrcodeScannerState.SCANNING) {
        // Halt decoding, not the video stream, as in FBO. This avoids
        // changing the camera/video lifecycle while a result is processed.
        scannerRef.current.pause(false);
      }

      setIsScanning(false);
    } catch {
      await stopAndClearScanner();
    }
  }

  async function resumeScanner() {
    try {
      if (!scannerRef.current) {
        await startScanner();
        return;
      }

      const state = scannerRef.current.getState();

      if (state === Html5QrcodeScannerState.PAUSED) {
        scannerRef.current.resume();
        setIsScanning(true);
        lastScannedRef.current = "";
      }
    } catch {
      await startScanner();
    }
  }

  async function findBatchByQr(decodedText: string) {
    try {
      setLoadingBatch(true);
      setActionLoading(false);
      setErrorMessage("");
      setSuccessMessage("");
      setScannedBatchData(null);

      const payload = parseQrText(decodedText);
      const batchNumber = payload.batch_number?.trim();

      if (!batchNumber) {
        throw new Error("В QR-коде не найден номер пачки batch_number");
      }

      const { data: batchData, error: batchError } = await supabase
        .from("production_batches")
        .select("*")
        .eq("batch_number", batchNumber)
        .maybeSingle();

      if (batchError) throw batchError;

      if (!batchData) {
        throw new Error(`Пачка ${batchNumber} не найдена в базе`);
      }

      const batch = batchData as BatchInfo;

      const [orderResult, operationsResult] = await Promise.all([
        supabase
          .from("production_orders")
          .select(
            `
            id,
            order_number,
            quantity,
            status,
            product:products (
              name,
              article
            )
          `
          )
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

      const order = (orderResult.data as ProductionOrderInfo | null) || null;
      const operations = (operationsResult.data as OperationInfo[]) || [];

      const currentOperationOrder = Number(batch.current_operation_order || 0);

      const operation =
        operations.find((item) => item.sort_order === currentOperationOrder) ||
        null;

      setScannedBatchData({
        batch,
        order,
        operation,
      });
      feedback(!operation || batch.status==="done" || batch.status==="cancelled" ? "error" : "success");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Не удалось обработать QR-код";

      scanError(message);
    } finally {
      setLoadingBatch(false);
    }
  }

  async function handleDecodedText(decodedText: string) {
    if (!decodedText.trim()) return;

    if (processingScanRef.current || lastScannedRef.current === decodedText) return;
    processingScanRef.current=true;
    lastScannedRef.current = decodedText;
    try {
    await pauseScannerAfterScan();
    const containerCode = decodedText.trim().replace(/^ERP:CONTAINER:/i, "");
    if (basketStepRef.current === "scan") {
      if (!/^K-\d{3,}$/.test(containerCode)) {
        const now=Date.now(),last=lastRejectedBasketRef.current;
        if(last.text!==decodedText||now-last.time>1800)scanError("Отсканируйте QR корзины K-001, K-002 или K-003.");
        lastRejectedBasketRef.current={text:decodedText,time:now};
        await resumeScanner();
        return;
      }
      lastRejectedBasketRef.current={text:"",time:0};
      setBasketCode(containerCode);
      changeBasketStep("ready");
      setErrorMessage("");
      feedback("success");
      return;
    }
    if (/^K-\d{3,}$/.test(containerCode)) {
      const {data,error}=await supabase.from("production_containers").select("batch_id").eq("code",containerCode).maybeSingle();
      if(error){scanError(error.message);return;}
      if(!data?.batch_id){scanError("Корзина свободна. Сначала отсканируйте пачку.");return;}
      const {data:batch,error:batchError}=await supabase.from("production_batches").select("batch_number").eq("id",data.batch_id).single();
      if(batchError){scanError(batchError.message);return;}
      await findBatchByQr(batch.batch_number);
      return;
    }
    await findBatchByQr(decodedText);
    } finally {processingScanRef.current=false;}
  }

  async function startScanner() {
    if (isStartingRef.current) return;

    try {
      isStartingRef.current = true;
      setErrorMessage("");
      setSuccessMessage("");
      setScannedBatchData(null);
      setIsStarting(true);
      lastScannedRef.current = "";

      await stopAndClearScanner();

      const scanner = await ensureScannerInstance();

      await scanner.start(
        { facingMode: "environment" },
        {
          fps: 10,
          qrbox: { width: 250, height: 250 },
          aspectRatio: 1,
        },
        (decodedText) => {
          handleDecodedText(decodedText);
        },
        () => {
          // промежуточные ошибки чтения игнорируем
        }
      );

      setIsScanning(true);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Не удалось запустить камеру";

      scanError(`Ошибка камеры: ${message}`);
      setIsScanning(false);
    } finally {
      isStartingRef.current = false;
      setIsStarting(false);
    }
  }

  async function handleCloseModal() {
    setScannedBatchData(null);
    changeBasketStep("none");
    setBasketCode("");
    // Keep the last error visible after dismissing the batch modal.
    setSuccessMessage("");
    await resumeScanner();
  }

  function handleContinueWork() {
    onTakenToWork?.();
  }

  async function handleTakeBatchToWork() {
    if (!scannedBatchData) return;

    const { batch, order, operation } = scannedBatchData;
    if ((operation?.operation_name === "Заготовка" || operation?.operation_name === "Стачивание") && basketStep === "none") {
      changeBasketStep("scan");
      setErrorMessage("");
      await resumeScanner();
      return;
    }
    if ((operation?.operation_name === "Заготовка" || operation?.operation_name === "Стачивание") && basketStep !== "ready") return;
    if (!operation) {
      scanError(
        "Не найдена операция для этой пачки. Проверь current_operation_order в production_batches."
      );
      return;
    }

    if (batch.status === "in_progress") {
      onTakenToWork?.();
      return;
    }

    if (batch.status === "done") {
      scanError("Эта пачка уже завершена на текущей операции.");
      return;
    }

    if (batch.status === "cancelled") {
      scanError("Эта пачка отменена. Продолжить работу нельзя.");
      return;
    }

    const totalQuantity = Number(batch.quantity || 0);
    const completedQuantity = Number(batch.completed_quantity || 0);
    const leftQuantity = Math.max(0, totalQuantity - completedQuantity);

    if (leftQuantity <= 0) {
      scanError("В этой пачке не осталось изделий для выполнения.");
      return;
    }

    if (!canResumeBatch(batch.status)) {
      scanError(
        `Пачку со статусом "${getStatusLabel(batch.status)}" нельзя взять в работу.`
      );
      return;
    }

    try {
      setActionLoading(true);
      setErrorMessage("");
      setSuccessMessage("");

      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;
      if(!user)throw Error("Войди в приложение.");
      const current=await readCurrent();
      if(!current.shiftOpen||current.paused||current.active)throw Error("Сначала проверь смену и заверши текущую операцию.");

      if (operation.operation_name === "Заготовка" || operation.operation_name === "Стачивание") {
        const method = operation.operation_name === "Заготовка" ? "assign_production_container" : "reserve_stitching_container";
        const {error:basketError}=await supabase.rpc(method,{p_batch_id:batch.id,p_code:basketCode});
        if(basketError) throw basketError;
      }
      const now = new Date().toISOString();

      const { error: batchError } = await supabase
        .from("production_batches")
        .update({
          status: "in_progress",
          assigned_user_id: user?.id || null,
          assigned_at: now,
          started_at: now,
        })
        .eq("id", batch.id);

      if (batchError) throw batchError;

      if (operation.status !== "in_progress") {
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
      }

      if (order?.status === "draft") {
        const { error: orderError } = await supabase
          .from("production_orders")
          .update({
            status: "in_progress",
          })
          .eq("id", order.id);

        if (orderError) throw orderError;
      }

      setSuccessMessage(
        batch.status === "partial"
          ? `Работа по пачке ${batch.batch_number} продолжена. Осталось: ${leftQuantity} шт.`
          : `Пачка ${batch.batch_number} взята в работу: ${operation.operation_name}`
      );

      onTakenToWork?.();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : error && typeof error === "object" && "message" in error
            ? String(error.message)
            : String(error || "Не удалось взять пачку в работу");

      scanError(message);
    } finally {
      setActionLoading(false);
    }
  }

  const modalBatch = scannedBatchData?.batch || null;
  const modalOperation = scannedBatchData?.operation || null;

  const batchQuantity = Number(modalBatch?.quantity || 0);
  const batchCompleted = Number(modalBatch?.completed_quantity || 0);
  const batchLeft = Math.max(0, batchQuantity - batchCompleted);

  const operationPricePerUnit = Number(modalOperation?.price_per_unit || 0);
  const plannedEarnedAmount = batchLeft * operationPricePerUnit;
  const plannedTimeMinutes = getPlannedTimeForQuantity(
    modalOperation,
    batchLeft,
    scannedBatchData?.order?.quantity
  );

  const canTakeModalBatch =
    !!modalOperation &&
    !!modalBatch &&
    canResumeBatch(modalBatch.status) &&
    batchLeft > 0;

  const canContinueModalBatch =
    !!modalOperation && !!modalBatch && modalBatch.status === "in_progress";

  useEffect(() => {
    // A restored scanner screen can open before the browser has accepted any user gesture.
    // Use the same deliberate activation as the FBO camera in that case.
    if (!needsCameraActivation) startScanner();

    return () => {
      stopAndClearScanner().catch(() => {});
    };
  }, []);

  const basketScanActive = basketStep === "scan" && !!scannedBatchData;
  const scanInstruction = basketScanActive
    ? scannedBatchData.operation?.operation_name === "Стачивание"
      ? "Сканируй свободную корзину для стачанных деталей"
      : "Сканируй корзину для заготовок"
    : "Сканируй QR-код пачки";

  return (
    <section
      aria-label="Сканер QR"
      style={{
        background: "#ffffff",
        borderRadius: 16,
        padding: 8,
        border: "1px solid #e5e7eb",
      }}
    >
      <div style={{ width: "100%", maxWidth: 520, marginBottom: 12 }}>
        <div
          role="status"
          style={{
            margin: "0 0 8px",
            padding: "6px 8px",
            fontSize: 14,
            lineHeight: 1.35,
            color: "#0f172a",
            background: "#eff6ff",
            borderRadius: 10,
          }}
        >
          <strong>{scanInstruction}</strong>
          {basketScanActive && (
            <span style={{ display: "block", color: "#475569" }}>
              Пачка {scannedBatchData.batch.batch_number}
            </span>
          )}
        </div>
        <div
          id={scannerRegionId}
          style={{
            width: "100%",
            minHeight: "min(360px, calc(100vw - 36px))",
            borderRadius: 14,
            border: "2px solid #cbd5e1",
            background: "#0f172a",
            overflow: "hidden",
            position: "relative",
          }}
        />

        {needsCameraActivation && <button type="button" style={{marginTop:8,padding:10,borderRadius:8,border:"1px solid #cbd5e1",background:"#fff",fontWeight:700}} onClick={()=>{setNeedsCameraActivation(false);void unlockScanFeedback();void startScanner();}}>Включить камеру</button>}
        {soundUnavailable && <button type="button" style={{marginTop:6,padding:8,borderRadius:8,border:"1px solid #cbd5e1",background:"#fff"}} onClick={()=>void unlockScanFeedback().then(ok=>{setSoundUnavailable(!ok);if(ok)feedback("success");})}>Включить звук сканера</button>}
        {vibrationDiagnostics()}
        {scanVibrationResult&&<small role="status" style={{display:"block",color:"#475569",marginTop:4}}>Скан: {scanVibrationResult}</small>}
        {!isScanning && !needsCameraActivation && (
          <div role="status" style={{ marginTop: 8, color: "#475569", fontSize: 14 }}>
            {isStarting ? "Запускаю камеру…" : "Камера остановлена."}
          </div>
        )}
      </div>

      {loadingBatch && (
        <div
          style={{
            padding: 16,
            borderRadius: 14,
            background: "#eff6ff",
            border: "1px solid #bfdbfe",
            color: "#1d4ed8",
            fontWeight: 700,
            marginBottom: 12,
          }}
        >
          Ищу пачку в базе...
        </div>
      )}

      {successMessage && (
        <div
          style={{
            padding: 16,
            borderRadius: 14,
            background: "#dcfce7",
            border: "1px solid #86efac",
            color: "#166534",
            fontWeight: 700,
            wordBreak: "break-word",
            marginBottom: 12,
          }}
        >
          {successMessage}
        </div>
      )}

      {errorMessage && (
        <div
          style={{
            padding: 16,
            borderRadius: 14,
            background: "#fef2f2",
            border: "1px solid #fecaca",
            color: "#991b1b",
            wordBreak: "break-word",
            lineHeight: 1.5,
          }}
        >
          {errorMessage}
        </div>
      )}

      {basketStep === "scan" && scannedBatchData && (
        <button
          type="button"
          onClick={() => {
            changeBasketStep("none");
            void pauseScannerAfterScan();
          }}
          style={{
            padding: 13,
            width: "100%",
            maxWidth: 520,
            borderRadius: 14,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            color: "#334155",
            fontWeight: 800,
            marginBottom: 12,
          }}
        >
          Отмена
        </button>
      )}
      {scannedBatchData && modalBatch && basketStep !== "scan" && (
        <div
          onClick={handleCloseModal}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 10000,
            background: "rgba(15, 23, 42, 0.45)",
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "center",
            padding: 0,
            animation: "fadeIn 0.18s ease-out",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: 620,
              maxHeight: "88vh",
              background: "#ffffff",
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 18,
              border: "1px solid #bfdbfe",
              boxShadow: "0 -16px 40px rgba(15, 23, 42, 0.25)",
              display: "flex",
              flexDirection: "column",
              gap: 12,
              animation: "slideUp 0.22s ease-out",
            }}
          >
            <style>
              {`
                @keyframes fadeIn {
                  from { opacity: 0; }
                  to { opacity: 1; }
                }

                @keyframes slideUp {
                  from {
                    transform: translateY(40px);
                    opacity: 0.7;
                  }
                  to {
                    transform: translateY(0);
                    opacity: 1;
                  }
                }
              `}
            </style>

            <div
              style={{
                width: 52,
                height: 5,
                borderRadius: 999,
                background: "#cbd5e1",
                alignSelf: "center",
                marginBottom: 4,
              }}
            />

            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                gap: 12,
                alignItems: "flex-start",
              }}
            >
              <div>
                <div
                  style={{
                    fontSize: 20,
                    fontWeight: 900,
                    color: "#111827",
                  }}
                >
                  QR успешно прочитан
                </div>

                <div style={{ marginTop: 4, color: "#64748b", fontSize: 14 }}>
                  Пачка {modalBatch.batch_number}
                </div>
              </div>

              <button
                onClick={handleCloseModal}
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 12,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  cursor: "pointer",
                  fontSize: 20,
                  color: "#0f172a",
                  flexShrink: 0,
                }}
              >
                ×
              </button>
            </div>

            {scanVibrationResult&&<small role="status" style={{color:"#475569"}}>Скан: {scanVibrationResult}</small>}
            {vibrationDiagnostics()}
            {errorMessage && (
              <div role="alert" style={{padding:14,background:"#fef2f2",border:"2px solid #ef4444",borderRadius:12,color:"#991b1b",fontWeight:800,wordBreak:"break-word",flexShrink:0,position:"sticky",top:0,zIndex:2}}>
                Ошибка запуска: {errorMessage}
              </div>
            )}
            {basketStep === "ready" && <div style={{padding:14,background:"#dcfce7",borderRadius:14,fontWeight:900}}>Корзина {basketCode} выбрана. Таймер ещё не запущен.</div>}
            {modalOperation && (
              <div
                style={{
                  background: "linear-gradient(135deg, #dcfce7 0%, #f0fdf4 100%)",
                  border: "1px solid #86efac",
                  borderRadius: 20,
                  padding: 16,
                  display: "grid",
                  gap: 12,
                  boxShadow: "0 12px 26px rgba(22, 163, 74, 0.12)",
                }}
              >
                <div>
                  <div
                    style={{
                      fontSize: 13,
                      color: "#166534",
                      fontWeight: 900,
                      textTransform: "uppercase",
                      letterSpacing: 0.4,
                    }}
                  >
                    Заработок за операцию
                  </div>

                  <div
                    style={{
                      marginTop: 4,
                      fontSize: 42,
                      lineHeight: 1,
                      color: "#15803d",
                      fontWeight: 950,
                    }}
                  >
                    {formatMoney(plannedEarnedAmount)}
                  </div>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      background: "#ffffff",
                      border: "1px solid #bbf7d0",
                      borderRadius: 14,
                      padding: 12,
                    }}
                  >
                    <div style={{ fontSize: 12, color: "#64748b", fontWeight: 800 }}>
                      Плановое время
                    </div>
                    <div
                      style={{
                        marginTop: 4,
                        fontSize: 18,
                        color: "#111827",
                        fontWeight: 900,
                      }}
                    >
                      {formatPlannedTime(plannedTimeMinutes)}
                    </div>
                  </div>

                  <div
                    style={{
                      background: "#ffffff",
                      border: "1px solid #bbf7d0",
                      borderRadius: 14,
                      padding: 12,
                    }}
                  >
                    <div style={{ fontSize: 12, color: "#64748b", fontWeight: 800 }}>
                      Осталось сделать
                    </div>
                    <div
                      style={{
                        marginTop: 4,
                        fontSize: 18,
                        color: "#111827",
                        fontWeight: 900,
                      }}
                    >
                      {batchLeft} шт
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    padding: 12,
                    borderRadius: 14,
                    background: "#ffffff",
                    border: "1px solid #bbf7d0",
                    color: "#0f172a",
                    fontWeight: 900,
                    lineHeight: 1.35,
                  }}
                >
                  {modalOperation.sort_order}. {modalOperation.operation_name}
                </div>
              </div>
            )}

            <div
              style={{
                overflowY: "auto",
                display: "grid",
                gap: 10,
                paddingRight: 2,
              }}
            >
              <CompactRow
                label="Заказ"
                value={scannedBatchData.order?.order_number || "—"}
              />

              <CompactRow
                label="Изделие"
                value={
                  modalBatch.product_name ||
                  scannedBatchData.order?.product?.name ||
                  "—"
                }
              />

              <CompactRow
                label="Артикул"
                value={
                  modalBatch.product_article ||
                  scannedBatchData.order?.product?.article ||
                  "—"
                }
              />

              <CompactRow label="Цвет" value={modalBatch.color_name || "—"} />

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(3, 1fr)",
                  gap: 8,
                }}
              >
                <MiniBox label="Всего" value={`${batchQuantity} шт`} />
                <MiniBox label="Сделано" value={`${batchCompleted} шт`} />
                <MiniBox label="Осталось" value={`${batchLeft} шт`} />
              </div>

              <CompactRow
                label="Статус пачки"
                value={getStatusLabel(modalBatch.status)}
              />

              <CompactRow
                label="Операция"
                value={
                  modalOperation
                    ? `${modalOperation.sort_order}. ${modalOperation.operation_name}`
                    : "операция не найдена"
                }
              />

              {!modalOperation && (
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
                  Не найдена операция для этой пачки.
                </div>
              )}

              {modalBatch.status === "in_progress" && (
                <div
                  style={{
                    padding: 14,
                    borderRadius: 14,
                    background: "#eff6ff",
                    border: "1px solid #bfdbfe",
                    color: "#1d4ed8",
                    fontWeight: 700,
                  }}
                >
                  Эта пачка уже находится в работе. Можно перейти к продолжению
                  работы.
                </div>
              )}

              {modalBatch.status === "partial" && (
                <div
                  style={{
                    padding: 14,
                    borderRadius: 14,
                    background: "#fffbeb",
                    border: "1px solid #fde68a",
                    color: "#92400e",
                    fontWeight: 700,
                  }}
                >
                  Эта пачка выполнена частично. Можно продолжить работу:
                  осталось {batchLeft} шт.
                </div>
              )}

              {modalBatch.status === "done" && (
                <div
                  style={{
                    padding: 14,
                    borderRadius: 14,
                    background: "#f0fdf4",
                    border: "1px solid #86efac",
                    color: "#166534",
                    fontWeight: 700,
                  }}
                >
                  Эта пачка уже завершена на текущей операции.
                </div>
              )}

              {modalBatch.status === "cancelled" && (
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
                  Эта пачка отменена. Продолжить работу нельзя.
                </div>
              )}
            </div>

            {canContinueModalBatch && (
              <button
                onClick={handleContinueWork}
                style={{
                  border: "none",
                  borderRadius: 16,
                  padding: "17px 18px",
                  background: "#16a34a",
                  color: "#ffffff",
                  fontWeight: 900,
                  cursor: "pointer",
                  width: "100%",
                  fontSize: 17,
                  flexShrink: 0,
                  boxShadow: "0 10px 22px rgba(22, 163, 74, 0.25)",
                }}
              >
                Продолжить работу
              </button>
            )}

            {canTakeModalBatch && (
              <button
                onClick={handleTakeBatchToWork}
                disabled={actionLoading}
                style={{
                  border: "none",
                  borderRadius: 16,
                  padding: "17px 18px",
                  background: actionLoading ? "#93c5fd" : "#2563eb",
                  color: "#ffffff",
                  fontWeight: 900,
                  cursor: actionLoading ? "default" : "pointer",
                  width: "100%",
                  fontSize: 17,
                  flexShrink: 0,
                  boxShadow: "0 10px 22px rgba(37, 99, 235, 0.25)",
                }}
              >
                {actionLoading
                  ? "Сохраняю..."
                  : basketStep === "ready" ? "НАЧАТЬ РАБОТУ" : "Да, взять в работу"}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function CompactRow({ label, value }: { label: string; value: string }) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        gap: 12,
        alignItems: "center",
        background: "#f8fbff",
        border: "1px solid #e0edff",
        borderRadius: 14,
        padding: "12px 14px",
      }}
    >
      <div style={{ color: "#64748b", fontSize: 14 }}>{label}</div>
      <div
        style={{
          color: "#111827",
          fontWeight: 800,
          textAlign: "right",
          wordBreak: "break-word",
        }}
      >
        {value}
      </div>
    </div>
  );
}

function MiniBox({ label, value }: { label: string; value: string }) {
  return (
    <div
      style={{
        background: "#eff6ff",
        borderRadius: 14,
        padding: 12,
        textAlign: "center",
      }}
    >
      <div style={{ fontSize: 12, color: "#64748b" }}>{label}</div>
      <div
        style={{
          marginTop: 4,
          fontWeight: 900,
          color: "#111827",
          fontSize: 16,
        }}
      >
        {value}
      </div>
    </div>
  );
}