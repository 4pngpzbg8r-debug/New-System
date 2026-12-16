import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  Check,
  Coffee,
  LayoutGrid,
  Maximize2,
  Move,
  Pencil,
  Plus,
  RotateCcw,
  RotateCw,
  Settings2,
  Sparkles,
  Trash2,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

export type TableStatus = "available" | "occupied" | "reserved";

export interface CafeTable {
  id: string;
  /** Numeric backend database ID when bound to live POS tables */
  backendId?: number;
  label: string;
  row: 1 | 2;
  xPercent: number; // Percentage position over the 3D floor canvas
  yPercent: number;
  seats: number;
  rotation: number;
  status: TableStatus;
  active?: boolean;
  dimmed?: boolean;
  guestCount?: number;
  orderTotal?: number;
  itemCount?: number;
  currency?: string;
}

export interface Cafe3DFloorPlanProps {
  floorImageSrc?: string;
  /** Optional live POS tables; when omitted, uses the built-in 16-table layout */
  tables?: CafeTable[];
  selectedTableId?: string;
  onSelectTable?: (table: CafeTable) => void;
  onUpdateTables?: (tables: CafeTable[]) => void;
  lang?: "ar" | "en";
  /** Optional POS integration callbacks & permissions */
  statusFilter?: "all" | "free" | "occupied" | "reserved";
  canEditLayout?: boolean;
  editLayoutMode?: boolean;
  onToggleEditLayout?: (next: boolean) => void;
  onAddTable?: () => void;
  onDeleteTable?: (table: CafeTable) => void;
  onToggleReserve?: (table: CafeTable) => void;
  onUpdateSeats?: (table: CafeTable, seats: number) => void;
  onSaveLayout?: (tables: CafeTable[]) => void;
  onResetLayout?: () => void;
  onOpenTableManager?: () => void;
  fmt?: (amountMinor: number, currency?: string) => string;
  currency?: string;
  layoutBusy?: boolean;
}

/**
 * Exact 16-table spatial anchor coordinates aligned with /public/cafe-3d-floorplan.jpg
 * Row 1: T1–T8 (upper oak row) | Row 2: T9–T16 (front oak row)
 */
export const DEFAULT_3D_TABLE_SLOTS: ReadonlyArray<{
  row: 1 | 2;
  xPercent: number;
  yPercent: number;
}> = [
  // Row 1: T1 - T8
  { row: 1, xPercent: 16.0, yPercent: 46.5 },
  { row: 1, xPercent: 25.8, yPercent: 46.5 },
  { row: 1, xPercent: 35.6, yPercent: 46.5 },
  { row: 1, xPercent: 45.4, yPercent: 46.5 },
  { row: 1, xPercent: 55.2, yPercent: 46.5 },
  { row: 1, xPercent: 65.0, yPercent: 46.5 },
  { row: 1, xPercent: 74.6, yPercent: 46.5 },
  { row: 1, xPercent: 83.8, yPercent: 46.5 },
  // Row 2: T9 - T16
  { row: 2, xPercent: 14.8, yPercent: 69.0 },
  { row: 2, xPercent: 25.1, yPercent: 69.0 },
  { row: 2, xPercent: 35.4, yPercent: 69.0 },
  { row: 2, xPercent: 45.8, yPercent: 69.0 },
  { row: 2, xPercent: 56.2, yPercent: 69.0 },
  { row: 2, xPercent: 66.6, yPercent: 69.0 },
  { row: 2, xPercent: 77.0, yPercent: 69.0 },
  { row: 2, xPercent: 87.0, yPercent: 69.0 },
];

const INITIAL_TABLES: CafeTable[] = DEFAULT_3D_TABLE_SLOTS.map((slot, idx) => ({
  id: `T${idx + 1}`,
  label: `T${idx + 1}`,
  row: slot.row,
  xPercent: slot.xPercent,
  yPercent: slot.yPercent,
  seats: 4,
  rotation: 0,
  status: "available",
  active: true,
}));

const ACTIVE_ORDER_STATES = ["open", "sent", "preparing", "ready", "served"];

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function tableNumericOrder(table: any, fallbackIndex: number): number {
  const raw = String(table?.tableNumber ?? table?.label ?? table?.id ?? "").trim();
  const match = raw.match(/(\d+)/);
  return match ? Number(match[1]) : fallbackIndex + 1;
}

