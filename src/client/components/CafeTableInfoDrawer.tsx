import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowRightLeft,
  CalendarClock,
  CheckCircle2,
  Clock,
  CreditCard,
  GitMerge,
  History,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  Scissors,
  Sparkles,
  User,
  Users,
  Utensils,
  X,
} from "lucide-react";
import type {
  CafeTable,
  TableHistoryData,
  TableReservation,
  TableStatus,
} from "./cafeFloorGeometry.js";

export interface CafeTableInfoDrawerProps {
  table: CafeTable;
  allTables: CafeTable[];
  lang: "ar" | "en";
  canManageTables: boolean;
  formatMoney: (minor: number) => string;
  onClose: () => void;
  onChangeStatus?: (
    table: CafeTable,
    status: "available" | "reserved" | "cleaning" | "unavailable",
    reservation?: TableReservation | null,
  ) => void;
  onAddItemForTable?: (table: CafeTable) => void;
  onPrintTableOrder?: (table: CafeTable) => void;
  onSettleTableOrder?: (table: CafeTable) => void;
  onTransferOrder?: (table: CafeTable, targetTableId: number) => Promise<void> | void;
  onMergeTables?: (sourceTable: CafeTable, targetTableId: number) => Promise<void> | void;
  onSplitOrder?: (
    table: CafeTable,
    itemIds: string[],
    targetTableId: number | null,
  ) => Promise<void> | void;
  onReopenOrder?: (orderId: string) => Promise<void> | void;
  onLoadTableHistory?: (tableId: number) => Promise<TableHistoryData | null>;
}

const STATUS_BADGE: Record<TableStatus, { ar: string; en: string; color: string; bg: string }> = {
  available: { ar: "متاحة", en: "Available", color: "#15803D", bg: "rgba(22,163,74,0.14)" },
  occupied: { ar: "مشغولة", en: "Occupied", color: "#1D4ED8", bg: "rgba(37,99,235,0.14)" },
  unpaid: {
    ar: "فاتورة غير مدفوعة",
    en: "Unpaid Bill",
    color: "#B45309",
    bg: "rgba(217,119,6,0.16)",
  },
  reserved: { ar: "محجوزة", en: "Reserved", color: "#EA580C", bg: "rgba(234,88,12,0.15)" },
  cleaning: { ar: "تنظيف", en: "Cleaning", color: "#475569", bg: "rgba(100,116,139,0.16)" },
  unavailable: {
    ar: "غير متاحة",
    en: "Unavailable",
    color: "#334155",
    bg: "rgba(51,65,85,0.18)",
  },
  pending: { ar: "قيد التحضير", en: "Pending", color: "#1D4ED8", bg: "rgba(37,99,235,0.14)" },
  overdue: { ar: "مشغولة", en: "Occupied", color: "#1D4ED8", bg: "rgba(37,99,235,0.14)" },
};

