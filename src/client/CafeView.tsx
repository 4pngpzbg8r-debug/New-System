import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  AlertTriangle,
  BarChart3,
  Bell,
  CheckCircle2,
  Clock,
  Coffee,
  Grid,
  Home,
  Lock,
  LogOut,
  Minus,
  Moon,
  Move,
  Plus,
  Printer,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Save,
  Scissors,
  Search,
  Settings,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Table2,
  Trash2,
  Unlock,
  User as UserIcon,
  UtensilsCrossed,
  WalletCards,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { api, formatMoney, idempotencyKey, moneyMajorString, moneyMinor } from "./api.js";
import { consumePendingAiActions, type AiClientActionPayload } from "./backendAdapter.js";
import { playOrderSubmitSound, playTableSelectSound } from "./cafeSounds.js";
import {
  brandAssets,
  isPaddedMenuPhoto,
  resolveMenuItemPhoto,
} from "./assets.js";
import {
  mapPosTablesTo3DFloor,
  type CafeTable,
  type TableHistoryData,
  type TableReservation,
  type TableSeatingType,
} from "./components/Cafe3DFloorPlan.js";
import { CafeTableInfoDrawer } from "./components/CafeTableInfoDrawer.js";
import {
  CafePosStage,
  TABLE_VISUAL_STATE_META,
  getCafeSceneSlot,
  resolveVisualTableState,
} from "./components/CafePosStage.js";
import CafeGlassPopup from "./components/CafeGlassPopup.js";
import { CafeThermalReceiptModal } from "./components/CafeThermalReceiptModal.js";
import {
  CafeMenuPopup,
  CafeOrdersPopup,
  CafeReportsPopup,
  CafeSettingsPopup,
  CafeShiftSummaryPopup,
  type CategoryRecord,
  type ChargeConfigState,
  type MenuRecord,
  type OrderRecord,
  type ShiftRecord,
} from "./components/CafePosPopups.js";
import { MessengerWidget } from "./MessengerWidget.js";
import { Alert, Button, Field, Input, Select, Textarea } from "./components.js";
import {
  KeyedMutationQueue,
  buildOptimisticOrderWithLine,
  buildOptimisticOrderWithQty,
  orderTablesRtlRows,
  sortMenuCategories,
  type OptimisticChargeConfig,
} from "./posHelpers.js";
import type { ViewProps } from "./types.js";
import { hasPermission } from "../shared/permissions.js";
import type { CafeStockStatusResponse } from "../shared/recipeStock.js";
import {
  cafeReceiptMarkup,
  openReceiptPrint,
  type ReceiptPaper,
} from "./receiptTemplates.js";

import { enqueueSafeOperation, isOfflineTransportError } from "./offlineQueue.js";

const ACTIVE_STATES = ["open", "sent", "preparing", "ready", "served"];
const PAYMENT_METHODS = ["cash", "instapay", "card", "other"] as const;
const RESERVED_STORAGE_KEY = "PLAYPAUSE_CAFE_RESERVED_TABLES";

type ActivePopup =
  | "none"
  | "menu"
  | "orders"
  | "reports"
  | "settings"
  | "shift"
  | "ai"
  | "customize"
  | "search";

type CafeAiInsightsResult = {
  headline: string;
  shiftSummary: string;
  tableStatusInsight: string;
  stockAndWasteAlert: string;
  recommendations: string[];
  generatedAt: string;
  model?: string;
};

type ServerOrderLine = {
  id: string;
  menuItemId?: string;
  name: string;
  nameAr?: string | null;
  quantity: number;
  unitMinor?: number;
  lineMinor?: number;
  notes?: string | null;
  modifiers?: Array<{ name: string; priceMinor?: number; type?: string }>;
};

type ServerOrder = OrderRecord & {
  items?: ServerOrderLine[];
  shiftId?: string | null;
  receiptSnapshot?: Record<string, unknown> | null;
  version?: number;
};

type ServerTable = {
  id: number;
  tableNumber?: number | string;
  label: string;
  active?: boolean;
  capacity?: number;
  status?: string;
  statusOverride?: string | null;
  occupied?: boolean;
  reserved?: boolean;
  reservation?: TableReservation | null;
  activeOrderId?: string | null;
  activeOrderTotalMinor?: number;
  orderTotalMinor?: number;
  orderDueMinor?: number;
  activeOrderItemCount?: number;
  posX?: number;
  posY?: number;
  rotation?: number;
  tableType?: TableSeatingType;
  locked?: boolean;
  version?: number;
};

type ApiErrorLike = {
  message?: string;
  status?: number;
  code?: string;
  error?: string;
  activeOrderId?: string;
};

type LayoutDraftMap = Record<
  number,
  {
    posX: number;
    posY: number;
    rotation?: number;
    type?: TableSeatingType;
    locked?: boolean;
  }
>;

export interface CafeViewProps extends ViewProps {
  dark?: boolean;
  onToggleDark?: () => void;
  onToggleLang?: () => void;
  onLock?: () => void;
  onLogout?: () => void;
  onOpenLauncher?: () => void;
}

const txt = (lang: string, en: string, ar: string) => (lang === "ar" ? ar : en);

function printInvoice(
  snapshot: Record<string, unknown>,
  lang: string,
  paper: ReceiptPaper = "roll",
) {
  const receiptLang = lang === "ar" ? "ar" : "en";
  return openReceiptPrint(
    cafeReceiptMarkup(snapshot, receiptLang, paper),
    receiptLang === "ar" ? "فاتورة كافيه PLAYPAUSE" : "PLAYPAUSE Café receipt",
    undefined,
    paper,
  );
}

function receiptPreview(order: ServerOrder | Record<string, unknown>, cashierName: string): Record<string, unknown> {
  const rec = order as Record<string, unknown>;
  if (rec.receiptSnapshot && typeof rec.receiptSnapshot === "object") {
    return rec.receiptSnapshot as Record<string, unknown>;
  }
  if (rec.schemaVersion && rec.orderId) return rec;
  const o = order as ServerOrder;
  const isTakeaway = o.orderType === "takeaway" || o.tableId == null;
  return {
    ...rec,
    status: "preview",
    invoiceNumber:
      o.invoiceNumber || `PREVIEW-${String(o.id || "").slice(0, 8).toUpperCase()}`,
    orderId: o.id,
    orderType: isTakeaway ? "takeaway" : "dine_in",
    takeawayNumber: o.takeawayNumber ?? null,
    customerName: o.customerName ?? null,
    customerPhone: o.customerPhone ?? null,
    cashierName,
    tableLabel: isTakeaway
      ? o.takeawayNumber || o.stationLabel || "Takeaway"
      : o.stationLabel,
    serviceEnabled: isTakeaway ? false : o.serviceChargeEnabled,
    serviceRatePercent: isTakeaway ? 0 : o.serviceChargePercent,
    serviceMinor: isTakeaway ? 0 : o.serviceChargeMinor,
    vatEnabled: o.vatEnabled,
    vatRatePercent: o.vatPercent,
    taxMinor: o.vatMinor,
    items: o.items || [],
    payments: o.payments || [],
  };
}

