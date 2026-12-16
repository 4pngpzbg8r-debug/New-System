/**
 * Real-Data Inventory Visual Analytics & AI Insights Engine
 * Pure deterministic analytics operating strictly on real inventory items,
 * recorded stock movements, and waste reports. Never fabricates quantities
 * or claims actions were automatically executed.
 */

export interface InventoryItemRecord {
  id: string;
  name: string;
  unit: string;
  quantity: string | number;
  available?: string | number;
  reorderLevel?: string | number | null;
  active?: boolean;
  category?: string | null;
  costMinor?: number | null;
  costCurrency?: string | null;
  belowReorder?: boolean;
  updatedAt?: string;
}

export interface InventoryMovementRecord {
  id?: string;
  inventoryItemId?: string;
  inventory_item_id?: string;
  itemName?: string;
  item_name?: string;
  unit?: string;
  type?: string;
  delta?: string | number;
  createdAt?: string;
  created_at?: string;
}

export interface TopConsumedIngredient {
  itemId: string;
  name: string;
  unit: string;
  consumedQty: number;
  movementCount: number;
  dailyAverage: number;
  currentQty: number;
  daysOfCover: number | null;
}

export interface DailyConsumptionPoint {
  day: string;
  consumedQty: number;
  restockedQty: number;
  wasteQty: number;
}

export interface StockVsReorderBar {
  itemId: string;
  name: string;
  unit: string;
  currentQty: number;
  reorderLevel: number;
  ratioPct: number;
  status: "out" | "low" | "watch" | "healthy";
}

export type InsightSeverity = "critical" | "warning" | "info" | "positive";

export interface InventoryAiInsight {
  id: string;
  kind:
    "restock_urgent" | "approaching_low" | "high_consumption" | "waste_alert" | "healthy_summary";
  severity: InsightSeverity;
  itemId?: string;
  itemName?: string;
  titleEn: string;
  titleAr: string;
  detailEn: string;
  detailAr: string;
  suggestedQty?: number;
  unit?: string;
  daysUntilStockout?: number | null;
}

