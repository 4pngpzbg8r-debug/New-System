import React, { useMemo, useRef, useState } from "react";
import { Clock, Lock, Users } from "lucide-react";
import type { CafeTable } from "./cafeFloorGeometry.js";

/**
 * Exact 20-table coordinates calibrated onto the official Light & Dark 3D Café references
 * (cafe-pos-20-light.webp / cafe-pos-20-dark.webp, 2048x1152, 16:9):
 * - Back row (left -> right):   16, 17, 18, 19 (round), 20 (rectangular sofa table)
 * - Second row (left -> right): 11, 12, 13, 14 (round), 15 (rectangular sofa table)
 * - Third row (left -> right):   6,  7,  8,  9, 10 (round)
 * - Front row (left -> right):   1,  2,  3,  4,  5 (round)
 */
export interface CafeSceneSlot {
  slot: number;
  x: number;
  y: number;
  kind: "native-square" | "native-booth" | "native-round" | "synth-square";
  widthPct: number;
  heightPct: number;
}

export const CAFE_POS_SCENE_LIGHT = "/assets/aistudio/cafe-pos-20-light.webp";

export const CAFE_POS_SCENE_DARK = "/assets/aistudio/cafe-pos-20-dark.webp";

export const CAFE_POS_SCENE_IMAGE = CAFE_POS_SCENE_LIGHT;

export const CAFE_SCENE_20_SLOTS: readonly CafeSceneSlot[] = [
  // Front row (left -> right): 1, 2, 3, 4, 5 (round 4-chair)
  { slot: 1, x: 13.0, y: 71.5, kind: "native-round", widthPct: 11.2, heightPct: 14.5 },
  { slot: 2, x: 33.5, y: 71.9, kind: "native-round", widthPct: 11.4, heightPct: 14.8 },
  { slot: 3, x: 53.7, y: 71.6, kind: "native-round", widthPct: 11.4, heightPct: 14.8 },
  { slot: 4, x: 72.6, y: 71.6, kind: "native-round", widthPct: 11.4, heightPct: 14.8 },
  { slot: 5, x: 91.7, y: 71.5, kind: "native-round", widthPct: 11.2, heightPct: 14.5 },
  // Third row (left -> right): 6, 7, 8, 9, 10 (round 4-chair)
  { slot: 6, x: 14.7, y: 56.7, kind: "native-round", widthPct: 10.6, heightPct: 13.0 },
  { slot: 7, x: 34.5, y: 56.9, kind: "native-round", widthPct: 10.8, heightPct: 13.0 },
  { slot: 8, x: 53.3, y: 56.6, kind: "native-round", widthPct: 10.8, heightPct: 13.0 },
  { slot: 9, x: 71.3, y: 57.0, kind: "native-round", widthPct: 10.8, heightPct: 13.0 },
  { slot: 10, x: 89.8, y: 56.6, kind: "native-round", widthPct: 10.6, heightPct: 13.0 },
  // Second row (left -> right): 11, 12, 13, 14 (round), 15 (rectangular sofa table)
  { slot: 11, x: 17.5, y: 44.0, kind: "native-round", widthPct: 9.6, heightPct: 11.6 },
  { slot: 12, x: 35.6, y: 44.0, kind: "native-round", widthPct: 9.8, heightPct: 11.6 },
  { slot: 13, x: 52.9, y: 44.0, kind: "native-round", widthPct: 9.8, heightPct: 11.6 },
  { slot: 14, x: 69.8, y: 43.9, kind: "native-round", widthPct: 9.8, heightPct: 11.6 },
  { slot: 15, x: 86.9, y: 43.6, kind: "native-booth", widthPct: 11.8, heightPct: 12.2 },
  // Back row (left -> right): 16, 17, 18, 19 (round), 20 (rectangular sofa table)
  { slot: 16, x: 20.4, y: 32.1, kind: "native-round", widthPct: 8.6, heightPct: 10.2 },
  { slot: 17, x: 36.4, y: 32.6, kind: "native-round", widthPct: 8.8, heightPct: 10.2 },
  { slot: 18, x: 51.9, y: 32.1, kind: "native-round", widthPct: 8.8, heightPct: 10.2 },
  { slot: 19, x: 68.2, y: 32.1, kind: "native-round", widthPct: 8.8, heightPct: 10.2 },
  { slot: 20, x: 82.8, y: 32.1, kind: "native-booth", widthPct: 10.8, heightPct: 10.8 },
];

