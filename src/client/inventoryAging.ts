export type AgingClass = "fast" | "normal" | "slow" | "critical";

export interface AgingThresholds {
  fastMaxDays: number;
  normalMaxDays: number;
  slowMaxDays: number;
}

export const DEFAULT_AGING_THRESHOLDS: AgingThresholds = {
  fastMaxDays: 30,
  normalMaxDays: 60,
  slowMaxDays: 90,
};

export interface InventoryAgingRow {
  item: any;
  itemCode: string;
  quantityNum: number;
  unitCostMinor: number;
  stockValueMinor: number;
  currency: string;
  lastMovementAt: string | null;
  daysInStock: number;
  agingClass: AgingClass;
  turnoverRatio: number;
  outboundCount: number;
  recommendedActionEn: string;
  recommendedActionAr: string;
}

export interface InventoryAgingSummary {
  totalSkus: number;
  fastCount: number;
  normalCount: number;
  slowCount: number;
  criticalCount: number;
  totalValueMinor: number;
  valueAtRiskMinor: number;
  valueByClass: Record<AgingClass, number>;
  countByClass: Record<AgingClass, number>;
  currency: string;
}

export function classifyAgingDays(
  days: number,
  thresholds: AgingThresholds = DEFAULT_AGING_THRESHOLDS,
): AgingClass {
  const safeDays = Math.max(0, Number.isFinite(days) ? days : 0);
  if (safeDays <= thresholds.fastMaxDays) return "fast";
  if (safeDays <= thresholds.normalMaxDays) return "normal";
  if (safeDays <= thresholds.slowMaxDays) return "slow";
  return "critical";
}

export function computeInventoryAging(
  items: any[],
  movements: any[],
  thresholds: AgingThresholds = DEFAULT_AGING_THRESHOLDS,
  nowMs: number = Date.now(),
): { rows: InventoryAgingRow[]; summary: InventoryAgingSummary } {
  const safeThresholds: AgingThresholds = {
    fastMaxDays: Math.max(1, Math.round(thresholds.fastMaxDays || 30)),
    normalMaxDays: Math.max(
      Math.round(thresholds.fastMaxDays || 30) + 1,
      Math.round(thresholds.normalMaxDays || 60),
    ),
    slowMaxDays: Math.max(
      Math.round(thresholds.normalMaxDays || 60) + 1,
      Math.round(thresholds.slowMaxDays || 90),
    ),
  };

  // Index movements by inventoryItemId (or itemId/name fallback)
  const latestMoveByItem = new Map<string, number>();
  const outboundQtyByItem = new Map<string, number>();
  const outboundCountByItem = new Map<string, number>();

  for (const mv of movements || []) {
    const key = String(mv.inventoryItemId || mv.itemId || mv.inventory_item_id || "");
    if (!key) continue;
    const ts = mv.createdAt ? new Date(mv.createdAt).getTime() : NaN;
    if (Number.isFinite(ts)) {
      const prev = latestMoveByItem.get(key) ?? 0;
      if (ts > prev) latestMoveByItem.set(key, ts);
    }
    const delta = Number(mv.delta ?? 0);
    if (Number.isFinite(delta) && delta < 0) {
      outboundQtyByItem.set(key, (outboundQtyByItem.get(key) || 0) + Math.abs(delta));
      outboundCountByItem.set(key, (outboundCountByItem.get(key) || 0) + 1);
    }
  }

  const countByClass: Record<AgingClass, number> = { fast: 0, normal: 0, slow: 0, critical: 0 };
  const valueByClass: Record<AgingClass, number> = { fast: 0, normal: 0, slow: 0, critical: 0 };
  let totalValueMinor = 0;
  let valueAtRiskMinor = 0;
  let primaryCurrency = "EGP";

  const rows: InventoryAgingRow[] = (items || []).map((item, idx) => {
    const idKey = String(item.id || "");
    const qtyNum = Math.max(0, Number(item.quantity ?? 0) || 0);
    const unitCostMinor = item.costMinor != null ? Math.max(0, Number(item.costMinor) || 0) : 0;
    const stockValueMinor = Math.round(qtyNum * unitCostMinor);
    const currency = String(item.costCurrency || "EGP");
    if (idx === 0 && currency) primaryCurrency = currency;

    const latestMoveMs = latestMoveByItem.get(idKey);
    const fallbackMs = item.updatedAt
      ? new Date(item.updatedAt).getTime()
      : item.createdAt
        ? new Date(item.createdAt).getTime()
        : NaN;
    const refMs = Number.isFinite(latestMoveMs)
      ? latestMoveMs!
      : Number.isFinite(fallbackMs)
        ? fallbackMs
        : nowMs;
    const daysInStock = Math.max(0, Math.floor((nowMs - refMs) / 86_400_000));
    const agingClass = classifyAgingDays(daysInStock, safeThresholds);

    const outboundQty = outboundQtyByItem.get(idKey) || 0;
    const outboundCount = outboundCountByItem.get(idKey) || 0;
    const avgBase = qtyNum > 0 ? qtyNum : outboundQty > 0 ? outboundQty : 1;
    const turnoverRatio = outboundQty > 0 ? Number((outboundQty / avgBase).toFixed(1)) : 0;

    let recommendedActionEn = "Maintain Stock";
    let recommendedActionAr = "الحفاظ على الرصيد";
    if (qtyNum <= 0) {
      recommendedActionEn = "Restock Immediately";
      recommendedActionAr = "إعادة التوريد فوراً";
    } else if (item.belowReorder) {
      recommendedActionEn = "Reorder as Needed";
      recommendedActionAr = "إعادة الطلب قريباً";
    } else if (agingClass === "fast") {
      recommendedActionEn = "Reorder as Needed";
      recommendedActionAr = "إعادة الطلب حسب الاستهلاك";
    } else if (agingClass === "normal") {
      recommendedActionEn = "Monitor Level";
      recommendedActionAr = "مراقبة الرصيد";
    } else if (agingClass === "slow") {
      recommendedActionEn = "Review Demand";
      recommendedActionAr = "مراجعة الطلب وتقليل التوريد";
    } else {
      recommendedActionEn = "Promote / Liquidate";
      recommendedActionAr = "عرض ترويجي / مراجعة التصفية";
    }

    if (item.active !== false) {
      countByClass[agingClass] += 1;
      valueByClass[agingClass] += stockValueMinor;
      totalValueMinor += stockValueMinor;
      if (agingClass === "slow" || agingClass === "critical") {
        valueAtRiskMinor += stockValueMinor;
      }
    }

    const itemCode = String(item.sku || `SKU-${String(idx + 1).padStart(3, "0")}`);

    return {
      item,
      itemCode,
      quantityNum: qtyNum,
      unitCostMinor,
      stockValueMinor,
      currency,
      lastMovementAt: Number.isFinite(refMs) ? new Date(refMs).toISOString() : null,
      daysInStock,
      agingClass,
      turnoverRatio,
      outboundCount,
      recommendedActionEn,
      recommendedActionAr,
    };
  });

  const activeTotal =
    countByClass.fast + countByClass.normal + countByClass.slow + countByClass.critical;

  return {
    rows,
    summary: {
      totalSkus: activeTotal,
      fastCount: countByClass.fast,
      normalCount: countByClass.normal,
      slowCount: countByClass.slow,
      criticalCount: countByClass.critical,
      totalValueMinor,
      valueAtRiskMinor,
      valueByClass,
      countByClass,
      currency: primaryCurrency,
    },
  };
}
