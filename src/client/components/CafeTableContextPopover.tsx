import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  Check,
  Lock,
  Minus,
  Pencil,
  Plus,
  Receipt,
  RotateCw,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import type { CafeTable, TableSeatingType } from "./cafeFloorGeometry.js";
import { formatTableCode } from "./Cafe3DTableObject.js";

export interface CafeTableContextPopoverProps {
  table: CafeTable;
  lang: "ar" | "en";
  canEditLayout: boolean;
  isEditMode: boolean;
  layoutLocked: boolean;
  formatMoney: (minor: number) => string;
  /** Render below the table when positioned very close to the top edge of the stage */
  placeBelow?: boolean;
  isDuplicateLabel: (candidate: string, excludeId?: string) => boolean;
  onRotate: (table: CafeTable, deltaDeg: number) => void;
  onChangeSeats: (table: CafeTable, nextSeats: number) => void;
  onToggleAvailability: (table: CafeTable) => void;
  onToggleReserve?: (table: CafeTable) => void;
  onRenameAndConfig: (
    table: CafeTable,
    nextLabel: string,
    nextType: TableSeatingType,
    nextLocked: boolean,
  ) => void;
  onDelete: (table: CafeTable) => void;
  onOpenInvoiceDrawer?: (table: CafeTable) => void;
  onClose: () => void;
}

/**
 * Floating contextual control panel anchored directly above the selected 3D table,
 * matching the PLAYPAUSE reference specification:
 * - Table ID & Seating Capacity (e.g. "T13 · 4 كراسي")
 * - Rotate control, Edit control, Availability toggle switch, POS Order/Drawer button
 * - "+ إضافة كرسي +" (Add Chair) & "- Remove Chair" controls
 * - Expandable inline editor for label, seating type, lock, and confirmed delete
 */