function tableDisplayNumber(table: { tableNumber?: number | string; label?: string; id?: number | string }): string {
  const raw = String(table?.tableNumber ?? table?.label ?? table?.id ?? "").trim();
  const match = raw.match(/^(?:table|طاولة|t)\s*#?\s*(\d+)$/i);
  if (match && match[1]) return match[1];
  return raw || String(table?.id ?? "");
}

function shortInvoiceLabel(order: ServerOrder | null): string {
  if (!order) return "—";
  if (order.invoiceNumber) {
    const numMatch = order.invoiceNumber.match(/(\d+)\s*$/);
    if (numMatch && numMatch[1]) return `#${numMatch[1]}`;
    return order.invoiceNumber;
  }
  return `#${String(order.id || "").slice(0, 4).toUpperCase()}`;
}

export function CafeView(props: CafeViewProps) {
  const {
    user,
    data,
    lang,
    text,
    network,
    refresh,
    notify,
    onNavigate,
    dark = false,
    onToggleDark,
    onToggleLang,
    onLock,
    onLogout,
    onOpenLauncher,
  } = props;

  const isAr = lang === "ar";
  const allMenuItems = useMemo<MenuRecord[]>(
    () => ((data.menu?.items || []) as MenuRecord[]),
    [data.menu?.items],
  );
  const availableItems = useMemo(
    () => allMenuItems.filter((item) => item.active !== false),
    [allMenuItems],
  );
  const rawCategories = useMemo<CategoryRecord[]>(
    () => ((data.menu?.categories || []) as CategoryRecord[]),
    [data.menu?.categories],
  );
  const sortedCategories = useMemo<CategoryRecord[]>(
    () =>
      sortMenuCategories(rawCategories.map((c) => ({ ...c, id: String(c.id) }))) as CategoryRecord[],
    [rawCategories],
  );

  const [tables, setTables] = useState<ServerTable[]>(
    ((data.tables || data.bootstrap?.cafeTables || []) as ServerTable[]),
  );
  const [orders, setOrders] = useState<ServerOrder[]>(((data.orders || []) as ServerOrder[]));
  const [selectedTableId, setSelectedTableId] = useState<string>("");
  const [selectedTableOrder, setSelectedTableOrder] = useState<ServerOrder | null>(null);
  const [invoicePopupOpen, setInvoicePopupOpen] = useState<boolean>(false);
  const [invoiceMode, setInvoiceMode] = useState<"dine_in" | "takeaway">("dine_in");
  const [activeTakeawayOrderId, setActiveTakeawayOrderId] = useState<string | null>(null);
  const [takeawayCustomerName, setTakeawayCustomerName] = useState<string>("");
  const [takeawayCustomerPhone, setTakeawayCustomerPhone] = useState<string>("");
  const [switchingOrderType, setSwitchingOrderType] = useState<boolean>(false);
  const [drawerTab, setDrawerTab] = useState<"invoice" | "table">("invoice");
  const [activePopup, setActivePopup] = useState<ActivePopup>("none");
  const [profileOpen, setProfileOpen] = useState<boolean>(false);
  const [notificationsOpen, setNotificationsOpen] = useState<boolean>(false);
  const [globalSearch, setGlobalSearch] = useState<string>("");
  const [messengerOpen, setMessengerOpen] = useState<boolean>(false);

  const [stockStatus, setStockStatus] = useState<CafeStockStatusResponse | null>(null);
  const [aiInsights, setAiInsights] = useState<CafeAiInsightsResult | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState("");

  const [customTableId, setCustomTableId] = useState<string>("");
  const [customNumberDraft, setCustomNumberDraft] = useState<string>("");
  const [customLabelDraft, setCustomLabelDraft] = useState<string>("");
  const [customPosXDraft, setCustomPosXDraft] = useState<string>("");
  const [customPosYDraft, setCustomPosYDraft] = useState<string>("");
  const [savingCustomTable, setSavingCustomTable] = useState(false);

  const [reservedTableIds, setReservedTableIds] = useState<number[]>([]);
  const layoutAutoSaveTimerRef = useRef<number | null>(null);

  // Live header clock (updates every 15s)
  const [nowClock, setNowClock] = useState<Date>(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNowClock(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Close profile / notifications popovers on outside click
  const profileRef = useRef<HTMLDivElement | null>(null);
  const notifRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!profileOpen && !notificationsOpen) return;
    const onPointer = (e: MouseEvent) => {
      if (profileOpen && profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
      if (notificationsOpen && notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotificationsOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointer);
    return () => window.removeEventListener("mousedown", onPointer);
  }, [profileOpen, notificationsOpen]);

  // Layout editor state for management
  const [editLayoutMode, setEditLayoutMode] = useState(false);
  const [layoutMeta, setLayoutMeta] = useState<{ locked: boolean; version: number }>({
    locked: false,
    version: 1,
  });
  const layoutMetaRef = useRef(layoutMeta);
  layoutMetaRef.current = layoutMeta;
  const [draftPositions, setDraftPositions] = useState<LayoutDraftMap>({});
  const [layoutBusy, setLayoutBusy] = useState(false);

  // Editable invoice-level notes
  const [orderNotesDraft, setOrderNotesDraft] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);
  const preOrderNotesByTableRef = useRef<Map<number, string>>(new Map());

  // Settlement, Receipt, Refund, Cancel modals
  const [payOrder, setPayOrder] = useState<ServerOrder | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<string>("cash");
  const [receiptPreviewOrder, setReceiptPreviewOrder] = useState<Record<string, unknown> | null>(
    null,
  );
  const [receiptPaper, setReceiptPaper] = useState<ReceiptPaper>("roll");
  const [refundOrder, setRefundOrder] = useState<ServerOrder | null>(null);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [refundMethod, setRefundMethod] = useState<string>("cash");
  const [cancelOrder, setCancelOrder] = useState<ServerOrder | null>(null);

  // Local charge settings override synced with server
  const [localCharges, setLocalCharges] = useState<ChargeConfigState | null>(null);

  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");

  // Zero-lag optimistic queue & authoritative server state refs per table
  const tableQueueRef = useRef(new KeyedMutationQueue());
  const latestOrderByTableRef = useRef<Map<number, ServerOrder | null>>(new Map());
  const latestServerOrderRef = useRef<Map<number, ServerOrder | null>>(new Map());
  const tempToRealLineIdRef = useRef<Map<string, string>>(new Map());
  const selectedTableIdRef = useRef(selectedTableId);
  selectedTableIdRef.current = selectedTableId;
  const refreshTimerRef = useRef<number | null>(null);
  const [optTick, setOptTick] = useState(0);

  useEffect(() => {
    const openOrderInvoice = async (orderId: string) => {
      const existing = ((data.orders || []) as ServerOrder[]).find(
        (o) => String(o.id) === String(orderId),
      );
      if (existing) {
        setReceiptPreviewOrder(receiptPreview(existing, user.name || ""));
        return;
      }
      try {
        const res = await api<{ order?: ServerOrder }>(
          `/api/public/cafe/orders/${encodeURIComponent(orderId)}`,
        );
        const found = res?.order || (res as unknown as ServerOrder);
        if (found?.id) {
          setReceiptPreviewOrder(receiptPreview(found, user.name || ""));
        }
      } catch {
        // ignore if unavailable
      }
    };

    const queued = consumePendingAiActions((a) => a.type === "print_invoice");
    const lastQueued = queued[queued.length - 1];
    if (lastQueued && lastQueued.type === "print_invoice") {
      void openOrderInvoice(lastQueued.orderId);
    }

    const onAiAction = (event: Event) => {
      const detail = (event as CustomEvent<AiClientActionPayload>).detail;
      if (!detail || detail.type !== "print_invoice") return;
      consumePendingAiActions((a) => a.type === "print_invoice");
      void openOrderInvoice(detail.orderId);
    };
    window.addEventListener("pp:ai-action", onAiAction);
    return () => window.removeEventListener("pp:ai-action", onAiAction);
  }, [data.orders, user.name]);

  const selectedShift = useMemo<ShiftRecord | null>(
    () =>
      ((data.shifts || []) as ShiftRecord[]).find(
        (shift) => shift.area === "cafe" && shift.status === "open",
      ) || null,
    [data.shifts],
  );
  const currency = selectedShift?.currency || availableItems[0]?.currency || "EGP";
  const fmt = useCallback(
    (amount: number, code = currency) => formatMoney(Number(amount), code, lang),
    [currency, lang],
  );

  const canEditTables = hasPermission(user, "manage_cafe_tables");
  const canManageMenu = hasPermission(user, "manage_prices");
  const canViewReports =
    hasPermission(user, "view_financial_reports") ||
    user.role === "management" ||
    Boolean(user.isOwner);
  const canRefund = user.role === "management" || Boolean(user.isOwner);

  const chargeConfigState: ChargeConfigState = useMemo(() => {
    const srv = data.bootstrap?.cafeCharges || {};
    if (localCharges) return localCharges;
    return {
      serviceEnabled: Boolean(srv.serviceEnabled ?? false),
      servicePercent: Number(srv.servicePercent ?? 12),
      vatEnabled: Boolean(srv.vatEnabled ?? false),
      vatPercent: Number(srv.vatPercent ?? 14),
      kidsVatEnabled: Boolean(data.bootstrap?.kidsCharges?.vatEnabled ?? false),
      kidsVatPercent: Number(data.bootstrap?.kidsCharges?.vatPercent ?? 14),
      version: Number(srv.version ?? 1),
    };
  }, [data.bootstrap?.cafeCharges, data.bootstrap?.kidsCharges, localCharges]);

  const optimisticChargeConfig: OptimisticChargeConfig = useMemo(
    () => ({
      serviceEnabled: chargeConfigState.serviceEnabled,
      servicePercent: chargeConfigState.servicePercent,
      vatEnabled: chargeConfigState.vatEnabled,
      vatPercent: chargeConfigState.vatPercent,
    }),
    [chargeConfigState],
  );

  // Purge legacy local-only reservation cache; server `cafe_tables.reserved` is the sole source of truth across devices.
  useEffect(() => {
    try {
      window.localStorage.removeItem(RESERVED_STORAGE_KEY);
    } catch {
      /* storage unavailable */
    }
  }, []);

  useEffect(() => {
    setReservedTableIds(
      tables
        .filter((t) => Boolean(t.reserved || t.statusOverride === "reserved"))
        .map((t) => Number(t.id)),
    );
  }, [tables]);

  const reservedSet = useMemo(() => new Set(reservedTableIds), [reservedTableIds]);

  const liveTableOrderMap = useMemo(() => {
    const m = new Map<number, ServerOrder>();
    for (const o of orders) {
      if (o?.tableId && ACTIVE_STATES.includes(o.status)) {
        m.set(Number(o.tableId), o);
      }
    }
    for (const [tid, optOrder] of latestOrderByTableRef.current.entries()) {
      if (optOrder && ACTIVE_STATES.includes(optOrder.status)) {
        m.set(Number(tid), optOrder);
      } else if (optOrder === null) {
        m.delete(Number(tid));
      }
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, tables, optTick]);

  const activeOrderList = useMemo(
    () => orders.filter((order) => ACTIVE_STATES.includes(order.status)),
    [orders],
  );

  const selectedTable = useMemo(
    () => tables.find((table) => String(table.id) === selectedTableId) || null,
    [tables, selectedTableId],
  );

  const selectedExistingOrder = useMemo<ServerOrder | null>(() => {
    if (invoiceMode === "takeaway" && !selectedTableId && activeTakeawayOrderId) {
      return orders.find((o) => o.id === activeTakeawayOrderId) || null;
    }
    if (!selectedTableId) return null;
    const tid = Number(selectedTableId);
    const liveRef = latestOrderByTableRef.current.get(tid);
    if (liveRef && ACTIVE_STATES.includes(liveRef.status)) return liveRef;
    if (
      selectedTableOrder &&
      selectedTableOrder.tableId === tid &&
      ACTIVE_STATES.includes(selectedTableOrder.status)
    ) {
      return selectedTableOrder;
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoiceMode, activeTakeawayOrderId, selectedTableId, selectedTableOrder, orders, optTick]);

  useEffect(() => {
    if (!selectedTableId) {
      setOrderNotesDraft("");
      return;
    }
    const tid = Number(selectedTableId);
    if (selectedExistingOrder) {
      setOrderNotesDraft(selectedExistingOrder.notes ?? "");
    } else {
      setOrderNotesDraft(preOrderNotesByTableRef.current.get(tid) ?? "");
    }
  }, [selectedTableId, selectedExistingOrder?.id, selectedExistingOrder?.notes]);

  const stockByMenuItem = useMemo(
    () => stockStatus?.itemsByMenuItemId || {},
    [stockStatus],
  );

  const loadStockStatus = useCallback(async () => {
    try {
      const res = await api<CafeStockStatusResponse>("/api/public/cafe/stock-status");
      if (res && typeof res === "object") {
        setStockStatus(res);
      }
    } catch {
      /* stock telemetry refresh deferred on offline */
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const [orderResult, tableResult] = await Promise.all([
        api<{ orders?: ServerOrder[] }>("/api/public/cafe/orders"),
        api<{
          tables?: ServerTable[];
          layoutMeta?: { locked?: boolean; version?: number };
        }>("/api/public/cafe/tables"),
      ]);
      const nextOrders = orderResult.orders || [];
      const nextTables = tableResult.tables || [];

      for (const t of nextTables) {
        const tid = Number(t.id);
        if (tableQueueRef.current.pending(`table:${tid}`) === 0) {
          const matchedOrder =
            (t.activeOrderId ? nextOrders.find((o) => o.id === t.activeOrderId) : null) ||
            nextOrders.find((o) => Number(o.tableId) === tid && ACTIVE_STATES.includes(o.status)) ||
            null;
          latestServerOrderRef.current.set(tid, matchedOrder);
          latestOrderByTableRef.current.set(tid, matchedOrder);
          if (String(tid) === selectedTableIdRef.current) {
            setSelectedTableOrder(matchedOrder);
          }
        }
      }

      setOrders(() => {
        const merged = [...nextOrders];
        for (const [tid, optOrder] of latestOrderByTableRef.current.entries()) {
          if (tableQueueRef.current.pending(`table:${tid}`) > 0) {
            if (optOrder) {
              const idx = merged.findIndex(
                (o) => Number(o.tableId) === Number(tid) && ACTIVE_STATES.includes(o.status),
              );
              if (idx >= 0) merged[idx] = optOrder;
              else merged.unshift(optOrder);
            } else {
              for (let i = merged.length - 1; i >= 0; i -= 1) {
                if (
                  Number(merged[i]?.tableId) === Number(tid) &&
                  ACTIVE_STATES.includes(merged[i]?.status || "")
                ) {
                  merged.splice(i, 1);
                }
              }
            }
          }
        }
        return merged;
      });
      setTables(nextTables);
      if (tableResult?.layoutMeta) {
        setLayoutMeta({
          locked: Boolean(tableResult.layoutMeta.locked),
          version: Number(tableResult.layoutMeta.version || 1),
        });
      }
      setLoadError("");
      setOptTick((n) => n + 1);
      void loadStockStatus();
    } catch (error) {
      const err = error as ApiErrorLike;
      setLoadError(
        err?.message || txt(lang, "Could not refresh Café data.", "تعذر تحديث بيانات المقهى."),
      );
    }
  }, [lang, loadStockStatus]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!data.orders) return;
    const incoming = data.orders as ServerOrder[];
    for (const o of incoming) {
      const tid = o.tableId != null ? Number(o.tableId) : null;
      if (
        tid !== null &&
        ACTIVE_STATES.includes(o.status) &&
        tableQueueRef.current.pending(`table:${tid}`) === 0
      ) {
        latestServerOrderRef.current.set(tid, o);
        latestOrderByTableRef.current.set(tid, o);
      }
    }
    setOrders(() => {
      const merged = [...incoming];
      for (const [tid, optOrder] of latestOrderByTableRef.current.entries()) {
        if (tableQueueRef.current.pending(`table:${tid}`) > 0 && optOrder) {
          const idx = merged.findIndex(
            (o) => Number(o.tableId) === Number(tid) && ACTIVE_STATES.includes(o.status),
          );
          if (idx >= 0) merged[idx] = optOrder;
          else merged.unshift(optOrder);
        }
      }
      return merged;
    });
  }, [data.orders]);

  useEffect(() => {
    if (data.tables?.length) setTables(data.tables as ServerTable[]);
  }, [data.tables]);

  // Load selected table's active order if missing full items
  useEffect(() => {
    if (!selectedTableId) {
      setSelectedTableOrder(null);
      return;
    }
    const tid = Number(selectedTableId);
    const liveOpt = latestOrderByTableRef.current.get(tid);
    if (liveOpt && ACTIVE_STATES.includes(liveOpt.status)) {
      setSelectedTableOrder(liveOpt);
      return;
    }
    const table = tables.find((entry) => String(entry.id) === selectedTableId);
    const activeId = table?.activeOrderId;
    if (!activeId) {
      setSelectedTableOrder(null);
      return;
    }
    const found = orders.find((order) => order.id === activeId);
    if (found && Array.isArray(found.items)) {
      latestServerOrderRef.current.set(tid, found);
      latestOrderByTableRef.current.set(tid, found);
      setSelectedTableOrder(found);
      return;
    }
    let cancelled = false;
    api<{ order?: ServerOrder }>(`/api/public/cafe/orders/${activeId}`)
      .then((result) => {
        if (!cancelled && result.order && tableQueueRef.current.pending(`table:${tid}`) === 0) {
          latestServerOrderRef.current.set(tid, result.order);
          latestOrderByTableRef.current.set(tid, result.order);
          setSelectedTableOrder(result.order);
        }
      })
      .catch((error) => {
        const err = error as ApiErrorLike;
        if (!cancelled) {
          notify(
            err?.message || txt(lang, "Could not open table invoice.", "تعذر فتح فاتورة الطاولة."),
            "error",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTableId, tables, orders, lang, notify]);

  // ESC dismisses receipt preview / popovers / invoice popup cleanly
  useEffect(() => {
    if (
      !receiptPreviewOrder &&
      !profileOpen &&
      !notificationsOpen &&
      !(invoicePopupOpen && activePopup === "none")
    )
      return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (receiptPreviewOrder) setReceiptPreviewOrder(null);
      else if (notificationsOpen) setNotificationsOpen(false);
      else if (profileOpen) setProfileOpen(false);
      else if (invoicePopupOpen && activePopup === "none" && !payOrder && !refundOrder && !cancelOrder) {
        setInvoicePopupOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [receiptPreviewOrder, profileOpen, notificationsOpen, invoicePopupOpen, activePopup, payOrder, refundOrder, cancelOrder]);

  const scheduleBackgroundRefresh = useCallback(() => {
    if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = window.setTimeout(() => {
      refreshTimerRef.current = null;
      void Promise.all([refresh(), load()]);
    }, 950);
  }, [refresh, load]);

  useEffect(
    () => () => {
      if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
    },
    [],
  );

  const guardFinancialOnline = useCallback(() => {
    if (network === "offline") {
      notify(text("offline"), "warning");
      return false;
    }
    return true;
  }, [network, notify, text]);

  const applyOrderState = useCallback(
    (rawTableId: number, nextOrder: ServerOrder | null) => {
      const tableId = Number(rawTableId);
      const normalizedOrder =
        nextOrder && ACTIVE_STATES.includes(nextOrder.status) ? nextOrder : null;
      latestOrderByTableRef.current.set(tableId, normalizedOrder);

      const hasOpenItems = Boolean(
        normalizedOrder && (normalizedOrder.items?.length || 0) > 0,
      );
      setTables((prev) =>
        prev.map((t) =>
          Number(t.id) === tableId
            ? {
                ...t,
                status: hasOpenItems
                  ? normalizedOrder?.status === "served" && Number(normalizedOrder?.dueMinor || 0) > 0
                    ? "unpaid"
                    : "occupied"
                  : t.statusOverride && t.statusOverride !== "available"
                    ? t.statusOverride
                    : "free",
                occupied: hasOpenItems,
                reserved: hasOpenItems ? false : t.reserved,
                statusOverride: hasOpenItems ? null : t.statusOverride,
                activeOrderId: hasOpenItems && normalizedOrder ? normalizedOrder.id : null,
                activeOrderTotalMinor:
                  hasOpenItems && normalizedOrder ? normalizedOrder.totalMinor : 0,
                orderTotalMinor: hasOpenItems && normalizedOrder ? normalizedOrder.totalMinor : 0,
                orderDueMinor: hasOpenItems && normalizedOrder ? normalizedOrder.dueMinor : 0,
                activeOrderItemCount:
                  hasOpenItems && normalizedOrder
                    ? (normalizedOrder.items || []).reduce(
                        (s, i) => s + Number(i.quantity || 0),
                        0,
                      )
                    : 0,
              }
            : t,
        ),
      );

      setOrders((prev) => {
        if (!normalizedOrder || !hasOpenItems) {
          return prev.filter(
            (o) => !(Number(o.tableId) === tableId && ACTIVE_STATES.includes(o.status)),
          );
        }
        const idx = prev.findIndex(
          (o) =>
            o.id === normalizedOrder.id ||
            (Number(o.tableId) === tableId && ACTIVE_STATES.includes(o.status)),
        );
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = normalizedOrder;
          return copy;
        }
        return [normalizedOrder, ...prev];
      });

      if (String(tableId) === selectedTableIdRef.current) {
        setSelectedTableOrder(hasOpenItems ? normalizedOrder : null);
      }

      if (hasOpenItems) {
        setReservedTableIds((prev) =>
          prev.includes(tableId) ? prev.filter((id) => id !== tableId) : prev,
        );
      }
      setOptTick((n) => n + 1);
    },
    [],
  );

  const run = async <T,>(fn: () => Promise<T>, success: string): Promise<T | null> => {
    setBusy(true);
    try {
      const result = await fn();
      if (success) notify(success, "success");
      await Promise.all([refresh(), load()]);
      return result;
    } catch (error) {
      const err = error as ApiErrorLike;
      notify(
        err?.message ||
          txt(lang, "The server did not confirm this operation.", "لم يؤكد الخادم حفظ العملية."),
        "error",
      );
      return null;
    } finally {
      setBusy(false);
    }
  };

  const addLineOptimistic = useCallback(
    (
      product: MenuRecord,
      line: { quantity: number; variant: string | null; addons: string[]; notes: string | null },
    ) => {
      if (!guardFinancialOnline()) return;
      if (!selectedShift) {
        notify(
          txt(
            lang,
            "Open the Café shift before adding items.",
            "افتح وردية المقهى قبل إضافة الأصناف.",
          ),
          "warning",
        );
        setActivePopup("shift");
        return;
      }
      const isCounterTakeaway = invoiceMode === "takeaway" && !selectedTableId;
      const table = isCounterTakeaway
        ? null
        : (selectedTable && selectedTable.active !== false ? selectedTable : null) ||
          (orderTablesRtlRows(tables) as ServerTable[]).find(
            (t) =>
              t.active !== false &&
              t.statusOverride !== "unavailable" &&
              t.status !== "unavailable",
          ) ||
          null;
      if (!isCounterTakeaway && !table) {
        notify(txt(lang, "Select an active table first.", "اختر طاولة نشطة أولاً."), "error");
        return;
      }
      if (table && (table.statusOverride === "unavailable" || table.status === "unavailable")) {
        notify(
          txt(
            lang,
            `Table ${tableDisplayNumber(table)} is unavailable. Change its status or select another table.`,
            `الطاولة ${tableDisplayNumber(table)} غير متاحة حالياً. غيّر حالتها أو اختر طاولة أخرى.`,
          ),
          "warning",
        );
        return;
      }
      const stockInfo = stockByMenuItem[product.id];
      if (
        stockInfo &&
        stockInfo.tracked &&
        stockInfo.producibleCount !== null &&
        line.quantity > stockInfo.producibleCount
      ) {
        notify(
          stockInfo.producibleCount <= 0
            ? txt(
                lang,
                `Out of recipe stock (${stockInfo.bottleneckIngredient || product.name}).`,
                `نفد رصيد المخزون اللازم (${stockInfo.bottleneckIngredient || product.nameAr || product.name}).`,
              )
            : txt(
                lang,
                `Only ${stockInfo.producibleCount} servings available from current stock.`,
                `المتاح فقط ${stockInfo.producibleCount} حصص حسب رصيد المخزون الحالي.`,
              ),
          "warning",
        );
        return;
      }

      const payloadItem = {
        menuItemId: product.id,
        quantity: line.quantity,
        variant: line.variant,
        addons: line.addons,
        notes: line.notes,
      };

      // Counter Takeaway creation/update path (tableId: null, 0% service charge)
      if (!table) {
        void (async () => {
          try {
            let saved: { order?: ServerOrder };
            if (!selectedExistingOrder) {
              saved = await api<{ order?: ServerOrder }>("/api/public/cafe/orders", {
                method: "POST",
                headers: { "Idempotency-Key": idempotencyKey() },
                body: JSON.stringify({
                  items: [payloadItem],
                  tableId: null,
                  orderType: "takeaway",
                  customerName: takeawayCustomerName.trim() || null,
                  customerPhone: takeawayCustomerPhone.trim() || null,
                  stationLabel: takeawayCustomerName.trim() || "Takeaway",
                  notes: orderNotesDraft.trim() || null,
                }),
              });
              if (saved?.order) {
                playOrderSubmitSound();
                setActiveTakeawayOrderId(saved.order.id);
                setOrders((prev) => [
                  saved.order!,
                  ...prev.filter((o) => o.id !== saved.order!.id),
                ]);
                setInvoicePopupOpen(true);
                notify(
                  txt(
                    lang,
                    `Takeaway ${saved.order.takeawayNumber || ""} created (0% service).`,
                    `تم إنشاء طلب تيك أواي ${saved.order.takeawayNumber || ""} (بدون رسوم خدمة).`,
                  ),
                  "success",
                );
              }
            } else {
              saved = await api<{ order?: ServerOrder }>(
                `/api/public/cafe/orders/${selectedExistingOrder.id}/items`,
                {
                  method: "POST",
                  headers: { "Idempotency-Key": idempotencyKey() },
                  body: JSON.stringify({
                    items: [payloadItem],
                    version: selectedExistingOrder.version,
                  }),
                },
              );
              if (saved?.order) {
                setOrders((prev) => [
                  saved.order!,
                  ...prev.filter((o) => o.id !== saved.order!.id),
                ]);
              }
            }
            scheduleBackgroundRefresh();
          } catch (errLike) {
            const err = errLike as ApiErrorLike;
            notify(
              err?.message || txt(lang, "Could not add takeaway item.", "تعذر إضافة صنف التيك أواي."),
              "error",
            );
          }
        })();
        return;
      }

      if (String(table.id) !== selectedTableId) {
        setSelectedTableId(String(table.id));
      }

      const tableId = Number(table.id);
      const queueKey = `table:${tableId}`;
      const tempLineId = `opt-line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const currentOpt =
        latestOrderByTableRef.current.get(tableId) ||
        (selectedExistingOrder && Number(selectedExistingOrder.tableId) === tableId
          ? selectedExistingOrder
          : null);

      const isMergeable = line.addons.length === 0 && !line.notes;
      const matchesVariantMod = (l: ServerOrderLine) => {
        const mods = Array.isArray(l?.modifiers) ? l.modifiers : [];
        if (!line.variant) return mods.length === 0;
        return mods.length === 1 && mods[0]?.type === "variant" && mods[0]?.name === line.variant;
      };
      if (isMergeable && currentOpt) {
        const existingMatch = (currentOpt.items || []).find(
          (l) => l.menuItemId === product.id && matchesVariantMod(l) && !l.notes,
        );
        if (existingMatch && Number(existingMatch.quantity) + line.quantity > 30) {
          notify(
            txt(lang, "Maximum 30 units per line.", "الحد الأقصى 30 وحدة للصنف الواحد."),
            "warning",
          );
          return;
        }
      }

      const draftedOrderNotes = preOrderNotesByTableRef.current.get(tableId)?.trim() || null;
      const effectiveOrderType: "dine_in" | "takeaway" =
        currentOpt?.orderType === "takeaway" || invoiceMode === "takeaway"
          ? "takeaway"
          : "dine_in";

      const { order: optimisticOrder, matchedExistingLine } = buildOptimisticOrderWithLine(
        currentOpt,
        {
          table,
          product,
          quantity: line.quantity,
          variant: line.variant,
          addons: line.addons,
          notes: line.notes,
          currency,
          shiftId: selectedShift.id,
          charges: optimisticChargeConfig,
          orderType: effectiveOrderType,
          customerName: effectiveOrderType === "takeaway" ? takeawayCustomerName.trim() || null : null,
          customerPhone: effectiveOrderType === "takeaway" ? takeawayCustomerPhone.trim() || null : null,
          tempLineId,
        },
      );
      if (!currentOpt && draftedOrderNotes) {
        optimisticOrder.notes = draftedOrderNotes;
      }

      applyOrderState(tableId, optimisticOrder as ServerOrder);

      const appendToServerOrder = async (targetOrder: ServerOrder): Promise<{ order?: ServerOrder }> => {
        if (isMergeable) {
          const targetLineId = matchedExistingLine
            ? tempToRealLineIdRef.current.get(matchedExistingLine.id) || matchedExistingLine.id
            : null;
          const serverLine =
            (targetLineId && (targetOrder.items || []).find((l) => l.id === targetLineId)) ||
            (targetOrder.items || []).find(
              (l) => l.menuItemId === product.id && matchesVariantMod(l) && !l.notes,
            );
          if (serverLine) {
            const nextQty = Math.min(30, Number(serverLine.quantity) + line.quantity);
            return api<{ order?: ServerOrder }>(
              `/api/public/cafe/orders/${targetOrder.id}/items/${serverLine.id}`,
              {
                method: "PATCH",
                headers: { "Idempotency-Key": idempotencyKey() },
                body: JSON.stringify({ quantity: nextQty, version: targetOrder.version }),
              },
            );
          }
        }
        const prevIds = new Set((targetOrder.items || []).map((l) => l.id));
        const res = await api<{ order?: ServerOrder }>(
          `/api/public/cafe/orders/${targetOrder.id}/items`,
          {
            method: "POST",
            headers: { "Idempotency-Key": idempotencyKey() },
            body: JSON.stringify({ items: [payloadItem], version: targetOrder.version }),
          },
        );
        const createdLine = (res?.order?.items || []).find((l) => !prevIds.has(l.id));
        if (createdLine?.id) tempToRealLineIdRef.current.set(tempLineId, createdLine.id);
        return res;
      };

      void tableQueueRef.current.enqueue(queueKey, async () => {
        try {
          let serverOrder = latestServerOrderRef.current.get(tableId) || null;
          if (serverOrder && !ACTIVE_STATES.includes(serverOrder.status)) {
            serverOrder = null;
            latestServerOrderRef.current.set(tableId, null);
          }
          let saved: { order?: ServerOrder };

          if (!serverOrder) {
            try {
              saved = await api<{ order?: ServerOrder }>("/api/public/cafe/orders", {
                method: "POST",
                headers: { "Idempotency-Key": idempotencyKey() },
                body: JSON.stringify({
                  items: [payloadItem],
                  tableId,
                  orderType: effectiveOrderType,
                  customerName:
                    effectiveOrderType === "takeaway" ? takeawayCustomerName.trim() || null : null,
                  customerPhone:
                    effectiveOrderType === "takeaway" ? takeawayCustomerPhone.trim() || null : null,
                  stationLabel: table.label,
                  notes: draftedOrderNotes,
                }),
              });
              preOrderNotesByTableRef.current.delete(tableId);
              playOrderSubmitSound();
              if (saved?.order?.items?.[0]?.id) {
                tempToRealLineIdRef.current.set(tempLineId, saved.order.items[0].id);
              }
            } catch (createErr) {
              const err = createErr as ApiErrorLike;
              const errCode = String(err?.code || err?.error || "");
              if (err?.status === 409 && errCode === "cafe_table_occupied") {
                const activeId = err?.activeOrderId;
                let recovered: ServerOrder | null = null;
                if (activeId) {
                  const fetched = await api<{ order?: ServerOrder }>(
                    `/api/public/cafe/orders/${activeId}`,
                  );
                  recovered = fetched?.order || null;
                } else {
                  const allRes = await api<{ orders?: ServerOrder[] }>("/api/public/cafe/orders");
                  recovered =
                    (allRes?.orders || []).find(
                      (o) => Number(o.tableId) === tableId && ACTIVE_STATES.includes(o.status),
                    ) || null;
                }
                if (recovered && ACTIVE_STATES.includes(recovered.status)) {
                  latestServerOrderRef.current.set(tableId, recovered);
                  saved = await appendToServerOrder(recovered);
                } else {
                  throw createErr;
                }
              } else {
                throw createErr;
              }
            }
          } else {
            try {
              saved = await appendToServerOrder(serverOrder);
            } catch (mutErr) {
              const err = mutErr as ApiErrorLike;
              const errCode = String(err?.code || err?.error || "");
              if (err?.status === 409 && errCode === "order_version_conflict") {
                const fresh = await api<{ order?: ServerOrder }>(
                  `/api/public/cafe/orders/${serverOrder.id}`,
                );
                if (fresh?.order && ACTIVE_STATES.includes(fresh.order.status)) {
                  latestServerOrderRef.current.set(tableId, fresh.order);
                  saved = await appendToServerOrder(fresh.order);
                } else {
                  throw mutErr;
                }
              } else {
                throw mutErr;
              }
            }
          }

          if (saved?.order) {
            latestServerOrderRef.current.set(tableId, saved.order);
            if (tableQueueRef.current.pending(queueKey) <= 1) {
              applyOrderState(tableId, saved.order);
              scheduleBackgroundRefresh();
            }
          }
        } catch (error) {
          const err = error as ApiErrorLike;
          const fallback = latestServerOrderRef.current.get(tableId) || null;
          if (tableQueueRef.current.pending(queueKey) <= 1) {
            applyOrderState(tableId, fallback);
          }
          notify(
            err?.message || txt(lang, "Could not update table order.", "تعذر تحديث فاتورة الطاولة."),
            "error",
          );
        }
      });
    },
    [
      applyOrderState,
      currency,
      guardFinancialOnline,
      invoiceMode,
      lang,
      notify,
      optimisticChargeConfig,
      orderNotesDraft,
      scheduleBackgroundRefresh,
      selectedExistingOrder,
      selectedShift,
      selectedTable,
      selectedTableId,
      stockByMenuItem,
      tables,
      takeawayCustomerName,
      takeawayCustomerPhone,
    ],
  );

  const updateLineQtyOptimistic = useCallback(
    (order: ServerOrder, line: ServerOrderLine, delta: number) => {
      if (!guardFinancialOnline()) return;
      if (delta > 0 && line.menuItemId) {
        const stockInfo = stockByMenuItem[line.menuItemId];
        if (
          stockInfo &&
          stockInfo.tracked &&
          stockInfo.producibleCount !== null &&
          stockInfo.producibleCount < delta
        ) {
          notify(
            txt(
              lang,
              `Insufficient recipe stock (${stockInfo.bottleneckIngredient || line.name}).`,
              `المخزون المتاح غير كافٍ (${stockInfo.bottleneckIngredient || line.nameAr || line.name}).`,
            ),
            "warning",
          );
          return;
        }
      }
      const tableId = Number(order.tableId || selectedTableId);
      if (!tableId) return;
      const queueKey = `table:${tableId}`;

      const nextOpt = buildOptimisticOrderWithQty(order, line.id, delta) as ServerOrder;
      const willBeEmpty =
        (nextOpt.items?.length || 0) === 0 && Number(nextOpt.paidMinor || 0) === 0;
      applyOrderState(tableId, willBeEmpty ? null : nextOpt);

      const runUpdate = async (
        serverOrder: ServerOrder,
      ): Promise<{ cleared?: boolean; order?: ServerOrder } | null> => {
        const realLineId = tempToRealLineIdRef.current.get(line.id) || line.id;
        const serverLine =
          (serverOrder.items || []).find((l) => l.id === realLineId) ||
          (serverOrder.items || []).find(
            (l) =>
              l.menuItemId === line.menuItemId &&
              JSON.stringify(l.modifiers || []) === JSON.stringify(line.modifiers || []) &&
              (l.notes || null) === (line.notes || null),
          );
        if (!serverLine) return null;

        const nextQty = Number(serverLine.quantity) + delta;
        if (nextQty <= 0) {
          return api<{ cleared?: boolean; order?: ServerOrder }>(
            `/api/public/cafe/orders/${serverOrder.id}/items/${serverLine.id}?version=${serverOrder.version}`,
            {
              method: "DELETE",
              headers: { "Idempotency-Key": idempotencyKey() },
            },
          );
        }
        return api<{ cleared?: boolean; order?: ServerOrder }>(
          `/api/public/cafe/orders/${serverOrder.id}/items/${serverLine.id}`,
          {
            method: "PATCH",
            headers: { "Idempotency-Key": idempotencyKey() },
            body: JSON.stringify({
              quantity: Math.min(30, nextQty),
              version: serverOrder.version,
            }),
          },
        );
      };

      void tableQueueRef.current.enqueue(queueKey, async () => {
        try {
          const serverOrder = latestServerOrderRef.current.get(tableId);
          if (!serverOrder) return;
          let saved: { cleared?: boolean; order?: ServerOrder } | null;
          try {
            saved = await runUpdate(serverOrder);
          } catch (err) {
            const e = err as ApiErrorLike;
            const code = String(e?.code || e?.error || "");
            if (e?.status === 409 && code === "order_version_conflict") {
              const fresh = await api<{ order?: ServerOrder }>(
                `/api/public/cafe/orders/${serverOrder.id}`,
              );
              if (fresh?.order && ACTIVE_STATES.includes(fresh.order.status)) {
                latestServerOrderRef.current.set(tableId, fresh.order);
                saved = await runUpdate(fresh.order);
              } else {
                throw err;
              }
            } else {
              throw err;
            }
          }

          if (saved?.cleared || saved?.order?.status === "cancelled") {
            latestServerOrderRef.current.set(tableId, null);
            if (tableQueueRef.current.pending(queueKey) <= 1) {
              applyOrderState(tableId, null);
              scheduleBackgroundRefresh();
            }
          } else if (saved?.order) {
            latestServerOrderRef.current.set(tableId, saved.order);
            if (tableQueueRef.current.pending(queueKey) <= 1) {
              applyOrderState(tableId, saved.order);
              scheduleBackgroundRefresh();
            }
          }
        } catch (error) {
          const err = error as ApiErrorLike;
          const fallback = latestServerOrderRef.current.get(tableId) || null;
          if (tableQueueRef.current.pending(queueKey) <= 1) {
            applyOrderState(tableId, fallback);
          }
          notify(
            err?.message || txt(lang, "Could not update quantity.", "تعذر تعديل الكمية."),
            "error",
          );
        }
      });
    },
    [applyOrderState, guardFinancialOnline, lang, notify, scheduleBackgroundRefresh, selectedTableId, stockByMenuItem],
  );

  const removeLineOptimistic = useCallback(
    (order: ServerOrder, line: ServerOrderLine) => {
      updateLineQtyOptimistic(order, line, -Number(line.quantity || 1));
    },
    [updateLineQtyOptimistic],
  );

  const handleQuickAdd = useCallback(
    (product: MenuRecord) => {
      const defaultVariant =
        Array.isArray(product.variants) && product.variants.length > 0
          ? String(product.variants[0]!.name)
          : null;
      addLineOptimistic(product, {
        quantity: 1,
        variant: defaultVariant,
        addons: [],
        notes: null,
      });
    },
    [addLineOptimistic],
  );

  const handleStepProduct = useCallback(
    (product: MenuRecord, delta: number) => {
      if (delta > 0) {
        handleQuickAdd(product);
        return;
      }
      if (!selectedExistingOrder) return;
      const matchingLines = (selectedExistingOrder.items || []).filter(
        (l) => l.menuItemId === product.id,
      );
      if (matchingLines.length === 0) return;
      updateLineQtyOptimistic(selectedExistingOrder, matchingLines[matchingLines.length - 1]!, -1);
    },
    [handleQuickAdd, selectedExistingOrder, updateLineQtyOptimistic],
  );

  const persistOrderNotes = async () => {
    if (!selectedTable) return;
    const tid = Number(selectedTable.id);
    const normalized = orderNotesDraft.trim();
    if (!selectedExistingOrder) {
      if (normalized) preOrderNotesByTableRef.current.set(tid, normalized);
      else preOrderNotesByTableRef.current.delete(tid);
      return;
    }
    const existingNotes = (selectedExistingOrder.notes || "").trim();
    if (normalized === existingNotes) return;
    if (!guardFinancialOnline()) return;

    const queueKey = `table:${tid}`;
    setSavingNotes(true);
    try {
      await tableQueueRef.current.enqueue(queueKey, async () => {
        const serverOrder = latestServerOrderRef.current.get(tid) || selectedExistingOrder;
        const saved = await api<{ order?: ServerOrder }>(
          `/api/public/cafe/orders/${serverOrder.id}/notes`,
          {
            method: "PATCH",
            headers: { "Idempotency-Key": idempotencyKey() },
            body: JSON.stringify({ notes: normalized || null, version: serverOrder.version }),
          },
        );
        if (saved?.order) {
          latestServerOrderRef.current.set(tid, saved.order);
          applyOrderState(tid, saved.order);
          scheduleBackgroundRefresh();
        }
      });
    } catch (error) {
      const err = error as ApiErrorLike;
      notify(
        err?.message || txt(lang, "Could not save order notes.", "تعذر حفظ ملاحظات الطلب."),
        "error",
      );
    } finally {
      setSavingNotes(false);
    }
  };

  const openPayment = (order: ServerOrder, presetMethod?: string) => {
    if (!guardFinancialOnline()) return;
    setPayOrder(order);
    setPayAmount(moneyMajorString(order.dueMinor ?? order.totalMinor, order.currency || currency));
    setPayMethod(presetMethod || payMethod || "cash");
  };

  const pay = async (choice: "print" | "complete" | "partial") => {
    if (!payOrder || !guardFinancialOnline()) return;
    const orderCurrency = payOrder.currency || currency;
    const dueMinor = Number(payOrder.dueMinor ?? payOrder.totalMinor);
    let amountMinor: number;
    try {
      amountMinor = moneyMinor(payAmount || "0", orderCurrency);
    } catch (error) {
      const err = error as ApiErrorLike;
      return notify(err?.message || "Invalid amount", "error");
    }
    if (amountMinor <= 0 || amountMinor > dueMinor) {
      return notify(
        txt(
          lang,
          "Payment must be positive and cannot exceed the balance due.",
          "يجب أن يكون الدفع موجباً ولا يتجاوز المتبقي.",
        ),
        "error",
      );
    }
    const isFull = amountMinor === dueMinor;
    if (choice === "partial" && isFull) {
      return notify(
        txt(
          lang,
          "Use full invoice completion for full payment.",
          "استخدم إتمام الفاتورة للدفع الكامل.",
        ),
        "error",
      );
    }
    if (choice !== "partial" && !isFull) {
      return notify(
        txt(
          lang,
          "Amount must cover the full due balance to close invoice.",
          "يجب تغطية كامل الرصيد المتبقي لإغلاق الفاتورة.",
        ),
        "error",
      );
    }

    const tableId = payOrder.tableId;
    setBusy(true);
    try {
      const executePayment = async () => {
        const authoritativeOrder = tableId
          ? latestServerOrderRef.current.get(Number(tableId)) || payOrder
          : payOrder;
        return api<{ order?: ServerOrder }>(
          `/api/public/cafe/orders/${authoritativeOrder.id}/payments`,
          {
            method: "POST",
            headers: { "Idempotency-Key": idempotencyKey() },
            body: JSON.stringify({ amountMinor, method: payMethod }),
          },
        );
      };

      const result = tableId
        ? await tableQueueRef.current.enqueue(`table:${tableId}`, executePayment)
        : await executePayment();

      if (!result) return;
      playOrderSubmitSound();
      notify(
        txt(lang, "Invoice settled and saved.", "تم تحصيل الفاتورة وحفظها على الخادم."),
        "success",
      );
      setPayOrder(null);
      if (result.order?.status === "paid" && tableId) {
        latestServerOrderRef.current.set(Number(tableId), null);
        applyOrderState(Number(tableId), null);
        setSelectedTableOrder(null);
        setOrderNotesDraft("");
      } else if (result.order && tableId) {
        latestServerOrderRef.current.set(Number(tableId), result.order);
        applyOrderState(Number(tableId), result.order);
      }
      if (choice === "print" && result.order?.receiptSnapshot) {
        const printed = printInvoice(result.order.receiptSnapshot, lang, receiptPaper);
        if (!printed) setReceiptPreviewOrder(result.order.receiptSnapshot);
      }
      void Promise.all([refresh(), load()]);
    } catch (error) {
      const err = error as ApiErrorLike;
      notify(
        err?.message ||
          txt(lang, "The server did not confirm this operation.", "لم يؤكد الخادم حفظ العملية."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  };

  const openRefund = (order: ServerOrder) => {
    setRefundOrder(order);
    setRefundAmount(moneyMajorString(order.paidMinor ?? 0, order.currency || currency));
    setRefundReason("");
    setRefundMethod("cash");
  };

  const refund = async (event: FormEvent) => {
    event.preventDefault();
    if (!refundOrder || !guardFinancialOnline()) return;
    const orderCurrency = refundOrder.currency || currency;
    let amountMinor: number;
    try {
      amountMinor = moneyMinor(refundAmount, orderCurrency);
    } catch (error) {
      const err = error as ApiErrorLike;
      return notify(err?.message || "Invalid amount", "error");
    }
    if (
      amountMinor <= 0 ||
      amountMinor > Number(refundOrder.paidMinor ?? 0) ||
      refundReason.trim().length < 2
    ) {
      return notify(
        txt(
          lang,
          "Enter a valid refund amount and clear reason.",
          "أدخل مبلغ استرداد صحيحاً وسبباً واضحاً.",
        ),
        "error",
      );
    }
    const result = await run(
      () =>
        api(`/api/public/cafe/orders/${refundOrder.id}/refunds`, {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ amountMinor, method: refundMethod, reason: refundReason.trim() }),
        }),
      txt(lang, "Refund recorded.", "تم تسجيل الاسترداد."),
    );
    if (result) setRefundOrder(null);
  };

  const confirmCancel = async () => {
    if (!cancelOrder || !guardFinancialOnline()) return;
    const tableId = cancelOrder.tableId;
    setBusy(true);
    try {
      const exec = async () => {
        const authOrder = tableId
          ? latestServerOrderRef.current.get(Number(tableId)) || cancelOrder
          : cancelOrder;
        return api(`/api/public/cafe/orders/${authOrder.id}/status`, {
          method: "PATCH",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ status: "cancelled", version: authOrder.version }),
        });
      };
      const result = tableId
        ? await tableQueueRef.current.enqueue(`table:${tableId}`, exec)
        : await exec();
      if (result) {
        notify(txt(lang, "Invoice cancelled.", "تم إلغاء الفاتورة."), "success");
        setCancelOrder(null);
        if (tableId) {
          latestServerOrderRef.current.set(Number(tableId), null);
          applyOrderState(Number(tableId), null);
        }
        if (selectedExistingOrder?.id === cancelOrder.id) {
          setSelectedTableOrder(null);
          setOrderNotesDraft("");
        }
        void Promise.all([refresh(), load()]);
      }
    } catch (error) {
      const err = error as ApiErrorLike;
      notify(
        err?.message || txt(lang, "Could not cancel invoice.", "تعذر إلغاء الفاتورة."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  };

  const floorPlanTables = useMemo(
    () =>
      mapPosTablesTo3DFloor({
        tables,
        orderMap: liveTableOrderMap as unknown as Map<number, Record<string, unknown>>,
        reservedSet,
        statusFilter: "all",
        currency,
        editLayoutMode,
        draftPositions,
      }),
    [tables, liveTableOrderMap, reservedSet, currency, editLayoutMode, draftPositions],
  );

  const customPositionedIds = useMemo(() => {
    const ids = new Set<number>();
    for (const t of tables) {
      const hasSaved =
        t.posX !== null &&
        t.posX !== undefined &&
        t.posY !== null &&
        t.posY !== undefined &&
        Number.isFinite(Number(t.posX)) &&
        Number.isFinite(Number(t.posY));
      if (hasSaved) ids.add(Number(t.id));
    }
    if (editLayoutMode) {
      for (const idStr of Object.keys(draftPositions)) {
        const idNum = Number(idStr);
        if (Number.isFinite(idNum)) ids.add(idNum);
      }
    }
    return ids;
  }, [tables, editLayoutMode, draftPositions]);

  const handleGenerateAiInsights = async () => {
    setAiLoading(true);
    setAiError("");
    try {
      const res = await api<{ insights?: CafeAiInsightsResult }>(
        "/api/public/cafe/ai-insights",
        {
          method: "POST",
          body: JSON.stringify({ lang: isAr ? "ar" : "en" }),
        },
      );
      if (res?.insights) {
        setAiInsights(res.insights);
      }
    } catch (error) {
      const err = error as ApiErrorLike;
      setAiError(
        err?.message ||
          txt(
            lang,
            "Could not generate AI insights right now.",
            "تعذر توليد تحليلات الذكاء الاصطناعي حالياً.",
          ),
      );
    } finally {
      setAiLoading(false);
    }
  };

  const selectedFloorTable = useMemo<CafeTable | null>(() => {
    if (!selectedTableId) return null;
    return floorPlanTables.find((t) => String(t.backendId) === selectedTableId) || null;
  }, [floorPlanTables, selectedTableId]);

  useEffect(() => {
    if (selectedTableId) {
      setCustomTableId(selectedTableId);
    } else if (!customTableId && floorPlanTables.length > 0) {
      const firstId = floorPlanTables[0]!.backendId ?? floorPlanTables[0]!.id;
      setCustomTableId(String(firstId));
    }
  }, [selectedTableId, customTableId, floorPlanTables]);

  useEffect(() => {
    const activeId = customTableId || selectedTableId;
    if (!activeId) return;
    const raw = tables.find((t) => String(t.id) === activeId);
    const floorTbl = floorPlanTables.find((t) => String(t.backendId ?? t.id) === activeId);
    if (!raw && !floorTbl) return;
    const numVal = raw?.tableNumber ?? floorTbl?.tableNumber ?? activeId;
    const labelVal = raw?.label ?? floorTbl?.label ?? String(numVal);
    const sceneSlot = getCafeSceneSlot(numVal);
    const hasCustomPos = raw && customPositionedIds.has(Number(raw.id));
    const draft = raw ? draftPositions[Number(raw.id)] : undefined;
    const posXVal =
      draft?.posX ?? (hasCustomPos ? floorTbl?.xPercent ?? Number(raw?.posX) : sceneSlot.x);
    const posYVal =
      draft?.posY ?? (hasCustomPos ? floorTbl?.yPercent ?? Number(raw?.posY) : sceneSlot.y);
    setCustomNumberDraft(String(numVal));
    setCustomLabelDraft(String(labelVal));
    setCustomPosXDraft(String(Math.round(Number(posXVal) * 10) / 10));
    setCustomPosYDraft(String(Math.round(Number(posYVal) * 10) / 10));
  }, [customTableId, selectedTableId, tables, floorPlanTables, customPositionedIds, draftPositions]);

  const handleSaveCustomTable = async (e: FormEvent) => {
    e.preventDefault();
    if (!canEditTables) return;
    const activeId = customTableId || selectedTableId;
    const rawTable = tables.find((t) => String(t.id) === activeId);
    if (!rawTable) return;
    const nextNum = Math.round(Number(customNumberDraft));
    const nextPosX = Number(customPosXDraft);
    const nextPosY = Number(customPosYDraft);
    const nextLabel = customLabelDraft.trim() || String(nextNum);
    if (!Number.isFinite(nextNum) || nextNum < 1) {
      notify(txt(lang, "Table number must be 1 or greater.", "رقم الطاولة يجب أن يكون 1 أو أكبر."), "warning");
      return;
    }
    if (
      !Number.isFinite(nextPosX) ||
      nextPosX < 10 ||
      nextPosX > 95 ||
      !Number.isFinite(nextPosY) ||
      nextPosY < 25 ||
      nextPosY > 88
    ) {
      notify(
        txt(lang, "Coordinates must stay within 10..95% (X) and 25..88% (Y).", "الإحداثيات يجب أن تكون ضمن 10..95% أفقياً و 25..88% رأسياً."),
        "warning",
      );
      return;
    }
    setSavingCustomTable(true);
    try {
      await api(`/api/public/cafe/tables/${rawTable.id}`, {
        method: "PATCH",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({
          tableNumber: nextNum,
          label: nextLabel,
          active: rawTable.active !== false,
          capacity: rawTable.capacity ?? 4,
          posX: Math.round(nextPosX * 10) / 10,
          posY: Math.round(nextPosY * 10) / 10,
          expectedVersion: Number(rawTable.version || 1),
        }),
      });
      notify(
        txt(lang, `Table ${nextNum} updated.`, `تم تحديث الطاولة ${nextNum}.`),
        "success",
      );
      await Promise.all([refresh(), load()]);
    } catch (error) {
      const err = error as ApiErrorLike;
      const code = String(err?.code || err?.error || "");
      notify(
        code === "duplicate_table_number"
          ? txt(lang, `Table number ${nextNum} already exists.`, `رقم الطاولة ${nextNum} مستخدم لطاولة أخرى.`)
          : err?.message || txt(lang, "Could not update table.", "تعذر تحديث بيانات الطاولة."),
        "error",
      );
    } finally {
      setSavingCustomTable(false);
    }
  };

  const handleSelectFloorTable = useCallback((table: CafeTable) => {
    playTableSelectSound();
    const idStr = table.backendId !== undefined ? String(table.backendId) : table.id;
    setSelectedTableId(idStr);
    setActiveTakeawayOrderId(null);
    const live = table.backendId !== undefined ? latestOrderByTableRef.current.get(table.backendId) : null;
    setInvoiceMode(live?.orderType === "takeaway" ? "takeaway" : "dine_in");
    setTakeawayCustomerName(live?.customerName ?? "");
    setTakeawayCustomerPhone(live?.customerPhone ?? "");
    setDrawerTab("invoice");
    setInvoicePopupOpen(true);
  }, []);

  const handleOpenTakeawayPopup = useCallback(() => {
    setSelectedTableId("");
    setActiveTakeawayOrderId(null);
    setInvoiceMode("takeaway");
    setTakeawayCustomerName("");
    setTakeawayCustomerPhone("");
    setDrawerTab("invoice");
    setInvoicePopupOpen(true);
  }, []);

  const handleToggleOrderType = useCallback(
    async (nextType: "dine_in" | "takeaway") => {
      if (nextType === invoiceMode && (!selectedExistingOrder || (selectedExistingOrder.orderType ?? "dine_in") === nextType)) {
        return;
      }
      setInvoiceMode(nextType);
      if (!selectedExistingOrder) return;
      if (!guardFinancialOnline()) return;
      setSwitchingOrderType(true);
      try {
        const res = await api<{ order?: ServerOrder }>(
          `/api/public/cafe/orders/${selectedExistingOrder.id}/type`,
          {
            method: "PATCH",
            headers: { "Idempotency-Key": idempotencyKey() },
            body: JSON.stringify({
              orderType: nextType,
              customerName: takeawayCustomerName.trim() || null,
              customerPhone: takeawayCustomerPhone.trim() || null,
              version: selectedExistingOrder.version ?? 1,
            }),
          },
        );
        if (res?.order) {
          if (res.order.tableId) {
            applyOrderState(Number(res.order.tableId), res.order);
          } else {
            setOrders((prev) => [res.order!, ...prev.filter((o) => o.id !== res.order!.id)]);
          }
          notify(
            nextType === "takeaway"
              ? txt(lang, "Switched to Takeaway (0% service charge).", "تم التحويل إلى تيك أواي (بدون رسوم خدمة).")
              : txt(lang, "Switched to Dine-in (service charge applied).", "تم التحويل إلى صالة (مع احتساب الخدمة)."),
            "success",
          );
          scheduleBackgroundRefresh();
        }
      } catch (errLike) {
        const err = errLike as ApiErrorLike;
        setInvoiceMode(selectedExistingOrder.orderType === "takeaway" ? "takeaway" : "dine_in");
        notify(
          err?.message || txt(lang, "Could not switch order type.", "تعذر تغيير نوع الطلب."),
          "error",
        );
      } finally {
        setSwitchingOrderType(false);
      }
    },
    [
      applyOrderState,
      guardFinancialOnline,
      invoiceMode,
      lang,
      notify,
      scheduleBackgroundRefresh,
      selectedExistingOrder,
      takeawayCustomerName,
      takeawayCustomerPhone,
    ],
  );

  const autoSaveLayoutDraft = useCallback(
    async (nextDraft: LayoutDraftMap) => {
      const currentMeta = layoutMetaRef.current;
      if (!canEditTables || currentMeta.locked) return;
      const positions = Object.entries(nextDraft).map(([idStr, coords]) => ({
        id: Number(idStr),
        posX: coords.posX,
        posY: coords.posY,
        rotation: coords.rotation,
        tableType: coords.type,
        locked: coords.locked,
      }));
      if (!positions.length) return;
      try {
        const res = await api<{ layoutMeta?: { locked?: boolean; version?: number } }>(
          "/api/public/cafe/tables/layout",
          {
            method: "POST",
            headers: { "Idempotency-Key": idempotencyKey() },
            body: JSON.stringify({
              action: "save",
              positions,
              expectedLayoutVersion: currentMeta.version,
            }),
          },
        );
        if (res?.layoutMeta) {
          const nextMeta = {
            locked: Boolean(res.layoutMeta.locked),
            version: Number(res.layoutMeta.version || currentMeta.version + 1),
          };
          layoutMetaRef.current = nextMeta;
          setLayoutMeta(nextMeta);
        }
      } catch (error) {
        if (isOfflineTransportError(error)) {
          enqueueSafeOperation({
            kind: "cafe_tables",
            endpoint: "/api/public/cafe/tables/layout",
            method: "POST",
            body: { action: "save", positions },
            label: "Auto-save café table layout",
          });
        } else {
          // Reload latest server layout on version conflicts
          void load();
        }
      }
    },
    [canEditTables, load],
  );

  useEffect(() => {
    return () => {
      if (layoutAutoSaveTimerRef.current !== null) {
        window.clearTimeout(layoutAutoSaveTimerRef.current);
      }
    };
  }, []);

  const handleMoveTablePosition = useCallback(
    (table: CafeTable, xPct: number, yPct: number) => {
      if (table.backendId === undefined) return;
      const tid = table.backendId;
      setDraftPositions((prev) => {
        const nextDraft: LayoutDraftMap = {
          ...prev,
          [tid]: {
            posX: xPct,
            posY: yPct,
            rotation: prev[tid]?.rotation ?? table.rotation ?? 0,
            type: prev[tid]?.type ?? table.type,
            locked: Boolean(prev[tid]?.locked ?? table.locked),
          },
        };
        if (layoutAutoSaveTimerRef.current !== null) {
          window.clearTimeout(layoutAutoSaveTimerRef.current);
        }
        layoutAutoSaveTimerRef.current = window.setTimeout(() => {
          layoutAutoSaveTimerRef.current = null;
          void autoSaveLayoutDraft(nextDraft);
        }, 1200);
        return nextDraft;
      });
    },
    [autoSaveLayoutDraft],
  );

  const handleToggleLayoutLock = async (nextLocked: boolean) => {
    if (!canEditTables) return;
    setLayoutBusy(true);
    try {
      const res = await api<{ layoutMeta?: { locked?: boolean; version?: number } }>(
        "/api/public/cafe/tables/layout",
        {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ action: "lock", locked: nextLocked }),
        },
      );
      if (res?.layoutMeta) {
        setLayoutMeta({
          locked: Boolean(res.layoutMeta.locked),
          version: Number(res.layoutMeta.version || layoutMeta.version),
        });
      } else {
        setLayoutMeta((prev) => ({ ...prev, locked: nextLocked }));
      }
      notify(
        nextLocked
          ? txt(lang, "Floor layout locked.", "تم قفل مخطط الصالة.")
          : txt(lang, "Floor layout unlocked.", "تم فتح قفل مخطط الصالة."),
        "success",
      );
      await load();
    } catch (error) {
      const err = error as ApiErrorLike;
      notify(
        err?.message || txt(lang, "Could not update layout lock.", "تعذر تحديث قفل المخطط."),
        "error",
      );
    } finally {
      setLayoutBusy(false);
    }
  };

  const toggleEditLayoutMode = () => {
    if (!canEditTables) return;
    if (!editLayoutMode) {
      const initial: LayoutDraftMap = {};
      floorPlanTables.forEach((t) => {
        if (t.backendId !== undefined) {
          const hasCustom = customPositionedIds.has(t.backendId);
          const sceneSlot = getCafeSceneSlot(t.tableNumber ?? t.id);
          initial[t.backendId] = {
            posX: hasCustom ? t.xPercent : sceneSlot.x,
            posY: hasCustom ? t.yPercent : sceneSlot.y,
            rotation: t.rotation ?? 0,
            type: t.type,
            locked: Boolean(t.locked),
          };
        }
      });
      setDraftPositions(initial);
      setEditLayoutMode(true);
    } else {
      setEditLayoutMode(false);
    }
  };

  const saveTableLayout = async () => {
    if (!canEditTables) return;
    if (layoutAutoSaveTimerRef.current !== null) {
      window.clearTimeout(layoutAutoSaveTimerRef.current);
      layoutAutoSaveTimerRef.current = null;
    }
    setLayoutBusy(true);
    try {
      const currentMeta = layoutMetaRef.current;
      const positions = Object.entries(draftPositions).map(([idStr, coords]) => ({
        id: Number(idStr),
        posX: coords.posX,
        posY: coords.posY,
        rotation: coords.rotation,
        tableType: coords.type,
        locked: coords.locked,
      }));
      const res = await api<{ layoutMeta?: { locked?: boolean; version?: number } }>(
        "/api/public/cafe/tables/layout",
        {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            action: "save",
            positions,
            expectedLayoutVersion: currentMeta.version,
          }),
        },
      );
      if (res?.layoutMeta) {
        const nextMeta = {
          locked: Boolean(res.layoutMeta.locked),
          version: Number(res.layoutMeta.version || currentMeta.version + 1),
        };
        layoutMetaRef.current = nextMeta;
        setLayoutMeta(nextMeta);
      }
      notify(txt(lang, "Table layout saved.", "تم حفظ تخطيط الطاولات."), "success");
      setEditLayoutMode(false);
      await Promise.all([refresh(), load()]);
    } catch (error) {
      const err = error as ApiErrorLike;
      notify(
        err?.message || txt(lang, "Could not save table layout.", "تعذر حفظ تخطيط الطاولات."),
        "error",
      );
      void load();
    } finally {
      setLayoutBusy(false);
    }
  };

  const resetTableLayout = async () => {
    if (!canEditTables) return;
    if (layoutAutoSaveTimerRef.current !== null) {
      window.clearTimeout(layoutAutoSaveTimerRef.current);
      layoutAutoSaveTimerRef.current = null;
    }
    setLayoutBusy(true);
    try {
      const res = await api<{ layoutMeta?: { locked?: boolean; version?: number } }>(
        "/api/public/cafe/tables/layout",
        {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ action: "reset" }),
        },
      );
      if (res?.layoutMeta) {
        setLayoutMeta({
          locked: Boolean(res.layoutMeta.locked),
          version: Number(res.layoutMeta.version || layoutMeta.version + 1),
        });
      }
      setDraftPositions({});
      setEditLayoutMode(false);
      notify(
        txt(lang, "Restored default 20-table layout.", "تمت استعادة التخطيط الافتراضي لـ 20 طاولة."),
        "success",
      );
      await Promise.all([refresh(), load()]);
    } catch (error) {
      const err = error as ApiErrorLike;
      notify(
        err?.message || txt(lang, "Could not reset layout.", "تعذر استعادة التخطيط."),
        "error",
      );
    } finally {
      setLayoutBusy(false);
    }
  };

  const handleSaveTableLabel = async (table: CafeTable, nextLabel: string) => {
    if (!canEditTables || table.backendId === undefined) return;
    const rawTable = tables.find((t) => Number(t.id) === table.backendId);
    if (!rawTable) return;
    try {
      await api(`/api/public/cafe/tables/${table.backendId}`, {
        method: "PATCH",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({
          label: nextLabel,
          active: rawTable.active !== false,
          capacity: rawTable.capacity ?? table.seats,
          expectedVersion: Number(rawTable.version || 1),
        }),
      });
      notify(
        txt(lang, `Table updated to ${nextLabel}.`, `تم تحديث اسم الطاولة إلى ${nextLabel}.`),
        "success",
      );
      await Promise.all([refresh(), load()]);
    } catch (error) {
      const err = error as ApiErrorLike;
      notify(
        err?.message || txt(lang, "Could not rename table.", "تعذر تعديل اسم الطاولة."),
        "error",
      );
    }
  };

  const handleAddTableByLabel = async (label: string) => {
    if (!canEditTables) return;
    const trimmed = label.trim();
    if (!trimmed) return;
    const existingNums = tables
      .map((t) => Number(String(t.tableNumber ?? t.label ?? t.id).replace(/\D/g, "")))
      .filter((n) => Number.isFinite(n) && n > 0);
    const nextNum = (existingNums.length ? Math.max(...existingNums) : tables.length) + 1;
    await run(
      () =>
        api("/api/public/cafe/tables", {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ label: trimmed, tableNumber: nextNum, capacity: 4 }),
        }),
      txt(lang, `Table ${trimmed} added.`, `تمت إضافة الطاولة ${trimmed}.`),
    );
  };

  const handleChangeTableStatus = async (
    table: CafeTable,
    nextStatus: "available" | "reserved" | "cleaning" | "unavailable",
    reservation?: TableReservation | null,
  ) => {
    if (table.backendId === undefined) return;
    const tid = table.backendId;
    const rawTable = tables.find((t) => Number(t.id) === tid);
    setReservedTableIds((prev) =>
      nextStatus === "reserved"
        ? prev.includes(tid)
          ? prev
          : [...prev, tid]
        : prev.filter((id) => id !== tid),
    );
    setTables((prev) =>
      prev.map((t) =>
        Number(t.id) === tid
          ? {
              ...t,
              reserved: nextStatus === "reserved",
              statusOverride: nextStatus === "available" ? null : nextStatus,
              reservation:
                nextStatus === "reserved" ? (reservation ?? t.reservation ?? null) : null,
            }
          : t,
      ),
    );
    try {
      await api(`/api/public/cafe/tables/${tid}/status`, {
        method: "PATCH",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({
          statusOverride: nextStatus === "available" ? null : nextStatus,
          reserved: nextStatus === "reserved",
          reservation: nextStatus === "reserved" ? reservation || null : null,
          expectedVersion: rawTable ? Number(rawTable.version || 1) : undefined,
        }),
      });
      notify(
        txt(lang, `Table ${table.label} status updated.`, `تم تحديث حالة الطاولة ${table.label}.`),
        "success",
      );
      await load();
    } catch (error) {
      if (isOfflineTransportError(error)) {
        enqueueSafeOperation({
          kind: "cafe_table_status",
          endpoint: `/api/public/cafe/tables/${tid}/status`,
          method: "PATCH",
          body: {
            statusOverride: nextStatus === "available" ? null : nextStatus,
            reserved: nextStatus === "reserved",
            reservation: nextStatus === "reserved" ? reservation || null : null,
          },
          label: `Table ${table.label} status (${nextStatus})`,
        });
        notify(
          txt(
            lang,
            `Table ${table.label} saved locally and will sync automatically.`,
            `تم حفظ حالة الطاولة ${table.label} وستتم مزامنتها تلقائياً عند عودة الاتصال.`,
          ),
          "warning",
        );
        return;
      }
      const err = error as ApiErrorLike;
      notify(
        err?.message || txt(lang, "Could not update table status.", "تعذر تحديث حالة الطاولة."),
        "error",
      );
      await load();
    }
  };

  const handleTransferOrder = async (table: CafeTable, targetTableId: number) => {
    if (!guardFinancialOnline()) return;
    const orderId = table.orderId || table.order?.id;
    if (!orderId) return;
    setBusy(true);
    try {
      await api(`/api/public/cafe/orders/${orderId}/transfer`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({ targetTableId }),
      });
      if (table.backendId !== undefined) {
        latestServerOrderRef.current.set(table.backendId, null);
        latestOrderByTableRef.current.set(table.backendId, null);
      }
      setSelectedTableId(String(targetTableId));
      notify(
        txt(lang, "Order transferred to target table.", "تم نقل الفاتورة إلى الطاولة المختارة."),
        "success",
      );
      await Promise.all([refresh(), load()]);
    } catch (error) {
      const err = error as ApiErrorLike;
      notify(
        err?.message || txt(lang, "Could not transfer table order.", "تعذر نقل الفاتورة."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleMergeTables = async (sourceTable: CafeTable, targetTableId: number) => {
    if (!guardFinancialOnline() || sourceTable.backendId === undefined) return;
    setBusy(true);
    try {
      await api("/api/public/cafe/tables/merge", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({
          sourceTableId: sourceTable.backendId,
          targetTableId,
        }),
      });
      latestServerOrderRef.current.set(sourceTable.backendId, null);
      latestOrderByTableRef.current.set(sourceTable.backendId, null);
      setSelectedTableId(String(targetTableId));
      notify(
        txt(lang, "Tables merged into a single invoice.", "تم دمج الطاولتين في فاتورة واحدة."),
        "success",
      );
      await Promise.all([refresh(), load()]);
    } catch (error) {
      const err = error as ApiErrorLike;
      notify(err?.message || txt(lang, "Could not merge tables.", "تعذر دمج الطاولات."), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSplitOrder = async (
    table: CafeTable,
    itemIds: string[],
    targetTableId: number | null,
  ) => {
    if (!guardFinancialOnline()) return;
    const orderId = table.orderId || table.order?.id;
    if (!orderId || itemIds.length === 0) return;
    setBusy(true);
    try {
      await api(`/api/public/cafe/orders/${orderId}/split`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({ itemIds, targetTableId }),
      });
      notify(txt(lang, "Invoice split successfully.", "تم تقسيم الفاتورة بنجاح."), "success");
      await Promise.all([refresh(), load()]);
    } catch (error) {
      const err = error as ApiErrorLike;
      notify(
        err?.message || txt(lang, "Could not split invoice.", "تعذر تقسيم الفاتورة."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleReopenOrder = async (orderId: string) => {
    if (!guardFinancialOnline() || !canEditTables) return;
    setBusy(true);
    try {
      await api(`/api/public/cafe/orders/${orderId}/reopen`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
      });
      notify(
        txt(lang, "Invoice reopened on table.", "تمت إعادة فتح الفاتورة على الطاولة."),
        "success",
      );
      await Promise.all([refresh(), load()]);
    } catch (error) {
      const err = error as ApiErrorLike;
      notify(
        err?.message || txt(lang, "Could not reopen invoice.", "تعذر إعادة فتح الفاتورة."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleLoadTableHistory = async (tableId: number): Promise<TableHistoryData | null> => {
    try {
      return await api<TableHistoryData>(`/api/public/cafe/tables/${tableId}/history`);
    } catch {
      return null;
    }
  };

  const handleSaveCharges = async (next: ChargeConfigState) => {
    try {
      const res = await api<{ cafeCharges?: ChargeConfigState }>("/api/public/settings/charges", {
        method: "PATCH",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({
          expectedVersion: Number(next.version ?? chargeConfigState.version ?? 1),
          serviceEnabled: next.serviceEnabled,
          servicePercent: next.servicePercent,
          vatEnabled: next.vatEnabled,
          vatPercent: next.vatPercent,
          kidsVatEnabled: Boolean(next.kidsVatEnabled ?? chargeConfigState.kidsVatEnabled ?? false),
          kidsVatPercent: Number(next.kidsVatPercent ?? chargeConfigState.kidsVatPercent ?? 14),
        }),
      });
      if (res?.cafeCharges) {
        setLocalCharges({
          ...res.cafeCharges,
          kidsVatEnabled: next.kidsVatEnabled ?? chargeConfigState.kidsVatEnabled,
          kidsVatPercent: next.kidsVatPercent ?? chargeConfigState.kidsVatPercent,
        });
      } else {
        setLocalCharges({
          ...next,
          version: Number(chargeConfigState.version ?? 1) + 1,
        });
      }
      notify(
        txt(lang, "Service & VAT settings saved.", "تم حفظ إعدادات الخدمة والضريبة."),
        "success",
      );
      await refresh();
    } catch (error) {
      const err = error as ApiErrorLike;
      notify(
        err?.message || txt(lang, "Could not save charge settings.", "تعذر حفظ إعدادات الضرائب."),
        "error",
      );
    }
  };

  const unreadMessages = useMemo(
    () =>
      ((data.messages || []) as Array<{ unread?: boolean; senderId?: string }>).filter(
        (m) => m.unread && m.senderId !== user.id,
      ).length,
    [data.messages, user.id],
  );

  const formattedTime = useMemo(() => {
    try {
      return new Intl.DateTimeFormat("en-US", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      }).format(nowClock);
    } catch {
      return nowClock.toLocaleTimeString();
    }
  }, [nowClock]);

  const formattedDate = useMemo(() => {
    try {
      return new Intl.DateTimeFormat(isAr ? "ar-EG-u-nu-latn" : "en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(nowClock);
    } catch {
      return nowClock.toLocaleDateString();
    }
  }, [isAr, nowClock]);

  const networkTone =
    network === "online"
      ? "is-online"
      : network === "offline"
        ? "is-offline"
        : "is-pending";

  const itemPhotoById = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const item of allMenuItems) {
      map.set(item.id, resolveMenuItemPhoto(item));
    }
    return map;
  }, [allMenuItems]);

  const currentItems = selectedExistingOrder?.items || [];
  const totalTablesCount = floorPlanTables.length || tables.length;

  const { occupiedTablesCount, availableTablesCount } = useMemo(() => {
    let occ = 0;
    let avail = 0;
    for (const tbl of floorPlanTables) {
      const st = resolveVisualTableState(tbl);
      if (st === "available") avail += 1;
      else if (st === "occupied" || st === "in_progress" || st === "payment_pending") occ += 1;
    }
    return { occupiedTablesCount: occ, availableTablesCount: avail };
  }, [floorPlanTables]);

  const stockAlertCount = useMemo(() => {
    return Object.values(stockByMenuItem).filter(
      (s) => s.tracked && (s.status === "low_stock" || s.status === "out_of_stock"),
    ).length;
  }, [stockByMenuItem]);

  const sortedQuickTables = useMemo(
    () =>
      [...floorPlanTables].sort(
        (a, b) => Number(a.tableNumber ?? a.id) - Number(b.tableNumber ?? b.id),
      ),
    [floorPlanTables],
  );

  const todayRevenueMinor = useMemo(() => {
    const todayKey = new Date().toISOString().slice(0, 10);
    return orders.reduce((sum, o) => {
      if (o.status !== "paid") return sum;
      const d = String(o.createdAt || "").slice(0, 10);
      if (d && d !== todayKey) return sum;
      return sum + Number(o.paidMinor ?? o.totalMinor ?? 0);
    }, 0);
  }, [orders]);

  const shiftElapsedLabel = useMemo(() => {
    const openedIso = selectedShift?.openedAt;
    if (!openedIso) return isAr ? "مغلقة" : "Closed";
    const ms = Date.parse(openedIso);
    if (!Number.isFinite(ms)) return isAr ? "مفتوحة" : "Open";
    const mins = Math.max(0, Math.floor((nowClock.getTime() - ms) / 60_000));
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return isAr ? `${h} س ${m} د` : `${h}h ${m}m`;
  }, [selectedShift?.openedAt, nowClock, isAr]);

  const selectedElapsedLabel = useMemo(() => {
    const iso = selectedExistingOrder?.createdAt;
    if (!iso) return null;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return null;
    const mins = Math.max(0, Math.floor((nowClock.getTime() - ms) / 60_000));
    if (mins < 1) return isAr ? "الآن" : "just now";
    if (mins < 60) return isAr ? `${mins} دقيقة` : `${mins}m`;
    return isAr ? `${Math.floor(mins / 60)} س ${mins % 60} د` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
  }, [selectedExistingOrder?.createdAt, nowClock, isAr]);

  const selectedVisualState = selectedFloorTable ? resolveVisualTableState(selectedFloorTable) : "available";
  const selectedVisualMeta = TABLE_VISUAL_STATE_META[selectedVisualState];

  return (
    <div
      className={`pp-cafe-pos-root${dark ? " is-dark" : " is-light"}`}
      dir={isAr ? "rtl" : "ltr"}
    >
      {/* Full-Bleed Architectural 3D Café Floor Plan */}
      <CafePosStage
        tables={floorPlanTables}
        selectedTableId={selectedTableId || null}
        lang={isAr ? "ar" : "en"}
        dark={dark}
        fmt={fmt}
        currency={currency}
        editLayoutMode={editLayoutMode}
        customPositionedIds={customPositionedIds}
        onSelectTable={handleSelectFloorTable}
        onClearSelection={() => {
          setSelectedTableId("");
          setInvoicePopupOpen(false);
        }}
        onMoveTablePosition={handleMoveTablePosition}
      />

      {/* Layout Edit Mode Floating Bar (management only) */}
      {editLayoutMode && (
        <div
          className="pp-layout-edit-banner"
          role="toolbar"
          aria-label={txt(lang, "Layout editor", "محرر التخطيط")}
        >
          <SlidersHorizontal size={15} />
          <span>{txt(lang, "Drag tables to adjust layout", "اسحب الطاولات لتعديل التخطيط")}</span>
          <button
            type="button"
            className="pp-layout-save-btn"
            disabled={layoutBusy}
            onClick={() => void saveTableLayout()}
          >
            <Save size={14} />
            <span>{txt(lang, "Save Layout", "حفظ التخطيط")}</span>
          </button>
          <button
            type="button"
            className="pp-layout-cancel-btn"
            disabled={layoutBusy}
            onClick={() => setEditLayoutMode(false)}
          >
            <X size={14} />
            <span>{txt(lang, "Cancel", "إلغاء")}</span>
          </button>
        </div>
      )}

      {/* UPPER HEADER — MATCHING LIGHT CREAM & DARK GLASS REFERENCES */}
      <header className="pp-cafe-pos-header" dir="ltr">
        {/* Upper-left PLAYPAUSE Brand & Slogan */}
        <div className="pp-cafe-brand-corner">
          <div className="pp-cafe-brand-row">
            <img src={brandAssets.logoSymbol} alt="PLAYPAUSE" className="pp-cafe-brand-mark" />
            <div className="pp-cafe-brand-stack">
              <span className="pp-cafe-brand-wordmark" dir="ltr">
                <span className="is-play">PLAY</span>
                <span className="is-pause">PAUSE</span>
              </span>
              <small className="pp-cafe-brand-slogan">
                {isAr ? "حيث يلعب الأطفال ويرتاح الآباء" : "Where Kids Play and Parents Pause"}
              </small>
            </div>
          </div>
        </div>

        {/* Upper-right Clock, Live Status, Quick Actions & Profile Pill (Matching IMG_0553 & IMG_0554) */}
        <div className="pp-cafe-topbar-pill">
          <div className="pp-cafe-clock-block">
            <strong className="pp-tabular">{formattedTime}</strong>
            <small className="pp-tabular">{formattedDate}</small>
          </div>

          <button
            type="button"
            className={`pp-cafe-conn-pill ${networkTone}`}
            style={{ cursor: "pointer" }}
            onClick={() => {
              void Promise.all([refresh(), load()]);
            }}
            title={
              network === "online"
                ? txt(lang, "Connected to server — click to sync", "متصل بالخادم — انقر للمزامنة")
                : network === "offline"
                  ? txt(lang, "Offline — click to retry", "غير متصل — انقر لإعادة المحاولة")
                  : txt(lang, "Connecting to server...", "جاري الاتصال بالخادم...")
            }
          >
            {network === "offline" ? <WifiOff size={15} /> : <Wifi size={15} />}
            <span>
              {network === "online"
                ? isAr
                  ? "متصل"
                  : "Online"
                : network === "offline"
                  ? isAr
                    ? "غير متصل"
                    : "Offline"
                  : isAr
                    ? "اتصال…"
                    : "Sync…"}
            </span>
          </button>

          <div className="pp-header-quick-icons" dir="ltr">
            <button
              type="button"
              className="pp-header-icon-btn is-takeaway-cta"
              title={txt(lang, "New Takeaway Order (0% service)", "طلب تيك أواي جديد (بدون خدمة)")}
              aria-label={txt(lang, "New Takeaway Order", "طلب تيك أواي")}
              onClick={handleOpenTakeawayPopup}
            >
              <ShoppingBag size={16} strokeWidth={2.2} />
            </button>

            <button
              type="button"
              className="pp-header-icon-btn"
              title={txt(lang, "Quick Search", "بحث سريع")}
              aria-label={txt(lang, "Quick Search", "بحث سريع")}
              onClick={() => setActivePopup("search")}
            >
              <Search size={16} strokeWidth={2.2} />
            </button>

            <button
              type="button"
              className={`pp-header-icon-btn${activePopup === "ai" ? " is-active" : ""}`}
              title={txt(lang, "AI Shift Insights", "رؤى الذكاء الاصطناعي")}
              aria-label={txt(lang, "AI Shift Insights", "رؤى الذكاء الاصطناعي")}
              onClick={() => setActivePopup((c) => (c === "ai" ? "none" : "ai"))}
            >
              <Sparkles size={16} strokeWidth={2.2} />
            </button>

            {canEditTables && (
              <button
                type="button"
                className={`pp-header-icon-btn${activePopup === "customize" || editLayoutMode ? " is-active" : ""}`}
                title={txt(lang, "Customize Floor Plan", "تخصيص مخطط الطاولات")}
                aria-label={txt(lang, "Customize Floor Plan", "تخصيص المخطط")}
                onClick={() => setActivePopup((c) => (c === "customize" ? "none" : "customize"))}
              >
                <SlidersHorizontal size={16} strokeWidth={2.2} />
              </button>
            )}

            {onToggleDark && (
              <button
                type="button"
                className="pp-header-icon-btn"
                title={
                  dark
                    ? txt(lang, "Switch to Light Theme", "التبديل للوضع الفاتح")
                    : txt(lang, "Switch to Dark Theme", "التبديل للوضع الداكن")
                }
                aria-label={txt(lang, "Toggle theme", "تبديل المظهر")}
                onClick={onToggleDark}
              >
                {dark ? <Sun size={16} strokeWidth={2.2} /> : <Moon size={16} strokeWidth={2.2} />}
              </button>
            )}

            <button
              type="button"
              className="pp-header-icon-btn"
              title={txt(lang, "Settings", "الإعدادات")}
              aria-label={txt(lang, "Settings", "الإعدادات")}
              onClick={() => setActivePopup((c) => (c === "settings" ? "none" : "settings"))}
            >
              <Settings size={16} strokeWidth={2.2} />
            </button>

            <div className="pp-cafe-notif-anchor" ref={notifRef}>
              <button
                type="button"
                className="pp-header-icon-btn"
                title={txt(lang, "Notifications", "التنبيهات")}
                aria-label={txt(lang, "Notifications", "التنبيهات")}
                aria-expanded={notificationsOpen}
                onClick={() => setNotificationsOpen((v) => !v)}
              >
                <Bell size={16} strokeWidth={2.2} />
                {(stockAlertCount + activeOrderList.length > 0) && (
                  <i className="pp-header-icon-badge pp-tabular">
                    {Math.min(stockAlertCount + activeOrderList.length, 99)}
                  </i>
                )}
              </button>
              {notificationsOpen && (
                <div className="pp-cafe-notif-popover" dir={isAr ? "rtl" : "ltr"} role="menu">
                  <div className="pp-notif-head">
                    <strong>{txt(lang, "Live Alerts", "التنبيهات الحية")}</strong>
                    <small className="pp-tabular">
                      {stockAlertCount + activeOrderList.length}
                    </small>
                  </div>
                  <div className="pp-notif-list">
                    <button
                      type="button"
                      className="pp-notif-item"
                      onClick={() => {
                        setNotificationsOpen(false);
                        setActivePopup("orders");
                      }}
                    >
                      <ReceiptText size={15} />
                      <div>
                        <strong>
                          {isAr
                            ? `${activeOrderList.length} طلبات نشطة`
                            : `${activeOrderList.length} Active Orders`}
                        </strong>
                        <small>
                          {isAr ? "اضغط لعرض الفواتير المفتوحة" : "Tap to inspect open invoices"}
                        </small>
                      </div>
                    </button>
                    <button
                      type="button"
                      className={`pp-notif-item${stockAlertCount > 0 ? " is-warn" : ""}`}
                      onClick={() => {
                        setNotificationsOpen(false);
                        setActivePopup("ai");
                      }}
                    >
                      <AlertTriangle size={15} />
                      <div>
                        <strong>
                          {isAr
                            ? `${stockAlertCount} تنبيهات مخزون وصفات`
                            : `${stockAlertCount} Low-Stock Recipe Alerts`}
                        </strong>
                        <small>
                          {isAr
                            ? `خسائر الهدر: ${fmt(stockStatus?.wasteSummary?.totalLossMinor ?? 0)}`
                            : `Waste loss: ${fmt(stockStatus?.wasteSummary?.totalLossMinor ?? 0)}`}
                        </small>
                      </div>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="pp-cafe-profile-anchor" ref={profileRef}>
            <button
              type="button"
              className="pp-cafe-profile-btn"
              aria-label={txt(lang, "User profile & menu", "حساب المستخدم والقائمة")}
              aria-expanded={profileOpen}
              onClick={() => setProfileOpen((v) => !v)}
            >
              <span className="pp-cafe-profile-avatar-mini">
                <UserIcon size={15} strokeWidth={2.2} />
              </span>
              <span className="pp-cafe-profile-meta">
                <strong>{user.name}</strong>
                <small>{text(user.role)}</small>
              </span>
            </button>

            {profileOpen && (
              <div
                className="pp-cafe-profile-popover"
                role="menu"
                dir={isAr ? "rtl" : "ltr"}
              >
                <div className="pp-cafe-profile-head">
                  <span className="pp-cafe-profile-avatar">
                    <UserIcon size={18} />
                  </span>
                  <div>
                    <strong>{user.name}</strong>
                    <small>{text(user.role)}</small>
                  </div>
                </div>

                <div className="pp-cafe-profile-divider" />

                {onOpenLauncher && (
                  <button
                    type="button"
                    className="pp-cafe-profile-item"
                    onClick={() => {
                      setProfileOpen(false);
                      onOpenLauncher();
                    }}
                  >
                    <Grid size={15} />
                    <span>{txt(lang, "PLAYPAUSE OS Modules", "وحدات النظام")}</span>
                  </button>
                )}

                {onToggleLang && (
                  <button
                    type="button"
                    className="pp-cafe-profile-item"
                    onClick={() => {
                      setProfileOpen(false);
                      onToggleLang();
                    }}
                  >
                    <RefreshCw size={15} />
                    <span>{isAr ? "Switch to English" : "التبديل للعربية"}</span>
                  </button>
                )}

                {onToggleDark && (
                  <button
                    type="button"
                    className="pp-cafe-profile-item"
                    onClick={() => {
                      setProfileOpen(false);
                      onToggleDark();
                    }}
                  >
                    {dark ? <Sun size={15} /> : <Moon size={15} />}
                    <span>
                      {dark
                        ? txt(lang, "Light Theme", "الوضع الفاتح")
                        : txt(lang, "Dark Theme", "الوضع الداكن")}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  className="pp-cafe-profile-item"
                  onClick={() => {
                    setProfileOpen(false);
                    void load();
                    void refresh();
                  }}
                >
                  <RefreshCw size={15} />
                  <span>{txt(lang, "Sync Live Data", "مزامنة البيانات")}</span>
                </button>

                <div className="pp-cafe-profile-divider" />

                {onLock && (
                  <button
                    type="button"
                    className="pp-cafe-profile-item"
                    onClick={() => {
                      setProfileOpen(false);
                      onLock();
                    }}
                  >
                    <Lock size={15} />
                    <span>{txt(lang, "Lock Screen", "قفل الشاشة")}</span>
                  </button>
                )}

                {onLogout && (
                  <button
                    type="button"
                    className="pp-cafe-profile-item is-danger"
                    onClick={() => {
                      setProfileOpen(false);
                      onLogout();
                    }}
                  >
                    <LogOut size={15} />
                    <span>{txt(lang, "Logout", "تسجيل الخروج")}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {onLock && (
            <button
              type="button"
              className="pp-header-icon-btn"
              title={txt(lang, "Lock Screen", "قفل الشاشة")}
              aria-label={txt(lang, "Lock Screen", "قفل الشاشة")}
              onClick={onLock}
            >
              <Lock size={16} strokeWidth={2.2} />
            </button>
          )}
        </div>
      </header>

      {/* Subtle Sync Error Banner if API refresh failed */}
      {loadError && (
        <div className="pp-cafe-error-toast" role="alert">
          <span>{loadError}</span>
          <button type="button" onClick={() => void load()}>
            <RefreshCw size={13} />
          </button>
        </div>
      )}

      {/* Docked sidebars removed — floor plan stays 100% open underneath popups (IMG_0553 / IMG_0554) */}

      {/* INTERACTIVE INVOICE POPUP MODAL — OPENS ON TABLE CLICK, TAKEAWAY, OR ORDER CARD */}
      <CafeGlassPopup
        open={invoicePopupOpen && activePopup === "none"}
        onClose={() => setInvoicePopupOpen(false)}
        dir={isAr ? "rtl" : "ltr"}
        size="xl"
        icon={
          invoiceMode === "takeaway" || (selectedExistingOrder?.orderType === "takeaway") ? (
            <ShoppingBag size={20} />
          ) : (
            <ReceiptText size={20} />
          )
        }
        title={
          invoiceMode === "takeaway" && !selectedTable
            ? isAr
              ? `طلب تيك أواي ${selectedExistingOrder?.takeawayNumber || "جديد"}`
              : `Takeaway Order ${selectedExistingOrder?.takeawayNumber || "New"}`
            : selectedTable
              ? isAr
                ? `فاتورة طاولة ${tableDisplayNumber(selectedTable)}`
                : `Table ${tableDisplayNumber(selectedTable)} Invoice`
              : txt(lang, "Invoice", "الفاتورة")
        }
        subtitle={
          selectedExistingOrder
            ? `${selectedExistingOrder.invoiceNumber || shortInvoiceLabel(selectedExistingOrder)} · ${
                selectedExistingOrder.cashierName || user.name
              }${selectedElapsedLabel ? ` · ${selectedElapsedLabel}` : ""}`
            : selectedTable
              ? `${selectedTable.capacity ?? 4} ${isAr ? "مقاعد" : "seats"} · ${
                  isAr ? selectedVisualMeta.ar : selectedVisualMeta.en
                }`
              : isAr
                ? "0% رسوم خدمة للطلبات الخارجية (تيك أواي)"
                : "0% service charge applied to Takeaway orders"
        }
        headerExtra={
          <div className="pp-invoice-type-switch" role="group" aria-label={txt(lang, "Order Type", "نوع الطلب")}>
            <button
              type="button"
              disabled={switchingOrderType}
              className={invoiceMode === "dine_in" ? "is-active" : ""}
              onClick={() => void handleToggleOrderType("dine_in")}
            >
              <Table2 size={13} />
              <span>{isAr ? "صالة" : "Dine-in"}</span>
            </button>
            <button
              type="button"
              disabled={switchingOrderType}
              className={`is-takeaway${invoiceMode === "takeaway" ? " is-active" : ""}`}
              onClick={() => void handleToggleOrderType("takeaway")}
            >
              <ShoppingBag size={13} />
              <span>{isAr ? "تيك أواي (0% خدمة)" : "Takeaway (0% svc)"}</span>
            </button>
          </div>
        }
      >
        <div className="pp-invoice-modal-grid">
          {selectedTable && (
            <div className="pp-invoice-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={drawerTab === "invoice"}
                className={drawerTab === "invoice" ? "is-active" : ""}
                onClick={() => setDrawerTab("invoice")}
              >
                <ReceiptText size={14} />
                <span>{txt(lang, "Invoice", "الفاتورة")}</span>
                {currentItems.length > 0 && <b className="pp-tabular">{currentItems.length}</b>}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={drawerTab === "table"}
                className={drawerTab === "table" ? "is-active" : ""}
                onClick={() => setDrawerTab("table")}
              >
                <Settings size={14} />
                <span>{txt(lang, "Table Actions", "إدارة الطاولة")}</span>
              </button>
            </div>
          )}

          {drawerTab === "invoice" || !selectedTable ? (
            <div className="pp-invoice-body is-popup-modal">
              {!selectedShift && (
                <div className="pp-invoice-shift-warn">
                  <span>{txt(lang, "Café shift is closed.", "وردية المقهى مغلقة حالياً.")}</span>
                  <button type="button" onClick={() => setActivePopup("shift")}>
                    {txt(lang, "Open Shift", "فتح الوردية")}
                  </button>
                </div>
              )}

              {/* Takeaway customer details bar */}
              {invoiceMode === "takeaway" && (
                <div className="pp-takeaway-customer-bar">
                  <label>
                    <span>{isAr ? "اسم العميل (اختياري)" : "Customer Name (optional)"}</span>
                    <input
                      type="text"
                      value={takeawayCustomerName}
                      onChange={(e) => setTakeawayCustomerName(e.target.value)}
                      placeholder={isAr ? "مثال: أحمد" : "e.g. Omar"}
                      maxLength={120}
                    />
                  </label>
                  <label>
                    <span>{isAr ? "رقم الهاتف (اختياري)" : "Phone (optional)"}</span>
                    <input
                      type="tel"
                      value={takeawayCustomerPhone}
                      onChange={(e) => setTakeawayCustomerPhone(e.target.value)}
                      placeholder="01xxxxxxxxx"
                      maxLength={40}
                    />
                  </label>
                  <div className="pp-takeaway-zero-svc-badge">
                    <CheckCircle2 size={14} />
                    <span>{isAr ? "رسوم الخدمة: 0% معفى تلقائياً" : "Service Charge: 0% Auto-Excluded"}</span>
                  </div>
                </div>
              )}

              <div className="pp-invoice-items-scroll is-enlarged">
                {currentItems.length === 0 ? (
                  <div className="pp-invoice-empty">
                    <Coffee size={34} />
                    <strong>{txt(lang, "No items yet", "لا توجد أصناف بعد")}</strong>
                    <small>
                      {txt(
                        lang,
                        "Tap '+ Add Item' below to start adding menu items.",
                        "اضغط «+ إضافة صنف» بالأسفل لإضافة الأصناف للفاتورة.",
                      )}
                    </small>
                  </div>
                ) : (
                  currentItems.map((line) => {
                    const photoUrl = line.menuItemId ? itemPhotoById.get(line.menuItemId) || null : null;
                    const displayName = isAr ? line.nameAr || line.name : line.name;
                    const unitMinor = Number(
                      line.unitMinor ?? Math.round(Number(line.lineMinor || 0) / Math.max(1, line.quantity)),
                    );
                    const lineStock = line.menuItemId ? stockByMenuItem[line.menuItemId] : undefined;
                    return (
                      <div key={line.id} className="pp-invoice-line-card">
                        <div className="pp-invoice-line-thumb">
                          {photoUrl ? (
                            <img
                              src={photoUrl}
                              alt={displayName}
                              className={isPaddedMenuPhoto(photoUrl) ? "pp-menu-crop" : undefined}
                            />
                          ) : (
                            <Coffee size={18} />
                          )}
                        </div>
                        <div className="pp-invoice-line-info">
                          <strong>
                            {displayName}{" "}
                            <span className="pp-tabular pp-line-qty-chip">×{line.quantity}</span>
                          </strong>
                          {line.modifiers && line.modifiers.length > 0 && (
                            <span className="pp-invoice-line-mods">
                              {line.modifiers.map((m) => m.name).join(" · ")}
                            </span>
                          )}
                          {line.notes && (
                            <span className="pp-invoice-line-note">{line.notes}</span>
                          )}
                          {lineStock &&
                            lineStock.tracked &&
                            lineStock.producibleCount !== null &&
                            lineStock.producibleCount <= 3 && (
                              <span className="pp-invoice-line-stock-warn">
                                <AlertTriangle size={10} />{" "}
                                {lineStock.producibleCount <= 0
                                  ? isAr
                                    ? `نفد ${lineStock.bottleneckIngredient || "المكون"}`
                                    : `${lineStock.bottleneckIngredient || "Stock"} depleted`
                                  : isAr
                                    ? `متبقي ${lineStock.producibleCount} فقط`
                                    : `${lineStock.producibleCount} left`}
                              </span>
                            )}
                          <div className="pp-invoice-qty-row">
                            <button
                              type="button"
                              aria-label={txt(lang, "Decrease quantity", "إنقاص الكمية")}
                              disabled={busy || !selectedExistingOrder}
                              onClick={() =>
                                selectedExistingOrder &&
                                updateLineQtyOptimistic(selectedExistingOrder, line, -1)
                              }
                            >
                              <Minus size={12} />
                            </button>
                            <span className="pp-tabular">{line.quantity}</span>
                            <button
                              type="button"
                              aria-label={txt(lang, "Increase quantity", "زيادة الكمية")}
                              disabled={busy || !selectedExistingOrder}
                              onClick={() =>
                                selectedExistingOrder &&
                                updateLineQtyOptimistic(selectedExistingOrder, line, 1)
                              }
                            >
                              <Plus size={12} />
                            </button>
                            <button
                              type="button"
                              className="is-trash"
                              aria-label={txt(lang, "Remove item", "حذف الصنف")}
                              disabled={busy || !selectedExistingOrder}
                              onClick={() =>
                                selectedExistingOrder &&
                                removeLineOptimistic(selectedExistingOrder, line)
                              }
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                        <div className="pp-invoice-line-side">
                          <small className="pp-tabular" dir="ltr">
                            {fmt(unitMinor)} / {isAr ? "وحدة" : "unit"}
                          </small>
                          <b className="pp-tabular" dir="ltr">
                            {fmt(Number(line.lineMinor ?? unitMinor * line.quantity))}
                          </b>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="pp-invoice-notes-box">
                <input
                  type="text"
                  value={orderNotesDraft}
                  onChange={(e) => setOrderNotesDraft(e.target.value)}
                  onBlur={() => void persistOrderNotes()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  maxLength={500}
                  placeholder={txt(lang, "Order notes (optional)...", "ملاحظات الفاتورة (اختياري)...")}
                />
                {savingNotes && <small>{txt(lang, "Saving...", "حفظ...")}</small>}
              </div>

              {selectedExistingOrder && (
                <div className="pp-invoice-totals-box">
                  <div className="pp-tot-row">
                    <span>{txt(lang, "Subtotal", "المجموع الفرعي")}</span>
                    <b className="pp-tabular" dir="ltr">
                      {fmt(Number(selectedExistingOrder.subtotalMinor ?? selectedExistingOrder.totalMinor))}
                    </b>
                  </div>
                  {Number(selectedExistingOrder.discountMinor ?? 0) > 0 && (
                    <div className="pp-tot-row">
                      <span>{txt(lang, "Discount", "الخصم")}</span>
                      <b className="pp-tabular" dir="ltr">
                        -{fmt(Number(selectedExistingOrder.discountMinor ?? 0))}
                      </b>
                    </div>
                  )}
                  <div className="pp-tot-row">
                    <span>
                      {selectedExistingOrder.orderType === "takeaway" || invoiceMode === "takeaway"
                        ? txt(lang, "Service (0% Takeaway)", "خدمة (0% تيك أواي)")
                        : txt(
                            lang,
                            `Service (${selectedExistingOrder.serviceChargePercent ?? chargeConfigState.servicePercent}%)`,
                            `خدمة (${selectedExistingOrder.serviceChargePercent ?? chargeConfigState.servicePercent}%)`,
                          )}
                    </span>
                    <b className="pp-tabular" dir="ltr">
                      {fmt(
                        selectedExistingOrder.orderType === "takeaway" || invoiceMode === "takeaway"
                          ? 0
                          : Number(selectedExistingOrder.serviceChargeMinor ?? 0),
                      )}
                    </b>
                  </div>
                  {(selectedExistingOrder.vatEnabled ?? chargeConfigState.vatEnabled) && (
                    <div className="pp-tot-row">
                      <span>
                        {txt(
                          lang,
                          `VAT (${selectedExistingOrder.vatPercent ?? chargeConfigState.vatPercent}%)`,
                          `ضريبة القيمة المضافة (${selectedExistingOrder.vatPercent ?? chargeConfigState.vatPercent}%)`,
                        )}
                      </span>
                      <b className="pp-tabular" dir="ltr">
                        {fmt(Number(selectedExistingOrder.vatMinor ?? 0))}
                      </b>
                    </div>
                  )}
                  <div className="pp-tot-row is-grand">
                    <span>{txt(lang, "Total", "الإجمالي")}</span>
                    <strong className="pp-tabular" dir="ltr">
                      {fmt(selectedExistingOrder.totalMinor)}
                    </strong>
                  </div>
                  {Number(selectedExistingOrder.paidMinor ?? 0) > 0 && (
                    <div className="pp-tot-row is-due">
                      <span>{txt(lang, "Balance Due", "المتبقي للدفع")}</span>
                      <strong className="pp-tabular" dir="ltr">
                        {fmt(Number(selectedExistingOrder.dueMinor ?? selectedExistingOrder.totalMinor))}
                      </strong>
                    </div>
                  )}
                </div>
              )}

              <div className="pp-invoice-actions-box">
                <div className="pp-invoice-semantic-grid">
                  <button
                    type="button"
                    className="pp-sem-btn is-green"
                    onClick={() => setActivePopup("menu")}
                  >
                    <Plus size={14} strokeWidth={2.6} />
                    <span>{txt(lang, "Add Item", "إضافة صنف")}</span>
                  </button>

                  <button
                    type="button"
                    className="pp-sem-btn is-amber"
                    disabled={!selectedExistingOrder || currentItems.length === 0 || !selectedTable}
                    onClick={() => setDrawerTab("table")}
                  >
                    <Scissors size={14} strokeWidth={2.3} />
                    <span>{txt(lang, "Split Bill", "تقسيم الفاتورة")}</span>
                  </button>

                  <button
                    type="button"
                    className="pp-sem-btn is-orange"
                    disabled={!selectedExistingOrder}
                    onClick={() =>
                      selectedExistingOrder &&
                      setReceiptPreviewOrder(
                        receiptPreview(selectedExistingOrder, user.name || ""),
                      )
                    }
                  >
                    <Printer size={14} strokeWidth={2.3} />
                    <span>{txt(lang, "Print Bill", "طباعة الفاتورة")}</span>
                  </button>

                  <button
                    type="button"
                    className="pp-sem-btn is-purple"
                    disabled={
                      busy ||
                      !selectedExistingOrder ||
                      Number(selectedExistingOrder.paidMinor ?? 0) > 0
                    }
                    onClick={() =>
                      selectedExistingOrder && setCancelOrder(selectedExistingOrder)
                    }
                  >
                    <Trash2 size={14} strokeWidth={2.3} />
                    <span>{txt(lang, "Cancel Bill", "إلغاء الطلب")}</span>
                  </button>
                </div>

                <button
                  type="button"
                  className="pp-sem-btn is-blue-cta"
                  disabled={
                    busy ||
                    !selectedExistingOrder ||
                    currentItems.length === 0 ||
                    Number(selectedExistingOrder.dueMinor ?? selectedExistingOrder.totalMinor) <= 0
                  }
                  onClick={() => selectedExistingOrder && openPayment(selectedExistingOrder)}
                >
                  <WalletCards size={16} strokeWidth={2.4} />
                  <span>{txt(lang, "Pay Now", "الدفع الآن")}</span>
                </button>
              </div>
            </div>
          ) : selectedFloorTable ? (
            <div className="pp-invoice-table-drawer-wrap">
              <CafeTableInfoDrawer
                table={selectedFloorTable}
                allTables={floorPlanTables}
                lang={isAr ? "ar" : "en"}
                canManageTables={canEditTables}
                formatMoney={(m) => fmt(m)}
                onClose={() => setDrawerTab("invoice")}
                onChangeStatus={(tbl, status, reservation) =>
                  void handleChangeTableStatus(tbl, status, reservation)
                }
                onAddItemForTable={() => setActivePopup("menu")}
                onPrintTableOrder={() => {
                  if (selectedExistingOrder) {
                    setReceiptPreviewOrder(
                      receiptPreview(selectedExistingOrder, user.name || ""),
                    );
                  }
                }}
                onSettleTableOrder={() => {
                  if (selectedExistingOrder) openPayment(selectedExistingOrder);
                }}
                onTransferOrder={handleTransferOrder}
                onMergeTables={handleMergeTables}
                onSplitOrder={handleSplitOrder}
                onReopenOrder={handleReopenOrder}
                onLoadTableHistory={handleLoadTableHistory}
              />
            </div>
          ) : null}
        </div>
      </CafeGlassPopup>

      {/* BOTTOM FLOATING GLASS NAVIGATION DOCK (NO LOGOUT BUTTON) */}
      <nav
        className="pp-cafe-pos-dock"
        dir={isAr ? "rtl" : "ltr"}
        aria-label={isAr ? "شريط تنقل الكافيه" : "Café POS Navigation"}
      >
        <div className="pp-pos-dock-main-group">
          {(onOpenLauncher || onNavigate) && (
            <button
              type="button"
              className="pp-pos-dock-btn"
              onClick={() => {
                if (onOpenLauncher) onOpenLauncher();
                else if (onNavigate) onNavigate("dashboard");
              }}
            >
              <Home size={20} strokeWidth={2} />
              <span>{isAr ? "لوحة التحكم" : "Dashboard"}</span>
            </button>
          )}

          <button
            type="button"
            className={`pp-pos-dock-btn${activePopup === "none" ? " is-active-blue" : ""}`}
            onClick={() => setActivePopup("none")}
          >
            <Table2 size={20} strokeWidth={2.1} />
            <span>{isAr ? "الطاولات" : "Tables"}</span>
          </button>

          <button
            type="button"
            className={`pp-pos-dock-btn${activePopup === "menu" ? " is-active-blue" : ""}`}
            onClick={() => setActivePopup((cur) => (cur === "menu" ? "none" : "menu"))}
          >
            <UtensilsCrossed size={20} strokeWidth={2} />
            <span>{isAr ? "المنيو" : "Menu"}</span>
          </button>

          <button
            type="button"
            className={`pp-pos-dock-btn${activePopup === "orders" ? " is-active-blue" : ""}`}
            onClick={() => setActivePopup((cur) => (cur === "orders" ? "none" : "orders"))}
          >
            <ReceiptText size={20} strokeWidth={2} />
            <span>{isAr ? "الطلبات" : "Orders"}</span>
            {activeOrderList.length > 0 && (
              <i className="pp-dock-count-badge pp-tabular">{activeOrderList.length}</i>
            )}
          </button>

          <button
            type="button"
            className={`pp-pos-dock-btn${activePopup === "reports" ? " is-active-blue" : ""}`}
            onClick={() => setActivePopup((cur) => (cur === "reports" ? "none" : "reports"))}
          >
            <BarChart3 size={20} strokeWidth={2} />
            <span>{isAr ? "التقارير" : "Reports"}</span>
          </button>

          <button
            type="button"
            className={`pp-pos-dock-btn${activePopup === "settings" ? " is-active-blue" : ""}`}
            onClick={() => setActivePopup((cur) => (cur === "settings" ? "none" : "settings"))}
          >
            <Settings size={20} strokeWidth={2} />
            <span>{isAr ? "الإعدادات" : "Settings"}</span>
          </button>
        </div>

        <div className="pp-pos-dock-divider" aria-hidden="true" />

        <button
          type="button"
          className={`pp-pos-dock-shift-btn${activePopup === "shift" ? " is-selected" : ""}`}
          onClick={() => setActivePopup((cur) => (cur === "shift" ? "none" : "shift"))}
        >
          <CheckCircle2 size={18} strokeWidth={2.2} />
          <span className="pp-shift-btn-stack">
            <strong>{isAr ? "ملخص الوردية" : "Shift Summary"}</strong>
            <small className="pp-tabular">{shiftElapsedLabel}</small>
          </span>
        </button>
      </nav>

      {/* LOWER-RIGHT UTILITY CIRCLE BUTTONS: NOTIFICATIONS + PLAYPAUSE CHAT + LOCK (MATCHING IMG_0553/IMG_0554) */}
      <div className="pp-cafe-utility-circles" dir="ltr">
        <button
          type="button"
          className={`pp-cafe-util-circle${notificationsOpen ? " is-open" : ""}`}
          aria-label={txt(lang, "Notifications", "التنبيهات")}
          title={txt(lang, "Notifications", "التنبيهات")}
          onClick={() => setNotificationsOpen((v) => !v)}
        >
          <Bell size={19} strokeWidth={2.2} />
          {stockAlertCount + activeOrderList.length > 0 && (
            <i className="pp-cafe-chat-badge pp-tabular">
              {Math.min(stockAlertCount + activeOrderList.length, 99)}
            </i>
          )}
        </button>

        <button
          type="button"
          className={`pp-cafe-util-circle pp-cafe-chat-btn${unreadMessages > 0 ? " has-unread" : ""}${messengerOpen ? " is-open" : ""}`}
          aria-label={text("messages")}
          aria-expanded={messengerOpen}
          title={isAr ? "التواصل" : "Chat"}
          onClick={() => setMessengerOpen((v) => !v)}
        >
          <img
            src={brandAssets.chatIcon}
            alt={isAr ? "التواصل" : "Chat"}
            className="pp-cafe-chat-img"
            draggable={false}
          />
          {unreadMessages > 0 && (
            <i className="pp-cafe-chat-badge pp-tabular">{Math.min(unreadMessages, 99)}</i>
          )}
        </button>

        {onLock && (
          <button
            type="button"
            className="pp-cafe-util-circle"
            aria-label={txt(lang, "Lock Screen", "قفل الشاشة")}
            title={txt(lang, "Lock Screen", "قفل الشاشة")}
            onClick={onLock}
          >
            <Lock size={19} strokeWidth={2.2} />
          </button>
        )}
      </div>

      {/* Real PLAYPAUSE Communication Dialog (trigger rendered above) */}
      <div className="pp-cafe-messenger-portal">
        <MessengerWidget
          {...props}
          externalOpen={messengerOpen}
          onExternalOpenChange={setMessengerOpen}
          hideTrigger
        />
      </div>

      {/* FLOATING GLASS POPUPS */}
      <CafeMenuPopup
        open={activePopup === "menu"}
        onClose={() => setActivePopup("none")}
        lang={isAr ? "ar" : "en"}
        categories={sortedCategories}
        items={allMenuItems}
        selectedTable={selectedFloorTable}
        activeOrder={selectedExistingOrder}
        stockByMenuItem={stockByMenuItem}
        currency={currency}
        canManageMenu={canManageMenu}
        hasOpenShift={Boolean(selectedShift)}
        fmt={fmt}
        onQuickAdd={handleQuickAdd}
        onAddCustomized={addLineOptimistic}
        onStepProduct={handleStepProduct}
        onOpenMenuManager={
          onNavigate
            ? () => {
                setActivePopup("none");
                onNavigate("menu");
              }
            : undefined
        }
      />

      <CafeOrdersPopup
        open={activePopup === "orders"}
        onClose={() => setActivePopup("none")}
        lang={isAr ? "ar" : "en"}
        dark={dark}
        orders={orders}
        currency={currency}
        canRefund={canRefund}
        canReopen={canEditTables}
        fmt={fmt}
        onSelectOrderTable={(order) => {
          const isTakeaway = order.orderType === "takeaway" || order.tableId == null;
          if (isTakeaway) {
            setSelectedTableId("");
            setActiveTakeawayOrderId(order.id);
            setInvoiceMode("takeaway");
            setTakeawayCustomerName(order.customerName ?? "");
            setTakeawayCustomerPhone(order.customerPhone ?? "");
          } else {
            setSelectedTableId(String(order.tableId));
            setActiveTakeawayOrderId(null);
            setInvoiceMode("dine_in");
          }
          setDrawerTab("invoice");
          setActivePopup("none");
          setInvoicePopupOpen(true);
        }}
        onPayOrder={(order) => {
          openPayment(order as ServerOrder);
        }}
        onPrintOrder={(order) => {
          const snap = receiptPreview(order as ServerOrder, user.name || "");
          setReceiptPreviewOrder(snap);
        }}
        onRefundOrder={(order) => openRefund(order as ServerOrder)}
        onCancelOrder={(order) => setCancelOrder(order as ServerOrder)}
        onReopenOrder={(orderId) => void handleReopenOrder(orderId)}
        onRefresh={() => void Promise.all([refresh(), load()])}
      />

      {/* AI SHIFT INSIGHTS POPUP */}
      <CafeGlassPopup
        open={activePopup === "ai"}
        onClose={() => setActivePopup("none")}
        dir={isAr ? "rtl" : "ltr"}
        size="md"
        icon={<Sparkles size={20} />}
        title={isAr ? "تحليلات ورؤى AI للوردية" : "AI Shift Insights"}
        subtitle={
          isAr
            ? "ملخص المبيعات وحالة الطاولات والمخزون عبر الذكاء الاصطناعي"
            : "Live shift KPIs, table status & recipe stock intelligence"
        }
        headerExtra={
          <button
            type="button"
            className="pp-popup-action-btn"
            disabled={aiLoading}
            onClick={() => void handleGenerateAiInsights()}
          >
            <RefreshCw size={13} className={aiLoading ? "animate-spin" : undefined} />
            <span>
              {aiLoading
                ? isAr
                  ? "جارٍ..."
                  : "..."
                : aiInsights
                  ? isAr
                    ? "تحديث"
                    : "Refresh"
                  : isAr
                    ? "تحليل الآن"
                    : "Analyze"}
            </span>
          </button>
        }
      >
        <div className="pp-ai-modal-stack">
          <div className="pp-overview-stats pp-ai-kpi-grid">
            <div className="pp-overview-stat-row">
              <span>{isAr ? "إجمالي الطاولات" : "Tables"}</span>
              <b className="pp-tabular">{totalTablesCount}</b>
            </div>
            <div className="pp-overview-stat-row">
              <span>{isAr ? "مشغولة" : "Busy"}</span>
              <b className="pp-tabular is-blue">{occupiedTablesCount}</b>
            </div>
            <div className="pp-overview-stat-row">
              <span>{isAr ? "متاحة" : "Free"}</span>
              <b className="pp-tabular is-green">{availableTablesCount}</b>
            </div>
            <div className="pp-overview-stat-row">
              <span>{isAr ? "إيرادات اليوم" : "Today Rev."}</span>
              <b className="pp-tabular pp-overview-rev" dir="ltr">
                {fmt(todayRevenueMinor)}
              </b>
            </div>
          </div>

          <div className="pp-overview-waste-strip">
            <div className={`pp-overview-waste-chip${stockAlertCount > 0 ? " is-warn" : ""}`}>
              <span>{isAr ? "تنبيهات المخزون" : "Stock Alerts"}</span>
              <b className="pp-tabular">{stockAlertCount}</b>
            </div>
            <div className="pp-overview-waste-chip">
              <span>{isAr ? "خسائر الهدر" : "Waste Loss"}</span>
              <b className="pp-tabular" dir="ltr">
                {fmt(stockStatus?.wasteSummary?.totalLossMinor ?? 0)}
              </b>
            </div>
          </div>

          {aiError && <div className="pp-overview-ai-alert">{aiError}</div>}

          {aiInsights ? (
            <div className="pp-overview-ai-content">
              <strong>{aiInsights.headline}</strong>
              <span>{aiInsights.shiftSummary}</span>
              <span>{aiInsights.tableStatusInsight}</span>
              {aiInsights.stockAndWasteAlert && (
                <div className="pp-overview-ai-alert">{aiInsights.stockAndWasteAlert}</div>
              )}
              {aiInsights.recommendations.length > 0 && (
                <ul className="pp-overview-ai-list">
                  {aiInsights.recommendations.map((rec, idx) => (
                    <li key={idx}>{rec}</li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div className="pp-popup-empty">
              <Sparkles size={30} />
              <p>
                {isAr
                  ? "اضغط «تحليل الآن» للحصول على قراءة فورية للوردية والمخزون."
                  : "Tap Analyze for live AI insights across shift, tables, and stock."}
              </p>
            </div>
          )}
        </div>
      </CafeGlassPopup>

      {/* FLOOR PLAN CUSTOMIZER POPUP (MANAGEMENT) */}
      {canEditTables && (
        <CafeGlassPopup
          open={activePopup === "customize"}
          onClose={() => setActivePopup("none")}
          dir={isAr ? "rtl" : "ltr"}
          size="md"
          icon={<SlidersHorizontal size={20} />}
          title={isAr ? "تخصيص مخطط الطاولات (16 طاولة)" : "Floor Plan Editor (16 Tables)"}
          subtitle={
            isAr
              ? "عدّل رقم الطاولة واسمها وموضعها أو فعّل السحب الحر مباشرة على الخريطة"
              : "Adjust table numbers, labels, coordinates, or drag freely on the floor"
          }
        >
          <form className="pp-overview-customize-box" onSubmit={(e) => void handleSaveCustomTable(e)}>
            <label className="pp-customize-field">
              <span>{isAr ? "الطاولة المختارة" : "Target Table"}</span>
              <select
                value={customTableId}
                onChange={(e) => setCustomTableId(e.target.value)}
              >
                {sortedQuickTables.map((tbl) => {
                  const tid = String(tbl.backendId ?? tbl.id);
                  const num = String(tbl.tableNumber ?? tbl.label).replace(
                    /^(?:t|table|طاولة)\s*/i,
                    "",
                  );
                  return (
                    <option key={tbl.id} value={tid}>
                      {isAr ? `طاولة ${num} (${tbl.label})` : `Table ${num} (${tbl.label})`}
                    </option>
                  );
                })}
              </select>
            </label>

            <div className="pp-customize-two-col">
              <label className="pp-customize-field">
                <span>{isAr ? "الرقم" : "Number"}</span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={customNumberDraft}
                  onChange={(e) => setCustomNumberDraft(e.target.value)}
                />
              </label>
              <label className="pp-customize-field">
                <span>{isAr ? "الاسم" : "Label"}</span>
                <input
                  type="text"
                  maxLength={20}
                  value={customLabelDraft}
                  onChange={(e) => setCustomLabelDraft(e.target.value)}
                />
              </label>
            </div>

            <div className="pp-customize-two-col">
              <label className="pp-customize-field">
                <span>{isAr ? "موضع X %" : "Pos X %"}</span>
                <input
                  type="number"
                  min="4"
                  max="96"
                  step="0.1"
                  value={customPosXDraft}
                  onChange={(e) => setCustomPosXDraft(e.target.value)}
                />
              </label>
              <label className="pp-customize-field">
                <span>{isAr ? "موضع Y %" : "Pos Y %"}</span>
                <input
                  type="number"
                  min="25"
                  max="88"
                  step="0.1"
                  value={customPosYDraft}
                  onChange={(e) => setCustomPosYDraft(e.target.value)}
                />
              </label>
            </div>

            <button
              type="submit"
              className="pp-customize-save-btn"
              disabled={savingCustomTable || !customTableId}
            >
              <Save size={12} />
              <span>
                {savingCustomTable
                  ? isAr
                    ? "جاري الحفظ..."
                    : "Saving..."
                  : isAr
                    ? "حفظ الرقم والموضع"
                    : "Save Table"}
              </span>
            </button>

            <div className="pp-customize-btn-row">
              <button
                type="button"
                className={editLayoutMode ? "is-active" : ""}
                disabled={layoutBusy}
                onClick={() => {
                  if (editLayoutMode) void saveTableLayout();
                  else {
                    toggleEditLayoutMode();
                    setActivePopup("none");
                  }
                }}
              >
                <Move size={11} />
                <span>
                  {editLayoutMode
                    ? isAr
                      ? "حفظ السحب"
                      : "Save Drag"
                    : isAr
                      ? "سحب حر على المخطط"
                      : "Drag on Floor"}
                </span>
              </button>
              <button
                type="button"
                disabled={layoutBusy}
                onClick={() => void handleToggleLayoutLock(!layoutMeta.locked)}
              >
                {layoutMeta.locked ? <Unlock size={11} /> : <Lock size={11} />}
                <span>
                  {layoutMeta.locked
                    ? isAr
                      ? "فك القفل"
                      : "Unlock"
                    : isAr
                      ? "قفل التخطيط"
                      : "Lock Layout"}
                </span>
              </button>
            </div>

            <button
              type="button"
              className="pp-customize-btn-row"
              style={{ gridTemplateColumns: "1fr" }}
              disabled={layoutBusy}
              onClick={() => void resetTableLayout()}
            >
              <span>
                <RotateCcw size={11} />{" "}
                {isAr ? "استعادة الـ 16 طاولة الافتراضية" : "Reset 16-Table Default"}
              </span>
            </button>
          </form>
        </CafeGlassPopup>
      )}

      {/* GLOBAL QUICK SEARCH POPUP */}
      <CafeGlassPopup
        open={activePopup === "search"}
        onClose={() => setActivePopup("none")}
        dir={isAr ? "rtl" : "ltr"}
        size="md"
        icon={<Search size={20} />}
        title={isAr ? "بحث سريع" : "Quick Search"}
        subtitle={
          isAr
            ? "ابحث عن طاولة أو فاتورة أو طلب تيك أواي أو صنف"
            : "Search tables, invoices, takeaway orders, or menu items"
        }
      >
        <div className="pp-global-search-wrap">
          <label className="pp-popup-search">
            <Search size={16} />
            <input
              type="text"
              autoFocus
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder={
                isAr ? "اكتب رقم طاولة أو فاتورة أو اسم عميل أو صنف..." : "Table #, invoice #, customer, or item..."
              }
            />
          </label>
          <div className="pp-global-search-results">
            {sortedQuickTables
              .filter((tbl) => {
                const q = globalSearch.trim().toLocaleLowerCase();
                if (!q) return true;
                return `${tbl.tableNumber ?? ""} ${tbl.label}`.toLocaleLowerCase().includes(q);
              })
              .slice(0, 8)
              .map((tbl) => {
                const st = resolveVisualTableState(tbl);
                const meta = TABLE_VISUAL_STATE_META[st];
                const num = String(tbl.tableNumber ?? tbl.label).replace(/^(?:t|table|طاولة)\s*/i, "");
                return (
                  <button
                    key={`s-tbl-${tbl.id}`}
                    type="button"
                    className="pp-overview-table-row"
                    onClick={() => {
                      setActivePopup("none");
                      handleSelectFloorTable(tbl);
                    }}
                  >
                    <span className="pp-overview-row-dot" style={{ backgroundColor: meta.color }} />
                    <strong className="pp-tabular">{isAr ? `طاولة ${num}` : `Table ${num}`}</strong>
                    <small>{isAr ? meta.ar : meta.en}</small>
                  </button>
                );
              })}

            {globalSearch.trim() !== "" &&
              orders
                .filter((o) => {
                  const q = globalSearch.trim().toLocaleLowerCase();
                  return `${o.invoiceNumber || ""} ${o.takeawayNumber || ""} ${o.customerName || ""} ${o.customerPhone || ""} ${o.stationLabel || ""}`
                    .toLocaleLowerCase()
                    .includes(q);
                })
                .slice(0, 6)
                .map((o) => (
                  <button
                    key={`s-ord-${o.id}`}
                    type="button"
                    className="pp-overview-table-row"
                    onClick={() => {
                      setActivePopup("none");
                      if (o.orderType === "takeaway" || o.tableId == null) {
                        setSelectedTableId("");
                        setActiveTakeawayOrderId(o.id);
                        setInvoiceMode("takeaway");
                      } else {
                        setSelectedTableId(String(o.tableId));
                        setActiveTakeawayOrderId(null);
                        setInvoiceMode("dine_in");
                      }
                      setInvoicePopupOpen(true);
                    }}
                  >
                    <ReceiptText size={14} />
                    <strong>
                      {o.orderType === "takeaway" || o.tableId == null
                        ? `${isAr ? "تيك أواي" : "Takeaway"} ${o.takeawayNumber || ""}`
                        : `${isAr ? "فاتورة" : "Invoice"} ${o.invoiceNumber || shortInvoiceLabel(o)}`}
                    </strong>
                    <small className="pp-tabular" dir="ltr">
                      {fmt(o.totalMinor, o.currency || currency)}
                    </small>
                  </button>
                ))}
          </div>
        </div>
      </CafeGlassPopup>

      <CafeReportsPopup
        open={activePopup === "reports"}
        onClose={() => setActivePopup("none")}
        lang={isAr ? "ar" : "en"}
        orders={orders}
        categories={sortedCategories}
        menuItems={allMenuItems}
        tables={floorPlanTables}
        stockStatus={stockStatus}
        currency={currency}
        canViewReports={canViewReports}
        fmt={fmt}
      />

      <CafeShiftSummaryPopup
        open={activePopup === "shift"}
        onClose={() => setActivePopup("none")}
        lang={isAr ? "ar" : "en"}
        user={user}
        activeShift={selectedShift}
        openOrdersCount={activeOrderList.length}
        currency={currency}
        fmt={fmt}
        notify={notify}
        onShiftChanged={async () => {
          await Promise.all([refresh(), load()]);
        }}
      />

      <CafeSettingsPopup
        open={activePopup === "settings"}
        onClose={() => setActivePopup("none")}
        lang={isAr ? "ar" : "en"}
        dark={dark}
        user={user}
        tables={floorPlanTables}
        menuCount={availableItems.length}
        categoryCount={sortedCategories.length}
        usersList={(data.users || []) as Array<{ id: string; name: string; username?: string | null; role: string }>}
        charges={chargeConfigState}
        receiptPaper={receiptPaper}
        layoutLocked={layoutMeta.locked}
        editLayoutMode={editLayoutMode}
        onToggleLang={onToggleLang}
        onToggleDark={onToggleDark}
        onChangePaper={setReceiptPaper}
        onToggleLayoutLock={(locked) => void handleToggleLayoutLock(locked)}
        onToggleEditLayout={() => {
          setActivePopup("none");
          toggleEditLayoutMode();
        }}
        onResetLayout={() => void resetTableLayout()}
        onSaveTableLabel={(tbl, label) => void handleSaveTableLabel(tbl, label)}
        onAddTable={(label) => void handleAddTableByLabel(label)}
        onSaveCharges={handleSaveCharges}
        onOpenMenuManager={
          onNavigate
            ? () => {
                setActivePopup("none");
                onNavigate("menu");
              }
            : undefined
        }
        onOpenTeamManager={
          onNavigate
            ? () => {
                setActivePopup("none");
                onNavigate("team");
              }
            : undefined
        }
        onTestReceipt={() => {
          const sample = selectedExistingOrder
            ? receiptPreview(selectedExistingOrder, user.name || "")
            : {
                status: "preview",
                invoiceNumber: "TEST-001",
                orderId: "test",
                cashierName: user.name || "Cashier",
                tableLabel: "T1",
                currency,
                subtotalMinor: 10000,
                serviceEnabled: chargeConfigState.serviceEnabled,
                serviceRatePercent: chargeConfigState.servicePercent,
                serviceMinor: chargeConfigState.serviceEnabled
                  ? Math.round((10000 * chargeConfigState.servicePercent) / 100)
                  : 0,
                vatEnabled: chargeConfigState.vatEnabled,
                vatRatePercent: chargeConfigState.vatPercent,
                taxMinor: chargeConfigState.vatEnabled
                  ? Math.round((10000 * chargeConfigState.vatPercent) / 100)
                  : 0,
                totalMinor: 10000,
                items: [
                  { id: "sample", name: "Cappuccino", quantity: 1, unitMinor: 10000, lineMinor: 10000 },
                ],
                payments: [],
              };
          setReceiptPreviewOrder(sample);
        }}
      />

      {/* Settlement / Split Payment Modal */}
      {payOrder && (
        <div className="modal-backdrop pp-cafe-top-modal">
          <section
            className="modal-card settlement-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settlement-title"
          >
            <div className="modal-heading">
              <h2 id="settlement-title">
                {txt(lang, "Invoice preview and settlement", "معاينة الفاتورة والتحصيل")}
              </h2>
              <Button kind="quiet" onClick={() => setPayOrder(null)}>
                <X size={17} />
              </Button>
            </div>
            <div className="invoice-preview">
              <div className="receipt-brand">PLAYPAUSE</div>
              <small>{txt(lang, "Café · Invoice preview", "المقهى · معاينة الفاتورة")}</small>
              <div className="receipt-preview-meta">
                <span>
                  {txt(lang, "Table", "الطاولة")}: {payOrder.stationLabel || "—"}
                </span>
                <span>{payOrder.invoiceNumber || `#${String(payOrder.id).slice(0, 10)}`}</span>
              </div>
              {(payOrder.items || []).map((line) => (
                <div className="receipt-preview-line" key={line.id}>
                  <span>
                    {line.quantity}× {isAr ? line.nameAr || line.name : line.name}
                    {line.modifiers?.length ? (
                      <small>{line.modifiers.map((m) => m.name).join(" · ")}</small>
                    ) : null}
                  </span>
                  <b>{fmt(Number(line.lineMinor ?? 0), payOrder.currency || currency)}</b>
                </div>
              ))}
              <div className="receipt-preview-line">
                <span>{txt(lang, "Subtotal", "المجموع الفرعي")}</span>
                <b>{fmt(Number(payOrder.subtotalMinor ?? payOrder.totalMinor), payOrder.currency || currency)}</b>
              </div>
              {Number(payOrder.discountMinor ?? 0) > 0 && (
                <div className="receipt-preview-line">
                  <span>{txt(lang, "Discount", "الخصم")}</span>
                  <b>−{fmt(Number(payOrder.discountMinor ?? 0), payOrder.currency || currency)}</b>
                </div>
              )}
              {payOrder.serviceChargeEnabled && (
                <div className="receipt-preview-line">
                  <span>
                    {txt(
                      lang,
                      `Service charge (${payOrder.serviceChargePercent}%)`,
                      `رسوم الخدمة (${payOrder.serviceChargePercent}٪)`,
                    )}
                  </span>
                  <b>{fmt(Number(payOrder.serviceChargeMinor ?? 0), payOrder.currency || currency)}</b>
                </div>
              )}
              {payOrder.vatEnabled && (
                <div className="receipt-preview-line">
                  <span>
                    {txt(
                      lang,
                      `VAT (${payOrder.vatPercent}%)`,
                      `ضريبة القيمة المضافة (${payOrder.vatPercent}٪)`,
                    )}
                  </span>
                  <b>{fmt(Number(payOrder.vatMinor ?? 0), payOrder.currency || currency)}</b>
                </div>
              )}
              <div className="receipt-preview-line">
                <span>{text("total")}</span>
                <b>{fmt(payOrder.totalMinor, payOrder.currency || currency)}</b>
              </div>
              <div className="receipt-preview-line">
                <span>{text("paid")}</span>
                <b>{fmt(Number(payOrder.paidMinor ?? 0), payOrder.currency || currency)}</b>
              </div>
              <div className="receipt-preview-line receipt-preview-due">
                <span>{text("due")}</span>
                <b>{fmt(Number(payOrder.dueMinor ?? payOrder.totalMinor), payOrder.currency || currency)}</b>
              </div>
            </div>
            <div className="settlement-fields">
              <Field label={`${txt(lang, "Payment amount", "مبلغ الدفع")} (${payOrder.currency || currency})`}>
                <Input
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  value={payAmount}
                  onChange={(event) => setPayAmount(event.target.value)}
                />
              </Field>
              <Field label={text("paymentMethod")}>
                <Select value={payMethod} onChange={(event) => setPayMethod(event.target.value)}>
                  {PAYMENT_METHODS.map((method) => (
                    <option key={method} value={method}>
                      {text(method)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {(() => {
              const dueMinor = Number(payOrder.dueMinor ?? payOrder.totalMinor);
              let amount = -1;
              try {
                amount = moneyMinor(payAmount || "0", payOrder.currency || currency);
              } catch {
                /* invalid */
              }
              const full = amount === dueMinor;
              const partial = amount > 0 && amount < dueMinor;
              return (
                <div className="settlement-actions">
                  {full ? (
                    <>
                      <Button kind="success" disabled={busy} onClick={() => void pay("print")}>
                        <Printer size={15} />
                        {txt(lang, "Print & Complete", "طباعة وإتمام")}
                      </Button>
                      <Button kind="secondary" disabled={busy} onClick={() => void pay("complete")}>
                        {txt(lang, "Complete Without Printing", "إتمام دون طباعة")}
                      </Button>
                    </>
                  ) : partial ? (
                    <Button kind="secondary" disabled={busy} onClick={() => void pay("partial")}>
                      {txt(lang, "Record partial payment", "تسجيل دفع جزئي")}
                    </Button>
                  ) : (
                    <Alert kind="warning">
                      {txt(
                        lang,
                        "Enter a valid amount no greater than the due balance.",
                        "أدخل مبلغاً صحيحاً لا يتجاوز المتبقي.",
                      )}
                    </Alert>
                  )}
                  <Button kind="quiet" disabled={busy} onClick={() => setPayOrder(null)}>
                    {text("cancel")}
                  </Button>
                </div>
              );
            })()}
          </section>
        </div>
      )}

      {/* Thermal Receipt Print Preview Modal */}
      <CafeThermalReceiptModal
        open={Boolean(receiptPreviewOrder)}
        snapshot={
          receiptPreviewOrder ? receiptPreview(receiptPreviewOrder, user.name || "") : null
        }
        lang={isAr ? "ar" : "en"}
        paper={receiptPaper}
        onChangePaper={setReceiptPaper}
        onClose={() => setReceiptPreviewOrder(null)}
        onNotify={notify}
      />

      {/* Refund Modal */}
      {refundOrder && (
        <div className="modal-backdrop pp-cafe-top-modal">
          <form
            className="modal-card"
            role="dialog"
            aria-modal="true"
            onSubmit={(event) => void refund(event)}
          >
            <div className="modal-heading">
              <h2>{txt(lang, "Record refund", "تسجيل استرداد")}</h2>
              <Button kind="quiet" type="button" onClick={() => setRefundOrder(null)}>
                <X size={17} />
              </Button>
            </div>
            <Alert kind="warning">
              {refundOrder.invoiceNumber || refundOrder.id} · {text("paid")}:{" "}
              {fmt(Number(refundOrder.paidMinor ?? 0), refundOrder.currency || currency)}.
            </Alert>
            <Field label={`${text("amount")} (${refundOrder.currency || currency})`}>
              <Input
                type="number"
                min="0.01"
                max={moneyMajorString(Number(refundOrder.paidMinor ?? 0), refundOrder.currency || currency)}
                step="0.01"
                value={refundAmount}
                onChange={(event) => setRefundAmount(event.target.value)}
                required
              />
            </Field>
            <Field label={text("paymentMethod")}>
              <Select
                value={refundMethod}
                onChange={(event) => setRefundMethod(event.target.value)}
              >
                {PAYMENT_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {text(method)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={text("reason")}>
              <Textarea
                value={refundReason}
                onChange={(event) => setRefundReason(event.target.value)}
                maxLength={500}
                required
              />
            </Field>
            <div className="form-actions">
              <Button kind="danger" type="submit" loading={busy}>
                <RotateCcw size={14} />
                {txt(lang, "Save refund", "حفظ الاسترداد")}
              </Button>
              <Button kind="quiet" type="button" onClick={() => setRefundOrder(null)}>
                {text("cancel")}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Cancel Confirmation Modal */}
      {cancelOrder && (
        <div className="modal-backdrop pp-cafe-top-modal">
          <section className="modal-card" role="dialog" aria-modal="true">
            <h2>{txt(lang, "Cancel this invoice?", "إلغاء هذه الفاتورة؟")}</h2>
            <Alert kind="warning">
              {txt(
                lang,
                "The cancelled record remains in history.",
                "ستبقى الفاتورة الملغاة في السجل.",
              )}
            </Alert>
            <div className="form-actions">
              <Button kind="danger" disabled={busy} onClick={() => void confirmCancel()}>
                {text("confirm")}
              </Button>
              <Button kind="quiet" disabled={busy} onClick={() => setCancelOrder(null)}>
                {text("cancel")}
              </Button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
