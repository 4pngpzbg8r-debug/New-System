import React, { useMemo, useRef, useState } from "react";
import { Clock, Lock, Users } from "lucide-react";
import type { CafeTable } from "./cafeFloorGeometry.js";

/**
 * Exact 16-table coordinates calibrated onto the uploaded Light & Dark 4K Café visual references
 * (IMG_0553_fd7ae03e.webp / IMG_0554_d014e271.webp, 2048x1157, ~16:9):
 * - Front row (left -> right): 1 (far-left square), 2 (square), 3 (square), 4 (square), 5 (round)
 * - Middle row (right -> left): 6 (round), 7 (square), 8 (square), 9 (square)
 * - Left feature table: 10 (rectangular large 4-chair)
 * - Back row (left -> right): 11 (square), 12 (square), 13 (square), 14 (round)
 * - Right feature tables: 15 (upper rectangular large 4-chair), 16 (lower square 4-chair)
 */
export interface CafeSceneSlot {
  slot: number;
  x: number;
  y: number;
  kind: "native-square" | "native-booth" | "native-round" | "synth-square";
  widthPct: number;
  heightPct: number;
}

export const CAFE_POS_SCENE_LIGHT = "/assets/aistudio/IMG_0553_fd7ae03e.webp";

export const CAFE_POS_SCENE_DARK = "/assets/aistudio/IMG_0554_d014e271.webp";

export const CAFE_POS_SCENE_IMAGE = CAFE_POS_SCENE_LIGHT;

export const CAFE_SCENE_16_SLOTS: readonly CafeSceneSlot[] = [
  // Front row (left -> right): 1, 2, 3, 4 (square), 5 (round)
  { slot: 1, x: 9.3, y: 65.7, kind: "native-square", widthPct: 8.6, heightPct: 12.2 },
  { slot: 2, x: 25.6, y: 75.4, kind: "native-square", widthPct: 9.4, heightPct: 12.6 },
  { slot: 3, x: 43.7, y: 75.5, kind: "native-square", widthPct: 9.4, heightPct: 12.6 },
  { slot: 4, x: 60.7, y: 75.2, kind: "native-square", widthPct: 9.4, heightPct: 12.6 },
  { slot: 5, x: 77.8, y: 76.1, kind: "native-round", widthPct: 9.0, heightPct: 12.4 },
  // Middle row (right -> left): 6 (round), 7, 8, 9 (square)
  { slot: 6, x: 75.4, y: 60.1, kind: "native-round", widthPct: 8.6, heightPct: 11.4 },
  { slot: 7, x: 59.9, y: 59.0, kind: "native-square", widthPct: 8.8, heightPct: 11.6 },
  { slot: 8, x: 43.4, y: 59.0, kind: "native-square", widthPct: 8.8, heightPct: 11.6 },
  { slot: 9, x: 26.1, y: 59.5, kind: "native-square", widthPct: 8.8, heightPct: 11.6 },
  // Left feature rectangular table: 10
  { slot: 10, x: 14.9, y: 51.5, kind: "native-booth", widthPct: 9.2, heightPct: 12.4 },
  // Back row (left -> right): 11, 12, 13 (square), 14 (round)
  { slot: 11, x: 26.8, y: 44.0, kind: "native-square", widthPct: 8.2, heightPct: 10.6 },
  { slot: 12, x: 43.8, y: 44.2, kind: "native-square", widthPct: 8.2, heightPct: 10.6 },
  { slot: 13, x: 59.5, y: 44.4, kind: "native-square", widthPct: 8.2, heightPct: 10.6 },
  { slot: 14, x: 72.2, y: 43.7, kind: "native-round", widthPct: 8.0, heightPct: 10.4 },
  // Right feature tables: 15 (upper rectangular), 16 (lower square)
  { slot: 15, x: 87.0, y: 50.7, kind: "native-booth", widthPct: 9.2, heightPct: 12.2 },
  { slot: 16, x: 89.8, y: 65.7, kind: "native-square", widthPct: 8.6, heightPct: 12.0 },
];