function formatDuration(iso?: string | null, lang: "ar" | "en" = "ar"): string {
  if (!iso) return lang === "ar" ? "—" : "—";
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms)) return "—";
  const mins = Math.max(0, Math.floor((Date.now() - ms) / 60_000));
  if (mins < 1) return lang === "ar" ? "أقل من دقيقة" : "< 1m";
  if (mins < 60) return lang === "ar" ? `${mins} دقيقة` : `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return lang === "ar" ? `${h} س ${m ? `${m} د` : ""}`.trim() : `${h}h ${m ? `${m}m` : ""}`.trim();
}

function formatTimeShort(iso?: string | null, lang: "ar" | "en" = "ar"): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "—";
  try {
    return new Intl.DateTimeFormat(lang === "ar" ? "ar-EG" : "en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return d.toLocaleTimeString();
  }
}

export const CafeTableInfoDrawer: React.FC<CafeTableInfoDrawerProps> = ({
  table,
  allTables,
  lang,
  canManageTables,
  formatMoney,
  onClose,
  onChangeStatus,
  onAddItemForTable,
  onPrintTableOrder,
  onSettleTableOrder,
  onTransferOrder,
  onMergeTables,
  onSplitOrder,
  onReopenOrder,
  onLoadTableHistory,
}) => {
  const isAr = lang === "ar";
  const hasActiveOrder = Boolean(table.orderId && table.order);
  const badge = STATUS_BADGE[table.status] || STATUS_BADGE.available;

  const [activeTab, setActiveTab] = useState<"live" | "actions" | "history">("live");
  const [actionMode, setActionMode] = useState<"none" | "transfer" | "merge" | "split" | "reserve">(
    "none",
  );
  const [busyAction, setBusyAction] = useState(false);

  // Live duration tick every 30s
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setTick((v) => v + 1), 30_000);
    return () => window.clearInterval(t);
  }, []);

  // Reset sub-modes when switching tables
  useEffect(() => {
    setActionMode("none");
    setSelectedTargetId("");
    setSplitItemIds([]);
    setReserveGuest(table.reservation?.guestName || "");
    setReservePhone(table.reservation?.phone || "");
    setReserveTime(table.reservation?.time || "");
    setReserveParty(table.reservation?.partySize || table.seats || 4);
    setReserveNotes(table.reservation?.notes || "");
  }, [table.id, table.reservation, table.seats]);

  // Transfer / Merge / Split state
  const [selectedTargetId, setSelectedTargetId] = useState<string>("");
  const [splitItemIds, setSplitItemIds] = useState<string[]>([]);

  // Reservation form state
  const [reserveGuest, setReserveGuest] = useState(table.reservation?.guestName || "");
  const [reservePhone, setReservePhone] = useState(table.reservation?.phone || "");
  const [reserveTime, setReserveTime] = useState(table.reservation?.time || "");
  const [reserveParty, setReserveParty] = useState(
    table.reservation?.partySize || table.seats || 4,
  );
  const [reserveNotes, setReserveNotes] = useState(table.reservation?.notes || "");

  // History & analytics state
  const [historyData, setHistoryData] = useState<TableHistoryData | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  useEffect(() => {
    if (activeTab !== "history" || !table.backendId || !onLoadTableHistory) return;
    let cancelled = false;
    setHistoryLoading(true);
    onLoadTableHistory(table.backendId)
      .then((res) => {
        if (!cancelled) setHistoryData(res);
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, table.backendId, onLoadTableHistory]);

  const availableTransferTargets = useMemo(
    () =>
      allTables.filter(
        (t) =>
          t.backendId !== undefined &&
          t.id !== table.id &&
          !t.orderId &&
          t.status !== "unavailable",
      ),
    [allTables, table.id],
  );

  const occupiedMergeTargets = useMemo(
    () =>
      allTables.filter((t) => t.backendId !== undefined && t.id !== table.id && Boolean(t.orderId)),
    [allTables, table.id],
  );

  const totalItemsQty = useMemo(() => {
    if (!table.order?.items) return table.itemCount ?? 0;
    return table.order.items.reduce((s, it) => s + Number(it.quantity || 1), 0);
  }, [table.order, table.itemCount]);

  const handleSubmitTransfer = async () => {
    const tid = Number(selectedTargetId);
    if (!tid || !onTransferOrder) return;
    setBusyAction(true);
    try {
      await onTransferOrder(table, tid);
      setActionMode("none");
      setSelectedTargetId("");
    } finally {
      setBusyAction(false);
    }
  };

  const handleSubmitMerge = async () => {
    const tid = Number(selectedTargetId);
    if (!tid || !onMergeTables) return;
    setBusyAction(true);
    try {
      await onMergeTables(table, tid);
      setActionMode("none");
      setSelectedTargetId("");
    } finally {
      setBusyAction(false);
    }
  };

  const handleSubmitSplit = async () => {
    if (!splitItemIds.length || !onSplitOrder) return;
    const tid = selectedTargetId ? Number(selectedTargetId) : null;
    setBusyAction(true);
    try {
      await onSplitOrder(table, splitItemIds, tid);
      setActionMode("none");
      setSplitItemIds([]);
      setSelectedTargetId("");
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveReservation = () => {
    if (!onChangeStatus) return;
    onChangeStatus(table, "reserved", {
      guestName: reserveGuest.trim() || (isAr ? "حجز ضيف" : "Guest"),
      phone: reservePhone.trim(),
      time: reserveTime.trim(),
      partySize: Math.max(1, Math.min(40, reserveParty)),
      notes: reserveNotes.trim(),
    });
    setActionMode("none");
  };

  const seatingLabel =
    table.type === "booth" || table.type === "rectangular"
      ? isAr
        ? "طاولة مستطيلة (كنبة)"
        : "Rectangular / Sofa"
      : isAr
        ? "طاولة دائرية"
        : "Round Table";

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="absolute inset-y-2.5 end-2.5 z-40 w-[min(94%,375px)] rounded-2xl border border-slate-200/85 dark:border-white/15 bg-white/95 dark:bg-slate-950/92 backdrop-blur-2xl shadow-2xl flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200/80 dark:border-white/10 bg-gradient-to-l from-slate-50/90 to-white/60 dark:from-slate-900/90 dark:to-slate-950/60">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-10 h-10 rounded-xl flex items-center justify-center text-white font-black text-base tabular-nums shrink-0 shadow-sm"
            style={{ backgroundColor: badge.color }}
          >
            {table.label}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-extrabold text-sm text-slate-900 dark:text-white truncate">
                {isAr ? `طاولة ${table.label}` : `Table ${table.label}`}
              </span>
              {table.locked && (
                <Lock size={12} className="text-amber-500 shrink-0" aria-label="Locked" />
              )}
              <span
                className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-extrabold whitespace-nowrap"
                style={{ backgroundColor: badge.bg, color: badge.color }}
              >
                {isAr ? badge.ar : badge.en}
              </span>
            </div>
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-2 mt-0.5">
              <span className="inline-flex items-center gap-1">
                <Users size={11} />
                {table.seats} {isAr ? "مقاعد" : "seats"}
              </span>
              <span>·</span>
              <span>{seatingLabel}</span>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={isAr ? "إغلاق" : "Close"}
          className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200/70 dark:hover:bg-white/10 cursor-pointer shrink-0"
        >
          <X size={16} />
        </button>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-3 gap-1 p-1.5 border-b border-slate-200/70 dark:border-white/10 bg-slate-100/70 dark:bg-slate-900/60">
        {(
          [
            { key: "live" as const, icon: Utensils, label: isAr ? "الفاتورة" : "Live Info" },
            { key: "actions" as const, icon: ArrowRightLeft, label: isAr ? "العمليات" : "Actions" },
            { key: "history" as const, icon: History, label: isAr ? "السجل" : "History" },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] font-extrabold whitespace-nowrap cursor-pointer transition-all ${
                active
                  ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <Icon size={13} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        {activeTab === "live" && (
          <>
            {/* Quick Operational Status Switcher (only when no active order) */}
            {!hasActiveOrder && onChangeStatus && (
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block">
                  {isAr ? "تغيير حالة الطاولة" : "Table Status"}
                </span>
                <div className="grid grid-cols-4 gap-1">
                  {(
                    [
                      { key: "available" as const, ar: "متاح", en: "Free", color: "#10B981" },
                      { key: "reserved" as const, ar: "محجوز", en: "Reserved", color: "#2563EB" },
                      { key: "cleaning" as const, ar: "تنظيف", en: "Cleaning", color: "#64748B" },
                      {
                        key: "unavailable" as const,
                        ar: "غير متاح",
                        en: "Closed",
                        color: "#334155",
                      },
                    ] as const
                  ).map((st) => {
                    const active = table.status === st.key;
                    return (
                      <button
                        key={st.key}
                        type="button"
                        onClick={() => {
                          if (st.key === "reserved") {
                            setActionMode("reserve");
                          } else {
                            onChangeStatus(table, st.key, null);
                            setActionMode("none");
                          }
                        }}
                        className={`px-1.5 py-1.5 rounded-lg text-[10px] font-extrabold border cursor-pointer transition-all whitespace-nowrap ${
                          active
                            ? "text-white border-transparent shadow-sm"
                            : "bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-white/10 hover:bg-slate-100"
                        }`}
                        style={active ? { backgroundColor: st.color } : undefined}
                      >
                        {isAr ? st.ar : st.en}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Inline Reservation Card or Form */}
            {actionMode === "reserve" && !hasActiveOrder && (
              <div className="p-3 rounded-xl border border-blue-200 dark:border-blue-500/30 bg-blue-50/70 dark:bg-blue-950/30 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-blue-800 dark:text-blue-200 inline-flex items-center gap-1.5">
                    <CalendarClock size={14} />
                    {isAr ? "تفاصيل حجز الطاولة" : "Table Reservation"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActionMode("none")}
                    className="text-[11px] font-bold text-slate-500 cursor-pointer"
                  >
                    {isAr ? "إلغاء" : "Cancel"}
                  </button>
                </div>
                <input
                  type="text"
                  value={reserveGuest}
                  onChange={(e) => setReserveGuest(e.target.value)}
                  placeholder={isAr ? "اسم العميل" : "Guest name"}
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 text-xs font-semibold"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={reservePhone}
                    onChange={(e) => setReservePhone(e.target.value)}
                    placeholder={isAr ? "رقم الهاتف" : "Phone"}
                    className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 text-xs font-semibold"
                  />
                  <input
                    type="text"
                    value={reserveTime}
                    onChange={(e) => setReserveTime(e.target.value)}
                    placeholder={isAr ? "الوقت (مثال 7:30 م)" : "Time (e.g. 7:30 PM)"}
                    className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 text-xs font-semibold"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={reserveParty}
                    onChange={(e) => setReserveParty(Number(e.target.value) || 4)}
                    placeholder={isAr ? "الأفراد" : "Guests"}
                    className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 text-xs font-semibold tabular-nums"
                  />
                  <input
                    type="text"
                    value={reserveNotes}
                    onChange={(e) => setReserveNotes(e.target.value)}
                    placeholder={isAr ? "ملاحظات الحجز" : "Notes"}
                    className="col-span-2 h-8 px-2.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 text-xs font-semibold"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSaveReservation}
                  className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold cursor-pointer"
                >
                  {isAr ? "تأكيد الحجز" : "Confirm Reservation"}
                </button>
              </div>
            )}

            {table.status === "reserved" && table.reservation && actionMode !== "reserve" && (
              <div className="p-3 rounded-xl border border-blue-200 dark:border-blue-500/30 bg-blue-50/70 dark:bg-blue-950/30 space-y-1 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-blue-800 dark:text-blue-200 inline-flex items-center gap-1.5">
                    <CalendarClock size={14} />
                    {table.reservation.guestName || (isAr ? "حجز مؤكد" : "Reserved")}
                  </span>
                  {onChangeStatus && (
                    <button
                      type="button"
                      onClick={() => onChangeStatus(table, "available", null)}
                      className="text-[11px] font-bold text-rose-600 dark:text-rose-400 cursor-pointer"
                    >
                      {isAr ? "إلغاء الحجز" : "Cancel"}
                    </button>
                  )}
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap gap-x-3 gap-y-0.5">
                  {table.reservation.phone && <span>📞 {table.reservation.phone}</span>}
                  {table.reservation.time && <span>🕒 {table.reservation.time}</span>}
                  <span>
                    👥 {table.reservation.partySize} {isAr ? "أفراد" : "guests"}
                  </span>
                </div>
                {table.reservation.notes && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {table.reservation.notes}
                  </p>
                )}
              </div>
            )}

            {/* Active Invoice Telemetry & Items */}
            {hasActiveOrder && table.order ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-white/10">
                    <span className="text-[10px] font-bold text-slate-500 block">
                      {isAr ? "رقم الفاتورة" : "Invoice #"}
                    </span>
                    <span className="text-xs font-black text-slate-900 dark:text-white tabular-nums">
                      {table.order.invoiceNumber || `#${table.order.id.slice(0, 6)}`}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-white/10">
                    <span className="text-[10px] font-bold text-slate-500 block">
                      {isAr ? "مدة الإشغال" : "Occupancy"}
                    </span>
                    <span className="text-xs font-black text-slate-900 dark:text-white inline-flex items-center gap-1 tabular-nums">
                      <Clock size={11} className="text-amber-500" />
                      {formatDuration(table.order.createdAt, lang)}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-white/10">
                    <span className="text-[10px] font-bold text-slate-500 block">
                      {isAr ? "وقت الفتح" : "Opened At"}
                    </span>
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                      {formatTimeShort(table.order.createdAt, lang)}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-white/10">
                    <span className="text-[10px] font-bold text-slate-500 block">
                      {isAr ? "الكاشير" : "Cashier"}
                    </span>
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1 truncate max-w-full">
                      <User size={11} className="shrink-0" />
                      <span className="truncate">
                        {table.order.cashierName || table.orderCashierName || "—"}
                      </span>
                    </span>
                  </div>
                </div>

                {/* Items List */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                    <span>{isAr ? "الأصناف المطلوبة" : "Ordered Items"}</span>
                    <span className="tabular-nums">
                      {totalItemsQty} {isAr ? "صنف" : "items"}
                    </span>
                  </div>
                  <div className="space-y-1 max-h-44 overflow-y-auto pe-0.5">
                    {table.order.items.map((it) => (
                      <div
                        key={it.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200/70 dark:border-white/10 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 dark:text-white truncate">
                            <span className="inline-block px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300 font-extrabold me-1.5 tabular-nums">
                              ×{it.quantity}
                            </span>
                            {it.name}
                          </div>
                          {it.notes && (
                            <div className="text-[10px] text-slate-500 truncate mt-0.5">
                              {it.notes}
                            </div>
                          )}
                        </div>
                        <span className="font-extrabold text-slate-900 dark:text-slate-100 whitespace-nowrap tabular-nums">
                          {formatMoney(it.lineMinor)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Financial Summary */}
                <div className="p-3 rounded-xl bg-slate-900 text-white dark:bg-white/10 space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span>{isAr ? "الإجمالي الفرعي" : "Subtotal"}</span>
                    <span className="tabular-nums font-bold">
                      {formatMoney(table.order.subtotalMinor)}
                    </span>
                  </div>
                  {(table.order.serviceChargeMinor ?? 0) > 0 && (
                    <div className="flex items-center justify-between text-xs text-slate-300">
                      <span>{isAr ? "رسوم الخدمة" : "Service"}</span>
                      <span className="tabular-nums font-bold">
                        {formatMoney(table.order.serviceChargeMinor ?? 0)}
                      </span>
                    </div>
                  )}
                  {(table.order.vatMinor ?? 0) > 0 && (
                    <div className="flex items-center justify-between text-xs text-slate-300">
                      <span>{isAr ? "الضريبة" : "VAT"}</span>
                      <span className="tabular-nums font-bold">
                        {formatMoney(table.order.vatMinor ?? 0)}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-1.5 border-t border-white/15">
                    <span className="text-xs font-extrabold">
                      {isAr ? "الإجمالي المستحق" : "Total Due"}
                    </span>
                    <span className="text-base font-black text-emerald-400 tabular-nums">
                      {formatMoney(table.order.dueMinor ?? table.order.totalMinor)}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-5 px-4 text-center rounded-xl border border-dashed border-slate-300 dark:border-white/15 bg-slate-50/70 dark:bg-white/5">
                <Sparkles size={22} className="mx-auto mb-1.5 text-emerald-500" />
                <p className="text-xs font-extrabold text-slate-800 dark:text-slate-100">
                  {table.status === "cleaning"
                    ? isAr
                      ? "الطاولة قيد التنظيف حالياً"
                      : "Table is currently being cleaned"
                    : table.status === "unavailable"
                      ? isAr
                        ? "الطاولة غير متاحة مؤقتاً"
                        : "Table is temporarily unavailable"
                      : isAr
                        ? "الطاولة جاهزة لاستقبال طلب جديد"
                        : "Table is ready for a new order"}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  {isAr
                    ? "اضغط على «فتح طلب / إضافة أصناف» للبدء من قائمة المقهى."
                    : "Click Open / Add Items to begin ordering from the café menu."}
                </p>
              </div>
            )}
          </>
        )}

        {activeTab === "actions" && (
          <div className="space-y-2.5">
            {hasActiveOrder && table.order ? (
              <>
                {/* Transfer / Move Table */}
                <div className="p-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-slate-900/60 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-slate-800 dark:text-white inline-flex items-center gap-1.5">
                      <ArrowRightLeft size={14} className="text-blue-600" />
                      {isAr
                        ? "نقل الفاتورة / العملاء لطاولة أخرى"
                        : "Transfer Invoice / Move Table"}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={actionMode === "transfer" ? selectedTargetId : ""}
                      onChange={(e) => {
                        setActionMode("transfer");
                        setSelectedTargetId(e.target.value);
                      }}
                      className="flex-1 h-9 px-2.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-950 text-xs font-bold"
                    >
                      <option value="">
                        {isAr ? "اختر الطاولة المتاحة..." : "Choose available table..."}
                      </option>
                      {availableTransferTargets.map((t) => (
                        <option key={t.id} value={String(t.backendId)}>
                          {isAr ? `طاولة ${t.label}` : `Table ${t.label}`} ({t.seats}{" "}
                          {isAr ? "مقاعد" : "seats"})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busyAction || actionMode !== "transfer" || !selectedTargetId}
                      onClick={() => void handleSubmitTransfer()}
                      className="px-3 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-45 whitespace-nowrap"
                    >
                      {isAr ? "نقل" : "Move"}
                    </button>
                  </div>
                </div>

                {/* Merge Two Tables */}
                <div className="p-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-slate-900/60 space-y-2">
                  <span className="text-xs font-extrabold text-slate-800 dark:text-white inline-flex items-center gap-1.5">
                    <GitMerge size={14} className="text-violet-600" />
                    {isAr ? "دمج مع طاولة مشغولة أخرى" : "Merge With Another Occupied Table"}
                  </span>
                  {occupiedMergeTargets.length > 0 ? (
                    <div className="flex items-center gap-1.5">
                      <select
                        value={actionMode === "merge" ? selectedTargetId : ""}
                        onChange={(e) => {
                          setActionMode("merge");
                          setSelectedTargetId(e.target.value);
                        }}
                        className="flex-1 h-9 px-2.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-950 text-xs font-bold"
                      >
                        <option value="">
                          {isAr ? "اختر الطاولة الهدف للدمج..." : "Choose target table..."}
                        </option>
                        {occupiedMergeTargets.map((t) => (
                          <option key={t.id} value={String(t.backendId)}>
                            {isAr ? `طاولة ${t.label}` : `Table ${t.label}`} ·{" "}
                            {formatMoney(t.orderTotalMinor ?? 0)}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={busyAction || actionMode !== "merge" || !selectedTargetId}
                        onClick={() => void handleSubmitMerge()}
                        className="px-3 h-9 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-45 whitespace-nowrap"
                      >
                        {isAr ? "دمج" : "Merge"}
                      </button>
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500">
                      {isAr
                        ? "لا توجد طاولة مشغولة أخرى للدمج حالياً."
                        : "No other occupied tables available to merge."}
                    </p>
                  )}
                </div>

                {/* Split Invoice */}
                <div className="p-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-slate-900/60 space-y-2">
                  <span className="text-xs font-extrabold text-slate-800 dark:text-white inline-flex items-center gap-1.5">
                    <Scissors size={14} className="text-amber-600" />
                    {isAr ? "تقسيم الفاتورة" : "Split Invoice"}
                  </span>
                  {table.order.items.length >= 2 ? (
                    <>
                      <div className="space-y-1 max-h-32 overflow-y-auto">
                        {table.order.items.map((it) => {
                          const checked = splitItemIds.includes(it.id);
                          return (
                            <label
                              key={it.id}
                              className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-white/10 text-[11px] cursor-pointer"
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    setActionMode("split");
                                    setSplitItemIds((prev) =>
                                      prev.includes(it.id)
                                        ? prev.filter((x) => x !== it.id)
                                        : [...prev, it.id],
                                    );
                                  }}
                                />
                                <span className="font-bold truncate">
                                  ×{it.quantity} {it.name}
                                </span>
                              </span>
                              <span className="tabular-nums font-bold">
                                {formatMoney(it.lineMinor)}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                      <select
                        value={actionMode === "split" ? selectedTargetId : ""}
                        onChange={(e) => {
                          setActionMode("split");
                          setSelectedTargetId(e.target.value);
                        }}
                        className="w-full h-8 px-2.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-950 text-xs font-semibold"
                      >
                        <option value="">
                          {isAr
                            ? "فاتورة منفصلة (بدون تغيير الطاولة)"
                            : "Separate invoice (no target table)"}
                        </option>
                        {availableTransferTargets.map((t) => (
                          <option key={t.id} value={String(t.backendId)}>
                            {isAr
                              ? `نقل الأصناف لطاولة ${t.label}`
                              : `Move split to Table ${t.label}`}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={
                          busyAction ||
                          splitItemIds.length === 0 ||
                          splitItemIds.length >= table.order.items.length
                        }
                        onClick={() => void handleSubmitSplit()}
                        className="w-full py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-extrabold cursor-pointer disabled:opacity-45"
                      >
                        {isAr
                          ? `تقسيم (${splitItemIds.length} صنف)`
                          : `Split (${splitItemIds.length} items)`}
                      </button>
                    </>
                  ) : (
                    <p className="text-[11px] text-slate-500">
                      {isAr
                        ? "يتطلب تقسيم الفاتورة وجود صنفين على الأقل."
                        : "At least 2 order lines are needed to split an invoice."}
                    </p>
                  )}
                </div>
              </>
            ) : (
              <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-white/15 text-center space-y-2">
                <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  {isAr
                    ? "لا توجد فاتورة مفتوحة لنقلها أو دمجها أو تقسيمها."
                    : "No active invoice to transfer, merge, or split."}
                </p>
                {onChangeStatus && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab("live");
                      setActionMode("reserve");
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 text-white text-xs font-extrabold cursor-pointer"
                  >
                    <CalendarClock size={14} />
                    <span>{isAr ? "حجز هذه الطاولة" : "Reserve This Table"}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === "history" && (
          <div className="space-y-3">
            {historyLoading ? (
              <div className="py-8 text-center text-xs font-bold text-slate-500">
                {isAr ? "جارٍ تحميل سجل وإحصائيات الطاولة..." : "Loading table history..."}
              </div>
            ) : historyData ? (
              <>
                <div className="grid grid-cols-3 gap-1.5">
                  <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-500/25 text-center">
                    <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 block">
                      {isAr ? "إجمالي المبيعات" : "Total Sales"}
                    </span>
                    <span className="text-xs font-black text-emerald-900 dark:text-emerald-100 tabular-nums">
                      {formatMoney(historyData.stats.totalSalesMinor)}
                    </span>
                  </div>
                  <div className="p-2 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200/70 dark:border-blue-500/25 text-center">
                    <span className="text-[10px] font-bold text-blue-700 dark:text-blue-300 block">
                      {isAr ? "متوسط الفاتورة" : "Avg Bill"}
                    </span>
                    <span className="text-xs font-black text-blue-900 dark:text-blue-100 tabular-nums">
                      {formatMoney(historyData.stats.avgInvoiceMinor)}
                    </span>
                  </div>
                  <div className="p-2 rounded-xl bg-slate-100 dark:bg-white/10 border border-slate-200/80 dark:border-white/10 text-center">
                    <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 block">
                      {isAr ? "الفواتير" : "Invoices"}
                    </span>
                    <span className="text-xs font-black text-slate-900 dark:text-white tabular-nums">
                      {historyData.stats.invoiceCount}
                    </span>
                  </div>
                </div>

                {historyData.invoices.length > 0 ? (
                  <div className="space-y-1.5">
                    {historyData.invoices.map((inv) => {
                      const canReopen =
                        canManageTables &&
                        !hasActiveOrder &&
                        (inv.status === "paid" || inv.status === "cancelled") &&
                        Boolean(onReopenOrder);
                      return (
                        <div
                          key={inv.id}
                          className="p-2.5 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200/70 dark:border-white/10 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                              <span className="tabular-nums">
                                {inv.invoiceNumber || `#${inv.id.slice(0, 6)}`}
                              </span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                                {inv.status}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-500 mt-0.5">
                              {formatTimeShort(inv.createdAt, lang)}
                              {inv.paymentMethod ? ` · ${inv.paymentMethod.toUpperCase()}` : ""}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="font-black text-slate-900 dark:text-white tabular-nums">
                              {formatMoney(inv.totalMinor)}
                            </span>
                            {canReopen && (
                              <button
                                type="button"
                                title={isAr ? "إعادة فتح الفاتورة" : "Reopen Invoice"}
                                onClick={() => void onReopenOrder?.(inv.id)}
                                className="p-1.5 rounded-lg bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-200 hover:bg-amber-200 cursor-pointer"
                              >
                                <RotateCcw size={12} />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-center py-6 text-xs text-slate-500">
                    {isAr ? "لا توجد فواتير سابقة لهذه الطاولة." : "No previous invoices yet."}
                  </p>
                )}
              </>
            ) : (
              <p className="text-center py-6 text-xs text-slate-500">
                {isAr ? "سجل الطاولة غير متاح." : "History unavailable."}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Footer Primary POS Actions */}
      <div className="p-3 border-t border-slate-200/80 dark:border-white/10 bg-slate-50/90 dark:bg-slate-900/90 grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={table.status === "unavailable"}
          onClick={() => {
            onAddItemForTable?.(table);
            onClose();
          }}
          className="col-span-2 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold shadow-sm cursor-pointer disabled:opacity-45"
        >
          <Plus size={15} />
          <span>
            {hasActiveOrder
              ? isAr
                ? "إضافة أصناف للفاتورة"
                : "Add Items to Invoice"
              : isAr
                ? "فتح فاتورة جديدة / إضافة أصناف"
                : "Open New Invoice / Add Items"}
          </span>
        </button>

        <button
          type="button"
          disabled={!hasActiveOrder}
          onClick={() => onPrintTableOrder?.(table)}
          className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-extrabold cursor-pointer disabled:opacity-40"
        >
          <Printer size={14} />
          <span>{isAr ? "طباعة الفاتورة" : "Print Bill"}</span>
        </button>

        <button
          type="button"
          disabled={!hasActiveOrder}
          onClick={() => {
            onSettleTableOrder?.(table);
            onClose();
          }}
          className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-40"
        >
          {hasActiveOrder ? <CreditCard size={14} /> : <CheckCircle2 size={14} />}
          <span>{isAr ? "دفع وإغلاق" : "Pay & Close"}</span>
        </button>
      </div>
    </div>
  );
};

export default CafeTableInfoDrawer;
