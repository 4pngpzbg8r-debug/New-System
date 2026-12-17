export type TableStatus =
  | "available"
  | "occupied"
  | "unpaid"
  | "reserved"
  | "cleaning"
  | "unavailable"
  | "pending"
  | "overdue";

export type TableSeatingType = "round" | "rectangular" | "booth" | "custom";

export interface TableReservation {
  guestName: string;
  phone: string;
  time: string;
  partySize: number;
  notes: string;
}

export interface CafeOrderItemSummary {
  id: string;
  name: string;
  quantity: number;
  unitMinor: number;
  lineMinor: number;
  notes?: string | null;
}

export interface CafeTableOrderSummary {
  id: string;
  invoiceNumber?: string | null;
  status: string;
  subtotalMinor: number;
  serviceChargeMinor?: number;
  vatMinor?: number;
  totalMinor: number;
  paidMinor?: number;
  dueMinor?: number;
  currency: string;
  createdAt?: string | null;
  cashierName?: string | null;
  items: CafeOrderItemSummary[];
}

export interface TableHistoryInvoice {
  id: string;
  invoiceNumber?: string | null;
  status: string;
  totalMinor: number;
  paidMinor: number;
  dueMinor: number;
  currency: string;
  paymentMethod?: string | null;
  cashierName?: string | null;
  createdAt?: string | null;
  settledAt?: string | null;
}

export interface TableHistoryData {
  tableId: number;
  stats: {
    invoiceCount: number;
    totalSalesMinor: number;
    avgInvoiceMinor: number;
    activeDurationMinutes: number;
  };
  invoices: TableHistoryInvoice[];
}

export interface CafeTable {
  id: string;
  backendId?: number;
  label: string;
  tableNumber?: number;
  seats: number;
  type: TableSeatingType;
  row?: 1 | 2;
  xPercent: number;
  yPercent: number;
  rotation?: number;
  locked?: boolean;
  status: TableStatus;
  statusOverride?: "available" | "reserved" | "cleaning" | "unavailable" | null;
  reservation?: TableReservation | null;
  orderId?: string | null;
  orderTotalMinor?: number;
  orderTotal?: number;
  itemCount?: number;
  orderDueMinor?: number;
  orderStatus?: string | null;
  orderCreatedAt?: string | null;
  orderCashierName?: string | null;
  order?: CafeTableOrderSummary | null;
  currency?: string;
  dimmed?: boolean;
  hidden?: boolean;
  isDefaultSlot?: boolean;
  version?: number;
}

export interface PersistedTableOverride {
  id: string;
  label: string;
  seats: number;
  type: TableSeatingType;
  row?: 1 | 2;
  xPercent: number;
  yPercent: number;
  rotation?: number;
  locked?: boolean;
  hidden?: boolean;
  custom?: boolean;
}

/**
 * High-resolution 3:2 WebP generated directly from IMG_0176_8527c519.png (4800x3200 -> 2400x1600)
 * for instant loading across desktop, tablet, and mobile devices with 100% visual fidelity.
 */
export const DEFAULT_FLOOR_IMAGE_SRC = "/assets/cafe-floorplan-hd.webp";

export const FALLBACK_FLOOR_IMAGES: readonly string[] = [
  "/assets/cafe-floorplan-hd.webp",
  "/cafe-3d-floorplan.jpg",
  "/assets/aistudio/IMG_0176_8527c519.png",
  "/assets/aistudio/IMG_0155_45d2a395.png",
];

/**
 * Exact architectural floor boundaries inside IMG_0176_8527c519.png (4800x3200, 3:2).
 * Prevents dragging or placing tables onto the bar counter, Kids Area reception, restrooms, or walls.
 */
export const FLOOR_WALL_BOUNDS = {
  minX: 10.2,
  maxX: 90.2,
  minY: 37.2,
  maxY: 81.5,
} as const;