export interface InventoryAnalyticsBundle {
  topConsumed: TopConsumedIngredient[];
  dailyTrends: DailyConsumptionPoint[];
  stockVsReorder: StockVsReorderBar[];
  movementBreakdown: {
    consumption: number;
    purchase: number;
    waste: number;
    adjustment: number;
  };
  insights: InventoryAiInsight[];
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function roundQty(v: number): number {
  return Math.round(v * 100) / 100;
}

export function computeInventoryAnalytics(
  items: InventoryItemRecord[],
  movements: InventoryMovementRecord[],
  nowMs = Date.now(),
): InventoryAnalyticsBundle {
  const activeItems = (items || []).filter((item) => item.active !== false);
  const itemById = new Map<string, InventoryItemRecord>();
  for (const item of activeItems) itemById.set(String(item.id), item);

  const windowDays = 14;
  const windowStartMs = nowMs - windowDays * 86_400_000;
  const recent3dStartMs = nowMs - 3 * 86_400_000;

  const consumedByItem = new Map<
    string,
    { qty: number; recent3dQty: number; count: number; name: string; unit: string }
  >();
  const wasteByItem = new Map<string, { qty: number; name: string; unit: string }>();
  const dailyMap = new Map<string, DailyConsumptionPoint>();

  const movementBreakdown = {
    consumption: 0,
    purchase: 0,
    waste: 0,
    adjustment: 0,
  };

  for (const mv of movements || []) {
    const itemId = String(mv.inventoryItemId || mv.inventory_item_id || "");
    const linked = itemById.get(itemId);
    const name = String(mv.itemName || mv.item_name || linked?.name || "Unknown");
    const unit = String(mv.unit || linked?.unit || "");
    const delta = num(mv.delta);
    const absDelta = Math.abs(delta);
    const type = String(mv.type || "").toLowerCase();
    const createdRaw = String(mv.createdAt || mv.created_at || "");
    const createdMs = Date.parse(createdRaw);
    const dayKey = Number.isFinite(createdMs) ? new Date(createdMs).toISOString().slice(0, 10) : "";

    if (dayKey && createdMs >= windowStartMs) {
      const point = dailyMap.get(dayKey) || {
        day: dayKey,
        consumedQty: 0,
        restockedQty: 0,
        wasteQty: 0,
      };
      if (type === "waste" || type === "damage") {
        point.wasteQty = roundQty(point.wasteQty + absDelta);
      } else if (
        delta < 0 &&
        (type === "consumption" ||
          type === "sale" ||
          type === "order" ||
          type === "recipe" ||
          type === "deduction")
      ) {
        point.consumedQty = roundQty(point.consumedQty + absDelta);
      } else if (delta > 0 && (type === "purchase" || type === "restock" || type === "return")) {
        point.restockedQty = roundQty(point.restockedQty + absDelta);
      }
      dailyMap.set(dayKey, point);
    }

    if (type === "waste" || type === "damage") {
      movementBreakdown.waste = roundQty(movementBreakdown.waste + absDelta);
      if (itemId && (!Number.isFinite(createdMs) || createdMs >= windowStartMs)) {
        const cur = wasteByItem.get(itemId) || { qty: 0, name, unit };
        cur.qty = roundQty(cur.qty + absDelta);
        wasteByItem.set(itemId, cur);
      }
    } else if (delta > 0 && (type === "purchase" || type === "restock" || type === "opening")) {
      movementBreakdown.purchase = roundQty(movementBreakdown.purchase + absDelta);
    } else if (
      delta < 0 &&
      (type === "consumption" ||
        type === "sale" ||
        type === "order" ||
        type === "recipe" ||
        type === "deduction")
    ) {
      movementBreakdown.consumption = roundQty(movementBreakdown.consumption + absDelta);
      if (itemId && (!Number.isFinite(createdMs) || createdMs >= windowStartMs)) {
        const cur = consumedByItem.get(itemId) || { qty: 0, recent3dQty: 0, count: 0, name, unit };
        cur.qty = roundQty(cur.qty + absDelta);
        if (Number.isFinite(createdMs) && createdMs >= recent3dStartMs) {
          cur.recent3dQty = roundQty(cur.recent3dQty + absDelta);
        }
        cur.count += 1;
        consumedByItem.set(itemId, cur);
      }
    } else if (absDelta > 0) {
      movementBreakdown.adjustment = roundQty(movementBreakdown.adjustment + absDelta);
    }
  }

  // Top consumed ingredients
  const topConsumed: TopConsumedIngredient[] = [...consumedByItem.entries()]
    .map(([itemId, info]) => {
      const item = itemById.get(itemId);
      const currentQty = roundQty(num(item?.quantity));
      const dailyAverage = roundQty(info.qty / windowDays);
      const daysOfCover =
        dailyAverage > 0 ? Math.max(0, Math.round(currentQty / dailyAverage)) : null;
      return {
        itemId,
        name: info.name,
        unit: info.unit,
        consumedQty: info.qty,
        movementCount: info.count,
        dailyAverage,
        currentQty,
        daysOfCover,
      };
    })
    .sort((a, b) => b.consumedQty - a.consumedQty)
    .slice(0, 8);

  // Daily consumption trends (sorted chronologically, up to last 10 active days)
  const dailyTrends = [...dailyMap.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(-10);

  // Stock vs Reorder threshold bars (prioritize items with reorder levels, lowest ratio first)
  const stockVsReorder: StockVsReorderBar[] = activeItems
    .filter((item) => item.reorderLevel != null && num(item.reorderLevel) > 0)
    .map((item) => {
      const currentQty = roundQty(num(item.quantity));
      const reorderLevel = roundQty(num(item.reorderLevel));
      const ratioPct =
        reorderLevel > 0 ? Math.min(200, Math.round((currentQty / reorderLevel) * 100)) : 100;
      const status: StockVsReorderBar["status"] =
        currentQty <= 0
          ? "out"
          : currentQty <= reorderLevel
            ? "low"
            : currentQty <= reorderLevel * 1.35
              ? "watch"
              : "healthy";
      return {
        itemId: String(item.id),
        name: String(item.name),
        unit: String(item.unit),
        currentQty,
        reorderLevel,
        ratioPct,
        status,
      };
    })
    .sort((a, b) => a.ratioPct - b.ratioPct)
    .slice(0, 8);

  // Data-driven AI Insights (strictly derived from real DB items & movements)
  const insights: InventoryAiInsight[] = [];

  for (const bar of stockVsReorder) {
    const consumed = consumedByItem.get(bar.itemId);
    const dailyAvg = consumed ? consumed.qty / windowDays : 0;
    const daysLeft = dailyAvg > 0 ? Math.max(0, Math.round(bar.currentQty / dailyAvg)) : null;
    const targetStock = Math.max(bar.reorderLevel * 2, dailyAvg * 14);
    const suggestedQty = Math.max(1, Math.ceil(targetStock - bar.currentQty));

    if (bar.status === "out" || bar.status === "low") {
      insights.push({
        id: `restock-${bar.itemId}`,
        kind: "restock_urgent",
        severity: bar.status === "out" ? "critical" : "warning",
        itemId: bar.itemId,
        itemName: bar.name,
        suggestedQty,
        unit: bar.unit,
        daysUntilStockout: daysLeft,
        titleEn:
          bar.status === "out" ? `Out of Stock: ${bar.name}` : `Low Stock Alert: ${bar.name}`,
        titleAr:
          bar.status === "out" ? `نفاد المخزون: ${bar.name}` : `تنبيه نقص مخزون: ${bar.name}`,
        detailEn:
          `Current stock is ${bar.currentQty} ${bar.unit} (reorder threshold: ${bar.reorderLevel} ${bar.unit}). ` +
          (daysLeft !== null ? `Est. ${daysLeft}d cover remaining. ` : "") +
          `Suggested replenishment: +${suggestedQty} ${bar.unit}.`,
        detailAr:
          `الرصيد الحالي ${bar.currentQty} ${bar.unit} (حد إعادة الطلب: ${bar.reorderLevel} ${bar.unit}). ` +
          (daysLeft !== null ? `يكفي تقريباً لمدة ${daysLeft} يوم. ` : "") +
          `الكمية المقترحة للتوريد: +${suggestedQty} ${bar.unit}.`,
      });
    } else if (bar.status === "watch" || (daysLeft !== null && daysLeft <= 5)) {
      insights.push({
        id: `approaching-${bar.itemId}`,
        kind: "approaching_low",
        severity: "warning",
        itemId: bar.itemId,
        itemName: bar.name,
        suggestedQty,
        unit: bar.unit,
        daysUntilStockout: daysLeft,
        titleEn: `Approaching Reorder Point: ${bar.name}`,
        titleAr: `قريب من حد إعادة الطلب: ${bar.name}`,
        detailEn:
          `Available ${bar.currentQty} ${bar.unit} vs threshold ${bar.reorderLevel} ${bar.unit}` +
          (daysLeft !== null ? ` (~${daysLeft}d cover at current pace).` : ".") +
          ` Plan +${suggestedQty} ${bar.unit} soon.`,
        detailAr:
          `المتوفر ${bar.currentQty} ${bar.unit} مقابل الحد ${bar.reorderLevel} ${bar.unit}` +
          (daysLeft !== null ? ` (يكفي قرابة ${daysLeft} أيام بمعدل الاستهلاك الحالي).` : ".") +
          ` يُنصح بتجهيز +${suggestedQty} ${bar.unit}.`,
      });
    }
  }

  // Detect unusually high consumption (last 3d daily pace > 1.5x 14d daily pace)
  for (const [itemId, info] of consumedByItem.entries()) {
    const avg14d = info.qty / windowDays;
    const avg3d = info.recent3dQty / 3;
    if (info.recent3dQty > 0 && avg14d > 0 && avg3d >= avg14d * 1.5 && info.count >= 2) {
      const spikePct = Math.round(((avg3d - avg14d) / avg14d) * 100);
      insights.push({
        id: `spike-${itemId}`,
        kind: "high_consumption",
        severity: "info",
        itemId,
        itemName: info.name,
        unit: info.unit,
        titleEn: `Higher Consumption Pace: ${info.name}`,
        titleAr: `ارتفاع وتيرة الاستهلاك: ${info.name}`,
        detailEn: `Recent 3-day usage (${roundQty(avg3d)} ${info.unit}/day) is +${spikePct}% above its 14-day average (${roundQty(avg14d)} ${info.unit}/day).`,
        detailAr: `متوسط الاستهلاك لآخر 3 أيام (${roundQty(avg3d)} ${info.unit}/يوم) أعلى بنسبة +${spikePct}% من متوسط 14 يوماً (${roundQty(avg14d)} ${info.unit}/يوم).`,
      });
    }
  }

  // Detect recorded waste/damage
  for (const [itemId, w] of wasteByItem.entries()) {
    if (w.qty > 0) {
      insights.push({
        id: `waste-${itemId}`,
        kind: "waste_alert",
        severity: "warning",
        itemId,
        itemName: w.name,
        unit: w.unit,
        titleEn: `Recorded Waste Signal: ${w.name}`,
        titleAr: `مؤشر هالك/تلف مسجل: ${w.name}`,
        detailEn: `${w.qty} ${w.unit} logged as waste or damage over the last 14 days. Review portioning or storage rotation.`,
        detailAr: `تم تسجيل ${w.qty} ${w.unit} هالكاً أو تلفاً خلال آخر 14 يوماً. يُوصى بمراجعة التخزين وتدوير الصلاحية.`,
      });
    }
  }

  if (insights.length === 0 && activeItems.length > 0) {
    insights.push({
      id: "healthy-stock",
      kind: "healthy_summary",
      severity: "positive",
      titleEn: "Inventory Levels Balanced",
      titleAr: "أرصدة المخزون متوازنة",
      detailEn: `All ${activeItems.length} active tracked items are currently above reorder thresholds with no unusual waste spikes recorded.`,
      detailAr: `جميع الأصناف النشطة (${activeItems.length} صنفاً) فوق حدود إعادة الطلب ولا توجد مؤشرات هالك غير معتادة حالياً.`,
    });
  }

  // Sort critical first, then warning, then info/positive; cap at 6 concise actionable cards
  const weight: Record<InsightSeverity, number> = { critical: 0, warning: 1, info: 2, positive: 3 };
  insights.sort((a, b) => weight[a.severity] - weight[b.severity]);

  return {
    topConsumed,
    dailyTrends,
    stockVsReorder,
    movementBreakdown,
    insights: insights.slice(0, 6),
  };
}
