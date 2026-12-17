import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Armchair,
  Box,
  Check,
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
  RotateCw,
  Save,
  Scan,
  Search,
  Settings2,
  Trash2,
  Undo2,
  Unlock,
  Utensils,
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
import CafeTableInfoDrawer from "./CafeTableInfoDrawer.js";

export {
  DEFAULT_3D_TABLE_SLOTS,
  DEFAULT_FLOOR_IMAGE_SRC,
  FALLBACK_FLOOR_IMAGES,
  INITIAL_3D_TABLES,
  cleanTableLabel,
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
  onSaveLayout?: () => void;
  onResetLayout?: () => void;
  onOpenTableManager?: () => void;
  fmt?: (minor: number) => string;
  currency?: string;
}

const STORAGE_KEY = "playpause.cafe3d.layout.v3";

const STATUS_META: Record<
  TableStatus,
  {
    ar: string;
    en: string;
    fill: string;
    ring: string;
    glow: string;
    dot: string;
  }
> = {
  available: {
    ar: "متاح",
    en: "Available",
    fill: "#10B981",
    ring: "rgba(16,185,129,0.55)",
    glow: "0 0 0 3px rgba(16,185,129,0.34), 0 3px 10px rgba(15,23,42,0.38)",
    dot: "#10B981",
  },
  occupied: {
    ar: "مشغول",
    en: "Occupied",
    fill: "#DC2626",
    ring: "rgba(220,38,38,0.62)",
    glow: "0 0 0 3px rgba(239,68,68,0.42), 0 3px 12px rgba(185,28,28,0.45)",
    dot: "#EF4444",
  },
  unpaid: {
    ar: "غير مدفوع",
    en: "Unpaid",
    fill: "#EA580C",
    ring: "rgba(249,115,22,0.65)",
    glow: "0 0 0 3px rgba(249,115,22,0.48), 0 3px 14px rgba(234,88,12,0.5)",
    dot: "#F97316",
  },
  reserved: {
    ar: "محجوز",
    en: "Reserved",
    fill: "#2563EB",
    ring: "rgba(37,99,235,0.58)",
    glow: "0 0 0 3px rgba(37,99,235,0.4), 0 3px 10px rgba(30,64,175,0.42)",
    dot: "#2563EB",
  },
  cleaning: {
    ar: "تنظيف",
    en: "Cleaning",
    fill: "#64748B",
    ring: "rgba(100,116,139,0.55)",
    glow: "0 0 0 3px rgba(100,116,139,0.36), 0 3px 10px rgba(15,23,42,0.35)",
    dot: "#64748B",
  },
  unavailable: {
    ar: "غير متاح",
    en: "Unavailable",
    fill: "#334155",
    ring: "rgba(51,65,85,0.6)",
    glow: "0 0 0 2px rgba(51,65,85,0.45), 0 3px 8px rgba(15,23,42,0.4)",
    dot: "#334155",
  },
  pending: {
    ar: "غير مدفوع",
    en: "Unpaid",
    fill: "#EA580C",
    ring: "rgba(249,115,22,0.65)",
    glow: "0 0 0 3px rgba(249,115,22,0.48), 0 3px 14px rgba(234,88,12,0.5)",
    dot: "#F97316",
  },
  overdue: {
    ar: "مشغول",
    en: "Occupied",
    fill: "#DC2626",
    ring: "rgba(220,38,38,0.65)",
    glow: "0 0 0 3px rgba(239,68,68,0.48), 0 3px 14px rgba(185,28,28,0.5)",
    dot: "#EF4444",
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
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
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

  // Local layout overrides + Undo/Redo stacks
  const [overrides, setOverrides] = useState<Record<string, PersistedTableOverride>>({});
  const [undoStack, setUndoStack] = useState<Record<string, PersistedTableOverride>[]>([]);
  const [redoStack, setRedoStack] = useState<Record<string, PersistedTableOverride>[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setOverrides(readStoredLayout());
    setHydrated(true);
  }, []);

  // Camera & 3D View Controls (Default view matches reference image 100% identically)
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [tilt3D, setTilt3D] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  // Filter, Selection, Hover, Modals
  const [localFilter, setLocalFilter] = useState<"all" | TableStatus>("all");
  const [drawerTableId, setDrawerTableId] = useState<string | null>(null);
  const [editSelectedId, setEditSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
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

  // Edit Selected Table Draft
  const [editLabelDraft, setEditLabelDraft] = useState("");
  const [editError, setEditError] = useState("");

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

  // Multi-tier resilient image fallback list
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

  // Merge backend tables with local draft overrides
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
        rotation === 0;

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
      else if (t.status === "occupied" || t.status === "overdue") out.occupied++;
      else if (t.status === "unpaid" || t.status === "pending") out.unpaid++;
      else if (t.status === "reserved") out.reserved++;
      else if (t.status === "cleaning") out.cleaning++;
      else if (t.status === "unavailable") out.unavailable++;
    }
    return out;
  }, [mergedTables]);

  const activeSelectedStr =
    externalSelectedId !== null && externalSelectedId !== undefined
      ? String(externalSelectedId)
      : null;

  const drawerTable = useMemo(
    () => mergedTables.find((t) => t.id === drawerTableId) || null,
    [mergedTables, drawerTableId],
  );
  const editSelectedTable = useMemo(
    () => mergedTables.find((t) => t.id === editSelectedId) || null,
    [mergedTables, editSelectedId],
  );

  useEffect(() => {
    if (isEditMode) {
      setDrawerTableId(null);
    } else {
      setEditSelectedId(null);
      setAddPanelOpen(false);
      setClickToPlaceMode(false);
      setConfirmDeleteId(null);
      setConfirmResetOpen(false);
      setCollisionNotice("");
    }
  }, [isEditMode]);

  useEffect(() => {
    if (editSelectedTable) {
      setEditLabelDraft(editSelectedTable.label);
      setEditError("");
      setConfirmDeleteId(null);
    }
  }, [editSelectedTable]);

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
        if (editSelectedId) {
          setEditSelectedId(null);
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
  }, [clickToPlaceMode, drawerTableId, editSelectedId, isFullscreen]);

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
      if (hydrated) writeStoredLayout(nextOverrides);
      notifyParentTables(nextOverrides);
    },
    [overrides, hydrated, notifyParentTables],
  );

  const handleUndo = () => {
    if (!undoStack.length) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s.slice(-24), overrides]);
    setOverrides(prev);
    if (hydrated) writeStoredLayout(prev);
    notifyParentTables(prev);
  };

  const handleRedo = () => {
    if (!redoStack.length) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s.slice(-24), overrides]);
    setOverrides(next);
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
        void rootRef.current.requestFullscreen().catch(() => {
          /* CSS fixed overlay fallback remains active */
        });
      }
    } else {
      setIsFullscreen(false);
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
    }
  };

  // Search Table -> focus, zoom & highlight matching table
  const handleSearchTable = (rawQuery: string) => {
    setSearchQuery(rawQuery);
    const q = rawQuery.trim().toLowerCase();
    if (!q) {
      setHighlightedId(null);
      return;
    }
    const found =
      mergedTables.find((t) => t.label.toLowerCase() === q) ||
      mergedTables.find((t) => t.label.toLowerCase().includes(q));
    if (found) {
      setHighlightedId(found.id);
      const targetZoom = Math.max(zoom, 1.55);
      setZoom(targetZoom);
      setPan(clampPan(50 - found.xPercent, 50 - found.yPercent, targetZoom));
    } else {
      setHighlightedId(null);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim().toLowerCase();
    if (!q) return;
    const found =
      mergedTables.find((t) => t.label.toLowerCase() === q) ||
      mergedTables.find((t) => t.label.toLowerCase().includes(q));
    if (found) {
      setHighlightedId(found.id);
      if (!isEditMode) {
        setDrawerTableId(found.id);
        onSelectTable?.(found);
      } else {
        setEditSelectedId(found.id);
      }
    }
  };

  // Add / Edit / Delete Table helpers
  const suggestNextLabel = useCallback(() => {
    const nums = mergedTables
      .map((t) => Number(t.label))
      .filter((n) => Number.isFinite(n) && n > 0);
    return String((nums.length ? Math.max(...nums) : mergedTables.length) + 1);
  }, [mergedTables]);

  const isDuplicateLabel = useCallback(
    (candidate: string, excludeId?: string) => {
      const normalized = candidate.trim().toLowerCase();
      if (!normalized) return false;
      return mergedTables.some(
        (t) => t.id !== excludeId && t.label.trim().toLowerCase() === normalized,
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
      const label = (newLabel.trim() || suggestNextLabel()).slice(0, 16);
      if (isDuplicateLabel(label)) {
        setFormError(
          isAr
            ? `الرقم أو الاسم "${label}" مستخدم بالفعل لطاولة أخرى.`
            : `Table "${label}" already exists.`,
        );
        return;
      }
      const placement = findNearestValidPosition(rawX, rawY, mergedTables);
      setFormError("");
      setCollisionNotice("");
      const id = `custom-${Date.now()}`;
      const next: Record<string, PersistedTableOverride> = {
        ...overrides,
        [id]: {
          id,
          label,
          seats: Math.max(1, Math.min(20, newSeats)),
          type: newType,
          xPercent: placement.xPercent,
          yPercent: placement.yPercent,
          rotation: newRotation,
          locked: false,
          custom: true,
        },
      };
      commitOverrides(next);
      onAddTable?.({
        label,
        seats: Math.max(1, Math.min(20, newSeats)),
        type: newType,
        xPercent: placement.xPercent,
        yPercent: placement.yPercent,
        rotation: newRotation,
      });
      setNewLabel("");
      setNewRotation(0);
      setClickToPlaceMode(false);
      setAddPanelOpen(false);
      setEditSelectedId(id);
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

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isEditMode) {
      if (drawerTableId) setDrawerTableId(null);
      return;
    }
    if (!clickToPlaceMode || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const xPct = ((e.clientX - rect.left) / rect.width) * 100;
    const yPct = ((e.clientY - rect.top) / rect.height) * 100;
    const check = validateTablePlacement(xPct, yPct, mergedTables);
    if (!check.valid) {
      setCollisionNotice(
        check.reason === "table_overlap"
          ? isAr
            ? `لا يمكن وضع الطاولة فوق طاولة ${check.collidingTableLabel} — تم اختيار أقرب مساحة متاحة.`
            : `Cannot overlap Table ${check.collidingTableLabel} — snapped to nearest open spot.`
          : isAr
            ? "لا يمكن وضع الطاولة فوق الجدران أو الكاونتر — تم اختيار أقرب مساحة متاحة."
            : "Cannot place over walls or counter — snapped to nearest open spot.",
      );
    }
    handleCreateTableAt(xPct, yPct);
  };

  // Dragging tables in Edit Mode with real-time collision prevention
  const handlePinPointerDown = (e: React.PointerEvent<HTMLButtonElement>, table: CafeTable) => {
    if (!isEditMode || clickToPlaceMode) return;
    e.stopPropagation();
    if (layoutLocked || table.locked) {
      setEditSelectedId(table.id);
      setCollisionNotice(
        layoutLocked
          ? isAr
            ? "المخطط مقفل حالياً — قم بفك قفل المخطط لتحريك الطاولات."
            : "Layout is locked — unlock layout to move tables."
          : isAr
            ? `الطاولة ${table.label} مقفلة — قم بفك قفلها أولاً.`
            : `Table ${table.label} is locked — unlock it first.`,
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

  const handlePinPointerMove = (e: React.PointerEvent<HTMLButtonElement>, table: CafeTable) => {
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
            ? `تداخل مع طاولة ${check.collidingTableLabel} — غير مسموح بالتداخل.`
            : `Overlaps Table ${check.collidingTableLabel} — overlap blocked.`
          : isAr
            ? "حدود المقهى أو الكاونتر — غير مسموح بوضع الطاولة هنا."
            : "Wall or fixed counter boundary — placement blocked.",
      );
      setDragCoords({ x: clamped.xPercent, y: clamped.yPercent, invalid: true });
    }
  };

  const handlePinPointerUp = (e: React.PointerEvent<HTMLButtonElement>, table: CafeTable) => {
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
    } else {
      setEditSelectedId(table.id);
      setAddPanelOpen(false);
    }
  };

  const handlePinClick = (e: React.MouseEvent<HTMLButtonElement>, table: CafeTable) => {
    e.stopPropagation();
    if (isEditMode) {
      if (!clickToPlaceMode) {
        setEditSelectedId(table.id);
        setAddPanelOpen(false);
      }
      return;
    }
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

  // Edit inspector mutations
  const updateSelectedOverride = (patch: Partial<PersistedTableOverride>) => {
    if (!editSelectedTable) return;
    const existing = overrides[editSelectedTable.id];
    commitOverrides({
      ...overrides,
      [editSelectedTable.id]: {
        id: editSelectedTable.id,
        label: existing?.label || editSelectedTable.label,
        seats: existing?.seats ?? editSelectedTable.seats,
        type: existing?.type ?? editSelectedTable.type,
        xPercent: existing?.xPercent ?? editSelectedTable.xPercent,
        yPercent: existing?.yPercent ?? editSelectedTable.yPercent,
        rotation: existing?.rotation ?? editSelectedTable.rotation ?? 0,
        locked: existing?.locked ?? editSelectedTable.locked ?? false,
        custom: existing?.custom,
        ...patch,
      },
    });
  };

  const handleSaveTableRename = () => {
    if (!editSelectedTable) return;
    const nextLabel = editLabelDraft.trim();
    if (!nextLabel) {
      setEditError(isAr ? "أدخل رقم أو اسم الطاولة." : "Enter a table label.");
      return;
    }
    if (isDuplicateLabel(nextLabel, editSelectedTable.id)) {
      setEditError(
        isAr
          ? `الرقم أو الاسم "${nextLabel}" مستخدم بالفعل.`
          : `Label "${nextLabel}" is already taken.`,
      );
      return;
    }
    setEditError("");
    updateSelectedOverride({ label: nextLabel });
    onRenameTable?.(editSelectedTable, nextLabel, editSelectedTable.seats, {
      type: editSelectedTable.type,
      rotation: editSelectedTable.rotation,
      locked: editSelectedTable.locked,
    });
  };

  const handleRotateSelected = (deltaDeg: number) => {
    if (!editSelectedTable) return;
    const nextRot = ((((editSelectedTable.rotation ?? 0) + deltaDeg) % 360) + 360) % 360;
    updateSelectedOverride({ rotation: nextRot });
  };

  const handleToggleSelectedLock = () => {
    if (!editSelectedTable) return;
    const nextLocked = !editSelectedTable.locked;
    updateSelectedOverride({ locked: nextLocked });
    onRenameTable?.(editSelectedTable, editSelectedTable.label, editSelectedTable.seats, {
      type: editSelectedTable.type,
      rotation: editSelectedTable.rotation,
      locked: nextLocked,
    });
  };

  const handleConfirmDeleteTable = (table: CafeTable) => {
    if (table.orderId || table.status === "occupied" || table.status === "unpaid") {
      setEditError(
        isAr
          ? "لا يمكن حذف طاولة عليها طلب نشط أو فاتورة غير مدفوعة."
          : "Cannot delete a table with an active or unpaid order.",
      );
      setConfirmDeleteId(null);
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
    setConfirmDeleteId(null);
    setEditSelectedId(null);
  };

  const handleResetToDefault16 = () => {
    setUndoStack((prev) => [...prev.slice(-24), overrides]);
    setRedoStack([]);
    setOverrides({});
    writeStoredLayout({});
    setConfirmResetOpen(false);
    setEditSelectedId(null);
    setAddPanelOpen(false);
    setClickToPlaceMode(false);
    setCollisionNotice("");
    onResetLayout?.();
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
      aria-label={isAr ? "مخطط المقهى ثلاثي الأبعاد الواقعي" : "Realistic 3D Café Floor Plan"}
    >
      {/* Compact Command Toolbar: 6-State Legend/Filters + Search + Camera Controls + Edit Mode */}
      <div className="flex flex-col gap-2 px-3 py-2.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/88 dark:bg-slate-900/80 backdrop-blur-xl shadow-sm">
        {/* Row 1: 6-State Status Legend & Filter */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label={isAr ? "تصفية حالة الطاولات" : "Table status filter"}
          >
            {(
              [
                {
                  key: "all" as const,
                  label: isAr ? "الكل" : "All",
                  count: counts.total,
                  dot: "#1E293B",
                },
                {
                  key: "available" as const,
                  label: isAr ? "متاح" : "Available",
                  count: counts.available,
                  dot: "#10B981",
                },
                {
                  key: "occupied" as const,
                  label: isAr ? "مشغول" : "Occupied",
                  count: counts.occupied,
                  dot: "#EF4444",
                },
                {
                  key: "unpaid" as const,
                  label: isAr ? "غير مدفوع" : "Unpaid",
                  count: counts.unpaid,
                  dot: "#F97316",
                },
                {
                  key: "reserved" as const,
                  label: isAr ? "محجوز" : "Reserved",
                  count: counts.reserved,
                  dot: "#2563EB",
                },
                {
                  key: "cleaning" as const,
                  label: isAr ? "تنظيف" : "Cleaning",
                  count: counts.cleaning,
                  dot: "#64748B",
                },
                {
                  key: "unavailable" as const,
                  label: isAr ? "غير متاح" : "Unavailable",
                  count: counts.unavailable,
                  dot: "#334155",
                },
              ] as const
            ).map((f) => {
              const active = effectiveFilter === f.key;
              return (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setLocalFilter(f.key)}
                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-extrabold whitespace-nowrap shrink-0 transition-all cursor-pointer border ${
                    active
                      ? "bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white shadow-sm"
                      : "bg-slate-100/80 text-slate-700 border-slate-200/70 hover:bg-slate-200/70 dark:bg-white/5 dark:text-slate-200 dark:border-white/10 dark:hover:bg-white/10"
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: f.dot }}
                    aria-hidden="true"
                  />
                  <span>{f.label}</span>
                  <span className="tabular-nums opacity-75">({f.count})</span>
                </button>
              );
            })}
          </div>

          {/* Search Table + Camera Controls */}
          <div className="flex flex-wrap items-center gap-1.5">
            <form onSubmit={handleSearchSubmit} className="relative flex items-center">
              <Search size={13} className="absolute start-2.5 text-slate-400 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => handleSearchTable(e.target.value)}
                placeholder={isAr ? "بحث برقم الطاولة..." : "Search table #..."}
                className="h-8 w-36 sm:w-40 ps-7 pe-6 rounded-lg border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-slate-950 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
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

            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-slate-950 p-0.5">
              <button
                type="button"
                title={isAr ? "تكبير" : "Zoom In"}
                onClick={() => handleZoomStep(0.25)}
                className="w-7 h-7 rounded-md flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-white/10 cursor-pointer"
              >
                <ZoomIn size={14} />
              </button>
              <span className="px-1.5 text-[10px] font-black text-slate-600 dark:text-slate-300 tabular-nums">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                title={isAr ? "تصغير" : "Zoom Out"}
                onClick={() => handleZoomStep(-0.25)}
                className="w-7 h-7 rounded-md flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-white/10 cursor-pointer"
              >
                <ZoomOut size={14} />
              </button>
              <button
                type="button"
                title={isAr ? "ملاءمة وإعادة ضبط العرض" : "Fit / Reset View"}
                onClick={handleResetView}
                className="w-7 h-7 rounded-md flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-white/10 cursor-pointer"
              >
                <Scan size={13} />
              </button>
              <button
                type="button"
                title={isAr ? "منظور ثلاثي الأبعاد خفيف" : "Subtle 3D Tilt"}
                onClick={() => setTilt3D((v) => !v)}
                className={`w-7 h-7 rounded-md flex items-center justify-center cursor-pointer transition-colors ${
                  tilt3D
                    ? "bg-blue-600 text-white"
                    : "text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-white/10"
                }`}
              >
                <Box size={13} />
              </button>
              <button
                type="button"
                title={isAr ? "ملء الشاشة" : "Full Screen"}
                onClick={handleToggleFullscreen}
                className="w-7 h-7 rounded-md flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-white/10 cursor-pointer"
              >
                {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              </button>
            </div>
          </div>
        </div>

        {/* Row 2: POS Live Mode vs Edit Layout Mode + Management Layout Tools */}
        {canEditLayout && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200/60 dark:border-white/10">
            <div className="inline-flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-white/10">
              <button
                type="button"
                onClick={() => setEditMode(false)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-extrabold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  !isEditMode
                    ? "bg-blue-600 text-white shadow-sm"
                    : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                <Utensils size={12} />
                <span>{isAr ? "وضع التشغيل والمبيعات" : "POS Live Mode"}</span>
              </button>
              <button
                type="button"
                onClick={() => setEditMode(true)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-extrabold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  isEditMode
                    ? "bg-amber-500 text-slate-950 shadow-sm"
                    : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                <LayoutGrid size={12} />
                <span>{isAr ? "تعديل المخطط" : "Edit Layout"}</span>
              </button>
            </div>

            {isEditMode && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={layoutLocked}
                  onClick={() => {
                    setAddPanelOpen((v) => !v);
                    setEditSelectedId(null);
                    setClickToPlaceMode(false);
                    setFormError("");
                    if (!newLabel) setNewLabel(suggestNextLabel());
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:opacity-45 whitespace-nowrap"
                >
                  <Plus size={13} />
                  <span>{isAr ? "إضافة طاولة" : "Add Table"}</span>
                </button>

                <button
                  type="button"
                  disabled={undoStack.length === 0}
                  onClick={handleUndo}
                  title={isAr ? "تراجع" : "Undo"}
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-40"
                >
                  <Undo2 size={13} />
                  <span className="hidden sm:inline">{isAr ? "تراجع" : "Undo"}</span>
                </button>

                <button
                  type="button"
                  disabled={redoStack.length === 0}
                  onClick={handleRedo}
                  title={isAr ? "إعادة" : "Redo"}
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-40"
                >
                  <Redo2 size={13} />
                  <span className="hidden sm:inline">{isAr ? "إعادة" : "Redo"}</span>
                </button>

                {onToggleLayoutLock && (
                  <button
                    type="button"
                    onClick={() => onToggleLayoutLock(!layoutLocked)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-extrabold border cursor-pointer whitespace-nowrap ${
                      layoutLocked
                        ? "bg-amber-100 border-amber-400 text-amber-900 dark:bg-amber-950/60 dark:border-amber-500/40 dark:text-amber-200"
                        : "bg-white dark:bg-slate-800 border-slate-300 dark:border-white/15 text-slate-700 dark:text-slate-200"
                    }`}
                  >
                    {layoutLocked ? <Lock size={13} /> : <Unlock size={13} />}
                    <span>
                      {layoutLocked
                        ? isAr
                          ? "المخطط مقفل"
                          : "Locked"
                        : isAr
                          ? "قفل المخطط"
                          : "Lock Layout"}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={layoutBusy || layoutLocked}
                  onClick={() => {
                    onSaveLayout?.();
                    setEditMode(false);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-extrabold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Save size={13} />
                  <span>{isAr ? "حفظ المخطط" : "Save Layout"}</span>
                </button>

                {!confirmResetOpen ? (
                  <button
                    type="button"
                    onClick={() => setConfirmResetOpen(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw size={12} />
                    <span>{isAr ? "استعادة 16" : "Reset 16"}</span>
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-500/40 text-xs">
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
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    <Settings2 size={13} />
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Edit Mode Helper Bar / Add Table Form / Selected Table Inspector */}
      {isEditMode && (
        <div className="flex flex-col gap-2 px-3.5 py-2.5 rounded-2xl border border-amber-300/70 dark:border-amber-500/35 bg-amber-50/90 dark:bg-amber-950/35 backdrop-blur-md text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 font-bold text-amber-900 dark:text-amber-200">
              {clickToPlaceMode ? (
                <>
                  <Crosshair size={14} className="text-emerald-600 animate-pulse" />
                  <span>
                    {isAr
                      ? "اضغط في أي مساحة خالية داخل أرضية المقهى لوضع الطاولة الجديدة."
                      : "Click any open floor spot to place the new table."}
                  </span>
                </>
              ) : (
                <>
                  <Move size={14} />
                  <span>
                    {isAr
                      ? "اسحب أي طاولة لتحريكها (مع منع التداخل)، أو اضغط عليها لتعديل الرقم، الدوران، النوع، القفل، أو الحذف."
                      : "Drag any table to move (overlap protected), or tap to edit label, rotation, type, lock, or delete."}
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

          {collisionNotice && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-100 dark:bg-rose-950/70 border border-rose-300 dark:border-rose-500/40 text-rose-800 dark:text-rose-200 font-bold">
              <AlertTriangle size={13} />
              <span>{collisionNotice}</span>
            </div>
          )}

          {/* Add New Table Panel */}
          {addPanelOpen && (
            <div className="p-3 rounded-xl bg-white/95 dark:bg-slate-900/90 border border-slate-200 dark:border-white/10 flex flex-wrap items-end gap-2.5">
              <label className="flex flex-col gap-1 min-w-[115px]">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  {isAr ? "رقم / اسم الطاولة" : "Table # / Name"}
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

              <label className="flex flex-col gap-1 min-w-[130px]">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  {isAr ? "نوع الطاولة" : "Table Type"}
                </span>
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as TableSeatingType)}
                  className="h-9 px-2.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-bold text-xs"
                >
                  <option value="round">{isAr ? "دائرية" : "Round"}</option>
                  <option value="rectangular">{isAr ? "مستطيلة" : "Rectangular"}</option>
                  <option value="booth">{isAr ? "كابينة (كنبة)" : "Sofa Booth"}</option>
                </select>
              </label>

              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  {isAr ? "المقاعد" : "Seats"}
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
                    onClick={() => setNewSeats((s) => Math.min(20, s + 1))}
                    className="w-6 h-6 rounded flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Plus size={12} />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleCreateTableAt(45, 52)}
                  className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold cursor-pointer inline-flex items-center gap-1"
                >
                  <Check size={14} />
                  <span>{isAr ? "إضافة تلقائية" : "Auto Place"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const candidate = (newLabel.trim() || suggestNextLabel()).slice(0, 16);
                    if (isDuplicateLabel(candidate)) {
                      setFormError(
                        isAr
                          ? `الطاولة "${candidate}" موجودة بالفعل.`
                          : `Table "${candidate}" already exists.`,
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
              </div>

              {formError && (
                <div className="w-full text-rose-600 dark:text-rose-400 font-bold flex items-center gap-1">
                  <AlertTriangle size={13} />
                  <span>{formError}</span>
                </div>
              )}
            </div>
          )}

          {/* Selected Table Editor Bar */}
          {editSelectedTable && !addPanelOpen && (
            <div className="p-3 rounded-xl bg-white/95 dark:bg-slate-900/90 border border-slate-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-500/15 text-blue-700 dark:text-blue-300 font-extrabold">
                  <Pencil size={12} />
                  <span>
                    {isAr ? `طاولة ${editSelectedTable.label}` : `Table ${editSelectedTable.label}`}
                  </span>
                </span>

                <div className="inline-flex items-center gap-1">
                  <input
                    type="text"
                    value={editLabelDraft}
                    onChange={(e) => {
                      setEditLabelDraft(e.target.value);
                      setEditError("");
                    }}
                    className="h-8 w-24 px-2 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-950 font-bold text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleSaveTableRename}
                    className="h-8 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-extrabold cursor-pointer"
                  >
                    {isAr ? "حفظ" : "Apply"}
                  </button>
                </div>

                <select
                  value={editSelectedTable.type}
                  onChange={(e) => {
                    const nextType = e.target.value as TableSeatingType;
                    updateSelectedOverride({ type: nextType });
                    onRenameTable?.(
                      editSelectedTable,
                      editSelectedTable.label,
                      editSelectedTable.seats,
                      {
                        type: nextType,
                        rotation: editSelectedTable.rotation,
                        locked: editSelectedTable.locked,
                      },
                    );
                  }}
                  className="h-8 px-2 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-950 font-bold text-xs"
                >
                  <option value="round">{isAr ? "دائرية" : "Round"}</option>
                  <option value="rectangular">{isAr ? "مستطيلة" : "Rectangular"}</option>
                  <option value="booth">{isAr ? "كابينة" : "Booth"}</option>
                </select>

                {/* Seats */}
                <div className="inline-flex items-center gap-1 h-8 px-1.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-950">
                  <Armchair size={12} className="text-slate-500" />
                  <button
                    type="button"
                    onClick={() => {
                      const nextSeats = Math.max(1, editSelectedTable.seats - 1);
                      updateSelectedOverride({ seats: nextSeats });
                      onUpdateSeats?.(editSelectedTable, nextSeats);
                    }}
                    className="w-5 h-5 rounded flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Minus size={11} />
                  </button>
                  <span className="w-5 text-center font-extrabold tabular-nums">
                    {editSelectedTable.seats}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const nextSeats = Math.min(20, editSelectedTable.seats + 1);
                      updateSelectedOverride({ seats: nextSeats });
                      onUpdateSeats?.(editSelectedTable, nextSeats);
                    }}
                    className="w-5 h-5 rounded flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Plus size={11} />
                  </button>
                </div>

                {/* Rotation */}
                <div className="inline-flex items-center gap-1 h-8 px-1.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-950">
                  <button
                    type="button"
                    title={isAr ? "تدوير -15°" : "Rotate -15°"}
                    onClick={() => handleRotateSelected(-15)}
                    className="w-6 h-6 rounded flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <RotateCcw size={12} />
                  </button>
                  <span className="text-[11px] font-extrabold tabular-nums min-w-[30px] text-center">
                    {Math.round(editSelectedTable.rotation ?? 0)}°
                  </span>
                  <button
                    type="button"
                    title={isAr ? "تدوير +15°" : "Rotate +15°"}
                    onClick={() => handleRotateSelected(15)}
                    className="w-6 h-6 rounded flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <RotateCw size={12} />
                  </button>
                </div>

                {/* Lock individual table */}
                <button
                  type="button"
                  onClick={handleToggleSelectedLock}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer ${
                    editSelectedTable.locked
                      ? "bg-amber-100 border-amber-400 text-amber-900 dark:bg-amber-950/60 dark:border-amber-500/40 dark:text-amber-200"
                      : "bg-white dark:bg-slate-950 border-slate-300 dark:border-white/15 text-slate-700 dark:text-slate-200"
                  }`}
                >
                  {editSelectedTable.locked ? <Lock size={12} /> : <Unlock size={12} />}
                  <span>
                    {editSelectedTable.locked ? (isAr ? "مقفلة" : "Locked") : isAr ? "قفل" : "Lock"}
                  </span>
                </button>
              </div>

              {/* Delete Table (blocks active/unpaid order) */}
              <div className="flex items-center gap-1.5">
                {confirmDeleteId === editSelectedTable.id ? (
                  <div className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-500/40">
                    <span className="font-bold text-rose-700 dark:text-rose-200">
                      {isAr ? "تأكيد الحذف؟" : "Confirm?"}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleConfirmDeleteTable(editSelectedTable)}
                      className="px-2 py-0.5 rounded bg-rose-600 text-white font-extrabold cursor-pointer"
                    >
                      {isAr ? "حذف" : "Delete"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 font-bold cursor-pointer"
                    >
                      {isAr ? "إلغاء" : "Cancel"}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={Boolean(editSelectedTable.orderId)}
                    title={
                      editSelectedTable.orderId
                        ? isAr
                          ? "لا يمكن حذف طاولة عليها طلب نشط"
                          : "Cannot delete table with active order"
                        : isAr
                          ? "حذف الطاولة"
                          : "Delete table"
                    }
                    onClick={() => setConfirmDeleteId(editSelectedTable.id)}
                    className="h-8 px-2.5 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30 font-extrabold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                  >
                    <Trash2 size={13} />
                    <span>{isAr ? "حذف" : "Delete"}</span>
                  </button>
                )}
              </div>

              {editError && (
                <div className="w-full text-rose-600 dark:text-rose-400 font-bold flex items-center gap-1">
                  <AlertTriangle size={13} />
                  <span>{editError}</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Main Responsive Aspect-Ratio-Locked 3:2 Interactive 3D Floor Plan Frame */}
      <div
        className="relative w-full rounded-2xl overflow-hidden border border-slate-300/75 dark:border-white/15 shadow-xl"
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
        {/* Exact 3:2 Stage (matches 4800x3200 IMG_0176_8527c519.png with ZERO crop or distortion) */}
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
          {/* Master Reference Floor Plan Image (IMG_0176_8527c519.png -> 2400x1600 HD WebP) */}
          {!allImagesFailed ? (
            <img
              key={currentImageSrc}
              src={currentImageSrc}
              alt={isAr ? "مخطط مقهى PLAYPAUSE ثلاثي الأبعاد" : "PLAYPAUSE 3D Café Floor Plan"}
              draggable={false}
              loading="eager"
              decoding="async"
              fetchPriority="high"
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

          {/* Subtle Architectural Boundary Guide in Edit Mode */}
          {isEditMode && (
            <div
              className="absolute pointer-events-none rounded-xl border-2 border-dashed border-amber-400/75"
              style={{
                left: "10.2%",
                top: "37.2%",
                width: "80.0%",
                height: "44.3%",
              }}
              aria-hidden="true"
            />
          )}

          {/* Interactive Table Objects (Exact Coordinate Lock, Covers Printed 17->6 and Lower 16->11 Cleanly) */}
          {mergedTables.map((table) => {
            const meta = STATUS_META[table.status] || STATUS_META.available;
            const isSelected =
              (!isEditMode && (activeSelectedStr === table.id || drawerTableId === table.id)) ||
              (isEditMode && editSelectedId === table.id);
            const isHovered = hoveredId === table.id;
            const isDragging = draggingId === table.id;
            const isInvalidDrag = isDragging && Boolean(dragCoords?.invalid);
            const isSearchHit = highlightedId === table.id;
            const isDimmed =
              effectiveFilter !== "all" &&
              !(
                (effectiveFilter === "occupied" &&
                  (table.status === "occupied" || table.status === "overdue")) ||
                (effectiveFilter === "unpaid" &&
                  (table.status === "unpaid" || table.status === "pending")) ||
                table.status === effectiveFilter
              );
            const isCustomPlaced = !table.isDefaultSlot;
            const isRect = table.type === "rectangular" || table.type === "booth";
            const elapsed = formatElapsedShort(table.orderCreatedAt, lang);

            return (
              <div
                key={table.id}
                style={{
                  position: "absolute",
                  left: `${table.xPercent}%`,
                  top: `${table.yPercent}%`,
                  transform: "translate(-50%, -50%)",
                  zIndex: isDragging ? 45 : isHovered || isSelected || isSearchHit ? 35 : 20,
                  opacity: isDimmed ? 0.35 : 1,
                }}
                className="transition-opacity duration-150"
              >
                {/* Custom / Added / Moved Table Realistic Miniature Wood Surface */}
                {isCustomPlaced && (
                  <div
                    aria-hidden="true"
                    style={{
                      transform: `translate(-50%, -50%) rotate(${table.rotation ?? 0}deg)`,
                      width: isRect ? "clamp(46px, 5.4vw, 68px)" : "clamp(44px, 5.0vw, 64px)",
                      height: isRect ? "clamp(64px, 7.6vw, 96px)" : "clamp(44px, 5.0vw, 64px)",
                      background:
                        "radial-gradient(circle at 32% 30%, #e7c79d 0%, #c89861 68%, #9e6f3d 100%)",
                      boxShadow:
                        "0 6px 14px rgba(24,18,12,0.42), inset 0 1px 2px rgba(255,248,236,0.55)",
                      border: "1.5px solid rgba(110,72,34,0.65)",
                    }}
                    className={`pointer-events-none absolute left-1/2 top-1/2 ${
                      isRect ? "rounded-md" : "rounded-full"
                    }`}
                  />
                )}

                {/* Subtle Selection / Search Pulse Ring */}
                {(isSelected || isSearchHit || table.status === "unpaid") && (
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ${
                      isSearchHit ? "animate-ping" : ""
                    }`}
                    style={{
                      width: "clamp(38px, 4.4vw, 54px)",
                      height: "clamp(38px, 4.4vw, 54px)",
                      border: `2px solid ${isSearchHit ? "#FACC15" : meta.fill}`,
                      boxShadow: `0 0 16px ${meta.ring}`,
                    }}
                  />
                )}

                {/* Interactive Tabletop Disc (Exact ~3.55% width covers printed 17->6 & 16->11 cleanly) */}
                <button
                  type="button"
                  onClick={(e) => handlePinClick(e, table)}
                  onPointerDown={(e) => handlePinPointerDown(e, table)}
                  onPointerMove={(e) => handlePinPointerMove(e, table)}
                  onPointerUp={(e) => handlePinPointerUp(e, table)}
                  onMouseEnter={() => setHoveredId(table.id)}
                  onMouseLeave={() => setHoveredId((prev) => (prev === table.id ? null : prev))}
                  aria-label={`${isAr ? "طاولة" : "Table"} ${table.label} - ${isAr ? meta.ar : meta.en}`}
                  style={{
                    width: "clamp(26px, 3.35vw, 42px)",
                    height: "clamp(26px, 3.35vw, 42px)",
                    backgroundColor: isInvalidDrag ? "#EF4444" : meta.fill,
                    boxShadow: isInvalidDrag
                      ? "0 0 0 4px rgba(239,68,68,0.65), 0 6px 16px rgba(220,38,38,0.6)"
                      : isSelected
                        ? `0 0 0 3px #ffffff, 0 0 0 5.5px ${meta.fill}, 0 6px 16px rgba(15,23,42,0.45)`
                        : meta.glow,
                    border: "2.2px solid rgba(255,255,255,0.96)",
                    transform: isDragging ? "scale(1.16)" : isHovered ? "scale(1.09)" : "scale(1)",
                    touchAction: isEditMode ? "none" : "manipulation",
                  }}
                  className={`relative rounded-full flex items-center justify-center text-white font-black leading-none tabular-nums transition-transform duration-150 ${
                    isEditMode
                      ? table.locked || layoutLocked
                        ? "cursor-not-allowed"
                        : "cursor-grab active:cursor-grabbing"
                      : "cursor-pointer"
                  }`}
                >
                  <span
                    className="drop-shadow-[0_1px_1.5px_rgba(0,0,0,0.45)]"
                    style={{ fontSize: "clamp(10px, 1.15vw, 15px)" }}
                  >
                    {table.label}
                  </span>

                  {/* Subtle Lock Corner Indicator in Edit Mode */}
                  {isEditMode && table.locked && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-1.5 -end-1.5 w-4 h-4 rounded-full bg-amber-400 text-slate-950 flex items-center justify-center shadow border border-white"
                    >
                      <Lock size={9} />
                    </span>
                  )}
                </button>

                {/* Subtle Live Order Pill beneath Occupied/Unpaid tables (compact, non-obstructive) */}
                {!isEditMode &&
                  (table.status === "occupied" || table.status === "unpaid") &&
                  (table.orderTotalMinor ?? 0) > 0 && (
                    <div
                      dir="ltr"
                      className="pointer-events-none absolute left-1/2 -translate-x-1/2 top-[calc(100%+3px)] px-1.5 py-0.5 rounded-md text-[9px] sm:text-[10px] font-black text-white bg-slate-950/88 backdrop-blur-md border border-white/20 shadow-md whitespace-nowrap tabular-nums"
                    >
                      {formatMoney(table.orderTotalMinor ?? 0)}
                    </div>
                  )}

                {/* Hover Quick Tooltip */}
                {isHovered && !isDragging && drawerTableId !== table.id && (
                  <div
                    className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-[calc(100%+8px)] z-50 min-w-[148px] px-2.5 py-2 rounded-xl bg-slate-950/92 text-white backdrop-blur-xl border border-white/15 shadow-2xl text-[11px] leading-snug"
                    dir={dir}
                  >
                    <div className="flex items-center justify-between gap-2 font-extrabold">
                      <span>{isAr ? `طاولة ${table.label}` : `Table ${table.label}`}</span>
                      <span
                        className="inline-flex items-center gap-1 text-[10px] font-bold"
                        style={{ color: meta.dot }}
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: meta.dot }}
                        />
                        {isAr ? meta.ar : meta.en}
                      </span>
                    </div>
                    <div className="mt-1 text-[10px] text-slate-300 flex items-center justify-between gap-2">
                      <span>
                        {table.seats} {isAr ? "مقاعد" : "seats"}
                      </span>
                      {elapsed && <span className="text-amber-300 font-bold">{elapsed}</span>}
                    </div>
                    {(table.orderTotalMinor ?? 0) > 0 && (
                      <div className="mt-1 pt-1 border-t border-white/10 flex items-center justify-between font-black text-emerald-400 tabular-nums">
                        <span>{isAr ? "الفاتورة:" : "Bill:"}</span>
                        <span>{formatMoney(table.orderTotalMinor ?? 0)}</span>
                      </div>
                    )}
                    {table.status === "reserved" && table.reservation?.guestName && (
                      <div className="mt-1 pt-1 border-t border-white/10 text-[10px] text-blue-300 truncate">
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

        {/* Rich Table Information Panel Drawer (Live POS Mode) */}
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