export interface ObstacleRect {
  id: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Fixed architectural obstacles inside the café room (counter overhang, cashier desk, planter strip). */
export const FIXED_FLOOR_OBSTACLES: readonly ObstacleRect[] = [
  // Cashier desk & plant corner near restroom
  { id: "cashier-desk", minX: 66.5, maxX: 75.5, minY: 22.0, maxY: 39.2 },
  // Left potted plant near entrance wall
  { id: "left-plant", minX: 6.0, maxX: 11.8, minY: 56.0, maxY: 67.5 },
  // Right sofa & planter strip along glass wall
  { id: "right-planters", minX: 89.2, maxX: 100.0, minY: 35.0, maxY: 85.0 },
];

/**
 * Sub-pixel calibrated 16-table coordinates mapped directly onto IMG_0176_8527c519.png (4800x3200, 3:2).
 * Includes the mandatory numbering corrections over the reference PNG:
 * - Bottom-right round table (printed 17) -> displays 6
 * - Lower right-side sofa rectangular table (printed duplicate 16) -> displays 11
 * - Upper right-side sofa rectangular table -> displays 16
 */
export const DEFAULT_3D_TABLE_SLOTS: ReadonlyArray<{
  num: number;
  label: string;
  seats: number;
  type: TableSeatingType;
  xPercent: number;
  yPercent: number;
  row?: 1 | 2;
}> = [
  // Bottom row (left to right): 1, 2, 3, 4, 5, 6 (covers printed 17)
  { num: 1, label: "1", seats: 4, type: "round", xPercent: 14.54, yPercent: 74.94, row: 2 },
  { num: 2, label: "2", seats: 4, type: "round", xPercent: 27.08, yPercent: 74.88, row: 2 },
  { num: 3, label: "3", seats: 4, type: "round", xPercent: 39.5, yPercent: 74.63, row: 2 },
  { num: 4, label: "4", seats: 4, type: "round", xPercent: 52.67, yPercent: 74.69, row: 2 },
  { num: 5, label: "5", seats: 4, type: "round", xPercent: 65.21, yPercent: 75.19, row: 2 },
  { num: 6, label: "6", seats: 4, type: "round", xPercent: 78.38, yPercent: 75.13, row: 2 },
  // Middle row (left to right): 7, 8, 9, 10
  { num: 7, label: "7", seats: 4, type: "round", xPercent: 30.54, yPercent: 58.69, row: 2 },
  { num: 8, label: "8", seats: 4, type: "round", xPercent: 43.67, yPercent: 58.69, row: 1 },
  { num: 9, label: "9", seats: 4, type: "round", xPercent: 56.38, yPercent: 58.69, row: 1 },
  { num: 10, label: "10", seats: 4, type: "round", xPercent: 69.04, yPercent: 58.94, row: 1 },
  // Right sofa lower rectangular table: 11 (covers printed duplicate 16)
  { num: 11, label: "11", seats: 4, type: "booth", xPercent: 86.96, yPercent: 61.19, row: 2 },
  // Upper row near bar (left to right): 12, 13, 14, 15
  { num: 12, label: "12", seats: 4, type: "round", xPercent: 30.58, yPercent: 43.31, row: 1 },
  { num: 13, label: "13", seats: 4, type: "round", xPercent: 43.67, yPercent: 43.44, row: 1 },
  { num: 14, label: "14", seats: 4, type: "round", xPercent: 56.17, yPercent: 43.44, row: 1 },
  { num: 15, label: "15", seats: 4, type: "round", xPercent: 68.71, yPercent: 43.31, row: 1 },
  // Right sofa upper rectangular table: 16
  { num: 16, label: "16", seats: 4, type: "booth", xPercent: 85.42, yPercent: 46.0, row: 1 },
];

export const INITIAL_3D_TABLES: CafeTable[] = DEFAULT_3D_TABLE_SLOTS.map((slot) => ({
  id: String(slot.num),
  tableNumber: slot.num,
  label: slot.label,
  seats: slot.seats,
  type: slot.type,
  row: slot.row,
  xPercent: slot.xPercent,
  yPercent: slot.yPercent,
  rotation: 0,
  locked: false,
  status: "available",
  isDefaultSlot: true,
}));

/** Strips legacy "T" / "Table" prefixes so identifiers are crisp numbers (e.g. "1".."16") while keeping custom names like "VIP-1". */
export function cleanTableLabel(rawLabel: unknown, fallbackNum?: number): string {
  const raw = String(rawLabel ?? "").trim();
  if (!raw) return fallbackNum ? String(fallbackNum) : "1";
  const match = raw.match(/^(?:t|table|طاولة|ترابيزة)\s*[-#:]?\s*(\d+)$/i);
  if (match && match[1]) return String(Number(match[1]));
  return raw;
}

export function clampFloorCoord(
  xPercent: number,
  yPercent: number,
): { xPercent: number; yPercent: number } {
  return {
    xPercent: Math.max(
      FLOOR_WALL_BOUNDS.minX,
      Math.min(FLOOR_WALL_BOUNDS.maxX, Math.round(xPercent * 100) / 100),
    ),
    yPercent: Math.max(
      FLOOR_WALL_BOUNDS.minY,
      Math.min(FLOOR_WALL_BOUNDS.maxY, Math.round(yPercent * 100) / 100),
    ),
  };
}

export interface PlacementValidationResult {
  valid: boolean;
  reason?: "wall" | "obstacle" | "table_overlap";
  collidingTableLabel?: string;
}

/**
 * Validates that a table placed at (xPercent, yPercent) stays inside the café floor
 * and does not overlap fixed architectural objects or another table.
 */
export function validateTablePlacement(
  xPercent: number,
  yPercent: number,
  tables: ReadonlyArray<{ id: string; label: string; xPercent: number; yPercent: number }>,
  excludeTableId?: string,
): PlacementValidationResult {
  if (
    xPercent < FLOOR_WALL_BOUNDS.minX ||
    xPercent > FLOOR_WALL_BOUNDS.maxX ||
    yPercent < FLOOR_WALL_BOUNDS.minY ||
    yPercent > FLOOR_WALL_BOUNDS.maxY
  ) {
    return { valid: false, reason: "wall" };
  }
  for (const obs of FIXED_FLOOR_OBSTACLES) {
    if (
      xPercent >= obs.minX &&
      xPercent <= obs.maxX &&
      yPercent >= obs.minY &&
      yPercent <= obs.maxY
    ) {
      return { valid: false, reason: "obstacle" };
    }
  }
  // Minimum center-to-center elliptical clearance (accounts for 3:2 aspect ratio)
  const minDx = 7.4;
  const minDy = 10.5;
  for (const other of tables) {
    if (other.id === excludeTableId) continue;
    const normDist = Math.hypot(
      (xPercent - other.xPercent) / minDx,
      (yPercent - other.yPercent) / minDy,
    );
    if (normDist < 1) {
      return { valid: false, reason: "table_overlap", collidingTableLabel: other.label };
    }
  }
  return { valid: true };
}

/** Finds the nearest valid floor position when adding a new table automatically. */
export function findNearestValidPosition(
  preferredX: number,
  preferredY: number,
  tables: ReadonlyArray<{ id: string; label: string; xPercent: number; yPercent: number }>,
  excludeTableId?: string,
): { xPercent: number; yPercent: number } {
  const start = clampFloorCoord(preferredX, preferredY);
  if (validateTablePlacement(start.xPercent, start.yPercent, tables, excludeTableId).valid) {
    return start;
  }
  for (let radius = 3; radius <= 48; radius += 3) {
    for (let angleDeg = 0; angleDeg < 360; angleDeg += 24) {
      const rad = (angleDeg * Math.PI) / 180;
      const candidate = clampFloorCoord(
        start.xPercent + Math.cos(rad) * radius,
        start.yPercent + Math.sin(rad) * radius * 0.85,
      );
      if (
        validateTablePlacement(candidate.xPercent, candidate.yPercent, tables, excludeTableId).valid
      ) {
        return candidate;
      }
    }
  }
  return start;
}

function parseTableNum(label: string, fallback: number): number {
  const m = String(label || "").match(/(\d+)/);
  if (m) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return fallback;
}

export function deriveLiveTableStatus(
  order: Record<string, unknown> | null | undefined,
  rawTable: Record<string, unknown>,
  isReservedFallback: boolean,
): TableStatus {
  if (order) {
    const st = String(order["status"] || "").toLowerCase();
    const total = Number(order["totalMinor"] ?? 0);
    const paid = Number(order["paidMinor"] ?? 0);
    const due = Number(order["dueMinor"] ?? Math.max(0, total - paid));
    const createdAt = order["createdAt"];
    const createdMs = typeof createdAt === "string" ? new Date(createdAt).getTime() : NaN;
    const elapsedMin = Number.isFinite(createdMs) ? (Date.now() - createdMs) / 60_000 : 0;
    if ((st === "served" || elapsedMin >= 35) && due > 0) return "unpaid";
    return "occupied";
  }
  const override =
    typeof rawTable["statusOverride"] === "string" ? rawTable["statusOverride"] : null;
  if (override === "cleaning") return "cleaning";
  if (override === "unavailable") return "unavailable";
  if (override === "reserved" || Boolean(rawTable["reserved"]) || isReservedFallback) {
    return "reserved";
  }
  return "available";
}

/**
 * Maps PLAYPAUSE backend tables + active orders onto the calibrated IMG_0176 3D floor coordinates.
 * Clean numeric labels (no "T" prefix), 6-state real-time status, rotation, lock, and reservations.
 */
export function mapPosTablesTo3DFloor(params: {
  tables: Record<string, unknown>[];
  orderMap: Map<number, Record<string, unknown>>;
  reservedSet: Set<number>;
  statusFilter:
    | "all"
    | "free"
    | "available"
    | "occupied"
    | "unpaid"
    | "reserved"
    | "cleaning"
    | "unavailable"
    | "pending"
    | "overdue";
  currency: string;
  editLayoutMode?: boolean;
  draftPositions?: Record<
    number,
    { posX: number; posY: number; rotation?: number; type?: TableSeatingType; locked?: boolean }
  >;
}): CafeTable[] {
  const { tables, orderMap, reservedSet, statusFilter, currency, editLayoutMode, draftPositions } =
    params;

  const activeTables = tables
    .filter((t) => t["active"] !== false)
    .sort(
      (a, b) =>
        Number(a["tableNumber"] ?? a["sortOrder"] ?? a["id"]) -
        Number(b["tableNumber"] ?? b["sortOrder"] ?? b["id"]),
    );

  return activeTables.map((raw, index) => {
    const backendId = Number(raw["id"]);
    const num = Number(raw["tableNumber"] ?? parseTableNum(String(raw["label"] ?? ""), index + 1));
    const exactSlot = DEFAULT_3D_TABLE_SLOTS.find((s) => s.num === num);
    const slot = exactSlot || DEFAULT_3D_TABLE_SLOTS[index % DEFAULT_3D_TABLE_SLOTS.length];

    const draft = editLayoutMode && draftPositions ? draftPositions[backendId] : undefined;
    const savedX =
      draft?.posX ??
      (raw["posX"] !== null && raw["posX"] !== undefined ? Number(raw["posX"]) : null);
    const savedY =
      draft?.posY ??
      (raw["posY"] !== null && raw["posY"] !== undefined ? Number(raw["posY"]) : null);

    let xPercent = slot.xPercent;
    let yPercent = slot.yPercent;
    const isCustomPlaced =
      savedX !== null && savedY !== null && Number.isFinite(savedX) && Number.isFinite(savedY);

    if (isCustomPlaced) {
      const clamped = clampFloorCoord(savedX, savedY);
      xPercent = clamped.xPercent;
      yPercent = clamped.yPercent;
    } else if (!exactSlot) {
      const extraIdx = Math.max(0, index - DEFAULT_3D_TABLE_SLOTS.length);
      const clamped = clampFloorCoord(18 + (extraIdx % 5) * 14, 46 + Math.floor(extraIdx / 5) * 14);
      xPercent = clamped.xPercent;
      yPercent = clamped.yPercent;
    }

    const activeOrder = orderMap.get(backendId) || null;
    const isReserved = Boolean(raw["reserved"]) || reservedSet.has(backendId);
    const status = deriveLiveTableStatus(activeOrder, raw, isReserved);

    const matchesFilter =
      statusFilter === "all" ||
      ((statusFilter === "free" || statusFilter === "available") && status === "available") ||
      (statusFilter === "occupied" && (status === "occupied" || status === "unpaid")) ||
      statusFilter === status;

    const cleanLabel = cleanTableLabel(raw["label"], num);
    const rawType = String(draft?.type ?? raw["tableType"] ?? slot.type ?? "round");
    const type: TableSeatingType =
      rawType === "rectangular" || rawType === "booth" || rawType === "custom" ? rawType : "round";
    const rotation = Number(draft?.rotation ?? raw["rotation"] ?? 0);
    const locked = Boolean(draft?.locked ?? raw["locked"] ?? false);
    const statusOverride =
      typeof raw["statusOverride"] === "string"
        ? (raw["statusOverride"] as CafeTable["statusOverride"])
        : null;
    const reservation =
      raw["reservation"] && typeof raw["reservation"] === "object"
        ? (raw["reservation"] as TableReservation)
        : null;

    const orderSummary: CafeTableOrderSummary | null = activeOrder
      ? {
          id: String(activeOrder["id"]),
          invoiceNumber: (activeOrder["invoiceNumber"] as string | null | undefined) ?? null,
          status: String(activeOrder["status"] || "open"),
          subtotalMinor: Number(activeOrder["subtotalMinor"] ?? activeOrder["totalMinor"] ?? 0),
          serviceChargeMinor: Number(activeOrder["serviceChargeMinor"] ?? 0),
          vatMinor: Number(activeOrder["vatMinor"] ?? 0),
          totalMinor: Number(activeOrder["totalMinor"] ?? 0),
          paidMinor: Number(activeOrder["paidMinor"] ?? 0),
          dueMinor: Number(
            activeOrder["dueMinor"] ??
              Math.max(
                0,
                Number(activeOrder["totalMinor"] || 0) - Number(activeOrder["paidMinor"] || 0),
              ),
          ),
          currency: String(activeOrder["currency"] || currency),
          createdAt: (activeOrder["createdAt"] as string | null | undefined) ?? null,
          cashierName:
            (activeOrder["cashierName"] as string | null | undefined) ??
            (raw["orderCashierName"] as string | null | undefined) ??
            null,
          items: Array.isArray(activeOrder["items"])
            ? (activeOrder["items"] as Record<string, unknown>[]).map((it) => ({
                id: String(it["id"] || it["menuItemId"] || Math.random()),
                name: String(it["name"] || it["nameSnapshot"] || "Item"),
                quantity: Number(it["quantity"] || 1),
                unitMinor: Number(it["unitMinor"] || 0),
                lineMinor: Number(
                  it["lineMinor"] ?? Number(it["unitMinor"] || 0) * Number(it["quantity"] || 1),
                ),
                notes: (it["notes"] as string | null | undefined) ?? null,
              }))
            : [],
        }
      : null;

    const isDefaultSlot =
      Boolean(exactSlot) &&
      Math.abs(xPercent - slot.xPercent) < 0.8 &&
      Math.abs(yPercent - slot.yPercent) < 0.8 &&
      rotation === 0;

    return {
      id: String(backendId),
      backendId,
      tableNumber: num,
      label: cleanLabel,
      seats: Number(raw["capacity"] ?? slot.seats ?? 4),
      type,
      xPercent,
      yPercent,
      rotation,
      locked,
      status,
      statusOverride,
      reservation,
      orderId: (activeOrder?.["id"] as string | null | undefined) ?? null,
      orderTotalMinor: activeOrder ? Number(activeOrder["totalMinor"] ?? 0) : 0,
      orderTotal: activeOrder ? Number(activeOrder["totalMinor"] ?? 0) : undefined,
      itemCount: activeOrder
        ? Array.isArray(activeOrder["items"])
          ? (activeOrder["items"] as Record<string, unknown>[]).reduce(
              (acc: number, it) => acc + Number(it["quantity"] || 1),
              0,
            )
          : undefined
        : undefined,
      orderDueMinor: activeOrder
        ? Number(activeOrder["dueMinor"] ?? activeOrder["totalMinor"] ?? 0)
        : 0,
      orderStatus: (activeOrder?.["status"] as string | null | undefined) ?? null,
      orderCreatedAt: (activeOrder?.["createdAt"] as string | null | undefined) ?? null,
      orderCashierName:
        (activeOrder?.["cashierName"] as string | null | undefined) ??
        (raw["orderCashierName"] as string | null | undefined) ??
        null,
      order: orderSummary,
      currency: String(activeOrder?.["currency"] || currency),
      dimmed: !matchesFilter,
      isDefaultSlot,
      version: Number(raw["version"] ?? 1),
    };
  });
}