function tableShortLabel(table: any, fallbackIndex: number): string {
  const raw = String(table?.label ?? table?.tableNumber ?? table?.id ?? "").trim();
  if (/^\d+$/.test(raw)) return `T${raw}`;
  const match = raw.match(/^(?:table|طاولة|t)\s*#?\s*(\d+)$/i);
  if (match) return `T${match[1]}`;
  return raw || `T${fallbackIndex + 1}`;
}

/**
 * Maps real backend Café POS tables + live orders + reservations + optional layout drafts
 * onto the 3D floor plan coordinates aligned with /public/cafe-3d-floorplan.jpg.
 */
export function mapPosTablesTo3DFloor(params: {
  tables: any[];
  orderMap: Map<number, any>;
  reservedSet: Set<number>;
  statusFilter?: "all" | "free" | "occupied" | "reserved";
  currency: string;
  editLayoutMode?: boolean;
  draftPositions?: Record<number, { posX: number; posY: number }>;
  rotations?: Record<number, number>;
}): CafeTable[] {
  const {
    tables,
    orderMap,
    reservedSet,
    statusFilter = "all",
    currency,
    editLayoutMode = false,
    draftPositions,
    rotations,
  } = params;

  const sorted = [...(tables || [])].sort(
    (a, b) => tableNumericOrder(a, 0) - tableNumericOrder(b, 0) || Number(a.id) - Number(b.id),
  );

  return sorted.map((table, idx) => {
    const tid = Number(table.id);
    const slot = DEFAULT_3D_TABLE_SLOTS[idx] ?? {
      row: (idx % 2 === 0 ? 1 : 2) as 1 | 2,
      xPercent: clamp(18 + ((idx - 16) % 7) * 11, 12, 88),
      yPercent: idx % 2 === 0 ? 57.5 : 79.0,
    };

    const draft = editLayoutMode ? draftPositions?.[tid] : undefined;
    const savedX = table.posX ?? table.pos_x;
    const savedY = table.posY ?? table.pos_y;
    const hasSavedPos =
      Number.isFinite(Number(savedX)) &&
      Number(savedX) > 0 &&
      Number.isFinite(Number(savedY)) &&
      Number(savedY) > 0;

    const xPercent =
      draft && Number.isFinite(draft.posX)
        ? clamp(draft.posX, 8, 92)
        : hasSavedPos
          ? clamp(Number(savedX), 8, 92)
          : slot.xPercent;
    const yPercent =
      draft && Number.isFinite(draft.posY)
        ? clamp(draft.posY, 34, 84)
        : hasSavedPos
          ? clamp(Number(savedY), 34, 84)
          : slot.yPercent;

    const optOrder = orderMap.get(tid);
    const occupied = optOrder
      ? Boolean(ACTIVE_ORDER_STATES.includes(optOrder.status) && (optOrder.items?.length || 0) > 0)
      : Boolean(table.status === "occupied" || table.occupied);
    const isActive = table.active !== false;
    const isReserved = !occupied && isActive && (reservedSet.has(tid) || Boolean(table.reserved));
    const status: TableStatus = occupied ? "occupied" : isReserved ? "reserved" : "available";
    const filterKey = status === "available" ? "free" : status;
    const matchesFilter = statusFilter === "all" || statusFilter === filterKey;

    const orderTotal = optOrder
      ? Number(optOrder.totalMinor || 0)
      : Number(table.orderTotalMinor ?? table.activeOrderTotalMinor ?? table.orderDueMinor ?? 0);
    const itemCount = optOrder
      ? (optOrder.items || []).reduce(
          (sum: number, item: any) => sum + Number(item.quantity || 0),
          0,
        )
      : Number(table.activeOrderItemCount || 0);

    return {
      id: String(table.id),
      backendId: Number.isFinite(tid) ? tid : undefined,
      label: tableShortLabel(table, idx),
      row: slot.row,
      xPercent,
      yPercent,
      seats: Math.max(1, Number(table.capacity ?? 4)),
      rotation: rotations?.[tid] ?? 0,
      status,
      active: isActive,
      dimmed: !matchesFilter || !isActive,
      orderTotal,
      itemCount,
      currency: table.currency || currency,
    };
  });
}

export const Cafe3DFloorPlan: React.FC<Cafe3DFloorPlanProps> = ({
  floorImageSrc = "/cafe-3d-floorplan.jpg",
  tables: externalTables,
  selectedTableId: externalSelectedId,
  onSelectTable,
  onUpdateTables,
  lang = "ar",
  canEditLayout = true,
  editLayoutMode: externalEditMode,
  onToggleEditLayout,
  onAddTable,
  onDeleteTable,
  onToggleReserve,
  onUpdateSeats,
  onSaveLayout,
  onResetLayout,
  onOpenTableManager,
  fmt,
  currency = "EGP",
  layoutBusy = false,
}) => {
  const isControlledTables = Array.isArray(externalTables);
  const [internalTables, setInternalTables] = useState<CafeTable[]>(INITIAL_TABLES);
  const [internalSelectedId, setInternalSelectedId] = useState<string>("T1");
  const [internalCustomizeMode, setInternalCustomizeMode] = useState<boolean>(false);
  const [rotationsById, setRotationsById] = useState<Record<string, number>>({});
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState<boolean>(false);

  // Compact-touchscreen zoom & pan (explicit buttons only — never hijacks mouse wheel)
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const panStartRef = useRef<{ x: number; y: number; originX: number; originY: number } | null>(
    null,
  );
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragMovedRef = useRef<boolean>(false);

  useEffect(() => {
    setImgFailed(false);
  }, [floorImageSrc]);

  const tables: CafeTable[] = useMemo(() => {
    const source = isControlledTables ? externalTables! : internalTables;
    return source.map((t) => ({
      ...t,
      rotation: rotationsById[t.id] ?? t.rotation ?? 0,
    }));
  }, [isControlledTables, externalTables, internalTables, rotationsById]);

  const isCustomizeMode = Boolean(
    canEditLayout && (externalEditMode !== undefined ? externalEditMode : internalCustomizeMode),
  );

  const setCustomizeMode = (next: boolean) => {
    if (!canEditLayout) return;
    if (onToggleEditLayout) onToggleEditLayout(next);
    else setInternalCustomizeMode(next);
  };

  const selectedId = externalSelectedId ?? internalSelectedId;
  const selectedTable = useMemo(
    () => tables.find((t) => t.id === selectedId) || null,
    [tables, selectedId],
  );

  const activeTables = useMemo(() => tables.filter((t) => t.active !== false), [tables]);
  const totalCount = activeTables.length;
  const occupiedCount = activeTables.filter((t) => t.status === "occupied").length;
  const availableCount = activeTables.filter((t) => t.status === "available").length;
  const reservedCount = activeTables.filter((t) => t.status === "reserved").length;

  const isAr = lang === "ar";

  const syncTables = (next: CafeTable[]) => {
    if (!isControlledTables) setInternalTables(next);
    onUpdateTables?.(next);
  };

  const handleSelect = (table: CafeTable) => {
    if (table.active === false) return;
    setInternalSelectedId(table.id);
    onSelectTable?.(table);
  };

  const handleCycleStatus = (table: CafeTable) => {
    if (table.active === false) return;
    if (onToggleReserve) {
      if (table.status !== "occupied") onToggleReserve(table);
      return;
    }
    const order: TableStatus[] = ["available", "occupied", "reserved"];
    const nextStatus = order[(order.indexOf(table.status) + 1) % order.length]!;
    syncTables(tables.map((t) => (t.id === table.id ? { ...t, status: nextStatus } : t)));
  };

  const handleRotateTable = (table: CafeTable) => {
    const nextRotation = (table.rotation + 45) % 360;
    setRotationsById((prev) => ({ ...prev, [table.id]: nextRotation }));
    if (!isControlledTables) {
      syncTables(tables.map((t) => (t.id === table.id ? { ...t, rotation: nextRotation } : t)));
    }
  };

  const handleSeatsDelta = (table: CafeTable, delta: number) => {
    const nextSeats = clamp(table.seats + delta, 1, 12);
    if (nextSeats === table.seats) return;
    if (onUpdateSeats) {
      onUpdateSeats(table, nextSeats);
    } else {
      syncTables(tables.map((t) => (t.id === table.id ? { ...t, seats: nextSeats } : t)));
    }
  };

  const handleAddTable = () => {
    if (!canEditLayout) return;
    if (onAddTable) {
      onAddTable();
      return;
    }
    const nextNum = tables.length + 1;
    const newId = `T${nextNum}`;
    const newTable: CafeTable = {
      id: newId,
      label: newId,
      row: 2,
      xPercent: 50,
      yPercent: 58,
      seats: 4,
      rotation: 0,
      status: "available",
      active: true,
    };
    const next = [...tables, newTable];
    syncTables(next);
    setInternalSelectedId(newId);
  };

  const handleDeleteSelected = (table: CafeTable) => {
    if (!canEditLayout || tables.length <= 1) return;
    if (onDeleteTable) {
      onDeleteTable(table);
      return;
    }
    const next = tables.filter((t) => t.id !== table.id);
    syncTables(next);
    if (next[0]) setInternalSelectedId(next[0].id);
  };

  const handleResetLayout = () => {
    if (!canEditLayout) return;
    setRotationsById({});
    if (onResetLayout) {
      onResetLayout();
      return;
    }
    syncTables(INITIAL_TABLES);
    setInternalSelectedId("T1");
  };

  const handleSaveLayout = () => {
    if (!canEditLayout) return;
    if (onSaveLayout) {
      onSaveLayout(tables);
    } else {
      onUpdateTables?.(tables);
      setCustomizeMode(false);
    }
  };

  // Zoom controls (explicit buttons — never blocks page scroll wheel)
  const adjustZoom = (delta: number) => {
    setZoom((prev) => {
      const next = Number(clamp(prev + delta, 1, 1.85).toFixed(2));
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  // Drag table in Customize Mode OR pan canvas when zoomed in
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingId || zoom <= 1 || isCustomizeMode) return;
    if ((e.target as HTMLElement).closest("button, .pp-3d-node, .pp-3d-popover")) return;
    setIsPanning(true);
    panStartRef.current = { x: e.clientX, y: e.clientY, originX: pan.x, originY: pan.y };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingId && isCustomizeMode && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const x = clamp(((e.clientX - rect.left) / rect.width) * 100, 8, 92);
      const y = clamp(((e.clientY - rect.top) / rect.height) * 100, 34, 84);
      dragMovedRef.current = true;
      const next = tables.map((t) =>
        t.id === draggingId
          ? { ...t, xPercent: Number(x.toFixed(1)), yPercent: Number(y.toFixed(1)) }
          : t,
      );
      syncTables(next);
      return;
    }

    if (isPanning && panStartRef.current && stageRef.current) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      const maxX = ((zoom - 1) * stageRef.current.clientWidth) / 2;
      const maxY = ((zoom - 1) * stageRef.current.clientHeight) / 2;
      setPan({
        x: clamp(panStartRef.current.originX + dx, -maxX, maxX),
        y: clamp(panStartRef.current.originY + dy, -maxY, maxY),
      });
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingId) {
      setDraggingId(null);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
    if (isPanning) {
      setIsPanning(false);
      panStartRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
  };

  const getStatusLabel = (status: TableStatus) => {
    if (!isAr) {
      return status === "available" ? "Available" : status === "occupied" ? "Occupied" : "Reserved";
    }
    return status === "available" ? "متاح" : status === "occupied" ? "مشغول" : "محجوز";
  };

  return (
    <section
      dir={isAr ? "rtl" : "ltr"}
      className="pp-3d-floor-section"
      aria-label={isAr ? "مخطط المقهى ثلاثي الأبعاد التفاعلي" : "Interactive 3D Café Floor Plan"}
    >
      {/* Top Liquid-Glass Status & Customization Bar */}
      <div className="pp-3d-topbar">
        {/* Live Table Counters */}
        <div className="pp-3d-counters">
          <span className="pp-3d-counter tone-total">
            <LayoutGrid size={13} />
            <b className="tabular-nums">{totalCount}</b>
            <span>{isAr ? "طاولة إجمالاً" : "Tables Total"}</span>
          </span>

          <span className="pp-3d-counter tone-occupied">
            <i className="pp-3d-dot is-pulse" aria-hidden="true" />
            <b className="tabular-nums">{occupiedCount}</b>
            <span>{isAr ? "مشغولة" : "Occupied"}</span>
          </span>

          <span className="pp-3d-counter tone-available">
            <i className="pp-3d-dot" aria-hidden="true" />
            <b className="tabular-nums">{availableCount}</b>
            <span>{isAr ? "متاحة" : "Available"}</span>
          </span>

          {reservedCount > 0 && (
            <span className="pp-3d-counter tone-reserved">
              <i className="pp-3d-dot" aria-hidden="true" />
              <b className="tabular-nums">{reservedCount}</b>
              <span>{isAr ? "محجوزة" : "Reserved"}</span>
            </span>
          )}
        </div>

        {/* Customization & Zoom Action Controls */}
        <div className="pp-3d-actions">
          {canEditLayout && (
            <>
              <div className="pp-3d-title-hint">
                <span>{isAr ? "تخصيص الطاولات" : "Customize Layout"}</span>
                <span aria-hidden="true">•</span>
                <small>{isAr ? "Customize Layout" : "تخصيص الطاولات"}</small>
              </div>

              <button
                type="button"
                className="pp-3d-btn"
                disabled={layoutBusy}
                onClick={handleAddTable}
              >
                <Plus size={14} className="pp-3d-ic-blue" />
                <span>{isAr ? "إضافة طاولة" : "Add Table"}</span>
              </button>

              <button
                type="button"
                className={`pp-3d-btn${isCustomizeMode ? " is-active" : ""}`}
                disabled={layoutBusy}
                onClick={() => setCustomizeMode(!isCustomizeMode)}
              >
                <Pencil size={13} />
                <span>
                  {isCustomizeMode
                    ? isAr
                      ? "وضع التعديل مفعل"
                      : "Editing On"
                    : isAr
                      ? "تعديل المخطط"
                      : "Edit Layout"}
                </span>
              </button>

              {isCustomizeMode && (
                <>
                  <button
                    type="button"
                    className="pp-3d-btn"
                    disabled={layoutBusy}
                    onClick={handleResetLayout}
                    title={isAr ? "إعادة ضبط التوزيع الافتراضي" : "Reset default layout"}
                  >
                    <RotateCcw size={13} />
                    <span>{isAr ? "ضبط" : "Reset"}</span>
                  </button>

                  <button
                    type="button"
                    className="pp-3d-btn is-save"
                    disabled={layoutBusy}
                    onClick={handleSaveLayout}
                  >
                    <Check size={14} />
                    <span>{isAr ? "حفظ" : "Save"}</span>
                  </button>
                </>
              )}

              {onOpenTableManager && !isCustomizeMode && (
                <button
                  type="button"
                  className="pp-3d-btn"
                  disabled={layoutBusy}
                  onClick={onOpenTableManager}
                  title={isAr ? "إعداد الطاولات" : "Manage Tables"}
                >
                  <Settings2 size={14} />
                  <span>{isAr ? "إدارة" : "Manage"}</span>
                </button>
              )}
            </>
          )}

          {/* Compact Zoom Controls for Touchscreens (never blocks mouse wheel) */}
          <div
            className="pp-3d-zoom-group"
            role="group"
            aria-label={isAr ? "تكبير وتصغير المخطط" : "Floor plan zoom"}
          >
            <button
              type="button"
              className="pp-3d-icon-btn"
              onClick={() => adjustZoom(-0.2)}
              disabled={zoom <= 1}
              aria-label={isAr ? "تصغير" : "Zoom out"}
              title={isAr ? "تصغير" : "Zoom out"}
            >
              <ZoomOut size={14} />
            </button>
            <span className="pp-3d-zoom-val tabular-nums">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              className="pp-3d-icon-btn"
              onClick={() => adjustZoom(0.2)}
              disabled={zoom >= 1.85}
              aria-label={isAr ? "تكبير" : "Zoom in"}
              title={isAr ? "تكبير" : "Zoom in"}
            >
              <ZoomIn size={14} />
            </button>
            {zoom > 1 && (
              <button
                type="button"
                className="pp-3d-icon-btn"
                onClick={resetView}
                aria-label={isAr ? "إعادة ضبط العرض" : "Reset zoom"}
                title={isAr ? "إعادة ضبط العرض" : "Reset zoom"}
              >
                <Maximize2 size={13} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Interactive 3D Floor Canvas (16:9 Aspect Ratio Preserved Across All OS/Scales) */}
      <div
        ref={stageRef}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onPointerCancel={handleStagePointerUp}
        onPointerLeave={handleStagePointerUp}
        className={`pp-3d-stage${zoom > 1 && !isCustomizeMode ? (isPanning ? " is-panning" : " is-pannable") : ""}${isCustomizeMode ? " is-customizing" : ""}`}
      >
        <div
          ref={canvasRef}
          className="pp-3d-canvas"
          dir="ltr"
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          }}
        >
          {/* Base 3D Rendered Café Floor Image */}
          {!imgFailed ? (
            <img
              src={floorImageSrc}
              alt="PLAYPAUSE 3D Cafe Floor Plan"
              draggable={false}
              decoding="async"
              loading="eager"
              onError={() => setImgFailed(true)}
              className="pp-3d-floor-img"
            />
          ) : (
            <div className="pp-3d-floor-fallback" aria-hidden="true" />
          )}

          {/* Interactive Hotspot Nodes for All Tables */}
          {tables.map((table) => {
            const isSelected = table.id === selectedId;
            const isDraggingThis = draggingId === table.id;
            const showPopoverBelow = table.yPercent < 42;
            const popoverAlignClass =
              table.xPercent < 20 ? " align-start" : table.xPercent > 80 ? " align-end" : "";
            const statusText = getStatusLabel(table.status);
            const hasTotal = table.status === "occupied" && Number(table.orderTotal || 0) > 0;

            return (
              <div
                key={table.id}
                style={{
                  left: `${table.xPercent}%`,
                  top: `${table.yPercent}%`,
                }}
                onPointerDown={(e) => {
                  if (table.active === false) return;
                  e.stopPropagation();
                  dragMovedRef.current = false;
                  handleSelect(table);
                  if (isCustomizeMode) {
                    setDraggingId(table.id);
                    try {
                      stageRef.current?.setPointerCapture(e.pointerId);
                    } catch {
                      /* ignore */
                    }
                  }
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  handleCycleStatus(table);
                }}
                role="button"
                tabIndex={table.active === false ? -1 : 0}
                aria-pressed={isSelected}
                aria-disabled={table.active === false}
                aria-label={`${isAr ? "طاولة" : "Table"} ${table.label} — ${statusText}${hasTotal && fmt ? ` · ${fmt(table.orderTotal!, table.currency || currency)}` : ""}`}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleSelect(table);
                  }
                }}
                className={`pp-3d-node status-${table.status}${isSelected ? " is-selected" : ""}${table.dimmed ? " is-dimmed" : ""}${isCustomizeMode ? " is-draggable" : ""}${isDraggingThis ? " is-dragging" : ""}`}
              >
                {/* Floating Liquid-Glass Quick-Edit Popover in Customize Mode */}
                {isSelected && isCustomizeMode && (
                  <div
                    dir={isAr ? "rtl" : "ltr"}
                    onPointerDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    className={`pp-3d-popover${showPopoverBelow ? " is-below" : ""}${popoverAlignClass}`}
                  >
                    <div className="pp-3d-popover-head">
                      <span className="tabular-nums">
                        {isAr
                          ? `${table.seats} كراسي • ${table.seats} Seats`
                          : `${table.seats} Seats`}
                      </span>
                      <button
                        type="button"
                        className="pp-3d-pop-close"
                        onClick={() => setCustomizeMode(false)}
                        aria-label={isAr ? "إغلاق" : "Close"}
                      >
                        <X size={13} />
                      </button>
                    </div>

                    <div className="pp-3d-popover-row">
                      <button
                        type="button"
                        className="pp-3d-pop-icon"
                        onClick={() => handleRotateTable(table)}
                        title={isAr ? "تدوير الطاولة 45°" : "Rotate table 45°"}
                        aria-label={isAr ? "تدوير الطاولة" : "Rotate table"}
                      >
                        <RotateCw size={13} />
                      </button>

                      <button
                        type="button"
                        className="pp-3d-pop-status"
                        disabled={table.status === "occupied" && Boolean(onToggleReserve)}
                        onClick={() => handleCycleStatus(table)}
                      >
                        {statusText}
                      </button>

                      <button
                        type="button"
                        className="pp-3d-pop-del"
                        disabled={tables.length <= 1 || table.status === "occupied"}
                        onClick={() => handleDeleteSelected(table)}
                        title={isAr ? "حذف الطاولة" : "Delete table"}
                        aria-label={isAr ? "حذف الطاولة" : "Delete table"}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>

                    <div className="pp-3d-popover-row">
                      <button
                        type="button"
                        className="pp-3d-pop-addchair"
                        onClick={() => handleSeatsDelta(table, 1)}
                      >
                        <Plus size={12} />
                        <span>{isAr ? "إضافة كرسي" : "Add Seat"}</span>
                      </button>
                      <button
                        type="button"
                        className="pp-3d-pop-subchair"
                        onClick={() => handleSeatsDelta(table, -1)}
                      >
                        -1
                      </button>
                    </div>
                  </div>
                )}

                {/* Floating Status Pill Tag */}
                <div
                  className={`pp-3d-pill status-${table.status}${isSelected ? " is-selected" : ""}`}
                >
                  {isCustomizeMode && <Move size={11} className="pp-3d-pill-drag-ic" />}
                  <span className="pp-3d-pill-code" dir="ltr">
                    {table.label}
                  </span>
                  <span className="pp-3d-pill-sep" aria-hidden="true">
                    •
                  </span>
                  <span className="pp-3d-pill-state">
                    {isSelected ? (isAr ? "محددة" : "SELECTED") : statusText}
                  </span>
                  {hasTotal && fmt && (
                    <span className="pp-3d-pill-total tabular-nums">
                      {fmt(table.orderTotal!, table.currency || currency)}
                    </span>
                  )}
                </div>

                {/* Interactive Glowing Selection Ring Over 3D Table */}
                <div
                  className={`pp-3d-ring${isSelected ? " is-selected" : ""}`}
                  style={{ transform: `rotate(${table.rotation}deg)` }}
                >
                  {isSelected && (
                    <span
                      className="pp-3d-seats-chip tabular-nums"
                      style={{ transform: `rotate(${-table.rotation}deg)` }}
                    >
                      {table.seats}P
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Bottom Subtle Integration Helper Bar */}
        <div className="pp-3d-helper-bar" dir={isAr ? "rtl" : "ltr"}>
          <div className="pp-3d-helper-pill">
            <Sparkles size={13} className="pp-3d-ic-blue" />
            <span>
              {isCustomizeMode
                ? isAr
                  ? "اسحب أي طاولة لتعديل موقعها • اضغط حفظ لاعتماد التخطيط"
                  : "Drag any table to reposition • Click Save to persist layout"
                : isAr
                  ? "اضغط على أي طاولة لفتح فاتورتها • اضغط مرتين لتبديل الحجز"
                  : "Tap any table to open its invoice • Double-click to toggle reservation"}
            </span>
          </div>

          {selectedTable && (
            <div className="pp-3d-helper-pill pp-3d-selected-chip">
              <Users size={13} className="pp-3d-ic-green" />
              <strong dir="ltr">{selectedTable.label}</strong>
              <span className="tabular-nums">
                ({selectedTable.seats} {isAr ? "مقاعد" : "seats"})
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Selected Table Quick POS Summary & Reserve Action Bar */}
      {selectedTable && (
        <div className="cafe-floor-selection-bar">
          <div className="inline-actions" style={{ gap: 10 }}>
            <span
              className={`badge badge-${
                selectedTable.status === "occupied"
                  ? "danger"
                  : selectedTable.status === "reserved"
                    ? "warning"
                    : "success"
              }`}
            >
              <Coffee size={13} />
              {isAr ? `طاولة ${selectedTable.label}` : `Table ${selectedTable.label}`}
            </span>
            <span className="pp-3d-sel-desc tabular-nums">
              {selectedTable.status === "occupied"
                ? isAr
                  ? `فاتورة مفتوحة · ${selectedTable.itemCount || 0} أصناف${fmt && selectedTable.orderTotal ? ` · ${fmt(selectedTable.orderTotal, selectedTable.currency || currency)}` : ""}`
                  : `Open invoice · ${selectedTable.itemCount || 0} items${fmt && selectedTable.orderTotal ? ` · ${fmt(selectedTable.orderTotal, selectedTable.currency || currency)}` : ""}`
                : selectedTable.status === "reserved"
                  ? isAr
                    ? "طاولة محجوزة حالياً"
                    : "Currently reserved"
                  : isAr
                    ? "طاولة متاحة لطلب جديد"
                    : "Available for a new order"}
            </span>
          </div>

          {selectedTable.status !== "occupied" && (
            <button
              type="button"
              className={`btn ${selectedTable.status === "reserved" ? "btn-secondary" : "btn-quiet"}`}
              style={{ minHeight: 36, padding: "6px 14px", fontSize: "0.78rem" }}
              onClick={() => handleCycleStatus(selectedTable)}
            >
              <Bookmark size={14} />
              {selectedTable.status === "reserved"
                ? isAr
                  ? "إلغاء الحجز"
                  : "Release Reservation"
                : isAr
                  ? "حجز الطاولة"
                  : "Reserve Table"}
            </button>
          )}
        </div>
      )}
    </section>
  );
};

export default Cafe3DFloorPlan;
