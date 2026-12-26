import {loadChzPlanQuote,CHZ_DYNAMIC_PR_ENABLED,type ChzPlanQuote} from "../../integrations/chzWalletPricing";
import { supabase } from "../../supabase";
import type {
  ConsumablePrice,
  MaterialPrice,
  ProductItem,
  ProductionConsumableRequirement,
  ProductionMaterialRequirement,
  ProductionStockCheckResult,
  TechCardConsumable,
  TechCardItem,
  TechCardMaterial,
  TechCardOperation,
} from "./productionTypes";
import {
  convertProductionUnitsToStockUnits,
  formatQuantity,
} from "./productionUtils";

export type FabricSource = "sleeve" | "roll";

export type CreateProductionOrderInput = {
  product: ProductItem;
  techCard: TechCardItem;
  quantity: number;
  comment?: string | null;
  productionPlanItemId?: string | null;
  fabricSource?: FabricSource;
};

export type CreateProductionOrderResult = {
  orderId: string;
  orderNumber: string;
};

type AtomicPrRequest={key:string;requestId:string;order:Record<string,unknown>;quote:ChzPlanQuote;fabricSource:FabricSource};
// Only active during a future explicit pilot. Never store private form data in localStorage.
// If transport outcome is unclear, same form retries the same UUID and unchanged payload.
let pendingAtomicPr:AtomicPrRequest|null=null;
let atomicCreateInFlight=false;
async function createAtomicPilot(request:AtomicPrRequest):Promise<CreateProductionOrderResult>{
  pendingAtomicPr=request;
  const uncertain=()=>new Error(`Результат создания ${request.order.order_number} не подтверждён. Повторите ту же форму для проверки; перед перезагрузкой проверьте список нарядов.`);
  let reply;
  try{reply=await supabase.rpc("chz_wallet_create_order_atomic_v2",{
    p_order:request.order,p_quote:request.quote,p_request_id:request.requestId,p_fabric_source:request.fabricSource,
  });}catch{throw uncertain()}
  const {data,error}=reply;
  if(error){
    const definite=/^(P0001|22[0-9A-Z]{3}|23[0-9A-Z]{3}|42501|40[0-9A-Z]{3})$/.test(String(error.code||""));
    if(definite)pendingAtomicPr=null;
    throw definite?new Error(String(error.message)):uncertain();
  }
  if(!data?.id||data.order_number!==request.order.order_number)throw new Error(`Не получено подтверждение наряда ${request.order.order_number}. Повторите ту же форму.`);
  pendingAtomicPr=null;
  return {orderId:String(data.id),orderNumber:String(data.order_number)};
}
export async function createProductionOrder(input:CreateProductionOrderInput):Promise<CreateProductionOrderResult>{
  if(!CHZ_DYNAMIC_PR_ENABLED)return createProductionOrderInternal(input);
  if(atomicCreateInFlight)throw new Error("Предыдущий запрос создания наряда ещё выполняется.");
  atomicCreateInFlight=true;
  try{return await createProductionOrderInternal(input)}finally{atomicCreateInFlight=false}
}
async function createProductionOrderInternal({
  product,
  techCard,
  quantity,
  comment,
  productionPlanItemId = null,
  fabricSource = "sleeve",
}: CreateProductionOrderInput): Promise<CreateProductionOrderResult> {
  const orderQuantity = Number(quantity);
  const atomicKey=JSON.stringify([product.id,techCard.id,orderQuantity,comment?.trim()||"",productionPlanItemId,fabricSource]);
  if(CHZ_DYNAMIC_PR_ENABLED&&pendingAtomicPr){
    if(pendingAtomicPr.key!==atomicKey)throw new Error(`Сначала проверьте результат предыдущего наряда ${pendingAtomicPr.order.order_number}; не создавайте новый до сверки.`);
    return createAtomicPilot(pendingAtomicPr);
  }

  if (!Number.isFinite(orderQuantity) || orderQuantity <= 0) {
    throw new Error("Укажи количество больше 0");
  }

  const orderNumber = `PR-${String(Date.now()).slice(-6)}`;

  const [
    techMaterialsResult,
    techConsumablesResult,
    techOperationsResult,
  ] = await Promise.all([
    supabase
      .from("tech_card_materials")
      .select("*")
      .eq("tech_card_id", techCard.id),

    supabase
      .from("tech_card_consumables")
      .select("*")
      .eq("tech_card_id", techCard.id),

    supabase
      .from("tech_card_operations")
      .select("*")
      .eq("tech_card_id", techCard.id)
      .order("sort_order", { ascending: true }),
  ]);

  if (techMaterialsResult.error) throw techMaterialsResult.error;
  if (techConsumablesResult.error) throw techConsumablesResult.error;
  if (techOperationsResult.error) throw techOperationsResult.error;

  const markingQuote = await loadChzPlanQuote(product.id, techCard.id, orderQuantity);
  const techMaterials = (techMaterialsResult.data as TechCardMaterial[]) || [];

  // The tech card remains unchanged. Material selection affects only this
  // production order, its reservations, costing and subsequent write-offs.
  let selectedMaterials: TechCardMaterial[] = techMaterials;
  let selectedFabricLabel = "Рукав (по техкарте)";
  if (fabricSource === "roll") {
    const { data: blackFabrics, error: fabricLookupError } = await supabase
      .from("materials")
      .select("id, article, name, is_active")
      .in("article", ["кулирка-черный", "кулирка-черный-рулон-185-190"]);
    if (fabricLookupError) throw fabricLookupError;
    const sleeve = (blackFabrics || []).find((m) => m.article === "кулирка-черный" && m.is_active);
    const roll = (blackFabrics || []).find((m) => m.article === "кулирка-черный-рулон-185-190" && m.is_active);
    if (!sleeve || !roll) throw new Error("Рукав или рулон чёрной кулирки не найден в справочнике.");
    if (techMaterials.filter((m) => m.material_id === sleeve.id).length !== 1) {
      throw new Error("Выбор рулона разрешён только для техкарты с одной позицией чёрного рукава.");
    }
    selectedMaterials = techMaterials.map((item) =>
      item.material_id === sleeve.id
        ? { ...item, material_id: roll.id }
        : item,
    );
    selectedFabricLabel = "Рулон 185 см, 190 г/м²";
  } else if (fabricSource !== "sleeve") {
    throw new Error("Неизвестный тип ткани для запуска.");
  }

  const techConsumables =
    (techConsumablesResult.data as TechCardConsumable[]) || [];
  const techOperations =
    (techOperationsResult.data as TechCardOperation[]) || [];

  const { data: stockCheckData, error: stockCheckError } = await supabase.rpc(
    "check_production_stock",
    {
      p_tech_card_id: techCard.id,
      p_order_quantity: orderQuantity,
    },
  );

  if (stockCheckError) throw stockCheckError;

  // For a roll order, the legacy checker still examines the sleeve in the
  // original tech card. Replace only that material's check, keeping all
  // consumable checks and checks for other materials as they were.
  let stockResults = (stockCheckData as ProductionStockCheckResult[]) || [];
  if (fabricSource === "roll") {
    const oldMaterial = techMaterials.find((m) =>
      !selectedMaterials.some((selected) => selected.material_id === m.material_id)
    );
    const newMaterial = selectedMaterials.find((m) =>
      !techMaterials.some((original) => original.material_id === m.material_id)
    );
    if (!oldMaterial || !newMaterial) throw new Error("Не удалось определить заменяемую ткань.");
    const { data: inventory, error: inventoryError } = await supabase
      .from("stock_available")
      .select("quantity_available")
      .eq("item_type", "material")
      .eq("material_id", newMaterial.material_id);
    if (inventoryError) throw inventoryError;
    const { data: rollDetails, error: rollDetailsError } = await supabase
      .from("materials")
      .select("production_units_per_purchase_unit")
      .eq("id", newMaterial.material_id)
      .single();
    if (rollDetailsError) throw rollDetailsError;
    const conversion = Number(rollDetails?.production_units_per_purchase_unit);
    if (!Number.isFinite(conversion) || conversion <= 0) {
      throw new Error("У рулона не настроен перевод килограммов в погонные метры.");
    }
    const availableStock = (inventory || []).reduce(
      (sum, row) => sum + Number(row.quantity_available || 0), 0,
    );
    const requiredMetres = Number(newMaterial.quantity) * orderQuantity;
    const availableMetres = availableStock * conversion;
    stockResults = stockResults.filter(
      (item) => !(item.item_type === "material" && item.item_id === oldMaterial.material_id),
    );
    stockResults.push({
      item_type: "material",
      item_id: newMaterial.material_id,
      item_name: selectedFabricLabel,
      required_quantity: requiredMetres,
      available_quantity: availableMetres,
      missing_quantity: Math.max(0, requiredMetres - availableMetres),
    });
  }

  const stockShortages = stockResults.filter(
    (item) => Number(item.missing_quantity || 0) > 0,
  );

  if (stockShortages.length > 0) {
    throw new Error(
      `Недостаточно остатков для запуска производства: ${stockShortages
        .map(
          (item) =>
            `${item.item_name}: нужно ${formatQuantity(
              Number(item.required_quantity || 0),
            )}, доступно ${formatQuantity(
              Number(item.available_quantity || 0),
            )}`,
        )
        .join("; ")}`,
    );
  }

  const materialIds = selectedMaterials.map((item) => item.material_id);
  const consumableIds = techConsumables.map((item) => item.consumable_id);

  const [materialsPricesResult, consumablesPricesResult] = await Promise.all([
    materialIds.length > 0
      ? supabase
          .from("materials")
          .select("id, name, default_price, production_units_per_purchase_unit")
          .in("id", materialIds)
      : Promise.resolve({ data: [], error: null }),

    consumableIds.length > 0
      ? supabase
          .from("consumables")
          .select("id, name, default_price")
          .in("id", consumableIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (materialsPricesResult.error) throw materialsPricesResult.error;
  if (consumablesPricesResult.error) throw consumablesPricesResult.error;

  const materialPrices = (materialsPricesResult.data as MaterialPrice[]) || [];
  const consumablePrices =
    (consumablesPricesResult.data as ConsumablePrice[]) || [];

  const materialPriceMap = new Map(
    materialPrices.map((item) => [item.id, Number(item.default_price || 0)]),
  );
  const consumablePriceMap = new Map(
    consumablePrices.map((item) => [
      item.id,
      Number(item.default_price || 0),
    ]),
  );
  const materialInfoMap = new Map(
    materialPrices.map((item) => [item.id, item]),
  );
  const consumableInfoMap = new Map(
    consumablePrices.map((item) => [item.id, item]),
  );

  const materialStockRequirements: ProductionMaterialRequirement[] =
    selectedMaterials.map((item) => {
      const materialInfo = materialInfoMap.get(item.material_id);
      const requiredProductionQuantity =
        Number(item.quantity || 0) * orderQuantity;
      const requiredStockQuantity = convertProductionUnitsToStockUnits(
        requiredProductionQuantity,
        materialInfo?.production_units_per_purchase_unit,
      );

      return {
        item_type: "material",
        material_id: item.material_id,
        quantity: requiredStockQuantity,
        name: materialInfo?.name || "Материал",
      };
    });

  const consumableStockRequirements: ProductionConsumableRequirement[] =
    techConsumables.map((item) => {
      const consumableInfo = consumableInfoMap.get(item.consumable_id);

      return {
        item_type: "consumable",
        consumable_id: item.consumable_id,
        quantity: Number(item.quantity || 0) * orderQuantity,
        name: consumableInfo?.name || "Расходник",
      };
    });

  const plannedMaterialsCost = selectedMaterials.reduce((sum, item) => {
    const price = materialPriceMap.get(item.material_id) || 0;
    const materialInfo = materialInfoMap.get(item.material_id);
    const productionUnitsPerPurchaseUnit = Number(
      materialInfo?.production_units_per_purchase_unit || 0,
    );
    const totalProductionQuantity = Number(item.quantity || 0) * orderQuantity;
    const totalPurchaseQuantity =
      productionUnitsPerPurchaseUnit > 0
        ? totalProductionQuantity / productionUnitsPerPurchaseUnit
        : totalProductionQuantity;

    return sum + totalPurchaseQuantity * price;
  }, 0);

  // For new cutover PR only, replace the already included nominal line; no duplicate cost.
  // A verified policy with no reusable line adds virtual marking cost without stock reservation.
  let markingExtra = 0;
  if (markingQuote?.kind === "marked") {
    if (markingQuote.consumableId) {
      const rows = techConsumables.filter(x => x.consumable_id === markingQuote.consumableId);
      if (rows.length !== 1 || Number(rows[0].quantity) * orderQuantity !== markingQuote.qty) {
        throw new Error("Строка КМ не соответствует подтверждённому числу кодов.");
      }
      consumablePriceMap.set(markingQuote.consumableId, markingQuote.unitKopecks / 100);
    } else {
      markingExtra = markingQuote.plannedKopecks / 100;
    }
  }
  const plannedConsumablesCost = markingExtra + techConsumables.reduce((sum, item) => {
    const price = consumablePriceMap.get(item.consumable_id) || 0;
    return sum + Number(item.quantity || 0) * orderQuantity * price;
  }, 0);

  const plannedOperationsCost = techOperations.reduce((sum, item) => {
    return sum + Number(item.price || 0) * orderQuantity;
  }, 0);

  const plannedTimeMin = techOperations.reduce((sum, item) => {
    return sum + Number(item.planned_time_min || 0) * orderQuantity;
  }, 0);

  const plannedTotalCost =
    plannedMaterialsCost + plannedConsumablesCost + plannedOperationsCost;

  const orderInsert = {
      product_id: product.id,
      tech_card_id: techCard.id,
      production_plan_item_id: productionPlanItemId,
      order_number: orderNumber,
      quantity: orderQuantity,
      status: "draft",
      comment: [comment?.trim(), fabricSource === "roll"
        ? `Ткань: ${selectedFabricLabel}; расход по техкарте`
        : null].filter(Boolean).join("\n") || null,
      planned_materials_cost: plannedMaterialsCost,
      planned_consumables_cost: plannedConsumablesCost,
      planned_operations_cost: plannedOperationsCost,
      planned_total_cost: plannedTotalCost,
      planned_time_min: plannedTimeMin,
    };
  // Pilot-only: the atomic server command writes PR, snapshot, children and reservations;
  // never follow it with legacy child inserts. Virtual cost routing is not admitted in the pilot.
  if(markingQuote?.kind==="marked"){
    if(!markingQuote.consumableId)throw new Error("Виртуальная строка маркировки ещё не подключена к пилоту сохранения себестоимости.");
    return createAtomicPilot({key:atomicKey,requestId:crypto.randomUUID(),order:orderInsert,quote:markingQuote,fabricSource});
  }
  // Disabled/outside-pilot: keep original create sequence unchanged.
  const { data: createdOrder, error: createOrderError } =
    await supabase.from("production_orders").insert(orderInsert).select().single();

  if (createOrderError) throw createOrderError;

  const orderId = createdOrder.id as string;

  const orderMaterials = selectedMaterials.map((item) => {
    const price = materialPriceMap.get(item.material_id) || 0;
    const totalQuantity = Number(item.quantity || 0) * orderQuantity;

    return {
      production_order_id: orderId,
      material_id: item.material_id,
      quantity_per_unit: item.quantity,
      total_quantity: totalQuantity,
      planned_price: price,
      planned_total:
        (Number(item.quantity || 0) * orderQuantity) /
          Number(
            materialInfoMap.get(item.material_id)
              ?.production_units_per_purchase_unit || 1,
          ) *
        price,
      comment: fabricSource === "roll"
        ? [item.comment, `Источник: ${selectedFabricLabel}; расход по техкарте ${Number(item.quantity)} пог. м/шт.`].filter(Boolean).join("; ")
        : item.comment,
    };
  });

  const orderConsumables = techConsumables.map((item) => {
    const price = consumablePriceMap.get(item.consumable_id) || 0;
    const totalQuantity = Number(item.quantity || 0) * orderQuantity;

    return {
      production_order_id: orderId,
      consumable_id: item.consumable_id,
      quantity_per_unit: item.quantity,
      total_quantity: totalQuantity,
      planned_price: price,
      planned_total: totalQuantity * price,
      comment: item.comment,
    };
  });

  const orderOperations = techOperations.map((item) => {
    const timePerUnit = Number(item.planned_time_min || 0);
    const pricePerUnit = Number(item.price || 0);

    return {
      production_order_id: orderId,
      operation_name: item.operation_name,
      sort_order: item.sort_order,
      planned_time_min_per_unit: timePerUnit,
      planned_total_time_min: timePerUnit * orderQuantity,
      price_per_unit: pricePerUnit,
      planned_total_price: pricePerUnit * orderQuantity,
      status: "pending",
      completed_quantity: 0,
      comment: item.comment,
    };
  });

  if (orderMaterials.length > 0) {
    const { error } = await supabase
      .from("production_order_materials")
      .insert(orderMaterials);

    if (error) throw error;
  }

  if (orderConsumables.length > 0) {
    const { error } = await supabase
      .from("production_order_consumables")
      .insert(orderConsumables);

    if (error) throw error;
  }

  if (orderOperations.length > 0) {
    const { error } = await supabase
      .from("production_order_operations")
      .insert(orderOperations);

    if (error) throw error;
  }

  const stockReservationRows = [
    ...materialStockRequirements.map((item) => ({
      source_document_type: "production_order",
      source_document_id: orderId,
      production_order_id: orderId,
      item_type: "material",
      material_id: item.material_id,
      product_id: null,
      consumable_id: null,
      quantity: item.quantity,
      status: "active",
      created_at: new Date().toISOString(),
    })),
    ...consumableStockRequirements.map((item) => ({
      source_document_type: "production_order",
      source_document_id: orderId,
      production_order_id: orderId,
      item_type: "consumable",
      material_id: null,
      product_id: null,
      consumable_id: item.consumable_id,
      quantity: item.quantity,
      status: "active",
      created_at: new Date().toISOString(),
    })),
  ].filter((item) => Number(item.quantity || 0) > 0);

  if (stockReservationRows.length > 0) {
    const { error: reservationError } = await supabase
      .from("stock_reservations")
      .insert(stockReservationRows);

    if (reservationError) throw reservationError;

    const { error: reserveOrderError } = await supabase
      .from("production_orders")
      .update({
        materials_reserved_at: new Date().toISOString(),
      })
      .eq("id", orderId);

    if (reserveOrderError) throw reserveOrderError;
  }

  return { orderId, orderNumber };
}
