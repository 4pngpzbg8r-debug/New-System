export interface OptimisticChargeConfig {
  serviceEnabled: boolean;
  servicePercent: number;
  vatEnabled: boolean;
  vatPercent: number;
}

export interface TicketStatusInfo {
  remainingMs: number;
  elapsedMs: number;
  durationMs: number;
  tone: "safe" | "warning" | "expired";
  isExpired: boolean;
  isGrace: boolean;
  isOvertime: boolean;
  graceLeftMs: number;
  overtimeMs: number;
  progressPercent: number;
  remainingPercent: number;
}

export interface TimelineBlock {
  id: string;
  ticket: any;
  startMs: number;
  endMs: number;
  visualEndMs: number;
  leftPercent: number;
  widthPercent: number;
  laneIndex: number;
  tone: "safe" | "warning" | "expired";
  remainingMs: number;
}

export interface TimelineLayout {
  windowStartMs: number;
  windowEndMs: number;
  totalDurationMs: number;
  nowPercent: number;
  laneCount: number;
  ticks: Array<{ timeMs: number; percent: number; major: boolean }>;
  blocks: TimelineBlock[];
}

export function getTicketStatusInfo(
  ticket: any,
  nowMs: number,
  graceMinutes = 15,
): TicketStatusInfo {
  const startMs = Date.parse(String(ticket?.startedAt || ""));
  const endMs = Date.parse(String(ticket?.expectedEndAt || ""));
  const durationMinutes = Number(ticket?.durationMinutes || 60);
  const durationMs =
    Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
      ? endMs - startMs
      : Math.max(1, durationMinutes) * 60_000;

  const remainingMs = Number.isFinite(endMs) ? endMs - nowMs : durationMs;
  const elapsedMs = Number.isFinite(startMs) ? Math.max(0, nowMs - startMs) : 0;
  const isExpired = remainingMs <= 0;
  const graceWindowMs = Math.max(0, graceMinutes) * 60_000;
  const overdueTotalMs = Math.max(0, -remainingMs);
  const graceLeftMs = isExpired ? Math.max(0, graceWindowMs - overdueTotalMs) : 0;
  const isGrace = isExpired && graceLeftMs > 0;
  const overtimeMs = isExpired ? Math.max(0, overdueTotalMs - graceWindowMs) : 0;
  const isOvertime = isExpired && overtimeMs > 0;
  const tone: "safe" | "warning" | "expired" = isExpired
    ? "expired"
    : remainingMs <= 30 * 60_000
      ? "warning"
      : "safe";

  const progressPercent =
    durationMs > 0 ? Math.min(100, Math.max(0, (elapsedMs / durationMs) * 100)) : 0;
  const remainingPercent = isExpired
    ? 0
    : durationMs > 0
      ? Math.min(100, Math.max(0, (remainingMs / durationMs) * 100))
      : 0;

  return {
    remainingMs,
    elapsedMs,
    durationMs,
    tone,
    isExpired,
    isGrace,
    isOvertime,
    graceLeftMs,
    overtimeMs,
    progressPercent,
    remainingPercent,
  };
}