/** Backward-compatible alias pointing to the canonical 20-table layout. */
export const CAFE_SCENE_16_SLOTS: readonly CafeSceneSlot[] = CAFE_SCENE_20_SLOTS;

export function getCafeSceneSlot(tableNum?: number | string | null): CafeSceneSlot {
  const n = Number(String(tableNum ?? "").replace(/\D/g, ""));
  if (Number.isFinite(n) && n >= 1) {
    const exact = CAFE_SCENE_20_SLOTS.find((s) => s.slot === n);
    if (exact) return exact;
    return CAFE_SCENE_20_SLOTS[(n - 1) % CAFE_SCENE_20_SLOTS.length]!;
  }
  return CAFE_SCENE_20_SLOTS[0]!;
}

/**
 * Computes a zoomed background crop style centered directly over a given table slot
 * from the active dual-theme architectural 3D floor image.
 */
export function getCafeTableCropStyle(
  tableNum?: number | string | null,
  isDark = false,
): React.CSSProperties {
  const slot = getCafeSceneSlot(tableNum);
  const src = isDark ? CAFE_POS_SCENE_DARK : CAFE_POS_SCENE_LIGHT;
  return {
    backgroundImage: `url("${src}")`,
    backgroundSize: "520% 520%",
    backgroundPosition: `${slot.x}% ${slot.y}%`,
    backgroundRepeat: "no-repeat",
  };
}

export type VisualTableState =
  | "available"
  | "occupied"
  | "in_progress"
  | "payment_pending"
  | "partially_paid"
  | "paid"
  | "reserved"
  | "suspended"
  | "disabled";

export const TABLE_VISUAL_STATE_META: Record<
  VisualTableState,
  {
    color: string;
    glow: string;
    border: string;
    bg: string;
    ar: string;
    en: string;
  }
> = {
  available: {
    color: "#22c55e",
    glow: "0 0 0 2px rgba(34,197,94,0.8), 0 0 16px rgba(34,197,94,0.42)",
    border: "rgba(34, 197, 94, 0.9)",
    bg: "linear-gradient(180deg, rgba(22,163,74,0.95), rgba(21,128,61,0.97))",
    ar: "متاحة",
    en: "Available",
  },
  occupied: {
    color: "#ef4444",
    glow: "0 0 0 2px rgba(239,68,68,0.92), 0 0 20px rgba(220,38,38,0.58)",
    border: "rgba(248, 113, 113, 0.95)",
    bg: "linear-gradient(180deg, rgba(220,38,38,0.95), rgba(185,28,28,0.97))",
    ar: "مشغولة",
    en: "Occupied",
  },
  in_progress: {
    color: "#f97316",
    glow: "0 0 0 2px rgba(249,115,22,0.92), 0 0 20px rgba(234,88,12,0.55)",
    border: "rgba(251, 146, 60, 0.95)",
    bg: "linear-gradient(180deg, rgba(234,88,12,0.95), rgba(194,65,12,0.97))",
    ar: "طلب قيد التحضير",
    en: "Order in Progress",
  },
  payment_pending: {
    color: "#f97316",
    glow: "0 0 0 2px rgba(249,115,22,0.95), 0 0 20px rgba(234,88,12,0.58)",
    border: "rgba(251, 146, 60, 0.95)",
    bg: "linear-gradient(180deg, rgba(234,88,12,0.96), rgba(194,65,12,0.98))",
    ar: "فاتورة غير مدفوعة",
    en: "Unpaid Invoice",
  },
  partially_paid: {
    color: "#a855f7",
    glow: "0 0 0 2px rgba(168,85,247,0.92), 0 0 20px rgba(147,51,234,0.55)",
    border: "rgba(192, 132, 252, 0.95)",
    bg: "linear-gradient(180deg, rgba(147,51,234,0.95), rgba(107,33,168,0.97))",
    ar: "مدفوعة جزئياً",
    en: "Partially Paid",
  },
  paid: {
    color: "#22c55e",
    glow: "0 0 0 2px rgba(34,197,94,0.88), 0 0 18px rgba(16,185,129,0.5)",
    border: "rgba(74, 222, 128, 0.95)",
    bg: "linear-gradient(180deg, rgba(16,185,129,0.95), rgba(5,150,105,0.97))",
    ar: "مدفوعة بالكامل",
    en: "Fully Paid",
  },
  reserved: {
    color: "#3b82f6",
    glow: "0 0 0 2px rgba(59,130,246,0.92), 0 0 20px rgba(37,99,235,0.55)",
    border: "rgba(96, 165, 250, 0.95)",
    bg: "linear-gradient(180deg, rgba(37,99,235,0.95), rgba(29,78,216,0.97))",
    ar: "محجوزة",
    en: "Reserved",
  },
  suspended: {
    color: "#64748b",
    glow: "0 0 0 2px rgba(100,116,139,0.82), 0 0 14px rgba(71,85,105,0.45)",
    border: "rgba(148, 163, 184, 0.9)",
    bg: "linear-gradient(180deg, rgba(71,85,105,0.94), rgba(51,65,85,0.96))",
    ar: "موقوفة مؤقتاً",
    en: "Held / Suspended",
  },
  disabled: {
    color: "#64748b",
    glow: "0 0 0 2px rgba(100,116,139,0.75)",
    border: "rgba(148, 163, 184, 0.8)",
    bg: "linear-gradient(180deg, rgba(71,85,105,0.92), rgba(30,41,59,0.95))",
    ar: "غير متاحة",
    en: "Inactive",
  },
};

