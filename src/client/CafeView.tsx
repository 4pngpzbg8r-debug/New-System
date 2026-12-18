import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  BarChart3,
  Calendar,
  Check,
  CheckCircle2,
  Clock3,
  Coffee,
  CreditCard,
  Minus,
  Pencil,
  Plus,
  Printer,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShoppingCart,
  Smartphone,
  Table2,
  Trash2,
  UserCheck,
  Wallet,
  WalletCards,
  X,
} from "lucide-react";
import { api, formatMoney, idempotencyKey, moneyMajorString, moneyMinor } from "./api.js";
import {
  brandAssets,
  cafeFloorPlanImage,
  isPaddedMenuPhoto,
  resolveCategoryPhoto,
  resolveMenuItemPhoto,
} from "./assets.js";
import Cafe3DFloorPlan, {
  mapPosTablesTo3DFloor,
  type CafeTable,
  type TableHistoryData,
  type TableReservation,
  type TableSeatingType,
} from "./components/Cafe3DFloorPlan.js";
import { enqueueSafeOperation, isOfflineTransportError } from "./offlineQueue.js";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Select,
  SectionTitle,
  Textarea,
  formatDate,
} from "./components.js";
import {
  KeyedMutationQueue,
  buildOptimisticOrderWithLine,
  buildOptimisticOrderWithQty,
  orderTablesRtlRows,
  sortMenuCategories,
  sortMenuItems,
  type OptimisticChargeConfig,
} from "./posHelpers.js";
import type { ViewProps } from "./types.js";
import { hasPermission } from "../shared/permissions.js";
import {
  cafeReceiptMarkup,
  openReceiptPrint,
  receiptPaperOptions,
  type ReceiptPaper,
} from "./receiptTemplates.js";

const activeStates = ["open", "sent", "preparing", "ready", "served"];
const methods = ["cash", "instapay", "card", "other"];
const RESERVED_STORAGE_KEY = "PLAYPAUSE_CAFE_RESERVED_TABLES";
const txt = (lang: string, en: string, ar: string) => (lang === "ar" ? ar : en);

function printInvoice(snapshot: any, lang: string, paper: ReceiptPaper = "roll") {
  const receiptLang = lang === "ar" ? "ar" : "en";
  return openReceiptPrint(
    cafeReceiptMarkup(snapshot, receiptLang, paper),
    receiptLang === "ar" ? "فاتورة كافيه PLAYPAUSE" : "PLAYPAUSE Café receipt",
    undefined,
    paper,
  );
}

function receiptPreview(order: any, cashierName: string) {
  if (order?.receiptSnapshot) return order.receiptSnapshot;
  if (order?.schemaVersion && order?.orderId) return order;
  return {
    ...order,
    status: "preview",
    invoiceNumber:
      order.invoiceNumber ||
      `PREVIEW-${String(order.id || "")
        .slice(0, 8)
        .toUpperCase()}`,
    orderId: order.id,
    cashierName,
    tableLabel: order.stationLabel,
    serviceEnabled: order.serviceChargeEnabled,
    serviceRatePercent: order.serviceChargePercent,
    serviceMinor: order.serviceChargeMinor,
    vatEnabled: order.vatEnabled,
    vatRatePercent: order.vatPercent,
    taxMinor: order.vatMinor,
    items: order.items || [],
    payments: order.payments || [],
  };
}

function tableDisplayNumber(table: any): string {
  const raw = String(table?.tableNumber ?? table?.label ?? table?.id ?? "").trim();
  const match = raw.match(/^(?:table|طاولة|t)\s*#?\s*(\d+)$/i);
  if (match) return match[1];
  return raw || String(table?.id ?? "");
}

interface CafeProductCardProps {
  product: any;
  photoUrl: string | null;
  cartQty: number;
  displayName: string;
  priceText: string;
  hasOptions: boolean;
  disabled: boolean;
  lang: string;
  onQuickAdd: (product: any) => void;
  onStep: (product: any, delta: number) => void;
  onCustomize: (product: any) => void;
}

const CafeProductCard = memo(function CafeProductCard({
  product,
  photoUrl,
  cartQty,
  displayName,
  priceText,
  hasOptions,
  disabled,
  lang,
  onQuickAdd,
  onStep,
  onCustomize,
}: CafeProductCardProps) {
  return (
    <article
      className={`cafe-product-card cafe-product-card-3d${cartQty > 0 ? " in-cart" : ""}`}
    >
      {cartQty > 0 && (
        <span className="cafe-card-selected-check" aria-hidden="true">
          <Check size={12} strokeWidth={3} />
        </span>
      )}

      {hasOptions && (
        <button
          type="button"
          className="cafe-card-customize-btn"
          title={lang === "ar" ? "تخصيص الحجم أو الإضافات" : "Customize size or add-ons"}
          aria-label={
            lang === "ar" ? `تخصيص ${displayName}` : `Customize ${displayName}`
          }
          onClick={(e) => {
            e.stopPropagation();
            onCustomize(product);
          }}
        >
          <Settings2 size={12} />
        </button>
      )}

      <button
        type="button"
        className="cafe-product-thumb cafe-product-media"
        onClick={() => onQuickAdd(product)}
        aria-label={displayName}
      >
        {photoUrl ? (
          <img
            src={photoUrl}
            alt={displayName}
            loading="lazy"
            decoding="async"
            className={isPaddedMenuPhoto(photoUrl) ? "pp-menu-crop" : undefined}
          />
        ) : (
          <Coffee size={28} />
        )}
      </button>

      <div
        className="cafe-product-info"
        role="button"
        tabIndex={0}
        onClick={() => onQuickAdd(product)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onQuickAdd(product);
          }
        }}
      >
        <b className="cafe-product-title-royal">{displayName}</b>
        <strong className="cafe-product-price-bold">{priceText}</strong>
      </div>

      <div className="cafe-card-stepper">
        <button
          type="button"
          aria-label={`Remove one ${displayName}`}
          disabled={disabled || cartQty === 0}
          onClick={() => onStep(product, -1)}
        >
          <Minus size={12} />
        </button>
        <b>{cartQty || 0}</b>
        <button
          type="button"
          aria-label={`Add one ${displayName}`}
          disabled={disabled}
          onClick={() => onStep(product, 1)}
        >
          <Plus size={12} />
        </button>
      </div>
    </article>
  );
});