export function buildTimelineLayout(
  tickets: any[],
  nowMs: number,
  graceMinutes = 15,
): TimelineLayout {
  const stepMs = 15 * 60_000;
  const parsed = tickets
    .map((ticket) => {
      const startMs = Date.parse(String(ticket?.startedAt || ""));
      const endMs = Date.parse(String(ticket?.expectedEndAt || ""));
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
      const status = getTicketStatusInfo(ticket, nowMs, graceMinutes);
      const visualEndMs = Math.max(endMs, status.isExpired ? nowMs : endMs);
      return {
        id: String(ticket.id),
        ticket,
        startMs,
        endMs,
        visualEndMs,
        tone: status.tone,
        remainingMs: status.remainingMs,
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  const earliestStart = parsed.length
    ? Math.min(...parsed.map((x) => x.startMs), nowMs - 60 * 60_000)
    : nowMs - 90 * 60_000;
  const latestEnd = parsed.length
    ? Math.max(...parsed.map((x) => x.visualEndMs), nowMs + 90 * 60_000)
    : nowMs + 120 * 60_000;

  const windowStartMs = Math.floor(earliestStart / stepMs) * stepMs;
  const rawEndMs = Math.ceil(latestEnd / stepMs) * stepMs;
  const minSpanMs = 3 * 60 * 60_000;
  const windowEndMs = Math.max(rawEndMs, windowStartMs + minSpanMs);
  const totalDurationMs = Math.max(stepMs, windowEndMs - windowStartMs);

  // Assign non-overlapping horizontal lanes with a 3-minute visual gap between adjacent blocks
  const laneGapMs = 3 * 60_000;
  const laneEnds: number[] = [];
  const blocks: TimelineBlock[] = parsed.map((item) => {
    let laneIndex = laneEnds.findIndex((endTime) => endTime + laneGapMs <= item.startMs);
    if (laneIndex === -1) {
      laneIndex = laneEnds.length;
      laneEnds.push(item.visualEndMs);
    } else {
      laneEnds[laneIndex] = item.visualEndMs;
    }

    const clampedStart = Math.max(windowStartMs, item.startMs);
    const clampedEnd = Math.min(
      windowEndMs,
      Math.max(clampedStart + 10 * 60_000, item.visualEndMs),
    );
    const leftPercent = ((clampedStart - windowStartMs) / totalDurationMs) * 100;
    const widthPercent = Math.max(4.5, ((clampedEnd - clampedStart) / totalDurationMs) * 100);

    return {
      ...item,
      leftPercent,
      widthPercent,
      laneIndex,
    };
  });

  const ticks: Array<{ timeMs: number; percent: number; major: boolean }> = [];
  for (let t = windowStartMs; t <= windowEndMs; t += stepMs) {
    const mins = new Date(t).getMinutes();
    ticks.push({
      timeMs: t,
      percent: ((t - windowStartMs) / totalDurationMs) * 100,
      major: mins === 0 || mins === 30,
    });
  }

  const nowPercent = Math.min(100, Math.max(0, ((nowMs - windowStartMs) / totalDurationMs) * 100));

  return {
    windowStartMs,
    windowEndMs,
    totalDurationMs,
    nowPercent,
    laneCount: Math.max(1, laneEnds.length),
    ticks,
    blocks,
  };
}

export const DEFAULT_KIDS_CAPACITY = 75;

export function computeKidsTodayStats(
  allTickets: any[],
  nowMs: number,
  graceMinutes = 15,
  capacity = DEFAULT_KIDS_CAPACITY,
) {
  const active = allTickets.filter((t) => t?.status === "active");
  const todayStr = new Date(nowMs).toISOString().slice(0, 10);
  const completedToday = allTickets.filter((t) => {
    if (t?.status !== "checked_out") return false;
    const ref = String(t.checkedOutAt || t.startedAt || "");
    return ref.slice(0, 10) === todayStr || String(t.businessDate || "") === todayStr;
  });
  const todayAll = allTickets.filter((t) => {
    if (t?.status === "refunded") return false;
    const ref = String(t.startedAt || "");
    return ref.slice(0, 10) === todayStr || String(t.businessDate || "") === todayStr;
  });

  let insideChildren = 0;
  let expiredCount = 0;
  let approachingCount = 0;
  for (const t of active) {
    insideChildren += 1 + Number(t.siblings || 0);
    const info = getTicketStatusInfo(t, nowMs, graceMinutes);
    if (info.tone === "expired") expiredCount += 1;
    else if (info.tone === "warning") approachingCount += 1;
  }

  const todaySalesMinor = todayAll.reduce((sum, t) => sum + Number(t.paidMinor || 0), 0);
  const occupancyPct =
    capacity > 0 ? Math.min(100, Math.round((insideChildren / capacity) * 100)) : 0;

  return {
    activeCount: active.length,
    insideChildren,
    capacity,
    occupancyPct,
    completedTodayCount: completedToday.length,
    todaySalesMinor,
    expiredCount,
    approachingCount,
    urgentCount: expiredCount + approachingCount,
  };
}

export function computeOptimisticCafeTotals(
  items: any[],
  discountMinor: number,
  charges: OptimisticChargeConfig,
  paidMinor = 0,
  orderType: "dine_in" | "takeaway" = "dine_in",
) {
  const subtotalMinor = items.reduce((sum, line) => sum + Number(line?.lineMinor || 0), 0);
  const safeDiscount = Math.min(Math.max(0, Number(discountMinor || 0)), subtotalMinor);
  const taxableMinor = Math.max(0, subtotalMinor - safeDiscount);
  const isTakeaway = orderType === "takeaway";
  const serviceChargeMinor =
    !isTakeaway && charges.serviceEnabled
      ? Math.round((taxableMinor * Number(charges.servicePercent || 0)) / 100)
      : 0;
  const vatMinor = charges.vatEnabled
    ? Math.round((taxableMinor * Number(charges.vatPercent || 0)) / 100)
    : 0;
  const totalMinor = taxableMinor + serviceChargeMinor + vatMinor;
  const dueMinor = Math.max(0, totalMinor - Number(paidMinor || 0));
  return {
    subtotalMinor,
    discountMinor: safeDiscount,
    serviceChargeMinor,
    vatMinor,
    totalMinor,
    dueMinor,
    itemCount: items.reduce((sum, line) => sum + Number(line?.quantity || 0), 0),
  };
}

export function buildOptimisticOrderWithLine(
  existingOrder: any | null,
  params: {
    table: any;
    product: any;
    quantity: number;
    variant: string | null;
    addons: string[];
    notes: string | null;
    currency: string;
    shiftId: string;
    charges: OptimisticChargeConfig;
    orderType?: "dine_in" | "takeaway";
    customerName?: string | null;
    customerPhone?: string | null;
    tempOrderId?: string;
    tempLineId?: string;
  },
) {
  const { table, product, quantity, variant, addons, notes, currency, shiftId, charges } = params;
  const variantExtra = product.variants?.find((v: any) => v.name === variant)?.priceMinor || 0;
  const addonsExtra = addons.reduce(
    (sum: number, name: string) =>
      sum + (product.addons?.find((a: any) => a.name === name)?.priceMinor || 0),
    0,
  );
  const unitMinor = Number(product.priceMinor || 0) + Number(variantExtra) + Number(addonsExtra);
  const modifiers = [
    variant ? { type: "variant", name: variant } : null,
    ...addons.map((name) => ({ type: "addon", name })),
  ].filter(Boolean);

  const isMergeable = addons.length === 0 && !notes;
  const currentItems = Array.isArray(existingOrder?.items) ? [...existingOrder.items] : [];

  const matchesLineVariant = (line: any) => {
    const mods = Array.isArray(line?.modifiers) ? line.modifiers : [];
    if (!variant) return mods.length === 0;
    return mods.length === 1 && mods[0]?.type === "variant" && mods[0]?.name === variant;
  };

  let matchedLine: any = null;
  if (isMergeable) {
    matchedLine = currentItems.find(
      (line) => line.menuItemId === product.id && matchesLineVariant(line) && !line.notes,
    );
  }

  let nextItems: any[];
  if (matchedLine) {
    nextItems = currentItems.map((line) => {
      if (line.id !== matchedLine.id) return line;
      const nextQty = Math.min(30, Number(line.quantity) + quantity);
      return {
        ...line,
        quantity: nextQty,
        lineMinor: Number(line.unitMinor) * nextQty,
      };
    });
  } else {
    const newLine = {
      id: params.tempLineId || `opt-line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      menuItemId: product.id,
      name: product.nameAr ? product.name : product.name,
      nameAr: product.nameAr || null,
      category: product.category || "Menu",
      quantity,
      unitMinor,
      lineMinor: unitMinor * quantity,
      modifiers,
      notes,
      _optimistic: true,
    };
    nextItems = [...currentItems, newLine];
  }

  const resolvedOrderType: "dine_in" | "takeaway" =
    existingOrder?.orderType === "takeaway" || params.orderType === "takeaway"
      ? "takeaway"
      : "dine_in";
  const baseOrder = existingOrder || {
    id: params.tempOrderId || `opt-order-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    tableId: table ? table.id : null,
    stationLabel: table
      ? /^\d+$/.test(String(table.label))
        ? `Table ${table.label}`
        : table.label
      : "Takeaway",
    orderType: resolvedOrderType,
    customerName: params.customerName ?? null,
    customerPhone: params.customerPhone ?? null,
    status: "open",
    notes: existingOrder?.notes ?? null,
    discountMinor: 0,
    serviceChargeEnabled: resolvedOrderType === "takeaway" ? false : charges.serviceEnabled,
    serviceChargePercent: resolvedOrderType === "takeaway" ? 0 : charges.servicePercent,
    vatEnabled: charges.vatEnabled,
    vatPercent: charges.vatPercent,
    paidMinor: 0,
    currency: product.currency || currency,
    shiftId,
    version: 1,
    payments: [],
    createdAt: new Date().toISOString(),
    _optimistic: true,
  };

  const totals = computeOptimisticCafeTotals(
    nextItems,
    Number(baseOrder.discountMinor || 0),
    {
      serviceEnabled: Boolean(baseOrder.serviceChargeEnabled),
      servicePercent: Number(baseOrder.serviceChargePercent || 0),
      vatEnabled: Boolean(baseOrder.vatEnabled),
      vatPercent: Number(baseOrder.vatPercent || 0),
    },
    Number(baseOrder.paidMinor || 0),
    resolvedOrderType,
  );

  return {
    order: {
      ...baseOrder,
      ...totals,
      items: nextItems,
    },
    matchedExistingLine: matchedLine,
  };
}

export function buildOptimisticOrderWithQty(order: any, lineId: string, delta: number) {
  const currentItems = Array.isArray(order?.items) ? order.items : [];
  const nextItems = currentItems
    .map((line: any) => {
      if (line.id !== lineId) return line;
      const nextQty = Number(line.quantity) + delta;
      if (nextQty <= 0) return null;
      return {
        ...line,
        quantity: Math.min(30, nextQty),
        lineMinor: Number(line.unitMinor) * Math.min(30, nextQty),
      };
    })
    .filter(Boolean);

  const totals = computeOptimisticCafeTotals(
    nextItems,
    Number(order.discountMinor || 0),
    {
      serviceEnabled: Boolean(order.serviceChargeEnabled),
      servicePercent: Number(order.serviceChargePercent || 0),
      vatEnabled: Boolean(order.vatEnabled),
      vatPercent: Number(order.vatPercent || 0),
    },
    Number(order.paidMinor || 0),
    order.orderType === "takeaway" ? "takeaway" : "dine_in",
  );

  return {
    ...order,
    ...totals,
    items: nextItems,
  };
}

export class KeyedMutationQueue {
  private queues = new Map<string, Promise<void>>();
  private pendingCounts = new Map<string, number>();

  enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(key) || Promise.resolve();
    this.pendingCounts.set(key, (this.pendingCounts.get(key) || 0) + 1);

    const run = prev.catch(() => undefined).then(() => task());
    const cleanup = run.then(
      () => {
        const nextCount = Math.max(0, (this.pendingCounts.get(key) || 1) - 1);
        this.pendingCounts.set(key, nextCount);
        if (nextCount === 0) this.queues.delete(key);
      },
      () => {
        const nextCount = Math.max(0, (this.pendingCounts.get(key) || 1) - 1);
        this.pendingCounts.set(key, nextCount);
        if (nextCount === 0) this.queues.delete(key);
      },
    );

    this.queues.set(key, cleanup);
    return run;
  }

  pending(key: string): number {
    return this.pendingCounts.get(key) || 0;
  }
}

export function getCategoryPriorityRank(category: {
  name?: string;
  nameAr?: string | null;
  sortOrder?: number | null;
}): number {
  const hay = `${category.name || ""} ${category.nameAr || ""}`.toLowerCase();
  // 1: Primary frequent Coffee / Espresso category ALWAYS appears first
  if (/espresso|coffee\s*bar|hot\s*coffee|قهوة\s*مختصة|إسبريسو|اسبريسو/.test(hay)) return 1;
  // 2: Hot Drinks immediately second
  if (/hot\s*drink|tea|sahlab|cocoa|ساخن|ساخنة|شاي/.test(hay)) return 2;
  // 3: Matcha / Signature
  if (/matcha|ماتشا/.test(hay)) return 3;
  if (/signature|special|سيجنتشر|سبيشال/.test(hay)) return 4;
  // 5: Iced Coffee
  if (/iced|ice\s*coffee|cold\s*brew|مثلج|بارد/.test(hay) && /coffee|latte|قهوة/.test(hay))
    return 5;
  if (/iced|cold\s*coffee/.test(hay)) return 5;
  // 6: Frappe & Blenders
  if (/frapp[eé]|frappuccino|blender|فرابيه/.test(hay)) return 6;
  // 7: Milkshakes
  if (/milk\s*shake|milkshake|ميلك\s*شيك/.test(hay)) return 7;
  // 8: Mojito / Sparkling / Fresh Juice / Bubble Soda / Cold Drinks
  if (
    /mojito|sparkling|bubble|fresh\s*juice|juice|smoothie|cold\s*drink|باردة|موهيتو|عصير|سموزي|صودا/.test(
      hay,
    )
  )
    return 8;
  // 9: Soft Drinks
  if (/soft\s*drink|water|soda|مياه|غازية/.test(hay)) return 9;
  // 10-13: Desserts & Snacks
  if (/ice\s*cream|أيس\s*كريم|ايس\s*كريم/.test(hay)) return 10;
  if (/waffle|وافل/.test(hay)) return 11;
  if (/pancake|crepe|بان\s*كيك|بانكيك/.test(hay)) return 12;
  if (/cheesecake|cheese\s*cake|cake|pastry|dessert|حلويات|تشيز|كيك/.test(hay)) return 13;
  if (/popcorn|cotton\s*candy|cand|snack|فشار|غزل|سناكس|حلوى/.test(hay)) return 14;
  // Generic coffee fallback gets high rank too
  if (/coffee|latte|قهوة/.test(hay)) return 1;
  return 50 + Math.max(0, Number(category.sortOrder || 0));
}

export function sortMenuCategories<
  T extends { id?: string; name?: string; nameAr?: string | null; sortOrder?: number | null },
>(categories: T[]): T[] {
  return [...categories].sort((a, b) => {
    const rankDiff = getCategoryPriorityRank(a) - getCategoryPriorityRank(b);
    if (rankDiff !== 0) return rankDiff;
    const orderA = Number(a.sortOrder || 0);
    const orderB = Number(b.sortOrder || 0);
    if (orderA > 0 && orderB > 0 && orderA !== orderB) return orderA - orderB;
    return String(a.name || "").localeCompare(String(b.name || ""));
  });
}

function getPopularItemWeight(name: string): number {
  const n = name.toLowerCase();
  if (/espresso|إسبريسو/.test(n)) return 100;
  if (/cappuccino|كابتشينو/.test(n)) return 95;
  if (/latte|لاتيه/.test(n)) return 92;
  if (/spanish|سبانش/.test(n)) return 90;
  if (/americano|cortado|flat\s*white|mocha/.test(n)) return 85;
  if (/turkish|french|قهوة/.test(n)) return 80;
  return 10;
}

export function sortMenuItems<
  T extends { id?: string; categoryId?: string; name?: string; nameAr?: string | null },
>(
  items: T[],
  categories: Array<{
    id?: string;
    name?: string;
    nameAr?: string | null;
    sortOrder?: number | null;
  }>,
  orders: any[] = [],
): T[] {
  const rankMap = new Map<string, number>();
  for (const cat of categories) {
    rankMap.set(String(cat.id), getCategoryPriorityRank(cat));
  }
  const salesFreq = new Map<string, number>();
  for (const order of orders) {
    for (const line of order?.items || []) {
      const id = String(line?.menuItemId || "");
      if (id) salesFreq.set(id, (salesFreq.get(id) || 0) + Number(line?.quantity || 1));
    }
  }

  return [...items].sort((a, b) => {
    const catRankDiff =
      (rankMap.get(String(a.categoryId)) ?? 50) - (rankMap.get(String(b.categoryId)) ?? 50);
    if (catRankDiff !== 0) return catRankDiff;
    const freqDiff = (salesFreq.get(String(b.id)) || 0) - (salesFreq.get(String(a.id)) || 0);
    if (freqDiff !== 0) return freqDiff;
    const popDiff =
      getPopularItemWeight(`${b.name || ""} ${b.nameAr || ""}`) -
      getPopularItemWeight(`${a.name || ""} ${a.nameAr || ""}`);
    if (popDiff !== 0) return popDiff;
    return String(a.name || "").localeCompare(String(b.name || ""));
  });
}

const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EASTERN_ARABIC_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

export function normalizeSearchDigits(raw: string): string {
  return String(raw ?? "").replace(/[٠-٩۰-۹]/g, (ch) => {
    const idxA = ARABIC_INDIC_DIGITS.indexOf(ch);
    if (idxA >= 0) return String(idxA);
    const idxE = EASTERN_ARABIC_DIGITS.indexOf(ch);
    return idxE >= 0 ? String(idxE) : ch;
  });
}

export function matchesTicketSearch(ticket: any, rawQuery: string): boolean {
  const normalizedQuery = normalizeSearchDigits(rawQuery).trim().toLocaleLowerCase();
  if (!normalizedQuery) return true;

  const hasTicketPrefix = /^(?:ticket\s*#?\s*|تذكرة\s*#?\s*|رقم\s*#?\s*|#|t[-\s])/i.test(
    normalizedQuery,
  );
  const strippedCodeQuery = normalizedQuery
    .replace(/^(?:ticket\s*#?\s*|تذكرة\s*#?\s*|رقم\s*#?\s*|#|t[-\s]?)/i, "")
    .trim();
  const isPureDigits = /^\d+$/.test(strippedCodeQuery);
  const numericCanonical = isPureDigits ? String(Number(strippedCodeQuery)) : "";

  const exactNumberFields = [ticket?.dailyNumber, ticket?.ticketNumber, ticket?.code];

  for (const field of exactNumberFields) {
    if (field == null || field === "") continue;
    const rawVal = normalizeSearchDigits(String(field)).trim().toLocaleLowerCase();
    if (!rawVal) continue;
    const strippedField = rawVal.replace(/^(?:#|t[-\s]?)/i, "").trim();
    if (numericCanonical) {
      if (/^\d+$/.test(strippedField) && String(Number(strippedField)) === numericCanonical) {
        return true;
      }
    } else if (
      rawVal === normalizedQuery ||
      `#${strippedField}` === normalizedQuery ||
      strippedField === strippedCodeQuery
    ) {
      return true;
    }
  }

  // Invoice number matching (e.g. KIDS-20260420-0121 or trailing sequence 121)
  if (ticket?.invoiceNumber != null && ticket.invoiceNumber !== "") {
    const inv = normalizeSearchDigits(String(ticket.invoiceNumber)).trim().toLocaleLowerCase();
    if (inv) {
      if (numericCanonical) {
        const trailingMatch = inv.match(/(\d+)$/);
        if (trailingMatch && String(Number(trailingMatch[1])) === numericCanonical) return true;
        if (!hasTicketPrefix && strippedCodeQuery.length >= 4 && inv.includes(strippedCodeQuery))
          return true;
      } else if (
        inv.includes(normalizedQuery) ||
        (strippedCodeQuery && inv.includes(strippedCodeQuery))
      ) {
        return true;
      }
    }
  }

  // If user explicitly prefixed a ticket number query (e.g. "#121" or "Ticket 121" or "تذكرة 121"),
  // do NOT falsely match child notes or phone numbers containing "121".
  if (hasTicketPrefix && isPureDigits) {
    return false;
  }

  const textFields = [
    ticket?.childName,
    ticket?.parentName,
    ticket?.parentPhone,
    ticket?.notes,
    ...(Array.isArray(ticket?.siblingNames) ? ticket.siblingNames : []),
  ];

  for (const field of textFields) {
    if (field == null || field === "") continue;
    const normalizedText = normalizeSearchDigits(String(field)).toLocaleLowerCase();
    if (isPureDigits) {
      // For pure digits without "#", match phone numbers (at least 4 digits) or exact token in text
      if (strippedCodeQuery.length >= 4 && normalizedText.includes(strippedCodeQuery)) return true;
    } else if (normalizedText.includes(normalizedQuery)) {
      return true;
    }
  }

  const phoneQueryDigits = normalizedQuery.replace(/\D/g, "");
  if (phoneQueryDigits.length >= 4) {
    const ticketPhoneDigits = normalizeSearchDigits(String(ticket?.parentPhone ?? "")).replace(
      /\D/g,
      "",
    );
    if (ticketPhoneDigits.includes(phoneQueryDigits)) return true;
  }

  return false;
}

export function extractNumericTableOrder(table: any): number {
  const num = Number(table?.tableNumber ?? table?.sortOrder);
  if (Number.isFinite(num) && num > 0) return num;
  const labelMatch = String(table?.label ?? "").match(/(\d+)/);
  if (labelMatch) return Number(labelMatch[1]);
  return Number(table?.id || 0);
}

/**
 * Sorts Café tables cleanly in strict 1..16 order so an RTL 2-row x 8-column floor grid places:
 * - Back row right-to-left:  1, 2, 3, 4 | bar aisle | 5, 6, 7, 8
 * - Front row right-to-left: 9, 10, 11, 12 | aisle | 13, 14, 15, 16
 */
export function orderTablesRtlRows<T extends Record<string, any>>(tables: T[]): T[] {
  return [...tables].sort((a, b) => {
    const orderA = Number(a?.sortOrder ?? extractNumericTableOrder(a));
    const orderB = Number(b?.sortOrder ?? extractNumericTableOrder(b));
    if (Number.isFinite(orderA) && Number.isFinite(orderB) && orderA !== orderB) {
      return orderA - orderB;
    }
    return Number(a?.id || 0) - Number(b?.id || 0);
  });
}

/**
 * Returns X/Y percentage coordinates (left-to-right X in 4..96, top-to-bottom Y in 14..88)
 * matching the 2-row x 8-table RTL architectural floor layout.
 */
export function getDefaultTableSlotPercent(index: number): { posX: number; posY: number } {
  const row = Math.floor(index / 8);
  const colRtl = index % 8; // 0 = rightmost (table 1 / 9), 7 = leftmost (table 8 / 16)
  // Right wing (0..3) spans X 93 -> 59, Left wing (4..7) spans X 41 -> 7 across central aisle
  const wingX = colRtl < 4 ? 92.5 - colRtl * 11.2 : 41.0 - (colRtl - 4) * 11.2;
  const rowY = row === 0 ? 31 : row === 1 ? 74 : Math.min(88, 74 + (row - 1) * 14);
  return {
    posX: Number(Math.max(4, Math.min(96, wingX)).toFixed(2)),
    posY: Number(Math.max(14, Math.min(88, rowY)).toFixed(2)),
  };
}

/**
 * Separates active Kids Area tickets into:
 * - `running`: non-expired sessions sorted by remaining time ascending (soonest to end first)
 * - `overtime`: expired/overtime sessions sorted by most overdue first
 */
export function splitActiveAndOvertimeTickets<T extends Record<string, any>>(
  tickets: T[],
  nowMs: number,
  graceMinutes = 15,
): { running: T[]; overtime: T[] } {
  const running: Array<{ ticket: T; remainingMs: number }> = [];
  const overtime: Array<{ ticket: T; remainingMs: number }> = [];

  for (const ticket of tickets) {
    if (ticket?.status === "checked_out" || ticket?.status === "cancelled") continue;
    const info = getTicketStatusInfo(ticket, nowMs, graceMinutes);
    if (info.isExpired) {
      overtime.push({ ticket, remainingMs: info.remainingMs });
    } else {
      running.push({ ticket, remainingMs: info.remainingMs });
    }
  }

  running.sort((a, b) => a.remainingMs - b.remainingMs);
  overtime.sort((a, b) => a.remainingMs - b.remainingMs);

  return {
    running: running.map((x) => x.ticket),
    overtime: overtime.map((x) => x.ticket),
  };
}

/**
 * Resolves ENTER-key search submission in Kids Area:
 * - Exact ticket number match (`#1`, `1`, `#2`, `2`, Arabic digits) opens immediately.
 * - Single unique phone/name match opens immediately.
 * - Multiple phone/name matches return `null` so the filtered list stays visible.
 */
export function findTicketForEnterSearch<T extends Record<string, any>>(
  tickets: T[],
  rawQuery: string,
): T | null {
  const trimmed = normalizeSearchDigits(String(rawQuery || ""))
    .trim()
    .toLocaleLowerCase();
  if (!trimmed) return null;

  const strippedCode = trimmed
    .replace(/^(?:ticket|tkt|no\.?|#|رقم|تذكرة|كود)\s*/i, "")
    .replace(/^#+/, "")
    .trim();

  if (/^\d+$/.test(strippedCode)) {
    const canonical = String(Number(strippedCode));
    const exactMatch = tickets.find((ticket) => {
      const candidates = [ticket?.dailyNumber, ticket?.ticketNumber, ticket?.code];
      return candidates.some((c) => {
        if (c == null || c === "") return false;
        const norm = normalizeSearchDigits(String(c)).trim().replace(/^#+/, "");
        return /^\d+$/.test(norm) && String(Number(norm)) === canonical;
      });
    });
    if (exactMatch) return exactMatch;
  }

  const matched = tickets.filter((ticket) => matchesTicketSearch(ticket, rawQuery));
  return matched.length === 1 ? matched[0]! : null;
}

/**
 * Computes live overtime minutes and authoritative additional overtime fee (minor units)
 * consistent with server `processOvertime` billing intervals.
 */
export function computeTicketOvertimeSummary(
  ticket: any,
  nowMs: number,
  pricing: {
    overtimeGraceMinutes?: number;
    overtimeHalfHourMinor?: number | null;
    intervalRates?: Array<{ interval: number; priceMinor: number }>;
  } = {},
) {
  const graceMinutes = Number(pricing.overtimeGraceMinutes ?? 15);
  const info = getTicketStatusInfo(ticket, nowMs, graceMinutes);
  const overdueMinutes = info.isExpired ? Math.ceil(Math.abs(info.remainingMs) / 60_000) : 0;
  const overtimeMinutes = info.overtimeMs > 0 ? Math.ceil(info.overtimeMs / 60_000) : 0;

  const snapshot = ticket?.pricingSnapshot || {};
  const billedCharges = Array.isArray(snapshot.overtimeCharges) ? snapshot.overtimeCharges : [];
  const billedOvertimeMinor = billedCharges.reduce(
    (sum: number, c: any) => sum + Number(c?.amountMinor || 0),
    0,
  );
  const billedIntervals = Number(ticket?.overtimeBilledIntervals || billedCharges.length || 0);

  const halfHourRate =
    pricing.overtimeHalfHourMinor != null
      ? Number(pricing.overtimeHalfHourMinor)
      : Number(pricing.intervalRates?.find((r) => Number(r.interval) === 1)?.priceMinor || 0);

  const dueIntervals = info.overtimeMs > 0 ? Math.ceil(info.overtimeMs / (30 * 60_000)) : 0;
  const pendingIntervals = Math.max(0, dueIntervals - billedIntervals);
  const pendingOvertimeMinor = pendingIntervals * halfHourRate;
  const totalOvertimeFeeMinor = billedOvertimeMinor + pendingOvertimeMinor;
  const remainingBalanceMinor =
    Math.max(0, Number(ticket?.totalMinor || 0) - Number(ticket?.paidMinor || 0)) +
    pendingOvertimeMinor;

  return {
    info,
    overdueMinutes,
    overtimeMinutes,
    dueIntervals,
    billedOvertimeMinor,
    pendingOvertimeMinor,
    totalOvertimeFeeMinor,
    remainingBalanceMinor,
  };
}