export function resolveVisualTableState(table: CafeTable): VisualTableState {
  if (table.status === "unavailable" || table.statusOverride === "unavailable") {
    return "disabled";
  }
  if (table.status === "cleaning" || table.statusOverride === "cleaning") {
    return "suspended";
  }
  if (table.orderId || table.order) {
    const orderStatus = String(table.orderStatus || table.order?.status || "").toLowerCase();
    const totalMinor = Number(table.orderTotalMinor ?? table.order?.totalMinor ?? 0);
    const dueMinor = Number(table.orderDueMinor ?? table.order?.dueMinor ?? 0);
    const paidMinor = Math.max(0, totalMinor - dueMinor);
    if (orderStatus === "suspended" || orderStatus === "held") {
      return "suspended";
    }
    if (orderStatus === "paid" || (totalMinor > 0 && dueMinor === 0 && paidMinor > 0)) {
      return "paid";
    }
    if (paidMinor > 0 && dueMinor > 0) {
      return "partially_paid";
    }
    if (orderStatus === "served" || table.status === "unpaid") {
      return dueMinor > 0 ? "payment_pending" : "occupied";
    }
    if (orderStatus === "sent" || orderStatus === "preparing" || orderStatus === "ready") {
      return "in_progress";
    }
    return "occupied";
  }
  if (table.status === "reserved" || table.statusOverride === "reserved") {
    return "reserved";
  }
  return "available";
}

function formatShortElapsed(iso?: string | null, isAr = true): string | null {
  if (!iso) return null;
  const started = Date.parse(iso);
  if (!Number.isFinite(started)) return null;
  const mins = Math.max(0, Math.floor((Date.now() - started) / 60_000));
  if (mins < 1) return isAr ? "الآن" : "now";
  if (mins < 60) return isAr ? `${mins}د` : `${mins}m`;
  return `${Math.floor(mins / 60)}h`;
}

export interface CafePosStageProps {
  tables: CafeTable[];
  selectedTableId: string | number | null;
  lang: "ar" | "en";
  dark?: boolean;
  fmt: (minor: number, code?: string) => string;
  currency: string;
  editLayoutMode?: boolean;
  /** Backend table IDs that have persisted custom (posX, posY) or active drag positions. */
  customPositionedIds?: ReadonlySet<number>;
  onSelectTable: (table: CafeTable) => void;
  onClearSelection?: () => void;
  onMoveTablePosition?: (table: CafeTable, xPct: number, yPct: number) => void;
}

