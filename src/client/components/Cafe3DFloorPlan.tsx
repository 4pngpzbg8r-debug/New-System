import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Box,
  Check,
  CheckCircle2,
  Crosshair,
  LayoutGrid,
  Lock,
  Maximize2,
  Minimize2,
  Minus,
  Move,
  Pencil,
  Plus,
  Redo2,
  RotateCcw,
  Scan,
  Search,
  Settings2,
  Undo2,
  Unlock,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  DEFAULT_3D_TABLE_SLOTS,
  DEFAULT_FLOOR_IMAGE_SRC,
  FALLBACK_FLOOR_IMAGES,
  INITIAL_3D_TABLES,
  cleanTableLabel,
  clampFloorCoord,
  findNearestValidPosition,
  mapPosTablesTo3DFloor,
  validateTablePlacement,
  type CafeOrderItemSummary,
  type CafeTable,
  type CafeTableOrderSummary,
  type PersistedTableOverride,
  type TableHistoryData,
  type TableReservation,
  type TableSeatingType,
  type TableStatus,
} from "./cafeFloorGeometry.js";
import Cafe3DTableObject, {
  VacatedFloorPatch,
  formatTableCode,
} from "./Cafe3DTableObject.js";
import CafeTableContextPopover from "./CafeTableContextPopover.js";
import CafeTableInfoDrawer from "./CafeTableInfoDrawer.js";

export {
  DEFAULT_3D_TABLE_SLOTS,
  DEFAULT_FLOOR_IMAGE_SRC,
  FALLBACK_FLOOR_IMAGES,
  INITIAL_3D_TABLES,
  cleanTableLabel,
  formatTableCode,
  mapPosTablesTo3DFloor,
  validateTablePlacement,
  findNearestValidPosition,
  type CafeOrderItemSummary,
  type CafeTable,
  type CafeTableOrderSummary,
  type PersistedTableOverride,
  type TableHistoryData,
  type TableReservation,
  type TableSeatingType,
  type TableStatus,
};

export interface Cafe3DFloorPlanProps {
  floorImageSrc?: string;
  tables?: CafeTable[];
  selectedTableId?: string | number | null;
  lang?: "ar" | "en";
  statusFilter?:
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
  canEditLayout?: boolean;
  editLayoutMode?: boolean;
  layoutLocked?: boolean;
  layoutBusy?: boolean;
  onToggleEditLayout?: (next: boolean) => void;
  onToggleLayoutLock?: (nextLocked: boolean) => void;
  onSelectTable?: (table: CafeTable) => void;
  onUpdateTables?: (updatedTables: CafeTable[]) => void;
  onLayoutChange?: (updatedTables: CafeTable[]) => void;
  onAddTable?: (draft?: {
    label: string;
    seats: number;
    type: TableSeatingType;
    xPercent: number;
    yPercent: number;
    rotation?: number;
  }) => void;
  onRenameTable?: (
    table: CafeTable,
    nextLabel: string,
    nextSeats: number,
    meta?: { type?: TableSeatingType; rotation?: number; locked?: boolean },
  ) => void;
  onDeleteTable?: (table: CafeTable) => void;
  onToggleReserve?: (table: CafeTable) => void;
  onChangeTableStatus?: (
    table: CafeTable,
    status: "available" | "reserved" | "cleaning" | "unavailable",
    reservation?: TableReservation | null,
  ) => void;
  onUpdateOrder?: (table: CafeTable, nextStatus: TableStatus) => void;
  onAddItemForTable?: (table: CafeTable) => void;
  onPrintTableOrder?: (table: CafeTable) => void;
  onSettleTableOrder?: (table: CafeTable) => void;
  onUpdateSeats?: (table: CafeTable, seats: number) => void;
  onTransferOrder?: (table: CafeTable, targetTableId: number) => Promise<void> | void;
  onMergeTables?: (sourceTable: CafeTable, targetTableId: number) => Promise<void> | void;
  onSplitOrder?: (
    table: CafeTable,
    itemIds: string[],
    targetTableId: number | null,
  ) => Promise<void> | void;
  onReopenOrder?: (orderId: string) => Promise<void> | void;
  onLoadTableHistory?: (tableId: number) => Promise<TableHistoryData | null>;
  onSaveLayout?: (tables?: CafeTable[]) => Promise<void> | void;
  onResetLayout?: () => void;
  onOpenTableManager?: () => void;
  fmt?: (minor: number) => string;
  currency?: string;
}

const STORAGE_KEY = "playpause.cafe3d.layout.v4";

/**
 * Reference-matched status pill styling:
 * - AVAILABLE (متاحة): Emerald Green
 * - OCCUPIED (مشغولة): PlayPause Royal Blue
 * - RESERVED (محجوزة): Warm Orange
 * - SELECTED (محددة): Bright Cyan / Turquoise
 */
const STATUS_PILL_STYLE: Record<
  TableStatus | "selected",
  {
    ar: string;
    en: string;
    gradient: string;
    caretColor: string;
    shadow: string;
    dot: string;
  }
> = {
  available: {
    ar: "متاحة",
    en: "Available",
    gradient: "linear-gradient(180deg, #1EB258 0%, #148A42 100%)",
    caretColor: "#148A42",
    shadow: "0 4px 12px rgba(20, 138, 66, 0.36)",
    dot: "#22C55E",
  },
  occupied: {
    ar: "مشغولة",
    en: "Occupied",
    gradient: "linear-gradient(180deg, #2B69E8 0%, #1B4DB8 100%)",
    caretColor: "#1B4DB8",
    shadow: "0 4px 12px rgba(27, 77, 184, 0.42)",
    dot: "#3B82F6",
  },
  reserved: {
    ar: "محجوزة",
    en: "Reserved",
    gradient: "linear-gradient(180deg, #EB6336 0%, #C8441C 100%)",
    caretColor: "#C8441C",
    shadow: "0 4px 12px rgba(200, 68, 28, 0.42)",
    dot: "#F97316",
  },
  selected: {
    ar: "محددة",
    en: "Selected",
    gradient: "linear-gradient(180deg, #22C3F0 0%, #0284C7 100%)",
    caretColor: "#0284C7",
    shadow: "0 0 16px rgba(34, 211, 238, 0.72), 0 4px 12px rgba(2, 132, 199, 0.48)",
    dot: "#22D3EE",
  },
  unpaid: {
    ar: "فاتورة",
    en: "Unpaid",
    gradient: "linear-gradient(180deg, #D97706 0%, #B45309 100%)",
    caretColor: "#B45309",
    shadow: "0 4px 12px rgba(180, 83, 9, 0.42)",
    dot: "#F59E0B",
  },
  cleaning: {
    ar: "تنظيف",
    en: "Cleaning",
    gradient: "linear-gradient(180deg, #64748B 0%, #475569 100%)",
    caretColor: "#475569",
    shadow: "0 4px 10px rgba(51, 65, 85, 0.35)",
    dot: "#94A3B8",
  },
  unavailable: {
    ar: "معطلة",
    en: "Disabled",
    gradient: "linear-gradient(180deg, #475569 0%, #1E293B 100%)",
    caretColor: "#1E293B",
    shadow: "0 3px 8px rgba(15, 23, 42, 0.38)",
    dot: "#64748B",
  },
  pending: {
    ar: "قيد التحضير",
    en: "Pending",
    gradient: "linear-gradient(180deg, #2B69E8 0%, #1B4DB8 100%)",
    caretColor: "#1B4DB8",
    shadow: "0 4px 12px rgba(27, 77, 184, 0.42)",
    dot: "#3B82F6",
  },
  overdue: {
    ar: "مشغولة",
    en: "Occupied",
    gradient: "linear-gradient(180deg, #2B69E8 0%, #1B4DB8 100%)",
    caretColor: "#1B4DB8",
    shadow: "0 4px 12px rgba(27, 77, 184, 0.42)",
    dot: "#3B82F6",
  },
};

function readStoredLayout(): Record<string, PersistedTableOverride> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeStoredLayout(map: Record<string, PersistedTableOverride>) {
  try {
    if (Object.keys(map).length === 0) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    /* ignore storage quota or SSR */
  }
}