export function getCafeSceneSlot(tableNum?: number | string | null): CafeSceneSlot {
  const n = Number(String(tableNum ?? "").replace(/\D/g, ""));
  if (Number.isFinite(n) && n >= 1) {
    const exact = CAFE_SCENE_16_SLOTS.find((s) => s.slot === n);
    if (exact) return exact;
    return CAFE_SCENE_16_SLOTS[(n - 1) % CAFE_SCENE_16_SLOTS.length]!;
  }
  return CAFE_SCENE_16_SLOTS[0]!;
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
  | "reserved"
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
    color: "#3b82f6",
    glow: "0 0 0 2px rgba(59,130,246,0.92), 0 0 20px rgba(37,99,235,0.58)",
    border: "rgba(96, 165, 250, 0.95)",
    bg: "linear-gradient(180deg, rgba(37,99,235,0.95), rgba(29,78,216,0.97))",
    ar: "مشغولة",
    en: "Occupied",
  },
  in_progress: {
    color: "#f97316",
    glow: "0 0 0 2px rgba(249,115,22,0.92), 0 0 20px rgba(234,88,12,0.55)",
    border: "rgba(251, 146, 60, 0.95)",
    bg: "linear-gradient(180deg, rgba(234,88,12,0.95), rgba(194,65,12,0.97))",
    ar: "قيد التحضير",
    en: "In Progress",
  },
  payment_pending: {
    color: "#eab308",
    glow: "0 0 0 2px rgba(234,179,8,0.95), 0 0 20px rgba(202,138,4,0.58)",
    border: "rgba(250, 204, 21, 0.95)",
    bg: "linear-gradient(180deg, rgba(217,119,6,0.96), rgba(161,98,7,0.98))",
    ar: "بانتظار الدفع",
    en: "Payment Pending",
  },
  reserved: {
    color: "#a855f7",
    glow: "0 0 0 2px rgba(168,85,247,0.92), 0 0 20px rgba(147,51,234,0.55)",
    border: "rgba(192, 132, 252, 0.95)",
    bg: "linear-gradient(180deg, rgba(147,51,234,0.95), rgba(107,33,168,0.97))",
    ar: "محجوزة",
    en: "Reserved",
  },
  disabled: {
    color: "#64748b",
    glow: "0 0 0 2px rgba(100,116,139,0.75)",
    border: "rgba(148, 163, 184, 0.8)",
    bg: "linear-gradient(180deg, rgba(71,85,105,0.92), rgba(30,41,59,0.95))",
    ar: "معطلة",
    en: "Disabled",
  },
};

export function resolveVisualTableState(table: CafeTable): VisualTableState {
  if (table.status === "unavailable" || table.statusOverride === "unavailable") {
    return "disabled";
  }
  if (table.status === "cleaning" || table.statusOverride === "cleaning") {
    return "disabled";
  }
  if (table.orderId || table.order) {
    const orderStatus = String(table.orderStatus || table.order?.status || "").toLowerCase();
    const dueMinor = Number(table.orderDueMinor ?? table.order?.dueMinor ?? 0);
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
      (a, b) => Number(a.backendId ?? a.id) - Number(b.backendId ?? b.id),
    );
    return sorted.map((table, index) => {
      const slot = CAFE_SCENE_16_SLOTS[index % CAFE_SCENE_16_SLOTS.length]!;
      const isExtra = index >= CAFE_SCENE_16_SLOTS.length;
      const defaultX = isExtra ? 20 + ((index - 16) % 4) * 12 : slot.x;
      const defaultY = isExtra ? 46 + Math.floor((index - 16) / 4) * 12 : slot.y;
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
    const nx = Math.max(4, Math.min(96, d.origX + (dx / rect.width) * 100));
    const ny = Math.max(26, Math.min(84, d.origY + (dy / rect.height) * 100));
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

  const activeSceneImage = dark ? CAFE_POS_SCENE_DARK : CAFE_POS_SCENE_LIGHT;
  const table2Selected =
    selectedKey === "2" ||
    placedTables.some(
      ({ table }) =>
        Number(table.tableNumber ?? table.id) === 2 &&
        (selectedKey === String(table.id) ||
          (table.backendId !== undefined && selectedKey === String(table.backendId))),
    );

  return (
    <div className="pp-cafe-stage-viewport">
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
        <img
          src={activeSceneImage}
          alt={isAr ? "مخطط مقهى PLAYPAUSE ثلاثي الأبعاد" : "PLAYPAUSE 3D Café Floor Plan"}
          className="pp-cafe-stage-bg-img"
          draggable={false}
        />

        {/* Masks concealing baked-in header/dock chrome and Table 2's static selection pill in IMG_0553/IMG_0554 */}
        <div className="pp-cafe-stage-top-mask" aria-hidden="true" />
        <div className="pp-cafe-stage-bottom-mask" aria-hidden="true" />
        {!table2Selected && <div className="pp-cafe-stage-selected-mask" aria-hidden="true" />}

        {/* Subtle theme-aware vignette for clean glass contrast */}
        <div className="pp-cafe-stage-vignette" aria-hidden="true" />

        {/* Interactive 16-Table Overlays */}
        <div
          className="pp-cafe-stage-tables"
          role="group"
          aria-label={isAr ? "طاولات المقهى" : "Café tables"}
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
            const isRound = slot.kind === "native-round" && !isExtra;
            const isBooth = slot.kind === "native-booth" && !isExtra;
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
                data-shape={isRound ? "round" : isBooth ? "rectangle" : "square"}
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
                {/* Matching architectural 3D wood table + blue/grey chairs for added 4-chair tables */}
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

                {/* Subtle status / selected blue glowing halo around tabletop */}
                <span className="pp-scene-table-halo" aria-hidden="true" />

                {/* Selected pill label matching reference ("محددة") */}
                {isSelected && !editLayoutMode && (
                  <span className="pp-scene-selected-tag" aria-hidden="true">
                    {isAr ? "محددة" : "Selected"}
                  </span>
                )}

                {/* Clean sculpted soft-clay table number badge + live status dot */}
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
                    className={`pp-scene-table-tooltip${y < 46 ? " is-below" : ""}`}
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
              "in_progress",
              "payment_pending",
              "reserved",
              "disabled",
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
