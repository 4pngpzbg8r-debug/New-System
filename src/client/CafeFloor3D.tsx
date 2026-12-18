import type { ReactElement } from "react";

const ACTIVE_ORDER_STATES = ["open", "sent", "preparing", "ready", "served"];

/**
 * Spatial coordinates for the 16 dining tables across the Café floor plan
 * (Row 1: Tables 1-8 along back wall; Row 2: Tables 9-16 along front aisle).
 */
export const CAFE_FLOOR_16_SLOTS: ReadonlyArray<{ x: number; y: number }> = [
  // Back Row (T1-T8)
  { x: 10, y: 28 },
  { x: 20, y: 28 },
  { x: 30, y: 28 },
  { x: 40, y: 28 },
  { x: 60, y: 28 },
  { x: 70, y: 28 },
  { x: 80, y: 28 },
  { x: 90, y: 28 },
  // Front Row (T9-T16)
  { x: 10, y: 72 },
  { x: 20, y: 72 },
  { x: 30, y: 72 },
  { x: 40, y: 72 },
  { x: 60, y: 72 },
  { x: 70, y: 72 },
  { x: 80, y: 72 },
  { x: 90, y: 72 },
];

const DEFAULT_ROUND_INDICES = new Set([1, 3, 9, 11, 13]);

export interface CafeFloor3DProps {
  tables: any[];
  orderMap: Map<number, any>;
  reservedSet: Set<number>;
  selectedTableId: string;
  onSelectTable: (tableId: string) => void;
  onToggleReserve: (tableId: number) => void;
  fmt: (amount: number, currency?: string) => string;
  currency: string;
  lang: string;
  text: (key: string) => string;
  statusFilter?: "all" | "free" | "occupied" | "reserved";
  canEditLayout?: boolean;
  editLayoutMode?: boolean;
  draftPositions?: Record<number, { posX: number; posY: number }>;
  onUpdateTablePos?: (tableId: number, posX: number, posY: number) => void;
  onSaveLayout?: () => void;
  onResetLayout?: () => void;
  onExitEditLayout?: () => void;
  onOpenTableManager?: () => void;
  layoutBusy?: boolean;
}

export type FloorTableHotspot = {
  slotIndex: number;
  tableId: number;
  labelNum: string;
  x: number;
  y: number;
  shape: "round" | "square";
  state: "free" | "occupied" | "reserved";
  selected: boolean;
  active: boolean;
  dimmed: boolean;
  orderTotal: number;
  itemCount: number;
  currency: string;
};

function tableNumericOrder(table: any, fallbackIndex: number): number {
  const raw = String(table?.tableNumber ?? table?.label ?? table?.id ?? "").trim();
  const match = raw.match(/(\d+)/);
  if (match) return Number(match[1]);
  return fallbackIndex + 1;
}

function tableNumberText(table: any, fallbackIndex: number): string {
  const raw = String(table?.tableNumber ?? table?.label ?? table?.id ?? "").trim();
  if (/^\d+$/.test(raw)) return raw;
  const match = raw.match(/^(?:table|طاولة|t)\s*#?\s*(\d+)$/i);
  if (match) return match[1]!;
  return raw || String(fallbackIndex + 1);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function buildCafeFloorHotspots(params: {
  tables: any[];
  orderMap: Map<number, any>;
  reservedSet: Set<number>;
  selectedTableId: string;
  statusFilter?: "all" | "free" | "occupied" | "reserved";
  currency: string;
  editLayoutMode?: boolean;
  draftPositions?: Record<number, { posX: number; posY: number }>;
}): FloorTableHotspot[] {
  const {
    tables,
    orderMap,
    reservedSet,
    selectedTableId,
    statusFilter = "all",
    currency,
    editLayoutMode = false,
    draftPositions,
  } = params;

  const sorted = [...(tables || [])].sort(
    (a, b) => tableNumericOrder(a, 0) - tableNumericOrder(b, 0) || Number(a.id) - Number(b.id),
  );

  return sorted.slice(0, 16).map((table, idx) => {
    const tid = Number(table.id);
    const slot = CAFE_FLOOR_16_SLOTS[idx] || CAFE_FLOOR_16_SLOTS[CAFE_FLOOR_16_SLOTS.length - 1]!;
    const draft = editLayoutMode ? draftPositions?.[tid] : undefined;
    const savedX = table.posX ?? table.pos_x;
    const savedY = table.posY ?? table.pos_y;
    const baseX =
      Number.isFinite(Number(savedX)) && Number(savedX) > 0 ? clamp(Number(savedX), 6, 94) : slot.x;
    const baseY =
      Number.isFinite(Number(savedY)) && Number(savedY) > 0
        ? clamp(Number(savedY), 14, 92)
        : slot.y;
    const x = draft && Number.isFinite(draft.posX) ? clamp(draft.posX, 6, 94) : baseX;
    const y = draft && Number.isFinite(draft.posY) ? clamp(draft.posY, 14, 92) : baseY;

    const optOrder = orderMap.get(tid);
    const occupied = optOrder
      ? Boolean(ACTIVE_ORDER_STATES.includes(optOrder.status) && (optOrder.items?.length || 0) > 0)
      : Boolean(table.status === "occupied" || table.occupied);
    const isReserved =
      !occupied && Boolean(table.active) && (reservedSet.has(tid) || Boolean(table.reserved));
    const state: "free" | "occupied" | "reserved" = occupied
      ? "occupied"
      : isReserved
        ? "reserved"
        : "free";
    const matchesFilter = statusFilter === "all" || statusFilter === state;
    const orderTotal = optOrder
      ? Number(optOrder.totalMinor || 0)
      : Number(table.orderTotalMinor ?? table.activeOrderTotalMinor ?? table.orderDueMinor ?? 0);
    const itemCount = optOrder
      ? (optOrder.items || []).reduce(
          (sum: number, item: any) => sum + Number(item.quantity || 0),
          0,
        )
      : Number(table.activeOrderItemCount || 0);
    const shape: "round" | "square" =
      table.shape === "round"
        ? "round"
        : table.shape === "square"
          ? "square"
          : DEFAULT_ROUND_INDICES.has(idx)
            ? "round"
            : "square";

    return {
      slotIndex: idx,
      tableId: tid,
      labelNum: tableNumberText(table, idx),
      x,
      y,
      shape,
      state,
      selected: selectedTableId === String(table.id),
      active: Boolean(table.active),
      dimmed: !matchesFilter || !table.active,
      orderTotal,
      itemCount,
      currency: table.currency || currency,
    };
  });
}

export function CafeFloor3D(_props: CafeFloor3DProps): ReactElement | null {
  return null;
}