export const CafePosStage: React.FC<CafePosStageProps> = ({
  tables,
  selectedTableId,
  lang,
  dark = false,
  fmt,
  currency,
  editLayoutMode = false,
  customPositionedIds,
  onSelectTable,
  onClearSelection,
  onMoveTablePosition,
}) => {
  const isAr = lang === "ar";
  const stageRef = useRef<HTMLDivElement | null>(null);
  const suppressClickRef = useRef<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [dragging, setDragging] = useState<{
    id: string;
    x: number;
    y: number;
  } | null>(null);
  const dragRef = useRef<{
    table: CafeTable;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null>(null);

  const selectedKey =
    selectedTableId !== null && selectedTableId !== undefined ? String(selectedTableId) : "";

  const placedTables = useMemo(() => {
    const sorted = [...tables].sort(
      (a, b) =>
        Number(a.tableNumber ?? a.backendId ?? a.id) -
        Number(b.tableNumber ?? b.backendId ?? b.id),
    );
    return sorted.map((table, index) => {
      const num = Number(table.tableNumber ?? table.backendId ?? index + 1);
      const exactSlot = CAFE_SCENE_20_SLOTS.find((s) => s.slot === num);
      const slot = exactSlot || CAFE_SCENE_20_SLOTS[index % CAFE_SCENE_20_SLOTS.length]!;
      const isExtra = !exactSlot && index >= CAFE_SCENE_20_SLOTS.length;
      const defaultX = isExtra ? 18 + ((index - 20) % 5) * 14 : slot.x;
      const defaultY = isExtra ? 40 + Math.floor((index - 20) / 5) * 13 : slot.y;
      const hasCustomPos =
        table.backendId !== undefined && customPositionedIds?.has(table.backendId);
      const baseX = hasCustomPos && Number.isFinite(table.xPercent) ? table.xPercent : defaultX;
      const baseY = hasCustomPos && Number.isFinite(table.yPercent) ? table.yPercent : defaultY;
      return {
        table,
        slot,
        isExtra,
        x: dragging?.id === table.id ? dragging.x : baseX,
        y: dragging?.id === table.id ? dragging.y : baseY,
      };
    });
  }, [tables, dragging, customPositionedIds]);

  const handlePointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    table: CafeTable,
    x: number,
    y: number,
  ) => {
    if (!editLayoutMode || table.locked) return;
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    dragRef.current = {
      table,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: x,
      origY: y,
      lastX: x,
      lastY: y,
      moved: false,
    };
    setDragging({ id: table.id, x, y });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>, table: CafeTable) => {
    const d = dragRef.current;
    if (!d || d.table.id !== table.id || !stageRef.current) return;
    const dx = e.clientX - d.startClientX;
    const dy = e.clientY - d.startClientY;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true;
    const rect = stageRef.current.getBoundingClientRect();
    const nx = Math.max(5, Math.min(95, d.origX + (dx / rect.width) * 100));
    const ny = Math.max(24, Math.min(84, d.origY + (dy / rect.height) * 100));
    d.lastX = nx;
    d.lastY = ny;
    setDragging({ id: table.id, x: nx, y: ny });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>, table: CafeTable) => {
    const d = dragRef.current;
    if (!d || d.table.id !== table.id) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }
    const moved = d.moved;
    const finalX = d.lastX;
    const finalY = d.lastY;
    dragRef.current = null;
    setDragging(null);
    if (moved) {
      suppressClickRef.current = table.id;
      window.setTimeout(() => {
        if (suppressClickRef.current === table.id) suppressClickRef.current = null;
      }, 120);
      if (onMoveTablePosition) {
        onMoveTablePosition(table, Math.round(finalX * 10) / 10, Math.round(finalY * 10) / 10);
      }
    }
  };

  const table2Selected =
    selectedKey === "2" ||
    placedTables.some(
      ({ table }) =>
        Number(table.tableNumber ?? table.id) === 2 &&
        (selectedKey === String(table.id) ||
          (table.backendId !== undefined && selectedKey === String(table.backendId))),
    );

  return (
    <div className={`pp-cafe-stage-viewport${dark ? " is-night" : " is-day"}`}>
      <div
        className="pp-cafe-stage-frame"
        ref={stageRef}
        onClick={(e) => {
          if (editLayoutMode) return;
          if (
            e.target === e.currentTarget ||
            (e.target as HTMLElement).classList.contains("pp-cafe-stage-tables")
          ) {
            onClearSelection?.();
          }
        }}
      >
        {/* Dual-layer cross-fading realistic Daytime & Nighttime lighting environments */}
        <img
          src={CAFE_POS_SCENE_LIGHT}
          alt={isAr ? "مخطط مقهى PLAYPAUSE النهاري ثلاثي الأبعاد" : "PLAYPAUSE 3D Café Daytime Floor Plan"}
          className={`pp-cafe-stage-bg-img is-day-layer${dark ? " is-hidden" : ""}`}
          draggable={false}
        />
        <img
          src={CAFE_POS_SCENE_DARK}
          alt={isAr ? "مخطط مقهى PLAYPAUSE الليلي ثلاثي الأبعاد" : "PLAYPAUSE 3D Café Nighttime Floor Plan"}
          className={`pp-cafe-stage-bg-img is-night-layer${dark ? " is-visible" : ""}`}
          draggable={false}
        />
        {/* Warm indoor lamp ambient glow active during Nighttime */}
        <div className={`pp-cafe-night-lighting${dark ? " is-visible" : ""}`} aria-hidden="true" />

        {/* Subtle chrome masks concealing baked-in header/dock chrome and Table 2 static selection pill */}
        <div className="pp-cafe-stage-top-mask" aria-hidden="true" />
        <div className="pp-cafe-stage-bottom-mask" aria-hidden="true" />
        {!table2Selected && <div className="pp-cafe-stage-selected-mask" aria-hidden="true" />}

        {/* Subtle theme-aware vignette for clean glass contrast */}
        <div className="pp-cafe-stage-vignette" aria-hidden="true" />

        {/* Interactive 20-Table Overlays */}
        <div
          className="pp-cafe-stage-tables"
          role="group"
          aria-label={isAr ? "طاولات المقهى (20 طاولة)" : "Café tables (20 tables)"}
        >
          {placedTables.map(({ table, slot, isExtra, x, y }) => {
            const visualState = resolveVisualTableState(table);
            const meta = TABLE_VISUAL_STATE_META[visualState];
            const isSelected =
              selectedKey !== "" &&
              (selectedKey === String(table.id) ||
                (table.backendId !== undefined && selectedKey === String(table.backendId)));
            const isHovered = hoveredId === table.id;
            const isDragging = dragging?.id === table.id;
            const totalMinor = Number(table.orderTotalMinor ?? table.order?.totalMinor ?? 0);
            const itemCount = Number(table.itemCount ?? 0);
            const elapsed = formatShortElapsed(table.orderCreatedAt, isAr);
            const isBooth =
              !isExtra && (slot.kind === "native-booth" || table.type === "rectangular");
            const isRound = !isBooth && !isExtra;
            const isSynth = slot.kind === "synth-square" || isExtra;
            const tableRotation = Number(table.rotation ?? 0);
            const displayNum = String(table.tableNumber ?? table.label).replace(
              /^(?:t|table|طاولة)\s*/i,
              "",
            );

            return (
              <button
                key={table.id}
                type="button"
                data-shape={isBooth ? "rectangle" : isRound ? "round" : "square"}
                data-table-number={displayNum}
                className={[
                  "pp-scene-table-btn",
                  `state-${visualState}`,
                  isSelected ? "is-selected" : "",
                  isRound ? "is-round" : "",
                  isBooth ? "is-booth" : "",
                  isSynth ? "is-synth" : "",
                  editLayoutMode ? "is-editable" : "",
                  isDragging ? "is-dragging" : "",
                  table.locked ? "is-locked" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                style={{
                  left: `${x}%`,
                  top: `${y}%`,
                  width: `${slot.widthPct}%`,
                  height: `${slot.heightPct}%`,
                  transform: tableRotation
                    ? `translate(-50%, -50%) rotate(${tableRotation}deg)`
                    : undefined,
                  touchAction: editLayoutMode ? "none" : "auto",
                  ["--tbl-color" as string]: meta.color,
                  ["--tbl-border" as string]: meta.border,
                  ["--tbl-glow" as string]: meta.glow,
                }}
                onMouseEnter={() => setHoveredId(table.id)}
                onMouseLeave={() => setHoveredId((cur) => (cur === table.id ? null : cur))}
                onPointerDown={(e) => handlePointerDown(e, table, x, y)}
                onPointerMove={(e) => handlePointerMove(e, table)}
                onPointerUp={(e) => handlePointerUp(e, table)}
                onPointerCancel={(e) => handlePointerUp(e, table)}
                onClick={(e) => {
                  e.stopPropagation();
                  if (suppressClickRef.current === table.id) return;
                  onSelectTable(table);
                }}
                aria-label={
                  isAr
                    ? `طاولة ${displayNum} — ${meta.ar}`
                    : `Table ${displayNum} — ${meta.en}`
                }
                aria-pressed={isSelected}
              >
                {/* Matching architectural 3D wood table + blue/grey chairs for extra user-added tables */}
                {isSynth && (
                  <span className="pp-synth-table-group" aria-hidden="true">
                    <span className="pp-synth-chair pp-synth-chair-tl" />
                    <span className="pp-synth-chair pp-synth-chair-tr" />
                    <span className="pp-synth-chair pp-synth-chair-bl" />
                    <span className="pp-synth-chair pp-synth-chair-br" />
                    <span className="pp-synth-tabletop">
                      <span className="pp-synth-plant" />
                    </span>
                  </span>
                )}

                {/* Status / Selected illuminated blue glowing ring around base */}
                <span className="pp-scene-table-halo" aria-hidden="true" />

                {/* Selected pill label matching reference ("محددة") */}
                {isSelected && !editLayoutMode && (
                  <span className="pp-scene-selected-tag" aria-hidden="true">
                    {isAr ? "محددة" : "Selected"}
                  </span>
                )}

                {/* Clean sculpted dark-clay table number badge + live status dot */}
                <span className="pp-scene-table-badge">
                  <span className="pp-scene-table-num pp-tabular">{displayNum}</span>
                  <i
                    className="pp-scene-badge-dot"
                    style={{ backgroundColor: meta.color }}
                    aria-hidden="true"
                  />
                  {table.locked && <Lock size={9} className="pp-scene-table-lock" />}
                </span>

                {/* Compact active bill pill when table has an open invoice */}
                {totalMinor > 0 && (
                  <span className="pp-scene-table-amount pp-tabular" dir="ltr">
                    {fmt(totalMinor, table.currency || currency)}
                  </span>
                )}

                {/* Rich Hover Tooltip */}
                {isHovered && !isDragging && (
                  <span
                    className={`pp-scene-table-tooltip${y < 42 ? " is-below" : ""}`}
                    dir={isAr ? "rtl" : "ltr"}
                    aria-hidden="true"
                  >
                    <span className="pp-scene-tooltip-head">
                      <strong>
                        {isAr ? `طاولة ${displayNum}` : `Table ${displayNum}`}
                      </strong>
                      <span
                        className="pp-scene-tooltip-dot"
                        style={{ backgroundColor: meta.color }}
                      />
                      <em>{isAr ? meta.ar : meta.en}</em>
                    </span>
                    <span className="pp-scene-tooltip-meta pp-tabular">
                      <span>
                        <Users size={10} /> {table.seats}
                      </span>
                      {itemCount > 0 && (
                        <span>
                          · {itemCount} {isAr ? "صنف" : "items"}
                        </span>
                      )}
                      {elapsed && (
                        <span>
                          · <Clock size={10} /> {elapsed}
                        </span>
                      )}
                    </span>
                    {table.status === "reserved" && table.reservation?.guestName && (
                      <span className="pp-scene-tooltip-res">
                        {table.reservation.guestName}
                        {table.reservation.time ? ` · ${table.reservation.time}` : ""}
                      </span>
                    )}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Subtle status legend chip along lower wood floor */}
        <div className="pp-scene-legend" dir={isAr ? "rtl" : "ltr"}>
          {(
            [
              "available",
              "occupied",
              "payment_pending",
              "reserved",
              "partially_paid",
              "suspended",
            ] as VisualTableState[]
          ).map((key) => (
            <span key={key} className="pp-scene-legend-item">
              <i style={{ backgroundColor: TABLE_VISUAL_STATE_META[key].color }} />
              <span>
                {isAr ? TABLE_VISUAL_STATE_META[key].ar : TABLE_VISUAL_STATE_META[key].en}
              </span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};

export default CafePosStage;