export function CafeView({
  user,
  data,
  lang,
  text,
  network,
  refresh,
  notify,
  onNavigate,
}: ViewProps) {
  const available = useMemo(
    () => (data.menu?.items || []).filter((item: any) => item.active),
    [data.menu?.items],
  );
  const categories = data.menu?.categories || [];
  const [tables, setTables] = useState<any[]>(data.tables || data.bootstrap?.cafeTables || []);
  const [orders, setOrders] = useState<any[]>(data.orders || []);
  const [selectedTableId, setSelectedTableId] = useState<string>("");
  const [selectedTableOrder, setSelectedTableOrder] = useState<any>(null);
  const [reservedTableIds, setReservedTableIds] = useState<number[]>([]);
  const [reservedLoaded, setReservedLoaded] = useState(false);

  // Live header clock
  const [nowClock, setNowClock] = useState<Date>(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNowClock(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Layout editor state for management
  const [editLayoutMode, setEditLayoutMode] = useState(false);
  const [layoutMeta, setLayoutMeta] = useState<{ locked: boolean; version: number }>({
    locked: false,
    version: 1,
  });
  const [draftPositions, setDraftPositions] = useState<
    Record<
      number,
      {
        posX: number;
        posY: number;
        rotation?: number;
        type?: TableSeatingType;
        locked?: boolean;
      }
    >
  >({});
  const [layoutBusy, setLayoutBusy] = useState(false);

  // Variant/Add-on option popup for products with modifiers or custom note
  const [optionItem, setOptionItem] = useState<any>(null);
  const [variant, setVariant] = useState("");
  const [addons, setAddons] = useState<string[]>([]);
  const [itemQty, setItemQty] = useState("1");
  const [itemNotes, setItemNotes] = useState("");

  // Editable invoice-level notes (synced to backend on blur/save)
  const [orderNotesDraft, setOrderNotesDraft] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);
  const preOrderNotesByTableRef = useRef<Map<number, string>>(new Map());

  // Settlement, Receipt, Refund, Cancel, Table Settings & Shift Summary modals
  const [showTableSettings, setShowTableSettings] = useState(false);
  const [showShiftSummary, setShowShiftSummary] = useState(false);
  const [shiftSummaryData, setShiftSummaryData] = useState<any>(null);
  const [shiftSummaryLoading, setShiftSummaryLoading] = useState(false);
  const [payOrder, setPayOrder] = useState<any>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("cash");
  const [receiptPreviewOrder, setReceiptPreviewOrder] = useState<any>(null);
  const [receiptPaper, setReceiptPaper] = useState<ReceiptPaper>("roll");
  const [refundOrder, setRefundOrder] = useState<any>(null);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [refundMethod, setRefundMethod] = useState("cash");
  const [cancelOrder, setCancelOrder] = useState<any>(null);

  const [newTableLabel, setNewTableLabel] = useState("");
  const [tableNames, setTableNames] = useState<Record<number, string>>({});
  const [menuSearch, setMenuSearch] = useState("");
  const [tableFilter, setTableFilter] = useState<"all" | "free" | "occupied" | "reserved">("all");
  const [category, setCategory] = useState("all");
  const [orderSearch, setOrderSearch] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [showOrdersSection, setShowOrdersSection] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");

  // Zero-lag optimistic queue & authoritative server state refs per table
  const tableQueueRef = useRef(new KeyedMutationQueue());
  const latestOrderByTableRef = useRef<Map<number, any>>(new Map());
  const latestServerOrderRef = useRef<Map<number, any>>(new Map());
  const tempToRealLineIdRef = useRef<Map<string, string>>(new Map());
  const selectedTableIdRef = useRef(selectedTableId);
  selectedTableIdRef.current = selectedTableId;
  const refreshTimerRef = useRef<number | null>(null);
  const ordersSectionRef = useRef<HTMLDivElement | null>(null);
  const menuPanelRef = useRef<HTMLElement | null>(null);
  const notesInputRef = useRef<HTMLTextAreaElement | null>(null);

  const selectedShift = data.shifts.find(
    (shift: any) => shift.area === "cafe" && shift.status === "open",
  );
  const currency = selectedShift?.currency || available[0]?.currency || "EGP";
  const fmt = (amount: number, code = currency) => formatMoney(Number(amount), code, lang);
  const canEditTables = hasPermission(user, "manage_cafe_tables");

  const chargeConfig: OptimisticChargeConfig = useMemo(
    () => ({
      serviceEnabled: Boolean(data.bootstrap?.cafeCharges?.serviceEnabled ?? false),
      servicePercent: Number(data.bootstrap?.cafeCharges?.servicePercent ?? 12),
      vatEnabled: Boolean(data.bootstrap?.cafeCharges?.vatEnabled ?? false),
      vatPercent: Number(data.bootstrap?.cafeCharges?.vatPercent ?? 14),
    }),
    [data.bootstrap?.cafeCharges],
  );

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(RESERVED_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed))
          setReservedTableIds(parsed.filter((n) => Number.isSafeInteger(n)));
      }
    } catch {
      /* storage unavailable */
    }
    setReservedLoaded(true);
  }, []);

  useEffect(() => {
    if (!reservedLoaded) return;
    try {
      window.localStorage.setItem(RESERVED_STORAGE_KEY, JSON.stringify(reservedTableIds));
    } catch {
      /* storage unavailable */
    }
  }, [reservedLoaded, reservedTableIds]);

  const reservedSet = useMemo(() => new Set(reservedTableIds), [reservedTableIds]);

  const toggleReservedTable = (tableId: number) => {
    const nextReserved = !reservedTableIds.includes(tableId);
    setReservedTableIds((prev) =>
      nextReserved ? [...prev, tableId] : prev.filter((id) => id !== tableId),
    );
    const found = tables.find((t: any) => Number(t.id) === tableId);
    if (found && navigator.onLine) {
      void api(`/api/public/cafe/tables/${tableId}/status`, {
        method: "PATCH",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({ reserved: nextReserved, expectedVersion: found.version }),
      })
        .then(() => void load())
        .catch(() => {
          /* local reservation fallback remains active */
        });
    }
  };

  const sortedCategories = useMemo(() => sortMenuCategories(categories), [categories]);

  const categoryMap = useMemo(() => {
    const m = new Map<string, any>();
    for (const c of sortedCategories) m.set(String(c.id), c);
    return m;
  }, [sortedCategories]);

  const categoryPhotoMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const cat of sortedCategories) {
      const catItems = available.filter((i: any) => String(i.categoryId) === String(cat.id));
      m.set(String(cat.id), resolveCategoryPhoto(cat, catItems));
    }
    return m;
  }, [available, sortedCategories]);

  const activeOrderList = useMemo(
    () => orders.filter((order: any) => activeStates.includes(order.status)),
    [orders],
  );

  const filteredMenu = useMemo(() => {
    const query = menuSearch.trim().toLocaleLowerCase();
    const matched = available.filter(
      (item: any) =>
        (category === "all" || String(item.categoryId) === String(category)) &&
        (!query ||
          `${item.name} ${item.nameAr || ""} ${item.description || ""}`
            .toLocaleLowerCase()
            .includes(query)),
    );
    return sortMenuItems(matched, sortedCategories, orders);
  }, [available, category, menuSearch, sortedCategories, orders]);

  const liveTableOrderMap = useMemo(() => {
    const m = new Map<number, any>();
    for (const o of orders) {
      if (o?.tableId && activeStates.includes(o.status)) {
        m.set(Number(o.tableId), o);
      }
    }
    for (const [tid, optOrder] of latestOrderByTableRef.current.entries()) {
      if (optOrder && activeStates.includes(optOrder.status)) {
        m.set(Number(tid), optOrder);
      } else if (optOrder === null) {
        m.delete(Number(tid));
      }
    }
    return m;
  }, [orders, tables]);

  const historyOrderList = useMemo(
    () => orders.filter((order: any) => !activeStates.includes(order.status)),
    [orders],
  );
  const orderList = showHistory ? historyOrderList : activeOrderList;
  const effectiveOrderQuery = (orderSearch || menuSearch).trim().toLocaleLowerCase();
  const filteredOrders = orderList.filter((order: any) => {
    if (!effectiveOrderQuery) return true;
    const itemMatch = (order.items || []).some((l: any) =>
      `${l.name || ""} ${l.nameAr || ""}`.toLocaleLowerCase().includes(effectiveOrderQuery),
    );
    return (
      itemMatch ||
      `${order.id} ${order.stationLabel || ""} ${order.invoiceNumber || ""} ${order.status}`
        .toLocaleLowerCase()
        .includes(effectiveOrderQuery)
    );
  });

  const selectedTable = tables.find((table) => String(table.id) === selectedTableId) || null;
  const selectedExistingOrder = useMemo(() => {
    if (!selectedTableId) return null;
    const tid = Number(selectedTableId);
    const liveRef = latestOrderByTableRef.current.get(tid);
    if (liveRef && activeStates.includes(liveRef.status)) return liveRef;
    if (
      selectedTableOrder &&
      selectedTableOrder.tableId === tid &&
      activeStates.includes(selectedTableOrder.status)
    ) {
      return selectedTableOrder;
    }
    return null;
  }, [selectedTableId, selectedTableOrder, orders]);

  // Keep editable order notes draft synced when switching tables or receiving order updates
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

  // Floor plan status counts
  const floorStats = useMemo(() => {
    const activeTbls = tables.filter((t) => t.active);
    let occupied = 0;
    let reserved = 0;
    let free = 0;
    for (const t of activeTbls) {
      const optOrder = liveTableOrderMap.get(Number(t.id));
      const isOccupied = optOrder
        ? Boolean(activeStates.includes(optOrder.status) && (optOrder.items?.length || 0) > 0)
        : Boolean(t.status === "occupied" || t.occupied);
      if (isOccupied) occupied += 1;
      else if (reservedSet.has(Number(t.id)) || Boolean(t.reserved)) reserved += 1;
      else free += 1;
    }
    return { total: activeTbls.length, occupied, reserved, free };
  }, [liveTableOrderMap, reservedSet, tables]);

  const scheduleBackgroundRefresh = () => {
    if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = window.setTimeout(() => {
      refreshTimerRef.current = null;
      void Promise.all([refresh(), load()]);
    }, 950);
  };

  useEffect(
    () => () => {
      if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
    },
    [],
  );

  const load = async () => {
    try {
      const [orderResult, tableResult] = await Promise.all([
        api<any>("/api/public/cafe/orders"),
        api<any>("/api/public/cafe/tables"),
      ]);
      const nextOrders: any[] = orderResult.orders || [];
      const nextTables: any[] = tableResult.tables || [];

      for (const t of nextTables) {
        const tid = Number(t.id);
        if (tableQueueRef.current.pending(`table:${tid}`) === 0) {
          const matchedOrder =
            (t.activeOrderId ? nextOrders.find((o: any) => o.id === t.activeOrderId) : null) ||
            nextOrders.find((o: any) => Number(o.tableId) === tid && activeStates.includes(o.status)) ||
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
                (o) => Number(o.tableId) === Number(tid) && activeStates.includes(o.status),
              );
              if (idx >= 0) merged[idx] = optOrder;
              else merged.unshift(optOrder);
            } else {
              for (let i = merged.length - 1; i >= 0; i -= 1) {
                if (Number(merged[i]?.tableId) === Number(tid) && activeStates.includes(merged[i]?.status)) {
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
    } catch (error: any) {
      setLoadError(
        error.message || txt(lang, "Could not refresh Café data.", "تعذر تحديث بيانات المقهى."),
      );
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!data.orders) return;
    for (const o of data.orders) {
      const tid = o.tableId != null ? Number(o.tableId) : null;
      if (
        tid !== null &&
        activeStates.includes(o.status) &&
        tableQueueRef.current.pending(`table:${tid}`) === 0
      ) {
        latestServerOrderRef.current.set(tid, o);
        latestOrderByTableRef.current.set(tid, o);
      }
    }
    setOrders(() => {
      const merged = [...data.orders];
      for (const [tid, optOrder] of latestOrderByTableRef.current.entries()) {
        if (tableQueueRef.current.pending(`table:${tid}`) > 0 && optOrder) {
          const idx = merged.findIndex(
            (o) => Number(o.tableId) === Number(tid) && activeStates.includes(o.status),
          );
          if (idx >= 0) merged[idx] = optOrder;
          else merged.unshift(optOrder);
        }
      }
      return merged;
    });
  }, [data.orders]);

  useEffect(() => {
    if (data.tables?.length) setTables(data.tables);
  }, [data.tables]);

  // Auto-select first active table on initial load so POS workspace is immediately ready
  useEffect(() => {
    if (!selectedTableId && tables.length > 0) {
      const sorted = orderTablesRtlRows(tables);
      const firstActive = sorted.find((t) => t.active);
      if (firstActive) setSelectedTableId(String(firstActive.id));
    }
  }, [tables, selectedTableId]);

  useEffect(() => {
    if (!selectedTableId) {
      setSelectedTableOrder(null);
      return;
    }
    const tid = Number(selectedTableId);
    const liveOpt = latestOrderByTableRef.current.get(tid);
    if (liveOpt && activeStates.includes(liveOpt.status)) {
      setSelectedTableOrder(liveOpt);
      return;
    }
    const table = tables.find((entry) => String(entry.id) === selectedTableId);
    const activeId = table?.activeOrderId;
    if (!activeId) {
      setSelectedTableOrder(null);
      return;
    }
    const found = orders.find((order: any) => order.id === activeId);
    if (found && Array.isArray(found.items)) {
      latestServerOrderRef.current.set(tid, found);
      latestOrderByTableRef.current.set(tid, found);
      setSelectedTableOrder(found);
      return;
    }
    let cancelled = false;
    api<any>(`/api/public/cafe/orders/${activeId}`)
      .then((result) => {
        if (!cancelled && result.order) {
          if (tableQueueRef.current.pending(`table:${tid}`) === 0) {
            latestServerOrderRef.current.set(tid, result.order);
            latestOrderByTableRef.current.set(tid, result.order);
            setSelectedTableOrder(result.order);
          }
        }
      })
      .catch((error: any) => {
        if (!cancelled)
          notify(
            error.message || txt(lang, "Could not open table invoice.", "تعذر فتح فاتورة الطاولة."),
            "error",
          );
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTableId, tables, orders]);

  // ESC dismisses standard informational/selection modals (sensitive payment/refund/cancel stay explicit)
  useEffect(() => {
    if (!showShiftSummary && !showTableSettings && !optionItem && !receiptPreviewOrder) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (receiptPreviewOrder) setReceiptPreviewOrder(null);
      else if (optionItem) setOptionItem(null);
      else if (showTableSettings) setShowTableSettings(false);
      else if (showShiftSummary) setShowShiftSummary(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [optionItem, receiptPreviewOrder, showShiftSummary, showTableSettings]);

  const guardFinancialOnline = () => {
    if (network === "offline") {
      notify(text("offline"), "warning");
      return false;
    }
    return true;
  };

  const applyOrderState = (rawTableId: number, nextOrder: any | null) => {
    const tableId = Number(rawTableId);
    const normalizedOrder =
      nextOrder && activeStates.includes(nextOrder.status) ? nextOrder : null;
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
              activeOrderTotalMinor: hasOpenItems && normalizedOrder ? normalizedOrder.totalMinor : 0,
              orderTotalMinor: hasOpenItems && normalizedOrder ? normalizedOrder.totalMinor : 0,
              orderDueMinor: hasOpenItems && normalizedOrder ? normalizedOrder.dueMinor : 0,
              activeOrderItemCount:
                hasOpenItems && normalizedOrder
                  ? (normalizedOrder.items || []).reduce(
                      (s: number, i: any) => s + Number(i.quantity || 0),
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
          (o) => !(Number(o.tableId) === tableId && activeStates.includes(o.status)),
        );
      }
      const idx = prev.findIndex(
        (o) =>
          o.id === normalizedOrder.id ||
          (Number(o.tableId) === tableId && activeStates.includes(o.status)),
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

    if (hasOpenItems && reservedSet.has(tableId)) {
      setReservedTableIds((prev) => prev.filter((id) => id !== tableId));
    }
  };

  const run = async (fn: () => Promise<any>, success: string) => {
    setBusy(true);
    try {
      const result = await fn();
      if (success) notify(success, "success");
      await refresh();
      await load();
      return result;
    } catch (error: any) {
      notify(
        error.message ||
          txt(lang, "The server did not confirm this operation.", "لم يؤكد الخادم حفظ العملية."),
        "error",
      );
      return null;
    } finally {
      setBusy(false);
    }
  };

  const addLineOptimistic = (
    product: any,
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
        "error",
      );
      return;
    }
    const table =
      (selectedTable && selectedTable.active ? selectedTable : null) ||
      orderTablesRtlRows(tables).find(
        (t: any) => t.active && t.statusOverride !== "unavailable" && t.status !== "unavailable",
      ) ||
      null;
    if (!table) {
      notify(txt(lang, "Select an active table first.", "اختر طاولة نشطة أولاً."), "error");
      return;
    }
    if (table.statusOverride === "unavailable" || table.status === "unavailable") {
      notify(
        txt(
          lang,
          `Table ${tableDisplayNumber(table)} is marked unavailable. Change its status or select another table.`,
          `الطاولة ${tableDisplayNumber(table)} غير متاحة حالياً. غيّر حالتها أو اختر طاولة أخرى.`,
        ),
        "warning",
      );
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
    const matchesVariantMod = (l: any) => {
      const mods = Array.isArray(l?.modifiers) ? l.modifiers : [];
      if (!line.variant) return mods.length === 0;
      return mods.length === 1 && mods[0]?.type === "variant" && mods[0]?.name === line.variant;
    };
    if (isMergeable && currentOpt) {
      const existingMatch = (currentOpt.items || []).find(
        (l: any) => l.menuItemId === product.id && matchesVariantMod(l) && !l.notes,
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
        charges: chargeConfig,
        tempLineId,
      },
    );
    if (!currentOpt && draftedOrderNotes) {
      optimisticOrder.notes = draftedOrderNotes;
    }

    applyOrderState(tableId, optimisticOrder);

    const payloadItem = {
      menuItemId: product.id,
      quantity: line.quantity,
      variant: line.variant,
      addons: line.addons,
      notes: line.notes,
    };

    const appendToServerOrder = async (targetOrder: any): Promise<any> => {
      if (isMergeable) {
        const targetLineId = matchedExistingLine
          ? tempToRealLineIdRef.current.get(matchedExistingLine.id) || matchedExistingLine.id
          : null;
        const serverLine =
          (targetLineId && (targetOrder.items || []).find((l: any) => l.id === targetLineId)) ||
          (targetOrder.items || []).find(
            (l: any) => l.menuItemId === product.id && matchesVariantMod(l) && !l.notes,
          );
        if (serverLine) {
          const nextQty = Math.min(30, Number(serverLine.quantity) + line.quantity);
          return api<any>(`/api/public/cafe/orders/${targetOrder.id}/items/${serverLine.id}`, {
            method: "PATCH",
            headers: { "Idempotency-Key": idempotencyKey() },
            body: JSON.stringify({ quantity: nextQty, version: targetOrder.version }),
          });
        }
      }
      const prevIds = new Set((targetOrder.items || []).map((l: any) => l.id));
      const res = await api<any>(`/api/public/cafe/orders/${targetOrder.id}/items`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({ items: [payloadItem], version: targetOrder.version }),
      });
      const createdLine = (res?.order?.items || []).find((l: any) => !prevIds.has(l.id));
      if (createdLine?.id) tempToRealLineIdRef.current.set(tempLineId, createdLine.id);
      return res;
    };

    void tableQueueRef.current.enqueue(queueKey, async () => {
      try {
        let serverOrder = latestServerOrderRef.current.get(tableId) || null;
        if (serverOrder && !activeStates.includes(serverOrder.status)) {
          serverOrder = null;
          latestServerOrderRef.current.set(tableId, null);
        }
        let saved: any;

        if (!serverOrder) {
          try {
            saved = await api<any>("/api/public/cafe/orders", {
              method: "POST",
              headers: { "Idempotency-Key": idempotencyKey() },
              body: JSON.stringify({
                items: [payloadItem],
                tableId,
                stationLabel: table.label,
                notes: draftedOrderNotes,
              }),
            });
            preOrderNotesByTableRef.current.delete(tableId);
            if (saved?.order?.items?.[0]?.id) {
              tempToRealLineIdRef.current.set(tempLineId, saved.order.items[0].id);
            }
          } catch (createErr: any) {
            const errCode = String(createErr?.code || createErr?.error || "");
            if (createErr?.status === 409 && errCode === "cafe_table_occupied") {
              // Auto-recover: fetch the existing active order on this table and append item seamlessly
              const activeId = createErr?.activeOrderId;
              let recovered: any = null;
              if (activeId) {
                const fetched = await api<any>(`/api/public/cafe/orders/${activeId}`);
                recovered = fetched?.order || null;
              } else {
                const allRes = await api<any>("/api/public/cafe/orders");
                recovered =
                  (allRes?.orders || []).find(
                    (o: any) => Number(o.tableId) === tableId && activeStates.includes(o.status),
                  ) || null;
              }
              if (recovered && activeStates.includes(recovered.status)) {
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
          } catch (mutErr: any) {
            const errCode = String(mutErr?.code || mutErr?.error || "");
            if (mutErr?.status === 409 && errCode === "order_version_conflict") {
              // Auto-recover from stale version once
              const fresh = await api<any>(`/api/public/cafe/orders/${serverOrder.id}`);
              if (fresh?.order && activeStates.includes(fresh.order.status)) {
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
      } catch (error: any) {
        const fallback = latestServerOrderRef.current.get(tableId) || null;
        if (tableQueueRef.current.pending(queueKey) <= 1) {
          applyOrderState(tableId, fallback);
        }
        notify(
          error.message || txt(lang, "Could not update table order.", "تعذر تحديث فاتورة الطاولة."),
          "error",
        );
      }
    });
  };

  const updateLineQtyOptimistic = (order: any, line: any, delta: number) => {
    if (!guardFinancialOnline()) return;
    const tableId = Number(order.tableId || selectedTableId);
    if (!tableId) return;
    const queueKey = `table:${tableId}`;

    const nextOpt = buildOptimisticOrderWithQty(order, line.id, delta);
    const willBeEmpty =
      (nextOpt.items?.length || 0) === 0 && Number(nextOpt.paidMinor || 0) === 0;
    applyOrderState(tableId, willBeEmpty ? null : nextOpt);

    const runUpdate = async (serverOrder: any) => {
      const realLineId = tempToRealLineIdRef.current.get(line.id) || line.id;
      const serverLine =
        (serverOrder.items || []).find((l: any) => l.id === realLineId) ||
        (serverOrder.items || []).find(
          (l: any) =>
            l.menuItemId === line.menuItemId &&
            JSON.stringify(l.modifiers || []) === JSON.stringify(line.modifiers || []) &&
            (l.notes || null) === (line.notes || null),
        );
      if (!serverLine) return null;

      const nextQty = Number(serverLine.quantity) + delta;
      if (nextQty <= 0) {
        return api<any>(
          `/api/public/cafe/orders/${serverOrder.id}/items/${serverLine.id}?version=${serverOrder.version}`,
          {
            method: "DELETE",
            headers: { "Idempotency-Key": idempotencyKey() },
          },
        );
      }
      return api<any>(`/api/public/cafe/orders/${serverOrder.id}/items/${serverLine.id}`, {
        method: "PATCH",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({
          quantity: Math.min(30, nextQty),
          version: serverOrder.version,
        }),
      });
    };

    void tableQueueRef.current.enqueue(queueKey, async () => {
      try {
        const serverOrder = latestServerOrderRef.current.get(tableId);
        if (!serverOrder) return;
        let saved: any;
        try {
          saved = await runUpdate(serverOrder);
        } catch (err: any) {
          const code = String(err?.code || err?.error || "");
          if (err?.status === 409 && code === "order_version_conflict") {
            const fresh = await api<any>(`/api/public/cafe/orders/${serverOrder.id}`);
            if (fresh?.order && activeStates.includes(fresh.order.status)) {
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
      } catch (error: any) {
        const fallback = latestServerOrderRef.current.get(tableId) || null;
        if (tableQueueRef.current.pending(queueKey) <= 1) {
          applyOrderState(tableId, fallback);
        }
        notify(
          error.message || txt(lang, "Could not update quantity.", "تعذر تعديل الكمية."),
          "error",
        );
      }
    });
  };

  const removeLineOptimistic = (order: any, line: any) => {
    if (!guardFinancialOnline()) return;
    const tableId = Number(order.tableId || selectedTableId);
    if (!tableId) return;
    const queueKey = `table:${tableId}`;

    const nextOpt = buildOptimisticOrderWithQty(order, line.id, -Number(line.quantity || 1));
    const willBeEmpty =
      (nextOpt.items?.length || 0) === 0 && Number(nextOpt.paidMinor || 0) === 0;
    applyOrderState(tableId, willBeEmpty ? null : nextOpt);

    const runDelete = async (serverOrder: any) => {
      const realLineId = tempToRealLineIdRef.current.get(line.id) || line.id;
      const serverLine =
        (serverOrder.items || []).find((l: any) => l.id === realLineId) ||
        (serverOrder.items || []).find(
          (l: any) =>
            l.menuItemId === line.menuItemId &&
            JSON.stringify(l.modifiers || []) === JSON.stringify(line.modifiers || []) &&
            (l.notes || null) === (line.notes || null),
        );
      if (!serverLine) return null;
      return api<any>(
        `/api/public/cafe/orders/${serverOrder.id}/items/${serverLine.id}?version=${serverOrder.version}`,
        {
          method: "DELETE",
          headers: { "Idempotency-Key": idempotencyKey() },
        },
      );
    };

    void tableQueueRef.current.enqueue(queueKey, async () => {
      try {
        const serverOrder = latestServerOrderRef.current.get(tableId);
        if (!serverOrder) return;
        let saved: any;
        try {
          saved = await runDelete(serverOrder);
        } catch (err: any) {
          const code = String(err?.code || err?.error || "");
          if (err?.status === 409 && code === "order_version_conflict") {
            const fresh = await api<any>(`/api/public/cafe/orders/${serverOrder.id}`);
            if (fresh?.order && activeStates.includes(fresh.order.status)) {
              latestServerOrderRef.current.set(tableId, fresh.order);
              saved = await runDelete(fresh.order);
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
      } catch (error: any) {
        const fallback = latestServerOrderRef.current.get(tableId) || null;
        if (tableQueueRef.current.pending(queueKey) <= 1) {
          applyOrderState(tableId, fallback);
        }
        notify(error.message || txt(lang, "Could not remove line.", "تعذر حذف الصنف."), "error");
      }
    });
  };

  const persistOrderNotes = async () => {
    if (!selectedTable) return;
    const tid = selectedTable.id;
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
        const saved = await api<any>(`/api/public/cafe/orders/${serverOrder.id}/notes`, {
          method: "PATCH",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ notes: normalized || null, version: serverOrder.version }),
        });
        if (saved?.order) {
          latestServerOrderRef.current.set(tid, saved.order);
          applyOrderState(tid, saved.order);
          scheduleBackgroundRefresh();
        }
      });
    } catch (error: any) {
      notify(
        error.message || txt(lang, "Could not save order notes.", "تعذر حفظ ملاحظات الطلب."),
        "error",
      );
    } finally {
      setSavingNotes(false);
    }
  };

  const openProductOptions = useCallback(
    (product: any) => {
      const hasVariants = Array.isArray(product.variants) && product.variants.length > 0;
      setOptionItem(product);
      setVariant(hasVariants ? product.variants[0]!.name : "");
      setAddons([]);
      setItemQty("1");
      setItemNotes("");
    },
    [],
  );

  // 1-click direct ordering: clicking any menu item immediately adds it straight to the active invoice
  const handleProductClick = (product: any) => {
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
  };

  const handleProductStep = (product: any, delta: number) => {
    if (delta > 0) {
      handleProductClick(product);
      return;
    }
    if (!selectedExistingOrder) return;
    const matchingLines = (selectedExistingOrder.items || []).filter(
      (l: any) => l.menuItemId === product.id,
    );
    if (matchingLines.length === 0) return;
    updateLineQtyOptimistic(selectedExistingOrder, matchingLines[matchingLines.length - 1], -1);
  };

  // Stable callback refs so React.memo(CafeProductCard) skips re-rendering untouched menu cards
  const productClickRef = useRef(handleProductClick);
  productClickRef.current = handleProductClick;
  const productStepRef = useRef(handleProductStep);
  productStepRef.current = handleProductStep;

  const stableProductClick = useCallback((product: any) => {
    productClickRef.current(product);
  }, []);
  const stableProductStep = useCallback((product: any, delta: number) => {
    productStepRef.current(product, delta);
  }, []);

  const submitProductOption = (event: FormEvent) => {
    event.preventDefault();
    if (!optionItem) return;
    const qty = Number(itemQty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 30) {
      notify(
        txt(lang, "Quantity must be between 1 and 30.", "يجب أن تكون الكمية بين 1 و 30."),
        "error",
      );
      return;
    }
    addLineOptimistic(optionItem, {
      quantity: qty,
      variant: variant || null,
      addons,
      notes: itemNotes.trim() || null,
    });
    setOptionItem(null);
  };

  const openPayment = (order: any, presetMethod?: string) => {
    if (!guardFinancialOnline()) return;
    setPayOrder(order);
    setPayAmount(moneyMajorString(order.dueMinor, order.currency));
    setPayMethod(presetMethod || payMethod || "cash");
  };

  const pay = async (choice: "print" | "complete" | "partial") => {
    if (!payOrder || !guardFinancialOnline()) return;
    let amountMinor: number;
    try {
      amountMinor = moneyMinor(payAmount || "0", payOrder.currency);
    } catch (error: any) {
      return notify(error.message, "error");
    }
    if (amountMinor <= 0 || amountMinor > payOrder.dueMinor) {
      return notify(
        txt(
          lang,
          "Payment must be positive and cannot exceed the balance due.",
          "يجب أن يكون الدفع موجباً ولا يتجاوز المتبقي.",
        ),
        "error",
      );
    }
    const isFull = amountMinor === payOrder.dueMinor;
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
          ? latestServerOrderRef.current.get(tableId) || payOrder
          : payOrder;
        return api<any>(`/api/public/cafe/orders/${authoritativeOrder.id}/payments`, {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ amountMinor, method: payMethod }),
        });
      };

      const result = tableId
        ? await tableQueueRef.current.enqueue(`table:${tableId}`, executePayment)
        : await executePayment();

      if (!result) return;
      notify(
        txt(lang, "Invoice settled and saved.", "تم تحصيل الفاتورة وحفظها على الخادم."),
        "success",
      );
      setPayOrder(null);
      if (result.order?.status === "paid" && tableId) {
        latestServerOrderRef.current.set(tableId, null);
        applyOrderState(tableId, null);
        setSelectedTableOrder(null);
        setOrderNotesDraft("");
      } else if (result.order && tableId) {
        latestServerOrderRef.current.set(tableId, result.order);
        applyOrderState(tableId, result.order);
      }
      if (choice === "print" && result.order?.receiptSnapshot) {
        const printed = printInvoice(result.order.receiptSnapshot, lang, receiptPaper);
        if (!printed) setReceiptPreviewOrder(result.order.receiptSnapshot);
      }
      void Promise.all([refresh(), load()]);
    } catch (error: any) {
      notify(
        error.message ||
          txt(lang, "The server did not confirm this operation.", "لم يؤكد الخادم حفظ العملية."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  };

  const openRefund = (order: any) => {
    setRefundOrder(order);
    setRefundAmount(moneyMajorString(order.paidMinor, order.currency));
    setRefundReason("");
    setRefundMethod("cash");
  };

  const refund = async (event: FormEvent) => {
    event.preventDefault();
    if (!refundOrder || !guardFinancialOnline()) return;
    let amountMinor: number;
    try {
      amountMinor = moneyMinor(refundAmount, refundOrder.currency);
    } catch (error: any) {
      return notify(error.message, "error");
    }
    if (amountMinor <= 0 || amountMinor > refundOrder.paidMinor || refundReason.trim().length < 2) {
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
          ? latestServerOrderRef.current.get(tableId) || cancelOrder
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
          latestServerOrderRef.current.set(tableId, null);
          applyOrderState(tableId, null);
        }
        if (selectedExistingOrder?.id === cancelOrder.id) {
          setSelectedTableOrder(null);
          setOrderNotesDraft("");
        }
        void Promise.all([refresh(), load()]);
      }
    } catch (error: any) {
      notify(
        error.message || txt(lang, "Could not cancel invoice.", "تعذر إلغاء الفاتورة."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  };

  const openShiftSummaryModal = async () => {
    setShowShiftSummary(true);
    if (!selectedShift) {
      setShiftSummaryData(null);
      return;
    }
    setShiftSummaryLoading(true);
    try {
      const res = await api<any>(`/api/public/shifts/${selectedShift.id}/summary`);
      setShiftSummaryData(res);
    } catch (error: any) {
      notify(
        error.message || txt(lang, "Could not load shift summary.", "تعذر تحميل ملخص الوردية."),
        "error",
      );
    } finally {
      setShiftSummaryLoading(false);
    }
  };

  const floorPlanTables = useMemo(
    () =>
      mapPosTablesTo3DFloor({
        tables,
        orderMap: liveTableOrderMap,
        reservedSet,
        statusFilter: tableFilter,
        currency,
        editLayoutMode,
        draftPositions,
      }),
    [tables, liveTableOrderMap, reservedSet, tableFilter, currency, editLayoutMode, draftPositions],
  );

  // Management Layout Editor actions
  const toggleEditLayoutMode = (forceNext?: boolean) => {
    if (!canEditTables) return;
    const nextMode = typeof forceNext === "boolean" ? forceNext : !editLayoutMode;
    if (nextMode) {
      const initial: Record<
        number,
        {
          posX: number;
          posY: number;
          rotation?: number;
          type?: TableSeatingType;
          locked?: boolean;
        }
      > = {};
      floorPlanTables.forEach((t) => {
        if (t.backendId !== undefined) {
          initial[t.backendId] = {
            posX: t.xPercent,
            posY: t.yPercent,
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

  const handleFloorPlanUpdateTables = (updated: CafeTable[]) => {
    const nextDraft: Record<
      number,
      {
        posX: number;
        posY: number;
        rotation?: number;
        type?: TableSeatingType;
        locked?: boolean;
      }
    > = {};
    for (const t of updated) {
      if (t.backendId !== undefined) {
        nextDraft[t.backendId] = {
          posX: t.xPercent,
          posY: t.yPercent,
          rotation: t.rotation ?? 0,
          type: t.type,
          locked: Boolean(t.locked),
        };
      }
    }
    setDraftPositions(nextDraft);
  };

  const handleToggleLayoutLock = async (nextLocked: boolean) => {
    if (!canEditTables) return;
    setLayoutBusy(true);
    try {
      const res = await api<any>("/api/public/cafe/tables/layout", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({ action: "lock", locked: nextLocked }),
      });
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
    } catch (error: any) {
      notify(
        error?.message || txt(lang, "Could not update layout lock.", "تعذر تحديث قفل المخطط."),
        "error",
      );
    } finally {
      setLayoutBusy(false);
    }
  };

  const handleQuickAddTable = async (draft?: {
    label: string;
    seats: number;
    type: TableSeatingType;
    xPercent: number;
    yPercent: number;
    rotation?: number;
  }) => {
    if (!canEditTables) return;
    if (layoutMeta.locked) {
      notify(
        txt(
          lang,
          "Unlock the floor layout first to add tables.",
          "افتح قفل المخطط أولاً لإضافة طاولة.",
        ),
        "warning",
      );
      return;
    }
    const existingNums = tables
      .map((t: any) => Number(String(t.tableNumber ?? t.label ?? t.id).replace(/\D/g, "")))
      .filter((n) => Number.isFinite(n) && n > 0);
    const nextNum = (existingNums.length ? Math.max(...existingNums) : tables.length) + 1;
    const label = (draft?.label || String(nextNum)).trim();
    const numericMatch = label.match(/\d+/);
    const tableNumber = numericMatch ? Number(numericMatch[0]) : nextNum;
    const capacity = draft?.seats ? Math.max(1, Math.min(40, draft.seats)) : 4;
    setLayoutBusy(true);
    try {
      const created = await api<any>("/api/public/cafe/tables", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({
          label,
          tableNumber,
          capacity,
          posX: draft?.xPercent,
          posY: draft?.yPercent,
          tableType: draft?.type || "round",
          rotation: draft?.rotation ?? 0,
        }),
      });
      notify(txt(lang, `Table ${label} added.`, `تمت إضافة الطاولة ${label}.`), "success");
      await Promise.all([refresh(), load()]);
      if (created?.table?.id) setSelectedTableId(String(created.table.id));
    } catch (error: any) {
      notify(error?.message || txt(lang, "Could not add table.", "تعذر إضافة الطاولة."), "error");
    } finally {
      setLayoutBusy(false);
    }
  };

  const handleRenameTable = async (
    table: CafeTable,
    nextLabel: string,
    nextSeats: number,
    meta?: { type?: TableSeatingType; rotation?: number; locked?: boolean },
  ) => {
    if (!canEditTables || table.backendId === undefined) return;
    const rawTable = tables.find((t: any) => Number(t.id) === table.backendId);
    if (!rawTable) return;
    setTables((prev) =>
      prev.map((t: any) =>
        Number(t.id) === table.backendId
          ? {
              ...t,
              label: nextLabel,
              capacity: nextSeats,
              tableType: meta?.type ?? t.tableType,
              rotation: meta?.rotation ?? t.rotation,
              locked: meta?.locked ?? t.locked,
            }
          : t,
      ),
    );
    try {
      const saved = await api<any>(`/api/public/cafe/tables/${table.backendId}`, {
        method: "PATCH",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({
          label: nextLabel,
          active: rawTable.active !== false,
          capacity: nextSeats,
          tableType: meta?.type ?? rawTable.tableType,
          rotation: meta?.rotation ?? rawTable.rotation,
          locked: meta?.locked ?? rawTable.locked,
          expectedVersion: Number(rawTable.version || 1),
        }),
      });
      if (saved?.table) {
        setTables((prev) =>
          prev.map((t: any) => (Number(t.id) === table.backendId ? { ...t, ...saved.table } : t)),
        );
      }
      notify(
        txt(lang, `Table updated to ${nextLabel}.`, `تم تحديث الترابيزة إلى ${nextLabel}.`),
        "success",
      );
    } catch (error: any) {
      notify(
        error?.message || txt(lang, "Could not rename table.", "تعذر تعديل اسم أو رقم الترابيزة."),
        "error",
      );
      void load();
    }
  };

  const handleQuickDeleteTable = async (table: CafeTable) => {
    if (!canEditTables || table.backendId === undefined) return;
    if (layoutMeta.locked) {
      notify(
        txt(
          lang,
          "Unlock the floor layout first to remove tables.",
          "افتح قفل المخطط أولاً لحذف طاولة.",
        ),
        "warning",
      );
      return;
    }
    setLayoutBusy(true);
    try {
      await api(`/api/public/cafe/tables/${table.backendId}`, {
        method: "DELETE",
        headers: { "Idempotency-Key": idempotencyKey() },
      });
      notify(
        txt(lang, `Table ${table.label} removed.`, `تم حذف الطاولة ${table.label}.`),
        "success",
      );
      await Promise.all([refresh(), load()]);
    } catch (error: any) {
      const errCode = String(error?.code || error?.message || "");
      if (errCode.includes("table_has_orders")) {
        try {
          await api(`/api/public/cafe/tables/${table.backendId}?soft=1`, {
            method: "DELETE",
            headers: { "Idempotency-Key": idempotencyKey() },
          });
          notify(
            txt(
              lang,
              `Table ${table.label} archived (order history preserved).`,
              `تمت أرشفة الطاولة ${table.label} مع الاحتفاظ بالسجل المالي.`,
            ),
            "success",
          );
          await Promise.all([refresh(), load()]);
          return;
        } catch (softErr: any) {
          notify(
            softErr?.message || txt(lang, "Could not archive table.", "تعذر أرشفة الطاولة."),
            "error",
          );
          return;
        }
      }
      notify(
        error?.message ||
          txt(
            lang,
            "Cannot remove a table with an active or unpaid order.",
            "لا يمكن حذف طاولة عليها فاتورة مفتوحة أو غير مسددة.",
          ),
        "warning",
      );
    } finally {
      setLayoutBusy(false);
    }
  };

  const handleQuickUpdateSeats = async (table: CafeTable, seats: number) => {
    if (!canEditTables || table.backendId === undefined) return;
    const rawTable = tables.find((t: any) => Number(t.id) === table.backendId);
    if (!rawTable) return;
    setTables((prev) =>
      prev.map((t: any) => (Number(t.id) === table.backendId ? { ...t, capacity: seats } : t)),
    );
    try {
      const saved = await api<any>(`/api/public/cafe/tables/${table.backendId}`, {
        method: "PATCH",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({
          label: rawTable.label,
          active: rawTable.active !== false,
          capacity: seats,
          expectedVersion: Number(rawTable.version || 1),
        }),
      });
      if (saved?.table) {
        setTables((prev) =>
          prev.map((t: any) => (Number(t.id) === table.backendId ? { ...t, ...saved.table } : t)),
        );
      }
    } catch (error: any) {
      notify(
        error?.message || txt(lang, "Could not update table seats.", "تعذر تحديث عدد المقاعد."),
        "error",
      );
      void load();
    }
  };

  const handleChangeTableStatus = async (
    table: CafeTable,
    nextStatus: "available" | "reserved" | "cleaning" | "unavailable",
    reservation?: TableReservation | null,
  ) => {
    if (table.backendId === undefined) return;
    const tid = table.backendId;
    const rawTable = tables.find((t: any) => Number(t.id) === tid);
    setReservedTableIds((prev) =>
      nextStatus === "reserved"
        ? prev.includes(tid)
          ? prev
          : [...prev, tid]
        : prev.filter((id) => id !== tid),
    );
    setTables((prev) =>
      prev.map((t: any) =>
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
    } catch (error: any) {
      notify(
        error?.message || txt(lang, "Could not update table status.", "تعذر تحديث حالة الطاولة."),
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
    } catch (error: any) {
      notify(
        error?.message || txt(lang, "Could not transfer table order.", "تعذر نقل الفاتورة."),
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
    } catch (error: any) {
      notify(error?.message || txt(lang, "Could not merge tables.", "تعذر دمج الطاولات."), "error");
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
    } catch (error: any) {
      notify(
        error?.message || txt(lang, "Could not split invoice.", "تعذر تقسيم الفاتورة."),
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
    } catch (error: any) {
      notify(
        error?.message || txt(lang, "Could not reopen invoice.", "تعذر إعادة فتح الفاتورة."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleLoadTableHistory = async (tableId: number): Promise<TableHistoryData | null> => {
    try {
      const res = await api<TableHistoryData>(`/api/public/cafe/tables/${tableId}/history`);
      return res;
    } catch {
      return null;
    }
  };

  const saveTableLayout = async (tablesToSave?: CafeTable[]) => {
    if (!canEditTables) return;
    setLayoutBusy(true);
    try {
      const positions =
        Array.isArray(tablesToSave) && tablesToSave.length > 0
          ? tablesToSave
              .filter((t) => t.backendId !== undefined)
              .map((t) => ({
                id: Number(t.backendId),
                posX: t.xPercent,
                posY: t.yPercent,
                rotation: t.rotation ?? 0,
                tableType: t.type,
                locked: Boolean(t.locked),
                capacity: t.seats,
              }))
          : Object.entries(draftPositions).map(([idStr, coords]) => ({
              id: Number(idStr),
              posX: coords.posX,
              posY: coords.posY,
              rotation: coords.rotation,
              tableType: coords.type,
              locked: coords.locked,
            }));
      const res = await api<any>("/api/public/cafe/tables/layout", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({
          action: "save",
          positions,
          expectedLayoutVersion: layoutMeta.version,
        }),
      });
      if (res?.layoutMeta) {
        setLayoutMeta({
          locked: Boolean(res.layoutMeta.locked),
          version: Number(res.layoutMeta.version || layoutMeta.version + 1),
        });
      }
      notify(txt(lang, "Table layout saved.", "تم حفظ تخطيط الطاولات."), "success");
      setEditLayoutMode(false);
      await Promise.all([refresh(), load()]);
    } catch (error: any) {
      notify(
        error.message || txt(lang, "Could not save table layout.", "تعذر حفظ تخطيط الطاولات."),
        "error",
      );
      void load();
    } finally {
      setLayoutBusy(false);
    }
  };

  const resetTableLayout = async () => {
    if (!canEditTables) return;
    setLayoutBusy(true);
    try {
      const res = await api<any>("/api/public/cafe/tables/layout", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({ action: "reset" }),
      });
      if (res?.layoutMeta) {
        setLayoutMeta({
          locked: Boolean(res.layoutMeta.locked),
          version: Number(res.layoutMeta.version || layoutMeta.version + 1),
        });
      }
      setDraftPositions({});
      setEditLayoutMode(false);
      notify(
        txt(
          lang,
          "Restored default 16-table layout.",
          "تمت استعادة التخطيط الافتراضي لـ 16 طاولة.",
        ),
        "success",
      );
      await Promise.all([refresh(), load()]);
    } catch (error: any) {
      notify(
        error.message || txt(lang, "Could not reset layout.", "تعذر استعادة التخطيط."),
        "error",
      );
    } finally {
      setLayoutBusy(false);
    }
  };

  const addTable = async (event: FormEvent) => {
    event.preventDefault();
    const label = newTableLabel.trim();
    if (!label) return;
    const result = await run(
      () =>
        api("/api/public/cafe/tables", {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ label }),
        }),
      txt(lang, "Café table added.", "تمت إضافة طاولة للمقهى."),
    );
    if (result) setNewTableLabel("");
  };

  const updateTable = async (table: any, active: boolean = table.active) => {
    const label = (tableNames[table.id] ?? table.label).trim();
    if (!label) return notify(txt(lang, "Table label is required.", "اسم الطاولة مطلوب."), "error");
    setBusy(true);
    const body = { label, active, expectedVersion: table.version };
    try {
      await api(`/api/public/cafe/tables/${table.id}`, {
        method: "PATCH",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify(body),
      });
      notify(txt(lang, "Table configuration saved.", "تم حفظ إعدادات الطاولة."), "success");
      await refresh();
      await load();
    } catch (error: any) {
      if (isOfflineTransportError(error)) {
        enqueueSafeOperation({
          kind: "cafe_tables",
          endpoint: `/api/public/cafe/tables/${table.id}`,
          method: "PATCH",
          body,
          label: `Table ${label}`,
        });
        notify(text("offlineQueueNotice"), "warning");
      } else {
        notify(error.message || text("error"), "error");
      }
    } finally {
      setBusy(false);
    }
  };

  const statusLabel = (status: string) =>
    (
      ({
        open: text("open"),
        paid: text("paidStatus"),
        cancelled: text("cancelled"),
        refunded: text("refund"),
      }) as Record<string, string>
    )[status] || status;

  const productQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of selectedExistingOrder?.items || []) {
      map.set(line.menuItemId, (map.get(line.menuItemId) || 0) + Number(line.quantity || 0));
    }
    return map;
  }, [selectedExistingOrder?.items]);

  const currentOrderItemsCount = useMemo(
    () =>
      (selectedExistingOrder?.items || []).reduce(
        (sum: number, l: any) => sum + Number(l.quantity || 0),
        0,
      ),
    [selectedExistingOrder?.items],
  );

  const formattedDate = useMemo(() => {
    try {
      return new Intl.DateTimeFormat(lang === "ar" ? "ar-EG" : "en-GB", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(nowClock);
    } catch {
      return nowClock.toLocaleDateString();
    }
  }, [lang, nowClock]);

  const formattedTime = useMemo(() => {
    try {
      return new Intl.DateTimeFormat(lang === "ar" ? "ar-EG" : "en-GB", {
        hour: "2-digit",
        minute: "2-digit",
      }).format(nowClock);
    } catch {
      return nowClock.toLocaleTimeString();
    }
  }, [lang, nowClock]);

  const handleResetFilters = () => {
    setMenuSearch("");
    setOrderSearch("");
    setCategory("all");
    setTableFilter("all");
    notify(txt(lang, "Filters and catalog view reset.", "تمت إعادة تعيين البحث والتصفية."), "info");
  };

  const handleEditOrderAction = () => {
    if (!selectedTable) {
      notify(txt(lang, "Select a table first.", "اختر طاولة أولاً."), "warning");
      return;
    }
    const lastLine = selectedExistingOrder?.items?.[selectedExistingOrder.items.length - 1];
    if (lastLine) {
      const matchedProduct = available.find((p: any) => p.id === lastLine.menuItemId);
      if (
        matchedProduct &&
        ((matchedProduct.variants?.length || 0) > 0 || (matchedProduct.addons?.length || 0) > 0)
      ) {
        openProductOptions(matchedProduct);
        return;
      }
    }
    notesInputRef.current?.focus();
    menuPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const shiftSummaryStats = shiftSummaryData?.summary || null;

  return (
    <div className="cafe-pos-shell">
      {/* Top Café POS Command Header */}
      <header className="pos-top-command-bar cafe-pos-header">
        <div className="pos-brand-lockup">
          <img src={brandAssets.logoSymbol} alt="PLAYPAUSE Café" />
          <div>
            <h1>
              <span className="pos-wordmark-play" dir="ltr">
                PLAY
              </span>{" "}
              <span className="pos-wordmark-pause" dir="ltr">
                PAUSE
              </span>{" "}
              <span className="cafe-brand-subword">{txt(lang, "Café", "كافيه")}</span>
            </h1>
            <small>{text("cafeTagline")}</small>
          </div>
        </div>

        <div className="pos-status-pills">
          <span className="pos-counter-pill navy">
            <Table2 size={14} />
            {selectedTable
              ? `${txt(lang, "Table", "طاولة رقم")} ${tableDisplayNumber(selectedTable)} · ${floorStats.total}`
              : `${floorStats.total} ${text("totalTablesLabel")}`}
          </span>
          <span className="pos-counter-pill red">
            {floorStats.occupied} {text("occupiedTable")}
          </span>
          <span className="pos-counter-pill green">
            <CheckCircle2 size={13} />
            {floorStats.free} {text("availableTable")}
          </span>
          {floorStats.reserved > 0 && (
            <span className="pos-counter-pill amber">
              {floorStats.reserved} {text("reservedTable")}
            </span>
          )}
        </div>

        <label className="pos-search-pill cafe-header-search">
          <Search size={16} />
          <input
            value={menuSearch}
            onChange={(event) => setMenuSearch(event.target.value)}
            placeholder={txt(lang, "Search drinks, food, or order…", "ابحث عن صنف أو طلب…")}
          />
          {menuSearch && (
            <button
              type="button"
              className="icon-button"
              aria-label={text("close")}
              onClick={() => setMenuSearch("")}
            >
              <X size={13} />
            </button>
          )}
        </label>

        <div className="cafe-header-right">
          <div className="cafe-header-clock">
            <span>
              <Calendar size={12} />
              {formattedDate}
            </span>
            <small>
              <Clock3 size={12} />
              {formattedTime}
            </small>
          </div>

          <span className="pos-cashier-tag">
            <UserCheck size={14} />
            <b>{user.name || user.username}</b>
          </span>

          {canEditTables && (
            <button
              type="button"
              className={`cafe-edit-layout-btn${editLayoutMode ? " is-active" : ""}`}
              onClick={() => toggleEditLayoutMode()}
            >
              <Settings2 size={14} />
              <span>{text("editTableLayout")}</span>
            </button>
          )}
        </div>
      </header>

      {!selectedShift && (
        <Alert kind="warning">
          {txt(
            lang,
            "An open Café shift is required to open or settle table invoices.",
            "يلزم فتح وردية المقهى لفتح أو تحصيل الفواتير.",
          )}
        </Alert>
      )}
      {loadError && <Alert kind="warning">{loadError}</Alert>}

      {/* Main Café POS Split: Primary Column (Interactive 3D Floor Plan + Menu Grid) | Sticky Live Invoice */}
      <div className="cafe-pos-main-split">
        <div className="cafe-pos-primary-col">
          {/* Interactive 3D Café Tables + Shift Profits Action */}
          <section className="cafe-floorplan-card">
            <div className="cafe-floorplan-toolbar">
              <SectionTitle>
                <Table2 size={17} />
                {txt(lang, "Interactive 3D Café Tables", "مخطط طاولات المقهى ثلاثي الأبعاد")}
              </SectionTitle>

              <div className="cafe-toolbar-utilities">
                <div className="inline-actions" style={{ gap: 8 }}>
                  <button
                    type="button"
                    className="cafe-shift-profits-cta"
                    onClick={() => void openShiftSummaryModal()}
                  >
                    <BarChart3 size={18} />
                    <span>{text("shiftRevenueToday")}</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-quiet"
                    style={{ minHeight: 38, padding: "6px 12px", fontSize: "0.78rem" }}
                    onClick={() => {
                      setShowOrdersSection(true);
                      ordersSectionRef.current?.scrollIntoView({
                        behavior: "smooth",
                        block: "start",
                      });
                    }}
                  >
                    <ShoppingCart size={14} />
                    <span>
                      {txt(lang, "Open Orders", "الطلبات المفتوحة")} ({activeOrderList.length})
                    </span>
                  </button>

                  {(menuSearch || category !== "all" || tableFilter !== "all") && (
                    <button
                      type="button"
                      className="btn btn-quiet"
                      style={{ minHeight: 38, padding: "6px 11px", fontSize: "0.78rem" }}
                      onClick={handleResetFilters}
                    >
                      <RotateCcw size={14} />
                      <span>{text("resetAction")}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            <Cafe3DFloorPlan
              floorImageSrc={cafeFloorPlanImage}
              tables={floorPlanTables}
              selectedTableId={selectedTableId}
              lang={lang === "en" ? "en" : "ar"}
              statusFilter={tableFilter}
              canEditLayout={canEditTables}
              editLayoutMode={editLayoutMode}
              layoutLocked={layoutMeta.locked}
              onToggleEditLayout={(next) => toggleEditLayoutMode(next)}
              onToggleLayoutLock={(nextLocked) => void handleToggleLayoutLock(nextLocked)}
              onSelectTable={(table) => setSelectedTableId(String(table.backendId ?? table.id))}
              onUpdateTables={handleFloorPlanUpdateTables}
              onLayoutChange={handleFloorPlanUpdateTables}
              onAddTable={(draft) => void handleQuickAddTable(draft)}
              onRenameTable={(table, nextLabel, nextSeats, meta) =>
                void handleRenameTable(table, nextLabel, nextSeats, meta)
              }
              onDeleteTable={(table) => void handleQuickDeleteTable(table)}
              onToggleReserve={(table) => {
                if (table.backendId !== undefined) toggleReservedTable(table.backendId);
              }}
              onChangeTableStatus={(table, nextStatus, reservation) =>
                void handleChangeTableStatus(table, nextStatus, reservation)
              }
              onUpdateSeats={(table, seats) => void handleQuickUpdateSeats(table, seats)}
              onAddItemForTable={(table) => {
                setSelectedTableId(String(table.backendId ?? table.id));
                menuPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
              onPrintTableOrder={(table) => {
                const liveOrder =
                  table.backendId !== undefined ? liveTableOrderMap.get(table.backendId) : null;
                if (liveOrder) {
                  setReceiptPreviewOrder(liveOrder);
                }
              }}
              onSettleTableOrder={(table) => {
                const liveOrder =
                  table.backendId !== undefined ? liveTableOrderMap.get(table.backendId) : null;
                if (liveOrder) {
                  setSelectedTableId(String(table.backendId));
                  setPayOrder(liveOrder);
                  setPayAmount(
                    moneyMajorString(
                      Number(liveOrder.dueMinor ?? liveOrder.totalMinor ?? 0),
                      liveOrder.currency || currency,
                    ),
                  );
                }
              }}
              onTransferOrder={(table, targetTableId) => handleTransferOrder(table, targetTableId)}
              onMergeTables={(sourceTable, targetTableId) =>
                handleMergeTables(sourceTable, targetTableId)
              }
              onSplitOrder={(table, itemIds, targetTableId) =>
                handleSplitOrder(table, itemIds, targetTableId)
              }
              onReopenOrder={(orderId) => handleReopenOrder(orderId)}
              onLoadTableHistory={(tableId) => handleLoadTableHistory(tableId)}
              onSaveLayout={(updatedTables) => saveTableLayout(updatedTables)}
              onResetLayout={() => void resetTableLayout()}
              onOpenTableManager={() => setShowTableSettings(true)}
              fmt={fmt}
              currency={currency}
              layoutBusy={layoutBusy}
            />
          </section>

          <section className="cafe-menu-panel" ref={menuPanelRef}>
            {/* Single Horizontal 3D Matte Category Bar Above Products */}
            <div className="cafe-cat-strip" role="tablist" aria-label={text("category")}>
              <button
                type="button"
                role="tab"
                aria-selected={category === "all"}
                className={`cafe-cat-card${category === "all" ? " active" : ""}`}
                onClick={() => setCategory("all")}
              >
                <span className="cafe-cat-thumb">
                  <img src={brandAssets.menuCover} alt={txt(lang, "All", "الكل")} loading="lazy" />
                </span>
                <span>{txt(lang, "All Menu", "الكل")}</span>
              </button>
              {sortedCategories.map((cat: any) => {
                const catPhoto = categoryPhotoMap.get(String(cat.id)) || brandAssets.menuCover;
                const label = lang === "ar" ? cat.nameAr || cat.name : cat.name || cat.nameAr;
                return (
                  <button
                    type="button"
                    role="tab"
                    key={cat.id}
                    aria-selected={category === cat.id}
                    className={`cafe-cat-card${category === cat.id ? " active" : ""}`}
                    onClick={() => setCategory(cat.id)}
                  >
                    <span className="cafe-cat-thumb">
                      <img
                        src={catPhoto}
                        alt={label}
                        loading="lazy"
                        className={isPaddedMenuPhoto(catPhoto) ? "pp-menu-crop" : undefined}
                      />
                    </span>
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            {filteredMenu.length === 0 ? (
              <EmptyState
                title={txt(lang, "No matching menu items", "لا توجد أصناف مطابقة")}
                detail={txt(
                  lang,
                  "Managers can add products or bulk-import the PDF/Excel menu.",
                  "يمكن للمدير إضافة الأصناف أو استيرادها من القائمة.",
                )}
              />
            ) : (
              <div className="cafe-products-scroll">
                <div className="cafe-products-grid is-enlarged">
                  {filteredMenu.map((product: any) => {
                    const catObj = categoryMap.get(String(product.categoryId));
                    const photoUrl = resolveMenuItemPhoto({
                      imageUrl: product.imageUrl,
                      name: product.name,
                      nameAr: product.nameAr,
                      categoryName: catObj?.name || catObj?.nameAr || "",
                    });
                    const cartQty = productQtyMap.get(product.id) || 0;
                    const displayName =
                      lang === "ar" ? product.nameAr || product.name : product.name;
                    const hasOptions =
                      (Array.isArray(product.variants) && product.variants.length > 0) ||
                      (Array.isArray(product.addons) && product.addons.length > 0);

                    return (
                      <CafeProductCard
                        key={product.id}
                        product={product}
                        photoUrl={photoUrl}
                        cartQty={cartQty}
                        displayName={displayName}
                        priceText={fmt(product.priceMinor, product.currency)}
                        hasOptions={hasOptions}
                        disabled={!selectedTable || !selectedShift}
                        lang={lang}
                        onQuickAdd={stableProductClick}
                        onStep={stableProductStep}
                        onCustomize={openProductOptions}
                      />
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Right Sticky Live Invoice Panel (Always Right Side in RTL & LTR) */}
        <aside className="cafe-invoice-panel">
          <div className="cafe-invoice-head">
            <h2>
              <ShoppingCart size={18} />
              <span>
                {text("currentOrder")} ({currentOrderItemsCount})
              </span>
            </h2>
          </div>

          {/* Separate Table Number & Invoice Number Meta Strip */}
          <div className="cafe-invoice-meta-row">
            <div className="cafe-invoice-meta-cell">
              <span>{text("tableNumberLabel")}:</span>
              <strong className="cafe-table-badge-num">
                {selectedTable ? tableDisplayNumber(selectedTable) : "—"}
              </strong>
            </div>
            <div className="cafe-invoice-meta-cell end">
              <span>{text("invoiceNumberLabel")}:</span>
              <strong className="cafe-invoice-num-val">
                {selectedExistingOrder?.invoiceNumber ||
                  (selectedExistingOrder?.id
                    ? `#${String(selectedExistingOrder.id).slice(0, 6).toUpperCase()}`
                    : "—")}
              </strong>
            </div>
          </div>

          {!selectedTable ? (
            <EmptyState
              title={txt(lang, "No table selected", "لم يتم تحديد طاولة")}
              detail={txt(
                lang,
                "Choose any table from the 3D floor plan above to open or resume its bill.",
                "اختر أي طاولة من المخطط أعلاه لفتح أو استئناف فاتورتها.",
              )}
            />
          ) : !selectedExistingOrder || (selectedExistingOrder.items || []).length === 0 ? (
            <>
              <EmptyState
                title={txt(
                  lang,
                  "Tap any product to start this invoice",
                  "اضغط على أي صنف لبدء الفاتورة",
                )}
                detail={txt(
                  lang,
                  "Instant optimistic updates keep your table invoice synced with zero lag.",
                  "الإضافة السريعة تحدّث الفاتورة فوراً دون أي تأخير.",
                )}
              />
              <div className="cafe-invoice-notes-box">
                <label htmlFor="cafe-order-notes-empty">
                  <Pencil size={12} />
                  <span>{text("orderNotesLabel")}</span>
                </label>
                <textarea
                  id="cafe-order-notes-empty"
                  ref={notesInputRef}
                  rows={2}
                  maxLength={500}
                  value={orderNotesDraft}
                  onChange={(e) => setOrderNotesDraft(e.target.value)}
                  onBlur={() => void persistOrderNotes()}
                  placeholder={text("orderNotesPlaceholder")}
                />
              </div>
            </>
          ) : (
            <>
              <div className="cafe-invoice-items">
                {(selectedExistingOrder.items || []).map((line: any) => (
                  <div key={line.id} className="cafe-invoice-line">
                    <div className="cafe-invoice-line-info">
                      <b>{lang === "ar" ? line.nameAr || line.name : line.name}</b>
                      <small className="cafe-invoice-unit-price">
                        {fmt(
                          line.unitMinor ??
                            Math.round(
                              Number(line.lineMinor || 0) / Math.max(1, Number(line.quantity || 1)),
                            ),
                          selectedExistingOrder.currency,
                        )}
                      </small>
                      {line.modifiers?.length > 0 && (
                        <small className="subtle-note">
                          {line.modifiers.map((m: any) => m.name).join(" · ")}
                        </small>
                      )}
                      {line.notes && <small className="subtle-note">{line.notes}</small>}
                    </div>

                    <div className="cafe-invoice-line-controls">
                      <span className="cafe-invoice-qty-tag">{line.quantity}x</span>
                      <div className="qty-pill-controls">
                        <button
                          type="button"
                          aria-label="Decrease"
                          onClick={() => updateLineQtyOptimistic(selectedExistingOrder, line, -1)}
                        >
                          <Minus size={12} />
                        </button>
                        <b>{line.quantity}</b>
                        <button
                          type="button"
                          aria-label="Increase"
                          onClick={() => updateLineQtyOptimistic(selectedExistingOrder, line, 1)}
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                      <button
                        type="button"
                        className="text-button danger-text"
                        aria-label={text("remove")}
                        onClick={() => removeLineOptimistic(selectedExistingOrder, line)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="cafe-invoice-totals">
                <div>
                  <span>{txt(lang, "Subtotal", "المجموع الفرعي")}</span>
                  <b>{fmt(selectedExistingOrder.subtotalMinor, selectedExistingOrder.currency)}</b>
                </div>
                {Number(selectedExistingOrder.discountMinor || 0) > 0 && (
                  <div>
                    <span>{txt(lang, "Discount", "الخصم")}</span>
                    <b>
                      −{fmt(selectedExistingOrder.discountMinor, selectedExistingOrder.currency)}
                    </b>
                  </div>
                )}
                <div>
                  <span>
                    {txt(
                      lang,
                      `Service (${selectedExistingOrder.serviceChargeEnabled ? selectedExistingOrder.serviceChargePercent : 0}%)`,
                      `الخدمة (${selectedExistingOrder.serviceChargeEnabled ? selectedExistingOrder.serviceChargePercent : 0}%)`,
                    )}
                  </span>
                  <b>
                    {fmt(
                      selectedExistingOrder.serviceChargeMinor || 0,
                      selectedExistingOrder.currency,
                    )}
                  </b>
                </div>
                {selectedExistingOrder.vatEnabled && (
                  <div>
                    <span>
                      {txt(
                        lang,
                        `VAT (${selectedExistingOrder.vatPercent}%)`,
                        `ضريبة القيمة المضافة (${selectedExistingOrder.vatPercent}%)`,
                      )}
                    </span>
                    <b>{fmt(selectedExistingOrder.vatMinor, selectedExistingOrder.currency)}</b>
                  </div>
                )}
                {selectedExistingOrder.paidMinor > 0 && (
                  <div>
                    <span>{text("paid")}</span>
                    <b>{fmt(selectedExistingOrder.paidMinor, selectedExistingOrder.currency)}</b>
                  </div>
                )}
              </div>

              <div className="cafe-total-due-bar">
                <span>{txt(lang, "TOTAL:", "المجموع الكلي:")}</span>
                <strong>
                  {fmt(
                    selectedExistingOrder.totalMinor ?? selectedExistingOrder.dueMinor,
                    selectedExistingOrder.currency,
                  )}
                </strong>
              </div>
              {selectedExistingOrder.paidMinor > 0 && selectedExistingOrder.dueMinor > 0 && (
                <div className="cafe-due-remaining-note">
                  <span>{text("due")}:</span>
                  <b>{fmt(selectedExistingOrder.dueMinor, selectedExistingOrder.currency)}</b>
                </div>
              )}

              {/* Persistent Editable Order Notes */}
              <div className="cafe-invoice-notes-box">
                <label htmlFor="cafe-order-notes">
                  <Pencil size={12} />
                  <span>{text("orderNotesLabel")}</span>
                  {savingNotes && <small>({txt(lang, "Saving…", "جارٍ الحفظ…")})</small>}
                </label>
                <textarea
                  id="cafe-order-notes"
                  ref={notesInputRef}
                  rows={2}
                  maxLength={500}
                  value={orderNotesDraft}
                  onChange={(e) => setOrderNotesDraft(e.target.value)}
                  onBlur={() => void persistOrderNotes()}
                  placeholder={text("orderNotesPlaceholder")}
                />
              </div>

              {/* Refund, Preview Receipt & Edit Order Row (Strictly inside Invoice Panel) */}
              <div className="cafe-invoice-actions-row">
                <button
                  type="button"
                  className="cafe-btn-refund"
                  disabled={
                    busy || (selectedExistingOrder.paidMinor === 0 && user.role !== "management")
                  }
                  onClick={() => {
                    if (selectedExistingOrder.paidMinor > 0) {
                      openRefund(selectedExistingOrder);
                    } else {
                      setCancelOrder(selectedExistingOrder);
                    }
                  }}
                >
                  <RotateCcw size={14} />
                  <span>
                    {selectedExistingOrder.paidMinor > 0 ? text("refund") : text("cancel")}
                  </span>
                </button>
                <button
                  type="button"
                  className="cafe-btn-edit-order"
                  onClick={() => setReceiptPreviewOrder(selectedExistingOrder)}
                >
                  <ReceiptText size={14} />
                  <span>{txt(lang, "Preview", "معاينة")}</span>
                </button>
                <button
                  type="button"
                  className="cafe-btn-edit-order"
                  onClick={handleEditOrderAction}
                >
                  <Pencil size={14} />
                  <span>{text("editOrder")}</span>
                </button>
              </div>

              {/* Complete Order & Pay (Green Primary CTA) */}
              <button
                type="button"
                className="cafe-pay-cta green-cta"
                disabled={busy || selectedExistingOrder.dueMinor <= 0 || network === "offline"}
                onClick={() => openPayment(selectedExistingOrder, payMethod)}
              >
                <Printer size={17} />
                <span>{text("completeAndPay")}</span>
              </button>

              {/* Payment Methods Selector Row */}
              <div className="cafe-payment-methods-bar">
                <span className="cafe-payment-methods-label">{text("paymentMethodsTitle")}:</span>
                <div className="cafe-payment-badges">
                  {[
                    { id: "card", icon: CreditCard, label: text("visa") },
                    { id: "instapay", icon: Smartphone, label: text("instapay") },
                    { id: "cash", icon: Wallet, label: text("cash") },
                  ].map(({ id, icon: Icon, label }) => (
                    <button
                      key={id}
                      type="button"
                      className={`cafe-payment-chip${payMethod === id ? " active" : ""}`}
                      onClick={() => setPayMethod(id)}
                    >
                      <Icon size={13} />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </aside>
      </div>

      {/* Open & Historical Invoices Drawer */}
      <div ref={ordersSectionRef}>
        <Card className="orders-panel">
          <SectionTitle
            extra={
              <div className="inline-actions">
                <Button
                  kind={!showHistory ? "secondary" : "quiet"}
                  onClick={() => {
                    setShowHistory(false);
                    setShowOrdersSection(true);
                  }}
                >
                  {txt(lang, "Open invoices", "الفواتير المفتوحة")} ({activeOrderList.length})
                </Button>
                <Button
                  kind={showHistory ? "secondary" : "quiet"}
                  onClick={() => {
                    setShowHistory(true);
                    setShowOrdersSection(true);
                  }}
                >
                  {txt(lang, "Settled history", "سجل الفواتير")}
                </Button>
                <Button kind="quiet" onClick={() => void load()}>
                  <RefreshCw size={15} />
                  {text("refresh")}
                </Button>
                <Button kind="quiet" onClick={() => setShowOrdersSection((prev) => !prev)}>
                  {showOrdersSection ? txt(lang, "Collapse", "طي") : txt(lang, "Expand", "توسيع")}
                </Button>
              </div>
            }
          >
            {showHistory
              ? txt(lang, "Settled & closed invoices", "الفواتير المسواة والمغلقة")
              : txt(lang, "All open table invoices", "جميع الفواتير المفتوحة")}
          </SectionTitle>

          {showOrdersSection && (
            <>
              <Field
                label={txt(
                  lang,
                  "Search table, invoice # or status",
                  "بحث بالطاولة أو رقم الفاتورة أو الحالة",
                )}
              >
                <Input
                  value={orderSearch}
                  onChange={(event) => setOrderSearch(event.target.value)}
                  placeholder={txt(lang, "Search…", "ابحث…")}
                />
              </Field>
              {filteredOrders.length === 0 ? (
                <EmptyState
                  title={text("noData")}
                  detail={
                    showHistory
                      ? txt(
                          lang,
                          "Settled invoices appear here for reprint.",
                          "تظهر الفواتير المسواة هنا لإعادة الطباعة.",
                        )
                      : txt(
                          lang,
                          "Tap any table above to open its invoice.",
                          "اضغط على أي طاولة أعلاه لفتح فاتورتها.",
                        )
                  }
                />
              ) : (
                <div className="order-list">
                  {filteredOrders.map((order: any) => (
                    <OrderCard
                      key={order.id}
                      order={order}
                      fmt={fmt}
                      lang={lang}
                      text={text}
                      statusLabel={statusLabel}
                      busy={busy}
                      onSelectTable={() => {
                        if (order.tableId) setSelectedTableId(String(order.tableId));
                      }}
                      onPay={(o) => openPayment(o)}
                      onRefund={openRefund}
                      onPrint={(snapshot) => setReceiptPreviewOrder(snapshot)}
                      canRefund={user.role === "management"}
                      onCancel={(o) => setCancelOrder(o)}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </Card>
      </div>

      {/* Upgraded Shift Revenue Modal (أرباح الوردية اليوم) */}
      {showShiftSummary && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowShiftSummary(false);
          }}
        >
          <section
            className="modal-card session-detail-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cafe-shift-summary-title"
          >
            <div className="modal-heading">
              <h2 id="cafe-shift-summary-title">{text("shiftRevenueToday")}</h2>
              <Button kind="quiet" onClick={() => setShowShiftSummary(false)}>
                <X size={17} />
              </Button>
            </div>
            {!selectedShift ? (
              <Alert kind="warning">
                {txt(lang, "No open Café shift at the moment.", "لا توجد وردية مقهى مفتوحة حالياً.")}
              </Alert>
            ) : shiftSummaryLoading ? (
              <p className="subtle-note">{text("loading")}…</p>
            ) : (
              <div className="stack">
                <div className="ticket-drawer-specs">
                  <div className="ticket-drawer-spec-row">
                    <span>{txt(lang, "Opened by", "فُتحت بواسطة")}</span>
                    <strong>
                      {shiftSummaryStats?.openedByUsername ||
                        selectedShift.openedByUsername ||
                        shiftSummaryStats?.openedByName ||
                        selectedShift.openedByName ||
                        user.username ||
                        user.name}
                    </strong>
                  </div>
                  <div className="ticket-drawer-spec-row">
                    <span>{text("invoiceCount")}</span>
                    <strong>
                      {Number(shiftSummaryStats?.invoiceCount || 0)} ({txt(lang, "Open", "مفتوحة")}:{" "}
                      {Number(shiftSummaryStats?.openOrderCount ?? activeOrderList.length)})
                    </strong>
                  </div>
                  <div className="ticket-drawer-spec-row">
                    <span>{text("grossSales")}</span>
                    <strong>
                      {fmt(Number(shiftSummaryStats?.grossSalesMinor || 0), selectedShift.currency)}
                    </strong>
                  </div>
                  <div className="ticket-drawer-spec-row">
                    <span>{text("serviceChargeTotal")}</span>
                    <strong>
                      {fmt(
                        Number(shiftSummaryStats?.serviceChargeTotalMinor || 0),
                        selectedShift.currency,
                      )}
                    </strong>
                  </div>
                  <div className="ticket-drawer-spec-row">
                    <span>{text("totalRefunds")}</span>
                    <strong>
                      −
                      {fmt(
                        Number(shiftSummaryStats?.totalRefundsMinor || 0),
                        selectedShift.currency,
                      )}
                    </strong>
                  </div>
                  <div className="ticket-drawer-spec-row">
                    <span>{text("netSales")}</span>
                    <strong>
                      {fmt(Number(shiftSummaryStats?.netSalesMinor || 0), selectedShift.currency)}
                    </strong>
                  </div>
                  <div className="ticket-drawer-spec-row">
                    <span>{text("cash")}</span>
                    <strong>
                      {fmt(
                        Number(
                          shiftSummaryStats?.cashPaymentsMinor ??
                            shiftSummaryStats?.byMethod?.cash ??
                            0,
                        ),
                        selectedShift.currency,
                      )}
                    </strong>
                  </div>
                  <div className="ticket-drawer-spec-row">
                    <span>{text("instapay")}</span>
                    <strong>
                      {fmt(
                        Number(
                          shiftSummaryStats?.instapayPaymentsMinor ??
                            shiftSummaryStats?.byMethod?.instapay ??
                            0,
                        ),
                        selectedShift.currency,
                      )}
                    </strong>
                  </div>
                  <div className="ticket-drawer-spec-row">
                    <span>{text("visa")}</span>
                    <strong>
                      {fmt(
                        Number(
                          shiftSummaryStats?.cardPaymentsMinor ??
                            shiftSummaryStats?.byMethod?.card ??
                            0,
                        ),
                        selectedShift.currency,
                      )}
                    </strong>
                  </div>
                  <div className="ticket-drawer-spec-row">
                    <span>{text("openingFloat")}</span>
                    <strong>
                      {fmt(
                        Number(
                          shiftSummaryStats?.openingFloatMinor ??
                            selectedShift.openingFloatMinor ??
                            0,
                        ),
                        selectedShift.currency,
                      )}
                    </strong>
                  </div>
                  <div className="ticket-drawer-spec-row">
                    <span>{text("expectedCash")}</span>
                    <strong>
                      {fmt(
                        Number(
                          shiftSummaryStats?.expectedMinor ?? selectedShift.openingFloatMinor ?? 0,
                        ),
                        selectedShift.currency,
                      )}
                    </strong>
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Table Settings Modal */}
      {showTableSettings && canEditTables && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowTableSettings(false);
          }}
        >
          <section
            className="modal-card session-detail-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="table-settings-title"
          >
            <div className="modal-heading">
              <h2 id="table-settings-title">{text("tableSettings")}</h2>
              <Button kind="quiet" onClick={() => setShowTableSettings(false)}>
                <X size={17} />
              </Button>
            </div>
            <div className="table-config-list" style={{ marginBottom: 14 }}>
              {orderTablesRtlRows(tables).map((table: any) => (
                <div className="table-config-row" key={table.id}>
                  <Field label={`${txt(lang, "Table", "طاولة")} #${table.id}`}>
                    <Input
                      value={tableNames[table.id] ?? table.label}
                      onChange={(event) =>
                        setTableNames((current) => ({ ...current, [table.id]: event.target.value }))
                      }
                      maxLength={48}
                    />
                  </Field>
                  <div className="table-config-actions">
                    <Button
                      kind="secondary"
                      disabled={
                        busy || (tableNames[table.id] ?? table.label).trim() === table.label
                      }
                      onClick={() => void updateTable(table, table.active)}
                    >
                      {text("save")}
                    </Button>
                    <Button
                      kind={table.active ? "quiet" : "secondary"}
                      disabled={
                        busy || (table.active && (table.status === "occupied" || table.occupied))
                      }
                      onClick={() => void updateTable(table, !table.active)}
                    >
                      {table.active ? text("deactivate") : text("activate")}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
            <form className="add-table-form" onSubmit={(event) => void addTable(event)}>
              <Field label={txt(lang, "Add new table", "إضافة طاولة جديدة")}>
                <Input
                  value={newTableLabel}
                  onChange={(event) => setNewTableLabel(event.target.value)}
                  maxLength={48}
                  placeholder={`${tables.length + 1}`}
                  required
                />
              </Field>
              <Button type="submit" disabled={busy}>
                <Plus size={15} />
                {text("add")}
              </Button>
            </form>
          </section>
        </div>
      )}

      {/* Variants & Add-ons Modal */}
      {optionItem && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOptionItem(null);
          }}
        >
          <form
            className="modal-card stack"
            role="dialog"
            aria-modal="true"
            onSubmit={submitProductOption}
          >
            <div className="modal-heading">
              <h2>{lang === "ar" ? optionItem.nameAr || optionItem.name : optionItem.name}</h2>
              <Button kind="quiet" type="button" onClick={() => setOptionItem(null)}>
                <X size={17} />
              </Button>
            </div>
            {optionItem.variants?.length > 0 && (
              <Field label={text("variant")}>
                <Select
                  value={variant}
                  onChange={(event) => setVariant(event.target.value)}
                  required
                >
                  {optionItem.variants.map((choice: any) => (
                    <option key={choice.name} value={choice.name}>
                      {choice.name} + {fmt(choice.priceMinor, optionItem.currency)}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {optionItem.addons?.length > 0 && (
              <Field label={text("addons")}>
                <div className="check-list">
                  {optionItem.addons.map((choice: any) => (
                    <label key={choice.name} className="check-option">
                      <input
                        type="checkbox"
                        checked={addons.includes(choice.name)}
                        onChange={(event) =>
                          setAddons((current) =>
                            event.target.checked
                              ? [...current, choice.name]
                              : current.filter((n) => n !== choice.name),
                          )
                        }
                      />
                      <span>
                        {choice.name} + {fmt(choice.priceMinor, optionItem.currency)}
                      </span>
                    </label>
                  ))}
                </div>
              </Field>
            )}
            <div className="form-grid">
              <Field label={text("quantity")}>
                <Input
                  type="number"
                  min="1"
                  max="30"
                  step="1"
                  value={itemQty}
                  onChange={(e) => setItemQty(e.target.value)}
                />
              </Field>
              <Field label={text("notes")}>
                <Input
                  value={itemNotes}
                  onChange={(e) => setItemNotes(e.target.value)}
                  maxLength={500}
                />
              </Field>
            </div>
            <div className="form-actions">
              <Button kind="secondary" type="button" onClick={() => setOptionItem(null)}>
                {text("cancel")}
              </Button>
              <Button type="submit">
                <Plus size={15} />
                {text("addToOrder")}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Settlement Modal */}
      {payOrder && (
        <div className="modal-backdrop">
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
              {(payOrder.items || []).map((line: any) => (
                <div className="receipt-preview-line" key={line.id}>
                  <span>
                    {line.quantity}× {line.name}
                    {line.modifiers?.length ? (
                      <small>{line.modifiers.map((m: any) => m.name).join(" · ")}</small>
                    ) : null}
                  </span>
                  <b>{fmt(line.lineMinor, payOrder.currency)}</b>
                </div>
              ))}
              <div className="receipt-preview-line">
                <span>{txt(lang, "Subtotal", "المجموع الفرعي")}</span>
                <b>{fmt(payOrder.subtotalMinor, payOrder.currency)}</b>
              </div>
              {payOrder.discountMinor > 0 && (
                <div className="receipt-preview-line">
                  <span>{txt(lang, "Discount", "الخصم")}</span>
                  <b>−{fmt(payOrder.discountMinor, payOrder.currency)}</b>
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
                  <b>{fmt(payOrder.serviceChargeMinor, payOrder.currency)}</b>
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
                  <b>{fmt(payOrder.vatMinor, payOrder.currency)}</b>
                </div>
              )}
              <div className="receipt-preview-line">
                <span>{text("total")}</span>
                <b>{fmt(payOrder.totalMinor, payOrder.currency)}</b>
              </div>
              <div className="receipt-preview-line">
                <span>{text("paid")}</span>
                <b>{fmt(payOrder.paidMinor, payOrder.currency)}</b>
              </div>
              <div className="receipt-preview-line receipt-preview-due">
                <span>{text("due")}</span>
                <b>{fmt(payOrder.dueMinor, payOrder.currency)}</b>
              </div>
            </div>
            <div className="settlement-fields">
              <Field label={`${txt(lang, "Payment amount", "مبلغ الدفع")} (${payOrder.currency})`}>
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
                  {methods.map((method) => (
                    <option key={method} value={method}>
                      {text(method)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {(() => {
              let amount = -1;
              try {
                amount = moneyMinor(payAmount || "0", payOrder.currency);
              } catch {
                /* invalid */
              }
              const full = amount === payOrder.dueMinor;
              const partial = amount > 0 && amount < payOrder.dueMinor;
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

      {/* Receipt Preview Modal (ESC + backdrop click closeable) */}
      {receiptPreviewOrder && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setReceiptPreviewOrder(null);
          }}
        >
          <section
            className="modal-card receipt-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cafe-receipt-preview-title"
          >
            <div className="modal-heading">
              <h2 id="cafe-receipt-preview-title">
                {txt(lang, "Receipt Preview", "معاينة الإيصال")}
              </h2>
              <Button kind="quiet" onClick={() => setReceiptPreviewOrder(null)}>
                <X size={17} />
              </Button>
            </div>
            <Field label={txt(lang, "Paper format", "حجم الورق")}>
              <Select
                value={receiptPaper}
                onChange={(event) => setReceiptPaper(event.target.value as ReceiptPaper)}
              >
                {receiptPaperOptions(lang === "ar" ? "ar" : "en").map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </Field>
            <div
              className="receipt-preview-stage"
              dangerouslySetInnerHTML={{
                __html: cafeReceiptMarkup(
                  receiptPreview(receiptPreviewOrder, user.name || ""),
                  lang === "ar" ? "ar" : "en",
                  receiptPaper,
                ),
              }}
            />
            <div className="form-actions">
              <Button
                onClick={() =>
                  printInvoice(
                    receiptPreview(receiptPreviewOrder, user.name || ""),
                    lang,
                    receiptPaper,
                  )
                }
              >
                <Printer size={15} />
                {txt(lang, "Print / Save PDF", "طباعة / حفظ PDF")}
              </Button>
              <Button kind="quiet" onClick={() => setReceiptPreviewOrder(null)}>
                {text("close")}
              </Button>
            </div>
          </section>
        </div>
      )}

      {/* Refund Modal */}
      {refundOrder && (
        <div className="modal-backdrop">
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
              {fmt(refundOrder.paidMinor, refundOrder.currency)}.
            </Alert>
            <Field label={`${text("amount")} (${refundOrder.currency})`}>
              <Input
                type="number"
                min="0.01"
                max={moneyMajorString(refundOrder.paidMinor, refundOrder.currency)}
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
                {methods.map((method) => (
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
        <div className="modal-backdrop">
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

function OrderCard({
  order,
  fmt,
  lang,
  text,
  statusLabel,
  busy,
  onSelectTable,
  onPay,
  onRefund,
  onPrint,
  canRefund,
  onCancel,
}: {
  order: any;
  fmt: (amount: number, currency?: string) => string;
  lang: string;
  text: (key: string) => string;
  statusLabel: (status: string) => string;
  busy: boolean;
  onSelectTable: () => void;
  onPay: (order: any) => void;
  onRefund: (order: any) => void;
  onPrint: (snapshot: any) => void;
  canRefund: boolean;
  onCancel: (order: any) => void;
}) {
  const receipt = order.receiptSnapshot;
  const statusKind =
    order.status === "paid"
      ? "success"
      : order.status === "cancelled" || order.status === "refunded"
        ? "danger"
        : "warning";
  return (
    <article className={`order-card order-${order.status}`}>
      <div className="order-head">
        <div>
          <strong>
            {order.stationLabel || (lang === "ar" ? "فاتورة" : "Invoice")}{" "}
            <span className="id-short">
              {order.invoiceNumber || `#${String(order.id).slice(0, 8)}`}
            </span>
          </strong>
          <small>{formatDate(order.createdAt, lang)}</small>
        </div>
        <Badge kind={statusKind}>{statusLabel(order.status)}</Badge>
      </div>
      <div className="order-lines">
        {(order.items || []).map((line: any) => (
          <div key={line.id} className="order-line">
            <span>
              <b>{line.quantity}×</b> {line.name}
            </span>
            <b>{fmt(line.lineMinor, order.currency)}</b>
          </div>
        ))}
      </div>
      <div className="order-total">
        <span>{text("total")}</span>
        <strong>{fmt(order.totalMinor, order.currency)}</strong>
      </div>
      {(order.serviceChargeEnabled || order.vatEnabled) && (
        <small className="subtle-note">
          {order.serviceChargeEnabled
            ? `${txt(lang, "Service", "خدمة")} ${order.serviceChargePercent}%`
            : ""}
          {order.serviceChargeEnabled && order.vatEnabled ? " · " : ""}
          {order.vatEnabled ? `VAT ${order.vatPercent}%` : ""}
        </small>
      )}
      <div className="order-actions">
        {activeStates.includes(order.status) && order.tableId && (
          <Button kind="secondary" disabled={busy} onClick={onSelectTable}>
            {txt(lang, "Open Table POS", "فتح على الطاولة")}
          </Button>
        )}
        {activeStates.includes(order.status) && order.dueMinor > 0 && (
          <Button kind="success" disabled={busy} onClick={() => onPay(order)}>
            <WalletCards size={15} />
            {text("settleInvoice")}
          </Button>
        )}
        {activeStates.includes(order.status) && order.paidMinor === 0 && (
          <Button kind="danger" disabled={busy} onClick={() => onCancel(order)}>
            {text("cancel")}
          </Button>
        )}
        {receipt && (
          <Button kind="secondary" disabled={busy} onClick={() => onPrint(receipt)}>
            <Printer size={15} />
            {txt(lang, "Reprint", "إعادة طباعة")}
          </Button>
        )}
        {canRefund && order.paidMinor > 0 && (
          <Button kind="danger" disabled={busy} onClick={() => onRefund(order)}>
            {text("refund")}
          </Button>
        )}
      </div>
    </article>
  );
}