function formatElapsedShort(iso?: string | null, lang: "ar" | "en" = "ar"): string | null {
  if (!iso) return null;
  const started = new Date(iso).getTime();
  if (!Number.isFinite(started)) return null;
  const mins = Math.max(0, Math.floor((Date.now() - started) / 60_000));
  if (mins < 1) return lang === "ar" ? "الآن" : "Now";
  if (mins < 60) return lang === "ar" ? `${mins}د` : `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return lang === "ar" ? `${h}س ${m ? `${m}د` : ""}`.trim() : `${h}h ${m ? `${m}m` : ""}`.trim();
}

const Cafe3DFloorPlan: React.FC<Cafe3DFloorPlanProps> = ({
  floorImageSrc = DEFAULT_FLOOR_IMAGE_SRC,
  tables: externalTables,
  selectedTableId: externalSelectedId,
  lang = "ar",
  statusFilter: externalFilter,
  canEditLayout = true,
  editLayoutMode: controlledEditMode,
  layoutLocked = false,
  layoutBusy = false,
  onToggleEditLayout,
  onToggleLayoutLock,
  onSelectTable,
  onUpdateTables,
  onLayoutChange,
  onAddTable,
  onRenameTable,
  onDeleteTable,
  onToggleReserve,
  onChangeTableStatus,
  onUpdateOrder,
  onAddItemForTable,
  onPrintTableOrder,
  onSettleTableOrder,
  onUpdateSeats,
  onTransferOrder,
  onMergeTables,
  onSplitOrder,
  onReopenOrder,
  onLoadTableHistory,
  onSaveLayout,
  onResetLayout,
  onOpenTableManager,
  fmt,
  currency = "EGP",
}) => {
  const isAr = lang === "ar";
  const dir = isAr ? "rtl" : "ltr";

  const [internalEditMode, setInternalEditMode] = useState(false);
  const isEditMode = controlledEditMode !== undefined ? controlledEditMode : internalEditMode;
  const setEditMode = useCallback(
    (next: boolean) => {
      if (!canEditLayout && next) return;
      if (onToggleEditLayout) onToggleEditLayout(next);
      else setInternalEditMode(next);
    },
    [canEditLayout, onToggleEditLayout],
  );

  // Draft overrides + Undo/Redo stacks (cleared once saved to backend)
  const [overrides, setOverrides] = useState<Record<string, PersistedTableOverride>>({});
  const [undoStack, setUndoStack] = useState<Record<string, PersistedTableOverride>[]>([]);
  const [redoStack, setRedoStack] = useState<Record<string, PersistedTableOverride>[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  useEffect(() => {
    const stored = readStoredLayout();
    setOverrides(stored);
    if (Object.keys(stored).length > 0) setHasUnsavedChanges(true);
    setHydrated(true);
  }, []);

  // Camera & 3D View Controls
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [tilt3D, setTilt3D] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  // Selection, Floating Contextual Popover, Full Info Drawer, Hover, Modals
  const [localFilter, setLocalFilter] = useState<"all" | TableStatus>("all");
  const [selectedFloorId, setSelectedFloorId] = useState<string | null>(null);
  const [drawerTableId, setDrawerTableId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [collisionNotice, setCollisionNotice] = useState<string>("");

  // Add Table Form
  const [addPanelOpen, setAddPanelOpen] = useState(false);
  const [clickToPlaceMode, setClickToPlaceMode] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [newType, setNewType] = useState<TableSeatingType>("round");
  const [newSeats, setNewSeats] = useState(4);
  const [newRotation, setNewRotation] = useState(0);
  const [formError, setFormError] = useState("");

  // Dragging table state
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragCoords, setDragCoords] = useState<{ x: number; y: number; invalid?: boolean } | null>(
    null,
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    id: string;
    moved: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    lastValidX: number;
    lastValidY: number;
    invalid: boolean;
  } | null>(null);

  // Panning state when zoomed
  const panDragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
  } | null>(null);

  // Multi-tier resilient image fallback list (Original PLAYPAUSE Café Architecture — untouched)
  const candidateImages = useMemo(() => {
    const list = [floorImageSrc, ...FALLBACK_FLOOR_IMAGES].filter(Boolean) as string[];
    return Array.from(new Set(list));
  }, [floorImageSrc]);
  const [activeImgIndex, setActiveImgIndex] = useState(0);
  const [allImagesFailed, setAllImagesFailed] = useState(false);

  useEffect(() => {
    setActiveImgIndex(0);
    setAllImagesFailed(false);
  }, [floorImageSrc]);

  const currentImageSrc = candidateImages[activeImgIndex] || "/cafe-3d-floorplan.jpg";

  const handleImageError = () => {
    if (activeImgIndex + 1 < candidateImages.length) {
      setActiveImgIndex((prev) => prev + 1);
    } else {
      setAllImagesFailed(true);
    }
  };

  // Merge live backend tables with local interactive draft overrides
  const mergedTables = useMemo<CafeTable[]>(() => {
    const baseList =
      externalTables && externalTables.length > 0 ? externalTables : INITIAL_3D_TABLES;
    const result: CafeTable[] = [];
    const seenIds = new Set<string>();

    for (const base of baseList) {
      seenIds.add(base.id);
      const ov = overrides[base.id];
      if (ov?.hidden) continue;

      const xPercent =
        draggingId === base.id && dragCoords ? dragCoords.x : ov ? ov.xPercent : base.xPercent;
      const yPercent =
        draggingId === base.id && dragCoords ? dragCoords.y : ov ? ov.yPercent : base.yPercent;
      const rotation = ov?.rotation ?? base.rotation ?? 0;
      const locked = ov?.locked ?? base.locked ?? false;
      const type = ov?.type ?? base.type;

      const exactSlot = DEFAULT_3D_TABLE_SLOTS.find(
        (s) => s.num === (base.tableNumber ?? Number(cleanTableLabel(base.label))),
      );
      const isDefaultSlot =
        Boolean(exactSlot) &&
        Math.abs(xPercent - (exactSlot?.xPercent ?? 0)) < 0.85 &&
        Math.abs(yPercent - (exactSlot?.yPercent ?? 0)) < 0.85 &&
        Math.abs(rotation) < 0.5;

      result.push({
        ...base,
        label: ov?.label || cleanTableLabel(base.label),
        seats: ov?.seats ?? base.seats,
        type,
        xPercent,
        yPercent,
        rotation,
        locked,
        isDefaultSlot,
      });
    }

    for (const ov of Object.values(overrides)) {
      if (!ov.custom || ov.hidden || seenIds.has(ov.id)) continue;
      // Avoid showing a temporary custom override once the backend table with the same label arrived
      const matchedBackend = result.some(
        (t) => cleanTableLabel(t.label).toLowerCase() === cleanTableLabel(ov.label).toLowerCase(),
      );
      if (matchedBackend) continue;
      const xPercent = draggingId === ov.id && dragCoords ? dragCoords.x : ov.xPercent;
      const yPercent = draggingId === ov.id && dragCoords ? dragCoords.y : ov.yPercent;
      result.push({
        id: ov.id,
        label: ov.label,
        seats: ov.seats,
        type: ov.type,
        xPercent,
        yPercent,
        rotation: ov.rotation ?? 0,
        locked: ov.locked ?? false,
        status: "available",
        currency,
        isDefaultSlot: false,
      });
    }

    return result;
  }, [externalTables, overrides, draggingId, dragCoords, currency]);

  // Identify vacated default slots (where an original 1..16 table was moved or removed)
  const vacatedSlots = useMemo(() => {
    return DEFAULT_3D_TABLE_SLOTS.filter((slot) => {
      const stillAtSlot = mergedTables.some(
        (t) =>
          Math.abs(t.xPercent - slot.xPercent) < 2.2 &&
          Math.abs(t.yPercent - slot.yPercent) < 2.6,
      );
      return !stillAtSlot;
    });
  }, [mergedTables]);

  const effectiveFilter = useMemo<"all" | TableStatus>(() => {
    if (localFilter !== "all") return localFilter;
    if (!externalFilter || externalFilter === "all") return "all";
    if (externalFilter === "free") return "available";
    return externalFilter;
  }, [localFilter, externalFilter]);

  const counts = useMemo(() => {
    const out = {
      total: mergedTables.length,
      available: 0,
      occupied: 0,
      unpaid: 0,
      reserved: 0,
      cleaning: 0,
      unavailable: 0,
    };
    for (const t of mergedTables) {
      if (t.status === "available") out.available++;
      else if (t.status === "occupied" || t.status === "overdue" || t.status === "pending")
        out.occupied++;
      else if (t.status === "unpaid") out.unpaid++;
      else if (t.status === "reserved") out.reserved++;
      else if (t.status === "cleaning") out.cleaning++;
      else if (t.status === "unavailable") out.unavailable++;
    }
    return out;
  }, [mergedTables]);

  const occupiedTotalCount = counts.occupied + counts.unpaid;

  // Keep active selected table synced cleanly when external POS selection changes
  const prevExternalSelectedRef = useRef<string | null>(null);
  useEffect(() => {
    const ext =
      externalSelectedId !== null && externalSelectedId !== undefined
        ? String(externalSelectedId)
        : null;
    if (ext && ext !== prevExternalSelectedRef.current) {
      prevExternalSelectedRef.current = ext;
    }
  }, [externalSelectedId]);

  const drawerTable = useMemo(
    () => mergedTables.find((t) => t.id === drawerTableId) || null,
    [mergedTables, drawerTableId],
  );

  useEffect(() => {
    if (isEditMode) {
      setDrawerTableId(null);
    } else {
      setAddPanelOpen(false);
      setClickToPlaceMode(false);
      setConfirmResetOpen(false);
      setCollisionNotice("");
    }
  }, [isEditMode]);

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) setIsFullscreen(false);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (clickToPlaceMode) {
          setClickToPlaceMode(false);
          return;
        }
        if (drawerTableId) {
          setDrawerTableId(null);
          return;
        }
        if (selectedFloorId) {
          setSelectedFloorId(null);
          return;
        }
        if (isFullscreen) {
          if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
          setIsFullscreen(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clickToPlaceMode, drawerTableId, selectedFloorId, isFullscreen]);

  const notifyParentTables = useCallback(
    (nextOverrides: Record<string, PersistedTableOverride>) => {
      const baseList =
        externalTables && externalTables.length > 0 ? externalTables : INITIAL_3D_TABLES;
      const seen = new Set<string>();
      const nextTables: CafeTable[] = [];
      for (const base of baseList) {
        seen.add(base.id);
        const ov = nextOverrides[base.id];
        if (ov?.hidden) continue;
        nextTables.push({
          ...base,
          label: ov?.label || cleanTableLabel(base.label),
          seats: ov?.seats ?? base.seats,
          type: ov?.type ?? base.type,
          xPercent: ov ? ov.xPercent : base.xPercent,
          yPercent: ov ? ov.yPercent : base.yPercent,
          rotation: ov?.rotation ?? base.rotation ?? 0,
          locked: ov?.locked ?? base.locked ?? false,
        });
      }
      for (const ov of Object.values(nextOverrides)) {
        if (!ov.custom || ov.hidden || seen.has(ov.id)) continue;
        nextTables.push({
          id: ov.id,
          label: ov.label,
          seats: ov.seats,
          type: ov.type,
          xPercent: ov.xPercent,
          yPercent: ov.yPercent,
          rotation: ov.rotation ?? 0,
          locked: ov.locked ?? false,
          status: "available",
          currency,
        });
      }
      onUpdateTables?.(nextTables);
      onLayoutChange?.(nextTables);
    },
    [externalTables, currency, onUpdateTables, onLayoutChange],
  );

  const commitOverrides = useCallback(
    (nextOverrides: Record<string, PersistedTableOverride>, pushHistory = true) => {
      if (pushHistory) {
        setUndoStack((prev) => [...prev.slice(-24), overrides]);
        setRedoStack([]);
      }
      setOverrides(nextOverrides);
      setHasUnsavedChanges(Object.keys(nextOverrides).length > 0);
      if (hydrated) writeStoredLayout(nextOverrides);
    },
    [overrides, hydrated],
  );

  const handleUndo = () => {
    if (!undoStack.length) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s.slice(-24), overrides]);
    setOverrides(prev);
    setHasUnsavedChanges(Object.keys(prev).length > 0);
    if (hydrated) writeStoredLayout(prev);
    notifyParentTables(prev);
  };

  const handleRedo = () => {
    if (!redoStack.length) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s.slice(-24), overrides]);
    setOverrides(next);
    setHasUnsavedChanges(Object.keys(next).length > 0);
    if (hydrated) writeStoredLayout(next);
    notifyParentTables(next);
  };

  const formatMoney = useCallback(
    (minor: number) => {
      if (fmt) return fmt(minor);
      const major = (minor / 100).toFixed(minor % 100 === 0 ? 0 : 2);
      return isAr ? `${major} ج.م` : `${major} ${currency}`;
    },
    [fmt, isAr, currency],
  );

  // Camera controls
  const clampPan = useCallback((px: number, py: number, targetZoom: number) => {
    if (targetZoom <= 1.01) return { x: 0, y: 0 };
    const maxOffset = ((targetZoom - 1) / targetZoom) * 46;
    return {
      x: Math.max(-maxOffset, Math.min(maxOffset, px)),
      y: Math.max(-maxOffset, Math.min(maxOffset, py)),
    };
  }, []);

  const handleZoomStep = (delta: number) => {
    setZoom((z) => {
      const next = Math.max(1, Math.min(2.4, Math.round((z + delta) * 100) / 100));
      setPan((p) => clampPan(p.x, p.y, next));
      return next;
    });
  };

  const handleResetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setTilt3D(false);
    setHighlightedId(null);
  };

  const handleToggleFullscreen = () => {
    if (!isFullscreen) {
      setIsFullscreen(true);
      if (rootRef.current?.requestFullscreen) {
        void rootRef.current.requestFullscreen().catch(() => {});
      }
    } else {
      setIsFullscreen(false);
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
    }
  };

  // Search Table (matches "13", "T13", or custom name)
  const findTableByQuery = useCallback(
    (rawQuery: string) => {
      const q = rawQuery.trim().toLowerCase();
      if (!q) return null;
      const stripped = q.replace(/^t\s*[-#:]?\s*/i, "");
      return (
        mergedTables.find(
          (t) =>
            t.label.toLowerCase() === q ||
            t.label.toLowerCase() === stripped ||
            formatTableCode(t.label, t.tableNumber).toLowerCase() === q,
        ) ||
        mergedTables.find(
          (t) =>
            t.label.toLowerCase().includes(stripped) ||
            formatTableCode(t.label, t.tableNumber).toLowerCase().includes(q),
        ) ||
        null
      );
    },
    [mergedTables],
  );

  const handleSearchTable = (rawQuery: string) => {
    setSearchQuery(rawQuery);
    const found = findTableByQuery(rawQuery);
    if (found) {
      setHighlightedId(found.id);
      const targetZoom = Math.max(zoom, 1.45);
      setZoom(targetZoom);
      setPan(clampPan(50 - found.xPercent, 50 - found.yPercent, targetZoom));
    } else {
      setHighlightedId(null);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const found = findTableByQuery(searchQuery);
    if (found) {
      setHighlightedId(found.id);
      setSelectedFloorId(found.id);
      if (!isEditMode) {
        onSelectTable?.(found);
      }
    }
  };

  // Unique sequential numbering helper (T1..T16, then T17, T18... never reusing/mutating existing IDs)
  const suggestNextLabel = useCallback(() => {
    const nums = mergedTables
      .map((t) => {
        const m = String(t.tableNumber ?? t.label).match(/\d+/);
        return m ? Number(m[0]) : NaN;
      })
      .filter((n) => Number.isFinite(n) && n > 0);
    return String((nums.length ? Math.max(...nums) : mergedTables.length) + 1);
  }, [mergedTables]);

  const isDuplicateLabel = useCallback(
    (candidate: string, excludeId?: string) => {
      const normalized = cleanTableLabel(candidate).trim().toLowerCase();
      if (!normalized) return false;
      return mergedTables.some(
        (t) => t.id !== excludeId && cleanTableLabel(t.label).trim().toLowerCase() === normalized,
      );
    },
    [mergedTables],
  );

  const handleCreateTableAt = useCallback(
    (rawX: number, rawY: number) => {
      if (layoutLocked) {
        setFormError(
          isAr ? "المخطط مقفل؛ قم بفك القفل أولاً." : "Layout is locked; unlock it first.",
        );
        return;
      }
      const label = cleanTableLabel(newLabel.trim() || suggestNextLabel()).slice(0, 16);
      if (isDuplicateLabel(label)) {
        setFormError(
          isAr
            ? `الرقم أو الاسم "${formatTableCode(label)}" مستخدم بالفعل لطاولة أخرى.`
            : `Table "${formatTableCode(label)}" already exists.`,
        );
        return;
      }
      const placement = findNearestValidPosition(rawX, rawY, mergedTables);
      setFormError("");
      setCollisionNotice("");
      const id = `custom-${Date.now()}`;
      const clampedSeats = Math.max(1, Math.min(16, newSeats));

      if (onAddTable) {
        // Persist directly to PLAYPAUSE backend
        onAddTable({
          label,
          seats: clampedSeats,
          type: newType,
          xPercent: placement.xPercent,
          yPercent: placement.yPercent,
          rotation: newRotation,
        });
      } else {
        const next: Record<string, PersistedTableOverride> = {
          ...overrides,
          [id]: {
            id,
            label,
            seats: clampedSeats,
            type: newType,
            xPercent: placement.xPercent,
            yPercent: placement.yPercent,
            rotation: newRotation,
            locked: false,
            custom: true,
          },
        };
        commitOverrides(next);
        setSelectedFloorId(id);
      }

      setNewLabel("");
      setNewRotation(0);
      setClickToPlaceMode(false);
      setAddPanelOpen(false);
    },
    [
      layoutLocked,
      newLabel,
      suggestNextLabel,
      isDuplicateLabel,
      isAr,
      mergedTables,
      overrides,
      newSeats,
      newType,
      newRotation,
      commitOverrides,
      onAddTable,
    ],
  );

  // Clicking empty floor space deselects the active table (or places new table in click-to-place mode)
  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isEditMode && clickToPlaceMode && stageRef.current) {
      const rect = stageRef.current.getBoundingClientRect();
      const xPct = ((e.clientX - rect.left) / rect.width) * 100;
      const yPct = ((e.clientY - rect.top) / rect.height) * 100;
      const check = validateTablePlacement(xPct, yPct, mergedTables);
      if (!check.valid) {
        setCollisionNotice(
          check.reason === "table_overlap"
            ? isAr
              ? `لا يمكن وضع الطاولة فوق ${formatTableCode(check.collidingTableLabel || "")} — تم اختيار أقرب مساحة متاحة.`
              : `Cannot overlap ${formatTableCode(check.collidingTableLabel || "")} — snapped to nearest open spot.`
            : isAr
              ? "لا يمكن وضع الطاولة فوق الجدران أو الكاونتر — تم اختيار أقرب مساحة متاحة."
              : "Cannot place over walls or counter — snapped to nearest open spot.",
        );
      }
      handleCreateTableAt(xPct, yPct);
      return;
    }

    // Deselect active table & close drawer on outside click
    if (selectedFloorId) setSelectedFloorId(null);
    if (drawerTableId) setDrawerTableId(null);
  };

  // Dragging tables in Edit Mode with real-time collision prevention
  const handleTablePointerDown = (e: React.PointerEvent<HTMLElement>, table: CafeTable) => {
    if (!isEditMode || clickToPlaceMode) return;
    e.stopPropagation();
    if (layoutLocked || table.locked) {
      setSelectedFloorId(table.id);
      setCollisionNotice(
        layoutLocked
          ? isAr
            ? "المخطط مقفل حالياً — قم بفك قفل المخطط لتحريك الطاولات."
            : "Layout is locked — unlock layout to move tables."
          : isAr
            ? `الطاولة ${formatTableCode(table.label, table.tableNumber)} مقفلة — قم بفك قفلها أولاً.`
            : `Table ${formatTableCode(table.label, table.tableNumber)} is locked — unlock it first.`,
      );
      return;
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    setCollisionNotice("");
    dragStateRef.current = {
      id: table.id,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      origX: table.xPercent,
      origY: table.yPercent,
      lastValidX: table.xPercent,
      lastValidY: table.yPercent,
      invalid: false,
    };
    setDraggingId(table.id);
    setDragCoords({ x: table.xPercent, y: table.yPercent, invalid: false });
  };

  const handleTablePointerMove = (e: React.PointerEvent<HTMLElement>, table: CafeTable) => {
    const drag = dragStateRef.current;
    if (!drag || drag.id !== table.id || !stageRef.current) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    const rect = stageRef.current.getBoundingClientRect();
    const rawX = drag.origX + (dx / rect.width) * 100;
    const rawY = drag.origY + (dy / rect.height) * 100;
    const clamped = clampFloorCoord(rawX, rawY);
    const check = validateTablePlacement(
      clamped.xPercent,
      clamped.yPercent,
      mergedTables,
      table.id,
    );
    if (check.valid) {
      drag.lastValidX = clamped.xPercent;
      drag.lastValidY = clamped.yPercent;
      drag.invalid = false;
      setCollisionNotice("");
      setDragCoords({ x: clamped.xPercent, y: clamped.yPercent, invalid: false });
    } else {
      drag.invalid = true;
      setCollisionNotice(
        check.reason === "table_overlap"
          ? isAr
            ? `تداخل مع ${formatTableCode(check.collidingTableLabel || "")} — غير مسموح بالتداخل.`
            : `Overlaps ${formatTableCode(check.collidingTableLabel || "")} — overlap blocked.`
          : isAr
            ? "حدود المقهى أو الكاونتر — غير مسموح بوضع الطاولة هنا."
            : "Wall or fixed counter boundary — placement blocked.",
      );
      setDragCoords({ x: clamped.xPercent, y: clamped.yPercent, invalid: true });
    }
  };

  const handleTablePointerUp = (e: React.PointerEvent<HTMLElement>, table: CafeTable) => {
    const drag = dragStateRef.current;
    if (!drag || drag.id !== table.id) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }
    const wasMoved = drag.moved;
    const finalX = drag.lastValidX;
    const finalY = drag.lastValidY;
    dragStateRef.current = null;
    setDraggingId(null);
    setDragCoords(null);

    if (wasMoved) {
      const existing = overrides[table.id];
      commitOverrides({
        ...overrides,
        [table.id]: {
          id: table.id,
          label: existing?.label || table.label,
          seats: existing?.seats ?? table.seats,
          type: existing?.type ?? table.type,
          xPercent: finalX,
          yPercent: finalY,
          rotation: existing?.rotation ?? table.rotation ?? 0,
          locked: existing?.locked ?? table.locked ?? false,
          custom: existing?.custom,
        },
      });
      setSelectedFloorId(table.id);
    } else {
      setSelectedFloorId(table.id);
      setAddPanelOpen(false);
    }
  };

  const handleTableClick = (e: React.MouseEvent<HTMLElement>, table: CafeTable) => {
    e.stopPropagation();
    if (isEditMode && clickToPlaceMode) return;
    setSelectedFloorId(table.id);
    setAddPanelOpen(false);
    if (!isEditMode) {
      setDrawerTableId(table.id);
      onSelectTable?.(table);
    }
  };

  const handleTableDoubleClick = (e: React.MouseEvent<HTMLElement>, table: CafeTable) => {
    e.stopPropagation();
    if (isEditMode) return;
    setSelectedFloorId(table.id);
    setDrawerTableId(table.id);
    onSelectTable?.(table);
  };

  // Stage Pan handlers when zoomed
  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (zoom <= 1.01 || isEditMode) return;
    panDragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
    };
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panDragRef.current?.active || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const dxPct = ((e.clientX - panDragRef.current.startX) / rect.width) * 100;
    const dyPct = ((e.clientY - panDragRef.current.startY) / rect.height) * 100;
    setPan(
      clampPan(panDragRef.current.origPanX + dxPct, panDragRef.current.origPanY + dyPct, zoom),
    );
  };

  const handleViewportPointerUp = () => {
    if (panDragRef.current) panDragRef.current.active = false;
  };

  // Contextual Control Panel Mutations (work seamlessly in both Live & Edit modes)
  const updateTableOverride = useCallback(
    (table: CafeTable, patch: Partial<PersistedTableOverride>) => {
      const existing = overrides[table.id];
      commitOverrides({
        ...overrides,
        [table.id]: {
          id: table.id,
          label: existing?.label || table.label,
          seats: existing?.seats ?? table.seats,
          type: existing?.type ?? table.type,
          xPercent: existing?.xPercent ?? table.xPercent,
          yPercent: existing?.yPercent ?? table.yPercent,
          rotation: existing?.rotation ?? table.rotation ?? 0,
          locked: existing?.locked ?? table.locked ?? false,
          custom: existing?.custom,
          ...patch,
        },
      });
    },
    [overrides, commitOverrides],
  );

  const handleRotateTable = (table: CafeTable, deltaDeg: number) => {
    const nextRot = ((((table.rotation ?? 0) + deltaDeg) % 360) + 360) % 360;
    updateTableOverride(table, { rotation: nextRot });
    // Persist rotation immediately when not inside batch edit mode
    if (!isEditMode && table.backendId !== undefined) {
      onRenameTable?.(table, table.label, table.seats, {
        type: table.type,
        rotation: nextRot,
        locked: table.locked,
      });
    }
  };

  const handleChangeSeats = (table: CafeTable, nextSeats: number) => {
    const clamped = Math.max(1, Math.min(16, nextSeats));
    updateTableOverride(table, { seats: clamped });
    onUpdateSeats?.(table, clamped);
  };

  const handleRenameAndConfig = (
    table: CafeTable,
    nextLabel: string,
    nextType: TableSeatingType,
    nextLocked: boolean,
  ) => {
    const clean = cleanTableLabel(nextLabel);
    updateTableOverride(table, { label: clean, type: nextType, locked: nextLocked });
    onRenameTable?.(table, clean, table.seats, {
      type: nextType,
      rotation: table.rotation,
      locked: nextLocked,
    });
  };

  const handleToggleAvailability = (table: CafeTable) => {
    if (table.orderId || table.status === "occupied" || table.status === "unpaid") return;
    const nextStatus = table.status === "unavailable" ? "available" : "unavailable";
    handleChangeStatusBridge(table, nextStatus, null);
  };

  const handleConfirmDeleteTable = (table: CafeTable) => {
    if (table.orderId || table.status === "occupied" || table.status === "unpaid") {
      setCollisionNotice(
        isAr
          ? "لا يمكن حذف طاولة عليها طلب نشط أو فاتورة غير مدفوعة."
          : "Cannot delete a table with an active or unpaid order.",
      );
      return;
    }
    const existing = overrides[table.id];
    const next = { ...overrides };
    if (existing?.custom) {
      delete next[table.id];
    } else {
      next[table.id] = {
        id: table.id,
        label: table.label,
        seats: table.seats,
        type: table.type,
        xPercent: table.xPercent,
        yPercent: table.yPercent,
        hidden: true,
      };
    }
    commitOverrides(next);
    if (table.backendId !== undefined) {
      onDeleteTable?.(table);
    }
    setSelectedFloorId(null);
  };

  const handleSaveLayoutAction = async () => {
    if (layoutBusy || layoutLocked) return;
    notifyParentTables(overrides);
    await onSaveLayout?.(mergedTables);
    // Backend now holds authoritative positions/rotations/seats; clear local draft cache
    setOverrides({});
    writeStoredLayout({});
    setHasUnsavedChanges(false);
    setUndoStack([]);
    setRedoStack([]);
    setEditMode(false);
  };

  const handleResetToDefault16 = () => {
    setUndoStack((prev) => [...prev.slice(-24), overrides]);
    setRedoStack([]);
    setOverrides({});
    writeStoredLayout({});
    setHasUnsavedChanges(false);
    setConfirmResetOpen(false);
    setSelectedFloorId(null);
    setAddPanelOpen(false);
    setClickToPlaceMode(false);
    setCollisionNotice("");
    onResetLayout?.();
    onUpdateTables?.(INITIAL_3D_TABLES);
    onLayoutChange?.(INITIAL_3D_TABLES);
  };

  const handleChangeStatusBridge = (
    table: CafeTable,
    status: "available" | "reserved" | "cleaning" | "unavailable",
    reservation?: TableReservation | null,
  ) => {
    if (onChangeTableStatus) {
      onChangeTableStatus(table, status, reservation);
    } else {
      onUpdateOrder?.(table, status);
      if (status === "reserved" && table.status !== "reserved") onToggleReserve?.(table);
      else if (status === "available" && table.status === "reserved") onToggleReserve?.(table);
    }
  };

  return (
    <div
      ref={rootRef}
      dir={dir}
      className={`w-full min-w-0 flex flex-col gap-2.5 select-none ${
        isFullscreen
          ? "fixed inset-0 z-[100] bg-slate-950/95 p-3 sm:p-5 overflow-auto justify-center"
          : ""
      }`}
      aria-label={isAr ? "مخطط مقهى PLAYPAUSE ثلاثي الأبعاد" : "PLAYPAUSE Interactive 3D Café Floor Plan"}
    >
      {/* MAIN FLOATING LAYOUT CUSTOMIZATION TOOLBAR (Matches Reference Image Architecture) */}
      <div className="rounded-2xl border border-[#E5DDD5] dark:border-white/12 bg-gradient-to-b from-white/95 to-[#F8F5F0]/95 dark:from-slate-900/94 dark:to-slate-900/86 backdrop-blur-xl shadow-[0_8px_24px_rgba(30,24,18,0.08)] px-3 sm:px-4 py-2.5 flex flex-col gap-2">
        {/* Primary Row: Customize Layout Actions + Summary Status Counters */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Customize Layout Heading & Action Buttons (Right in RTL / Left in LTR) */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 pe-1">
              <span className="text-sm sm:text-[15px] font-black tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
                {isAr ? "تخصيص الطاولات" : "Customize Layout"}
              </span>
              {isEditMode && (
                <span className="text-[11px] font-bold text-amber-700 dark:text-amber-300 whitespace-nowrap">
                  · {isAr ? "وضع التعديل" : "Editing"}
                </span>
              )}
            </div>

            {canEditLayout && (
              <div className="flex flex-wrap items-center gap-1.5">
                {/* Save Button (Signature Blue-to-Emerald CTA matching reference) */}
                <button
                  type="button"
                  disabled={layoutBusy || layoutLocked}
                  onClick={() => void handleSaveLayoutAction()}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl text-xs font-black text-white shadow-[0_4px_14px_rgba(29,115,216,0.34)] hover:brightness-105 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                  style={{
                    background: "linear-gradient(135deg, #2563EB 0%, #16A34A 100%)",
                  }}
                >
                  <Check size={14} strokeWidth={2.75} />
                  <span>{isAr ? "حفظ" : "Save"}</span>
                  {hasUnsavedChanges && (
                    <span
                      aria-hidden="true"
                      className="w-1.5 h-1.5 rounded-full bg-amber-300 ms-0.5"
                    />
                  )}
                </button>

                {/* Edit Layout Button */}
                <button
                  type="button"
                  onClick={() => setEditMode(!isEditMode)}
                  className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-extrabold border transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    isEditMode
                      ? "bg-amber-500 text-slate-950 border-amber-500 shadow-sm"
                      : "bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border-slate-200/90 dark:border-white/15 shadow-xs"
                  }`}
                >
                  <Pencil size={13} />
                  <span>
                    {isEditMode
                      ? isAr
                        ? "إنهاء التعديل"
                        : "Done Editing"
                      : isAr
                        ? "تعديل · ضبط"
                        : "Edit Layout"}
                  </span>
                </button>

                {/* Add Table Button */}
                <button
                  type="button"
                  disabled={layoutLocked}
                  onClick={() => {
                    if (!isEditMode) setEditMode(true);
                    setAddPanelOpen((v) => !v);
                    setSelectedFloorId(null);
                    setClickToPlaceMode(false);
                    setFormError("");
                    setNewLabel(suggestNextLabel());
                  }}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-extrabold bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200/90 dark:border-white/15 shadow-xs transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                >
                  <Plus size={14} />
                  <span>{isAr ? "إضافة طاولة" : "Add Table"}</span>
                </button>
              </div>
            )}
          </div>

          {/* Live Summary & Status Filter Buttons (Total Navy / Occupied Coral-Orange / Available Green) */}
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label={isAr ? "ملخص وتصفية الطاولات" : "Table summary and status filter"}
          >
            {/* Available Tables (Green) */}
            <button
              type="button"
              onClick={() =>
                setLocalFilter((prev) => (prev === "available" ? "all" : "available"))
              }
              className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-black text-white transition-all cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                effectiveFilter === "available"
                  ? "ring-2 ring-offset-1 ring-emerald-400 shadow-lg scale-[1.03]"
                  : "hover:brightness-105 shadow-md"
              }`}
              style={{
                background: "linear-gradient(180deg, #1EB258 0%, #15803D 100%)",
                color: "#FFFFFF",
                textShadow: "0 1px 2px rgba(0,0,0,0.35)",
              }}
            >
              <CheckCircle2 size={14} className="text-white drop-shadow" />
              <span className="text-white font-black" style={{ color: "#FFFFFF" }}>
                {counts.available} {isAr ? "متاحة" : "Available"}
              </span>
            </button>

            {/* Occupied Tables (Warm Coral / Orange matching reference) */}
            <button
              type="button"
              onClick={() =>
                setLocalFilter((prev) => (prev === "occupied" ? "all" : "occupied"))
              }
              className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-black text-white transition-all cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                effectiveFilter === "occupied"
                  ? "ring-2 ring-offset-1 ring-orange-400 shadow-lg scale-[1.03]"
                  : "hover:brightness-105 shadow-md"
              }`}
              style={{
                background: "linear-gradient(180deg, #E5643B 0%, #C7451F 100%)",
                color: "#FFFFFF",
                textShadow: "0 1px 2px rgba(0,0,0,0.35)",
              }}
            >
              <Users size={14} className="text-white drop-shadow" />
              <span className="text-white font-black" style={{ color: "#FFFFFF" }}>
                {occupiedTotalCount} {isAr ? "مشغولة" : "Occupied"}
              </span>
            </button>

            {/* Total Tables (Royal Navy Blue matching reference) */}
            <button
              type="button"
              onClick={() => setLocalFilter("all")}
              className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-black text-white transition-all cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                effectiveFilter === "all"
                  ? "ring-2 ring-offset-1 ring-cyan-400 shadow-lg"
                  : "hover:brightness-110 shadow-md"
              }`}
              style={{
                background: "linear-gradient(180deg, #274D96 0%, #1B376E 100%)",
                color: "#FFFFFF",
                textShadow: "0 1px 2px rgba(0,0,0,0.35)",
              }}
            >
              <LayoutGrid size={14} className="text-white drop-shadow" />
              <span className="text-white font-black" style={{ color: "#FFFFFF" }}>
                {isAr ? `${counts.total} طاولة إجمالاً` : `${counts.total} Total Tables`}
              </span>
            </button>

            {/* Reserved quick filter when reservations exist */}
            {counts.reserved > 0 && (
              <button
                type="button"
                onClick={() =>
                  setLocalFilter((prev) => (prev === "reserved" ? "all" : "reserved"))
                }
                className={`inline-flex items-center gap-1 h-9 px-2.5 rounded-xl text-xs font-extrabold border transition-all cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                  effectiveFilter === "reserved"
                    ? "bg-orange-600 text-white border-orange-600 shadow-sm"
                    : "bg-orange-50 text-orange-800 border-orange-200 hover:bg-orange-100 dark:bg-orange-950/50 dark:text-orange-200 dark:border-orange-500/35"
                }`}
              >
                <span>
                  {counts.reserved} {isAr ? "محجوزة" : "Reserved"}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Secondary Compact Utility Row: Search, Camera Controls, and Edit Mode History/Lock/Reset */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-white/10">
          {/* Search + Quick Status Legend Text */}
          <div className="flex flex-wrap items-center gap-2">
            <form onSubmit={handleSearchSubmit} className="relative flex items-center">
              <Search
                size={13}
                className="absolute start-2.5 text-slate-400 pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => handleSearchTable(e.target.value)}
                placeholder={isAr ? "بحث برقم الطاولة (T1..T16)" : "Find table (T1..T16)..."}
                className="h-8 w-44 sm:w-48 ps-7 pe-6 rounded-lg border border-slate-200 dark:border-white/15 bg-white dark:bg-slate-950 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setHighlightedId(null);
                  }}
                  className="absolute end-1.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </form>

            {/* Clean Color-Keyed Status Text Legend */}
            <div className="hidden md:flex items-center gap-2.5 text-[11px] font-bold text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
                {isAr ? "متاحة" : "Available"}
              </span>
              <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-blue-600" aria-hidden="true" />
                {isAr ? "مشغولة" : "Occupied"}
              </span>
              <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-orange-600" aria-hidden="true" />
                {isAr ? "محجوزة" : "Reserved"}
              </span>
              <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-cyan-500" aria-hidden="true" />
                {isAr ? "محددة" : "Selected"}
              </span>
            </div>
          </div>

          {/* Right Utilities: Edit Tools (when editing) + Camera Controls */}
          <div className="flex flex-wrap items-center gap-1.5">
            {isEditMode && canEditLayout && (
              <>
                <button
                  type="button"
                  disabled={undoStack.length === 0}
                  onClick={handleUndo}
                  title={isAr ? "تراجع" : "Undo"}
                  className="inline-flex items-center gap-1 h-8 px-2 rounded-lg text-xs font-bold border border-slate-200 dark:border-white/15 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-40"
                >
                  <Undo2 size={13} />
                </button>
                <button
                  type="button"
                  disabled={redoStack.length === 0}
                  onClick={handleRedo}
                  title={isAr ? "إعادة" : "Redo"}
                  className="inline-flex items-center gap-1 h-8 px-2 rounded-lg text-xs font-bold border border-slate-200 dark:border-white/15 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-40"
                >
                  <Redo2 size={13} />
                </button>

                {onToggleLayoutLock && (
                  <button
                    type="button"
                    onClick={() => onToggleLayoutLock(!layoutLocked)}
                    className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-extrabold border cursor-pointer whitespace-nowrap ${
                      layoutLocked
                        ? "bg-amber-100 border-amber-400 text-amber-900 dark:bg-amber-950/60 dark:border-amber-500/40 dark:text-amber-200"
                        : "bg-white dark:bg-slate-800 border-slate-200 dark:border-white/15 text-slate-700 dark:text-slate-200"
                    }`}
                  >
                    {layoutLocked ? <Lock size={12} /> : <Unlock size={12} />}
                    <span>
                      {layoutLocked
                        ? isAr
                          ? "مقفل"
                          : "Locked"
                        : isAr
                          ? "قفل"
                          : "Lock"}
                    </span>
                  </button>
                )}

                {!confirmResetOpen ? (
                  <button
                    type="button"
                    onClick={() => setConfirmResetOpen(true)}
                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-bold border border-slate-200 dark:border-white/15 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw size={12} />
                    <span>{isAr ? "استعادة 16" : "Reset 16"}</span>
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-1 h-8 px-2 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-500/40 text-xs">
                    <span className="font-bold text-rose-700 dark:text-rose-200">
                      {isAr ? "استعادة 16؟" : "Reset 16?"}
                    </span>
                    <button
                      type="button"
                      onClick={handleResetToDefault16}
                      className="px-2 py-0.5 rounded bg-rose-600 text-white font-extrabold cursor-pointer"
                    >
                      {isAr ? "نعم" : "Yes"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmResetOpen(false)}
                      className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 font-bold cursor-pointer"
                    >
                      {isAr ? "لا" : "No"}
                    </button>
                  </div>
                )}

                {onOpenTableManager && (
                  <button
                    type="button"
                    onClick={onOpenTableManager}
                    title={isAr ? "إدارة الطاولات المتقدمة" : "Advanced Table Manager"}
                    className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 dark:border-white/15 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    <Settings2 size={13} />
                  </button>
                )}
              </>
            )}

            {/* Compact Zoom & Camera Controls */}
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-white/15 bg-white dark:bg-slate-950 p-0.5">
              <button
                type="button"
                title={isAr ? "تكبير" : "Zoom In"}
                onClick={() => handleZoomStep(0.25)}
                className="w-7 h-7 rounded-md flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
              >
                <ZoomIn size={13} />
              </button>
              <span className="px-1 text-[10px] font-black text-slate-600 dark:text-slate-300 tabular-nums">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                title={isAr ? "تصغير" : "Zoom Out"}
                onClick={() => handleZoomStep(-0.25)}
                className="w-7 h-7 rounded-md flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
              >
                <ZoomOut size={13} />
              </button>
              <button
                type="button"
                title={isAr ? "إعادة ضبط العرض" : "Fit / Reset View"}
                onClick={handleResetView}
                className="w-7 h-7 rounded-md flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
              >
                <Scan size={12} />
              </button>
              <button
                type="button"
                title={isAr ? "منظور ثلاثي الأبعاد" : "3D Perspective Tilt"}
                onClick={() => setTilt3D((v) => !v)}
                className={`w-7 h-7 rounded-md flex items-center justify-center cursor-pointer transition-colors ${
                  tilt3D
                    ? "bg-blue-600 text-white"
                    : "text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10"
                }`}
              >
                <Box size={12} />
              </button>
              <button
                type="button"
                title={isAr ? "ملء الشاشة" : "Full Screen"}
                onClick={handleToggleFullscreen}
                className="w-7 h-7 rounded-md flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
              >
                {isFullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Edit Mode Guidance & Add Table Drawer Bar */}
      {(isEditMode || collisionNotice) && (
        <div className="flex flex-col gap-2 px-3.5 py-2.5 rounded-2xl border border-amber-300/75 dark:border-amber-500/35 bg-amber-50/92 dark:bg-amber-950/35 backdrop-blur-md text-xs">
          {isEditMode && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 font-bold text-amber-950 dark:text-amber-200">
                {clickToPlaceMode ? (
                  <>
                    <Crosshair size={14} className="text-emerald-600" />
                    <span>
                      {isAr
                        ? "اضغط في أي مساحة خالية داخل أرضية المقهى لوضع الطاولة الجديدة."
                        : "Click any open floor spot to place the new 3D table."}
                    </span>
                  </>
                ) : (
                  <>
                    <Move size={14} />
                    <span>
                      {isAr
                        ? "اسحب أي طاولة لتحريكها (مع حماية ضد التداخل)، أو اضغط عليها لتدويرها أو إضافة كراسي أو تعديلها، ثم اضغط حفظ."
                        : "Drag any table to move (overlap protected), or tap a table to rotate, add chairs, or edit — then click Save."}
                    </span>
                  </>
                )}
              </div>
              {clickToPlaceMode && (
                <button
                  type="button"
                  onClick={() => setClickToPlaceMode(false)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 text-white font-bold cursor-pointer"
                >
                  {isAr ? "إلغاء التحديد" : "Cancel placement"}
                </button>
              )}
            </div>
          )}

          {collisionNotice && (
            <div className="inline-flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-rose-100 dark:bg-rose-950/70 border border-rose-300 dark:border-rose-500/40 text-rose-800 dark:text-rose-200 font-bold">
              <span className="inline-flex items-center gap-1.5">
                <AlertTriangle size={13} />
                <span>{collisionNotice}</span>
              </span>
              <button
                type="button"
                onClick={() => setCollisionNotice("")}
                className="text-rose-700 dark:text-rose-300 cursor-pointer"
              >
                <X size={13} />
              </button>
            </div>
          )}

          {/* Add New 3D Table Panel */}
          {addPanelOpen && (
            <div className="p-3 rounded-xl bg-white/96 dark:bg-slate-900/95 border border-slate-200 dark:border-white/10 flex flex-wrap items-end gap-2.5">
              <label className="flex flex-col gap-1 min-w-[115px]">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  {isAr ? "رقم الطاولة (مثلاً 17)" : "Table # (e.g. 17)"}
                </span>
                <input
                  type="text"
                  value={newLabel}
                  onChange={(e) => {
                    setNewLabel(e.target.value);
                    setFormError("");
                  }}
                  placeholder={suggestNextLabel()}
                  className="h-9 px-2.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-bold text-xs"
                />
              </label>

              <label className="flex flex-col gap-1 min-w-[125px]">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  {isAr ? "شكل الطاولة" : "Table Shape"}
                </span>
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as TableSeatingType)}
                  className="h-9 px-2.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-bold text-xs"
                >
                  <option value="round">{isAr ? "دائرية" : "Round"}</option>
                  <option value="rectangular">{isAr ? "مستطيلة" : "Rectangular"}</option>
                  <option value="booth">{isAr ? "كنبة (كابينة)" : "Sofa Booth"}</option>
                </select>
              </label>

              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  {isAr ? "عدد الكراسي" : "Chairs"}
                </span>
                <div className="inline-flex items-center gap-1 h-9 px-1.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-950">
                  <button
                    type="button"
                    onClick={() => setNewSeats((s) => Math.max(1, s - 1))}
                    className="w-6 h-6 rounded flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Minus size={12} />
                  </button>
                  <span className="w-6 text-center font-extrabold tabular-nums">{newSeats}</span>
                  <button
                    type="button"
                    onClick={() => setNewSeats((s) => Math.min(16, s + 1))}
                    className="w-6 h-6 rounded flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Plus size={12} />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleCreateTableAt(20, 52)}
                  className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold cursor-pointer inline-flex items-center gap-1"
                >
                  <Check size={14} />
                  <span>{isAr ? "إضافة تلقائية" : "Auto Place"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const candidate = cleanTableLabel(newLabel.trim() || suggestNextLabel()).slice(
                      0,
                      16,
                    );
                    if (isDuplicateLabel(candidate)) {
                      setFormError(
                        isAr
                          ? `الطاولة "${formatTableCode(candidate)}" موجودة بالفعل.`
                          : `Table "${formatTableCode(candidate)}" already exists.`,
                      );
                      return;
                    }
                    setFormError("");
                    setClickToPlaceMode(true);
                  }}
                  className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-extrabold cursor-pointer inline-flex items-center gap-1"
                >
                  <Crosshair size={14} />
                  <span>{isAr ? "اختيار المكان بالضغط" : "Click to Place"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddPanelOpen(false);
                    setClickToPlaceMode(false);
                  }}
                  className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-white/15 text-slate-600 dark:text-slate-300 font-bold cursor-pointer"
                >
                  {isAr ? "إغلاق" : "Close"}
                </button>
              </div>

              {formError && (
                <div className="w-full text-rose-600 dark:text-rose-400 font-bold flex items-center gap-1">
                  <AlertTriangle size={13} />
                  <span>{formError}</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* MAIN ASPECT-RATIO-LOCKED 3:2 INTERACTIVE 3D PLAYPAUSE CAFÉ STAGE */}
      <div
        className="relative w-full rounded-2xl overflow-hidden border border-[#DDD4CA] dark:border-white/15 shadow-[0_14px_38px_rgba(24,18,12,0.16)]"
        style={{ backgroundColor: "#ddd6d5" }}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            handleZoomStep(e.deltaY < 0 ? 0.15 : -0.15);
          }
        }}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerLeave={handleViewportPointerUp}
      >
        <div
          ref={stageRef}
          onClick={handleStageClick}
          className={`relative w-full aspect-[3/2] transition-transform duration-200 ease-out origin-center ${
            clickToPlaceMode
              ? "cursor-crosshair"
              : zoom > 1.01 && !isEditMode
                ? "cursor-grab active:cursor-grabbing"
                : "cursor-default"
          }`}
          style={{
            aspectRatio: "3 / 2",
            transform: `${tilt3D ? "perspective(1400px) rotateX(8deg) scale(0.97) " : ""}translate3d(${pan.x}%, ${pan.y}%, 0) scale(${zoom})`,
          }}
        >
          {/* ORIGINAL PLAYPAUSE CAFÉ 3D ARCHITECTURE — PRESERVED 100% INTACT */}
          {!allImagesFailed ? (
            <img
              key={currentImageSrc}
              src={currentImageSrc}
              alt={isAr ? "مخطط مقهى PLAYPAUSE ثلاثي الأبعاد" : "PLAYPAUSE 3D Café Floor Plan"}
              draggable={false}
              loading="eager"
              decoding="async"
              fetchPriority="high"
              referrerPolicy="no-referrer"
              onError={handleImageError}
              className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none"
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center bg-slate-900 text-white">
              <AlertTriangle size={28} className="text-amber-400" />
              <div className="font-extrabold text-sm">
                {isAr ? "تعذر تحميل صورة مخطط المقهى" : "Unable to load 3D floor plan image"}
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveImgIndex(0);
                  setAllImagesFailed(false);
                }}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold cursor-pointer"
              >
                {isAr ? "إعادة المحاولة" : "Retry"}
              </button>
            </div>
          )}

          {/* Seamless Herringbone Floor Patches over Vacated Original Table Slots */}
          {vacatedSlots.map((slot) => (
            <VacatedFloorPatch
              key={`vacated-${slot.num}`}
              xPercent={slot.xPercent}
              yPercent={slot.yPercent}
              isBooth={slot.type === "booth"}
            />
          ))}

          {/* Architectural Seating Area Boundary Guide (Visible Only While Editing) */}
          {isEditMode && (
            <div
              className="absolute pointer-events-none rounded-xl border-2 border-dashed border-cyan-400/80"
              style={{
                left: "10.2%",
                top: "37.2%",
                width: "80.0%",
                height: "44.3%",
                zIndex: 8,
              }}
              aria-hidden="true"
            />
          )}

          {/* INDEPENDENT REALISTIC 3D TABLE OBJECTS + FLOATING LABELS + CONTEXTUAL PANEL */}
          {mergedTables.map((table) => {
            const isSelected = selectedFloorId === table.id;
            const isHovered = hoveredId === table.id;
            const isDragging = draggingId === table.id;
            const isInvalidDrag = isDragging && Boolean(dragCoords?.invalid);
            const isSearchHit = highlightedId === table.id;
            const isDimmed =
              effectiveFilter !== "all" &&
              !(
                (effectiveFilter === "occupied" &&
                  (table.status === "occupied" ||
                    table.status === "unpaid" ||
                    table.status === "overdue" ||
                    table.status === "pending")) ||
                table.status === effectiveFilter
              );

            const tableCode = formatTableCode(table.label, table.tableNumber);
            const pillStyle = isSelected
              ? STATUS_PILL_STYLE.selected
              : STATUS_PILL_STYLE[table.status] || STATUS_PILL_STYLE.available;
            const statusText = isAr ? pillStyle.ar : pillStyle.en;
            const elapsed = formatElapsedShort(table.orderCreatedAt, lang);
            const isRect = table.type === "rectangular" || table.type === "booth";

            return (
              <div
                key={table.id}
                style={{
                  position: "absolute",
                  left: `${table.xPercent}%`,
                  top: `${table.yPercent}%`,
                  transform: "translate(-50%, -50%)",
                  zIndex: isDragging ? 55 : isSelected ? 48 : isHovered || isSearchHit ? 35 : 20,
                  opacity: isDimmed ? 0.32 : 1,
                }}
                className="transition-opacity duration-150"
              >
                {/* Interactive Table Hit Area wrapping the Realistic 3D Furniture Unit */}
                <button
                  type="button"
                  onClick={(e) => handleTableClick(e, table)}
                  onDoubleClick={(e) => handleTableDoubleClick(e, table)}
                  onPointerDown={(e) => handleTablePointerDown(e, table)}
                  onPointerMove={(e) => handleTablePointerMove(e, table)}
                  onPointerUp={(e) => handleTablePointerUp(e, table)}
                  onMouseEnter={() => setHoveredId(table.id)}
                  onMouseLeave={() => setHoveredId((prev) => (prev === table.id ? null : prev))}
                  aria-label={`${tableCode} - ${statusText} - ${table.seats} ${isAr ? "كراسي" : "seats"}`}
                  aria-pressed={isSelected}
                  style={{
                    touchAction: isEditMode ? "none" : "manipulation",
                  }}
                  className={`relative block p-0 border-0 bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 rounded-full ${
                    isEditMode
                      ? table.locked || layoutLocked
                        ? "cursor-not-allowed"
                        : "cursor-grab active:cursor-grabbing"
                      : "cursor-pointer"
                  }`}
                >
                  {/* Realistic 3D Wooden Tabletop + Plant + Dynamic Blue/Grey Chairs + Cyan Ring */}
                  <Cafe3DTableObject
                    tableId={table.id}
                    type={table.type}
                    seats={table.seats}
                    rotation={table.rotation ?? 0}
                    isDefaultSlot={Boolean(table.isDefaultSlot)}
                    isSelected={isSelected}
                    isHovered={isHovered}
                    isDragging={isDragging}
                    isInvalidDrag={isInvalidDrag}
                    isUnavailable={table.status === "unavailable"}
                  />

                  {/* Search Hit Beacon */}
                  {isSearchHit && !isSelected && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[92%] h-[92%] rounded-full border-2 border-amber-400 animate-ping"
                    />
                  )}

                  {/* Lock Corner Micro-Badge when Locked in Edit Mode */}
                  {isEditMode && table.locked && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1 end-1 w-4 h-4 rounded-full bg-amber-400 text-slate-950 flex items-center justify-center shadow border border-white"
                    >
                      <Lock size={9} />
                    </span>
                  )}
                </button>

                {/* TWO-LINE STACKED TABLE LABEL WITH NO BACKGROUND OR FRAME (Transparent over woody center) */}
                <button
                  type="button"
                  onClick={(e) => handleTableClick(e, table)}
                  onDoubleClick={(e) => handleTableDoubleClick(e, table)}
                  onPointerDown={(e) => handleTablePointerDown(e, table)}
                  onPointerMove={(e) => handleTablePointerMove(e, table)}
                  onPointerUp={(e) => handleTablePointerUp(e, table)}
                  onMouseEnter={() => setHoveredId(table.id)}
                  onMouseLeave={() => setHoveredId((prev) => (prev === table.id ? null : prev))}
                  style={{
                    position: "absolute",
                    left: "50%",
                    top: "50%",
                    transform: "translate(-50%, -50%)",
                    background: "transparent",
                    border: "none",
                    boxShadow: "none",
                    padding: "2px 4px",
                  }}
                  className={`z-30 flex flex-col items-center justify-center gap-1 transition-transform duration-150 ${
                    isSelected ? "scale-[1.1]" : isHovered ? "scale-[1.05]" : "scale-100"
                  } cursor-pointer`}
                >
                  {/* Line 1: Primary Large Bold Table Number */}
                  <span
                    className="text-white font-black tracking-tight leading-none drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]"
                    style={{
                      fontSize: "clamp(13px, 1.3vw, 16px)",
                      color: "#FFFFFF",
                      textShadow: "0 2px 4px rgba(0,0,0,0.95), 0 0 2px rgba(0,0,0,0.8)",
                    }}
                  >
                    {tableCode}
                  </span>
                  {/* Line 2: Secondary Compact Status Pill / Text */}
                  <span
                    className="px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-white shadow-md leading-none"
                    style={{
                      background: isInvalidDrag ? "#EF4444" : pillStyle.gradient,
                      color: "#FFFFFF",
                      textShadow: "0 1px 2px rgba(0,0,0,0.6)",
                      boxShadow: "0 2px 6px rgba(0,0,0,0.4)",
                      border: "1px solid rgba(255,255,255,0.4)",
                    }}
                  >
                    {statusText}
                  </span>
                </button>

                {/* Compact Live Bill Tag Beneath Occupied/Unpaid Tables (Non-Obstructive) */}
                {!isEditMode &&
                  (table.status === "occupied" || table.status === "unpaid") &&
                  (table.orderTotalMinor ?? 0) > 0 && (
                    <div
                      dir="ltr"
                      className="pointer-events-none absolute left-1/2 -translate-x-1/2 -bottom-2 px-1.5 py-0.5 rounded-md text-[9px] sm:text-[10px] font-black text-white bg-slate-950/88 backdrop-blur-md border border-white/25 shadow-md whitespace-nowrap tabular-nums z-25"
                    >
                      {formatMoney(table.orderTotalMinor ?? 0)}
                    </div>
                  )}

                {/* FLOATING CONTEXTUAL CONTROL PANEL DIRECTLY ABOVE SELECTED TABLE (Only in Edit Mode) */}
                {isEditMode && isSelected && !isDragging && (
                  <CafeTableContextPopover
                    table={table}
                    lang={lang}
                    canEditLayout={canEditLayout}
                    isEditMode={isEditMode}
                    layoutLocked={layoutLocked}
                    formatMoney={formatMoney}
                    placeBelow={table.yPercent < 41}
                    isDuplicateLabel={isDuplicateLabel}
                    onRotate={handleRotateTable}
                    onChangeSeats={handleChangeSeats}
                    onToggleAvailability={handleToggleAvailability}
                    onToggleReserve={onToggleReserve}
                    onRenameAndConfig={handleRenameAndConfig}
                    onDelete={handleConfirmDeleteTable}
                    onOpenInvoiceDrawer={(t) => {
                      setDrawerTableId(t.id);
                      onSelectTable?.(t);
                    }}
                    onClose={() => setSelectedFloorId(null)}
                  />
                )}

                {/* Subtle Hover Tooltip for Unselected Tables */}
                {isHovered && !isSelected && !isDragging && drawerTableId !== table.id && (
                  <div
                    className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-[calc(100%+20px)] z-50 min-w-[144px] px-2.5 py-2 rounded-xl bg-slate-950/92 text-white backdrop-blur-xl border border-white/15 shadow-2xl text-[11px] leading-snug"
                    dir={dir}
                  >
                    <div className="flex items-center justify-between gap-2 font-extrabold">
                      <span>{tableCode}</span>
                      <span
                        className="inline-flex items-center gap-1 text-[10px] font-bold"
                        style={{ color: pillStyle.dot }}
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: pillStyle.dot }}
                        />
                        {statusText}
                      </span>
                    </div>
                    <div className="mt-1 text-[10px] text-slate-300 flex items-center justify-between gap-2 tabular-nums">
                      <span>
                        {table.seats} {isAr ? "كراسي" : "seats"}
                      </span>
                      {elapsed && <span className="text-amber-300 font-bold">{elapsed}</span>}
                    </div>
                    {(table.orderTotalMinor ?? 0) > 0 && (
                      <div className="mt-1 pt-1 border-t border-white/10 flex items-center justify-between font-black text-cyan-300 tabular-nums">
                        <span>{isAr ? "الفاتورة:" : "Bill:"}</span>
                        <span dir="ltr">{formatMoney(table.orderTotalMinor ?? 0)}</span>
                      </div>
                    )}
                    {table.status === "reserved" && table.reservation?.guestName && (
                      <div className="mt-1 pt-1 border-t border-white/10 text-[10px] text-orange-300 truncate">
                        {table.reservation.guestName}
                        {table.reservation.time ? ` · ${table.reservation.time}` : ""}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Rich Table Information Panel Drawer (Opens from Popover Receipt Button or Double-Click) */}
        {!isEditMode && drawerTable && (
          <CafeTableInfoDrawer
            table={drawerTable}
            allTables={mergedTables}
            lang={lang}
            canManageTables={canEditLayout}
            formatMoney={formatMoney}
            onClose={() => setDrawerTableId(null)}
            onChangeStatus={handleChangeStatusBridge}
            onAddItemForTable={onAddItemForTable}
            onPrintTableOrder={onPrintTableOrder}
            onSettleTableOrder={onSettleTableOrder}
            onTransferOrder={onTransferOrder}
            onMergeTables={onMergeTables}
            onSplitOrder={onSplitOrder}
            onReopenOrder={onReopenOrder}
            onLoadTableHistory={onLoadTableHistory}
          />
        )}
      </div>
    </div>
  );
};

export default Cafe3DFloorPlan;