export const CafeTableContextPopover: React.FC<CafeTableContextPopoverProps> = ({
  table,
  lang,
  canEditLayout,
  isEditMode,
  layoutLocked,
  formatMoney,
  placeBelow = false,
  isDuplicateLabel,
  onRotate,
  onChangeSeats,
  onToggleAvailability,
  onToggleReserve,
  onRenameAndConfig,
  onDelete,
  onOpenInvoiceDrawer,
  onClose,
}) => {
  const isAr = lang === "ar";
  const dir = isAr ? "rtl" : "ltr";
  const tableCode = formatTableCode(table.label, table.tableNumber);
  const hasActiveOrder = Boolean(table.orderId || table.status === "occupied" || table.status === "unpaid");
  const isEnabled = table.status !== "unavailable";
  const editDisabled = !canEditLayout || layoutLocked || Boolean(table.locked);

  const [editExpanded, setEditExpanded] = useState(false);
  const [labelDraft, setLabelDraft] = useState(table.label);
  const [typeDraft, setTypeDraft] = useState<TableSeatingType>(table.type);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    setLabelDraft(table.label);
    setTypeDraft(table.type);
    setConfirmDelete(false);
    setErrorMsg("");
  }, [table.id, table.label, table.type]);

  const handleApplyEdit = () => {
    const clean = labelDraft.trim();
    if (!clean) {
      setErrorMsg(isAr ? "أدخل رقم أو اسم الطاولة." : "Enter a table label.");
      return;
    }
    if (isDuplicateLabel(clean, table.id)) {
      setErrorMsg(
        isAr ? `الرقم "${clean}" مستخدم بالفعل.` : `Table "${clean}" already exists.`,
      );
      return;
    }
    setErrorMsg("");
    onRenameAndConfig(table, clean, typeDraft, Boolean(table.locked));
    setEditExpanded(false);
  };

  return (
    <div
      dir={dir}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        position: "absolute",
        left: "50%",
        transform: "translateX(-50%)",
        ...(placeBelow
          ? { top: "calc(100% + 10px)" }
          : { bottom: "calc(100% + 28px)" }),
        zIndex: 60,
      }}
      className="w-[218px] sm:w-[234px] rounded-2xl bg-white/96 dark:bg-slate-900/96 backdrop-blur-xl border border-slate-200/95 dark:border-cyan-400/35 shadow-[0_14px_34px_rgba(15,23,42,0.28)] text-slate-900 dark:text-slate-100 p-2.5 select-none animate-in fade-in zoom-in-95 duration-150"
      role="dialog"
      aria-label={isAr ? `تحكم طاولة ${tableCode}` : `${tableCode} controls`}
    >
      {/* Pointer Caret toward Selected Table */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute left-1/2 -translate-x-1/2 w-3 h-3 rotate-45 bg-white/96 dark:bg-slate-900/96 border-slate-200/95 dark:border-cyan-400/35 ${
          placeBelow
            ? "-top-1.5 border-t border-l"
            : "-bottom-1.5 border-b border-r"
        }`}
      />

      {/* Row 1: Table ID + Seating Capacity (+ live order total if active) */}
      <div className="flex items-center justify-between gap-1.5 pb-2 border-b border-slate-200/75 dark:border-white/10">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-md bg-cyan-500/15 text-cyan-800 dark:text-cyan-300 text-[11px] font-black tabular-nums shrink-0">
            {tableCode}
          </span>
          <span className="text-xs font-extrabold text-slate-800 dark:text-slate-100 truncate tabular-nums">
            {isAr
              ? `${table.seats} كراسي · ${table.seats} Seats`
              : `${table.seats} Seats`}
          </span>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label={isAr ? "إغلاق" : "Close"}
          className="w-6 h-6 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:text-white dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
        >
          <X size={13} />
        </button>
      </div>

      {/* Live Order Total Mini-Strip when Occupied / Unpaid */}
      {hasActiveOrder && (table.orderTotalMinor ?? 0) > 0 && (
        <div className="mt-1.5 px-2 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200/70 dark:border-blue-500/30 flex items-center justify-between text-[11px] font-extrabold">
          <span className="text-blue-800 dark:text-blue-200">
            {isAr ? "الفاتورة النشطة" : "Active Bill"}
          </span>
          <span className="text-blue-700 dark:text-cyan-300 tabular-nums" dir="ltr">
            {formatMoney(table.orderTotalMinor ?? 0)}
          </span>
        </div>
      )}

      {/* Row 2: Contextual Controls (Rotate, Edit, Availability Toggle Switch, POS Drawer) */}
      <div className="mt-2 flex items-center justify-between gap-1.5">
        {/* Rotate +15° */}
        <button
          type="button"
          disabled={editDisabled}
          onClick={() => onRotate(table, 15)}
          title={
            editDisabled
              ? isAr
                ? "التعديل غير متاح أو الطاولة مقفلة"
                : "Locked or read-only"
              : isAr
                ? `تدوير الطاولة (${Math.round(table.rotation ?? 0)}°)`
                : `Rotate table (${Math.round(table.rotation ?? 0)}°)`
          }
          className="h-8 flex-1 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/80 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-100 flex items-center justify-center gap-1 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <RotateCw size={13} />
          {(table.rotation ?? 0) !== 0 && (
            <span className="text-[10px] tabular-nums">{Math.round(table.rotation ?? 0)}°</span>
          )}
        </button>

        {/* Edit Button */}
        {canEditLayout && (
          <button
            type="button"
            onClick={() => {
              setEditExpanded((v) => !v);
              setConfirmDelete(false);
              setErrorMsg("");
            }}
            title={isAr ? "تعديل الطاولة" : "Edit table"}
            className={`h-8 flex-1 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
              editExpanded
                ? "bg-cyan-600 border-cyan-600 text-white shadow-sm"
                : "border-slate-200 dark:border-white/15 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/80 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-100"
            }`}
          >
            <Pencil size={13} />
          </button>
        )}

        {/* Availability / Enable Toggle Switch */}
        <button
          type="button"
          role="switch"
          aria-checked={isEnabled}
          disabled={hasActiveOrder}
          onClick={() => onToggleAvailability(table)}
          title={
            hasActiveOrder
              ? isAr
                ? "لا يمكن تعطيل طاولة عليها طلب نشط"
                : "Cannot disable table with active order"
              : isEnabled
                ? isAr
                  ? "متاحة — اضغط للتعطيل"
                  : "Enabled — click to disable"
                : isAr
                  ? "غير متاحة — اضغط للتفعيل"
                  : "Disabled — click to enable"
          }
          className={`relative h-8 w-12 rounded-full p-1 transition-colors flex items-center shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed border ${
            isEnabled
              ? "bg-emerald-500/20 border-emerald-500/50 dark:bg-emerald-500/25"
              : "bg-slate-200 border-slate-300 dark:bg-slate-800 dark:border-slate-700"
          }`}
        >
          <span
            className={`w-5 h-5 rounded-full shadow-sm transition-transform duration-150 ${
              isEnabled
                ? isAr
                  ? "-translate-x-4 bg-emerald-600"
                  : "translate-x-4 bg-emerald-600"
                : "translate-x-0 bg-slate-400 dark:bg-slate-500"
            }`}
          />
        </button>

        {/* Open Full POS / Order Details Drawer (in Live Mode) */}
        {!isEditMode && onOpenInvoiceDrawer && (
          <button
            type="button"
            onClick={() => onOpenInvoiceDrawer(table)}
            title={isAr ? "تفاصيل الفاتورة والعمليات" : "Order & table details"}
            className="h-8 flex-1 rounded-xl border border-blue-200 dark:border-blue-500/40 bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/60 dark:hover:bg-blue-900/70 text-blue-700 dark:text-blue-200 flex items-center justify-center transition-colors cursor-pointer"
          >
            <Receipt size={13} />
          </button>
        )}
      </div>

      {/* Row 3: Add / Remove Chair Controls ("+ إضافة كرسي +") */}
      <div className="mt-2 pt-2 border-t border-slate-200/75 dark:border-white/10 flex items-center gap-1.5">
        <button
          type="button"
          disabled={!canEditLayout || table.seats <= 1}
          onClick={() => onChangeSeats(table, Math.max(1, table.seats - 1))}
          title={isAr ? "إزالة كرسي" : "Remove chair"}
          className="h-8 w-8 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed shrink-0"
        >
          <Minus size={13} />
        </button>
        <button
          type="button"
          disabled={!canEditLayout || table.seats >= 16}
          onClick={() => onChangeSeats(table, Math.min(16, table.seats + 1))}
          className="h-8 flex-1 rounded-xl bg-slate-100 hover:bg-cyan-50 dark:bg-slate-800 dark:hover:bg-cyan-950/60 border border-slate-200/90 hover:border-cyan-400/70 dark:border-white/15 text-slate-800 dark:text-slate-100 hover:text-cyan-900 dark:hover:text-cyan-200 text-[11px] font-extrabold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
        >
          <Plus size={12} />
          <span>{isAr ? "إضافة كرسي" : "Add Chair"}</span>
          <Plus size={12} />
        </button>
      </div>

      {/* Expandable Inline Edit Sub-Panel (Label, Type, Reserve, Lock, Delete) */}
      {editExpanded && canEditLayout && (
        <div className="mt-2 pt-2 border-t border-slate-200/80 dark:border-white/10 flex flex-col gap-2 text-[11px]">
          <div className="flex items-center gap-1">
            <input
              type="text"
              value={labelDraft}
              onChange={(e) => {
                setLabelDraft(e.target.value);
                setErrorMsg("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleApplyEdit();
              }}
              placeholder={isAr ? "رقم الطاولة" : "Table #"}
              className="h-7 flex-1 min-w-0 px-2 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-bold text-[11px]"
            />
            <select
              value={typeDraft}
              onChange={(e) => setTypeDraft(e.target.value as TableSeatingType)}
              className="h-7 px-1.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-bold text-[11px]"
            >
              <option value="round">{isAr ? "دائرية" : "Round"}</option>
              <option value="rectangular">{isAr ? "مستطيلة" : "Rect"}</option>
              <option value="booth">{isAr ? "كنبة" : "Booth"}</option>
            </select>
            <button
              type="button"
              onClick={handleApplyEdit}
              title={isAr ? "تطبيق" : "Apply"}
              className="h-7 w-7 rounded-lg bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Check size={13} />
            </button>
          </div>

          <div className="flex items-center justify-between gap-1">
            {!hasActiveOrder && onToggleReserve && (
              <button
                type="button"
                onClick={() => onToggleReserve(table)}
                className={`h-7 flex-1 px-2 rounded-lg border font-bold inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap ${
                  table.status === "reserved"
                    ? "bg-orange-100 border-orange-400 text-orange-800 dark:bg-orange-950/60 dark:border-orange-500/50 dark:text-orange-200"
                    : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-orange-50 dark:bg-slate-800 dark:border-white/15 dark:text-slate-200"
                }`}
              >
                <CalendarClock size={11} />
                <span>
                  {table.status === "reserved"
                    ? isAr
                      ? "إلغاء الحجز"
                      : "Unreserve"
                    : isAr
                      ? "حجز"
                      : "Reserve"}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                onRenameAndConfig(table, table.label, table.type, !table.locked)
              }
              className={`h-7 px-2 rounded-lg border font-bold inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap ${
                table.locked
                  ? "bg-amber-100 border-amber-400 text-amber-900 dark:bg-amber-950/60 dark:border-amber-500/40 dark:text-amber-200"
                  : "bg-slate-50 border-slate-200 text-slate-700 dark:bg-slate-800 dark:border-white/15 dark:text-slate-200"
              }`}
            >
              {table.locked ? <Lock size={11} /> : <Unlock size={11} />}
              <span>{table.locked ? (isAr ? "مقفلة" : "Locked") : isAr ? "قفل" : "Lock"}</span>
            </button>

            {!confirmDelete ? (
              <button
                type="button"
                disabled={hasActiveOrder || layoutLocked}
                onClick={() => setConfirmDelete(true)}
                title={
                  hasActiveOrder
                    ? isAr
                      ? "لا يمكن حذف طاولة عليها طلب نشط"
                      : "Cannot delete occupied table"
                    : isAr
                      ? "حذف الطاولة"
                      : "Delete table"
                }
                className="h-7 px-2 rounded-lg border border-rose-200 dark:border-rose-500/35 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Trash2 size={11} />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onDelete(table);
                  setConfirmDelete(false);
                }}
                className="h-7 px-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-extrabold cursor-pointer whitespace-nowrap"
              >
                {isAr ? "تأكيد الحذف" : "Confirm"}
              </button>
            )}
          </div>

          {errorMsg && (
            <div className="flex items-center gap-1 text-rose-600 dark:text-rose-400 font-bold text-[10px]">
              <AlertTriangle size={11} />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default CafeTableContextPopover;
