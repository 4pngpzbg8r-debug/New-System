import React, { useState, useRef } from "react";
import {
  Plus,
  Pencil,
  RotateCcw,
  Check,
  RotateCw,
  Users,
  Trash2,
  Move,
  LayoutGrid,
  Sparkles,
  X,
} from "lucide-react";

export type TableStatus = "available" | "occupied" | "reserved";

export interface CafeTable {
  id: string;
  label: string;
  row: 1 | 2;
  xPercent: number; // Percentage position over the 3D floor canvas
  yPercent: number;
  seats: number;
  rotation: number;
  status: TableStatus;
  guestCount?: number;
  orderTotal?: number;
}

interface Cafe3DFloorPlanProps {
  floorImageSrc?: string;
  selectedTableId?: string;
  onSelectTable?: (table: CafeTable) => void;
  onUpdateTables?: (tables: CafeTable[]) => void;
  lang?: "ar" | "en";
}

const INITIAL_TABLES: CafeTable[] = [
  // Row 1: T1 - T8
  {
    id: "T1",
    label: "T1",
    row: 1,
    xPercent: 16.0,
    yPercent: 45.5,
    seats: 4,
    rotation: 0,
    status: "available",
  },
  {
    id: "T2",
    label: "T2",
    row: 1,
    xPercent: 25.8,
    yPercent: 45.5,
    seats: 4,
    rotation: 0,
    status: "reserved",
  },
  {
    id: "T3",
    label: "T3",
    row: 1,
    xPercent: 35.6,
    yPercent: 45.5,
    seats: 4,
    rotation: 0,
    status: "occupied",
    guestCount: 3,
    orderTotal: 295,
  },
  {
    id: "T4",
    label: "T4",
    row: 1,
    xPercent: 45.4,
    yPercent: 45.5,
    seats: 4,
    rotation: 0,
    status: "occupied",
    guestCount: 4,
    orderTotal: 780.9,
  },
  {
    id: "T5",
    label: "T5",
    row: 1,
    xPercent: 55.2,
    yPercent: 45.5,
    seats: 4,
    rotation: 0,
    status: "available",
  },
  {
    id: "T6",
    label: "T6",
    row: 1,
    xPercent: 65.0,
    yPercent: 45.5,
    seats: 4,
    rotation: 0,
    status: "occupied",
    guestCount: 2,
    orderTotal: 190,
  },
  {
    id: "T7",
    label: "T7",
    row: 1,
    xPercent: 74.8,
    yPercent: 45.5,
    seats: 4,
    rotation: 0,
    status: "available",
  },
  {
    id: "T8",
    label: "T8",
    row: 1,
    xPercent: 84.2,
    yPercent: 45.5,
    seats: 4,
    rotation: 0,
    status: "occupied",
    guestCount: 4,
    orderTotal: 420,
  },

  // Row 2: T9 - T16
  {
    id: "T9",
    label: "T9",
    row: 2,
    xPercent: 14.8,
    yPercent: 68.5,
    seats: 4,
    rotation: 0,
    status: "available",
  },
  {
    id: "T10",
    label: "T10",
    row: 2,
    xPercent: 24.8,
    yPercent: 68.5,
    seats: 4,
    rotation: 0,
    status: "occupied",
    guestCount: 2,
    orderTotal: 210,
  },
  {
    id: "T11",
    label: "T11",
    row: 2,
    xPercent: 35.0,
    yPercent: 68.5,
    seats: 4,
    rotation: 0,
    status: "available",
  },
  {
    id: "T12",
    label: "T12",
    row: 2,
    xPercent: 45.0,
    yPercent: 68.5,
    seats: 4,
    rotation: 0,
    status: "occupied",
    guestCount: 3,
    orderTotal: 340,
  },
  {
    id: "T13",
    label: "T13",
    row: 2,
    xPercent: 55.2,
    yPercent: 68.5,
    seats: 4,
    rotation: 0,
    status: "available",
  },
  {
    id: "T14",
    label: "T14",
    row: 2,
    xPercent: 65.4,
    yPercent: 68.5,
    seats: 4,
    rotation: 0,
    status: "occupied",
    guestCount: 4,
    orderTotal: 510,
  },
  {
    id: "T15",
    label: "T15",
    row: 2,
    xPercent: 75.6,
    yPercent: 68.5,
    seats: 4,
    rotation: 0,
    status: "available",
  },
  {
    id: "T16",
    label: "T16",
    row: 2,
    xPercent: 85.8,
    yPercent: 68.5,
    seats: 4,
    rotation: 0,
    status: "occupied",
    guestCount: 2,
    orderTotal: 165,
  },
];

export const Cafe3DFloorPlan: React.FC<Cafe3DFloorPlanProps> = ({
  floorImageSrc = "/cafe-3d-floorplan.jpg",
  selectedTableId: externalSelectedId,
  onSelectTable,
  onUpdateTables,
  lang = "ar",
}) => {
  const [tables, setTables] = useState<CafeTable[]>(INITIAL_TABLES);
  const [internalSelectedId, setInternalSelectedId] = useState<string>("T4");
  const [isCustomizeMode, setIsCustomizeMode] = useState<boolean>(true);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedId = externalSelectedId ?? internalSelectedId;
  const selectedTable = tables.find((t) => t.id === selectedId) || null;

  const totalCount = tables.length;
  const occupiedCount = tables.filter((t) => t.status === "occupied").length;
  const availableCount = tables.filter((t) => t.status === "available").length;
  const reservedCount = tables.filter((t) => t.status === "reserved").length;

  const syncTables = (next: CafeTable[]) => {
    setTables(next);
    onUpdateTables?.(next);
  };

  const handleSelect = (table: CafeTable) => {
    setInternalSelectedId(table.id);
    onSelectTable?.(table);
  };

  const updateSelectedTable = (patch: Partial<CafeTable>) => {
    if (!selectedTable) return;
    const next = tables.map((t) => (t.id === selectedTable.id ? { ...t, ...patch } : t));
    syncTables(next);
  };

  const handleCycleStatus = (table: CafeTable) => {
    const order: TableStatus[] = ["available", "occupied", "reserved"];
    const nextStatus = order[(order.indexOf(table.status) + 1) % order.length];
    const next = tables.map((t) => (t.id === table.id ? { ...t, status: nextStatus } : t));
    syncTables(next);
  };

  const handleAddTable = () => {
    const nextNum = tables.length + 1;
    const newId = `T${nextNum}`;
    const newTable: CafeTable = {
      id: newId,
      label: newId,
      row: 2,
      xPercent: 50,
      yPercent: 57,
      seats: 4,
      rotation: 0,
      status: "available",
    };
    const next = [...tables, newTable];
    syncTables(next);
    setInternalSelectedId(newId);
  };

  const handleDeleteSelected = () => {
    if (!selectedTable || tables.length <= 1) return;
    const next = tables.filter((t) => t.id !== selectedTable.id);
    syncTables(next);
    setInternalSelectedId(next[0].id);
  };

  const handleResetLayout = () => {
    syncTables(INITIAL_TABLES);
    setInternalSelectedId("T4");
  };

  // Drag-and-drop support in Customize Mode
  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingId || !isCustomizeMode || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = Math.min(92, Math.max(8, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.min(82, Math.max(36, ((e.clientY - rect.top) / rect.height) * 100));
    const next = tables.map((t) =>
      t.id === draggingId
        ? { ...t, xPercent: Number(x.toFixed(1)), yPercent: Number(y.toFixed(1)) }
        : t,
    );
    syncTables(next);
  };

  const getStatusBadgeStyle = (status: TableStatus, isSelected: boolean) => {
    if (isSelected) {
      return "bg-gradient-to-r from-sky-500 to-blue-600 text-white ring-2 ring-cyan-300 shadow-lg shadow-sky-500/40";
    }
    switch (status) {
      case "available":
        return "bg-emerald-500/95 text-white shadow-md shadow-emerald-600/25";
      case "occupied":
        return "bg-blue-600/95 text-white shadow-md shadow-blue-700/25";
      case "reserved":
        return "bg-orange-500/95 text-white shadow-md shadow-orange-600/25";
    }
  };

  const getStatusLabel = (status: TableStatus) => {
    if (lang === "en") {
      return status === "available" ? "Available" : status === "occupied" ? "Occupied" : "Reserved";
    }
    return status === "available" ? "متاح" : status === "occupied" ? "مشغول" : "محجوز";
  };

  return (
    <section
      dir={lang === "ar" ? "rtl" : "ltr"}
      className="w-full rounded-3xl bg-[#F6F3EC] p-4 md:p-6 select-none font-sans"
    >
      {/* Top Liquid-Glass Status & Customization Bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/80 bg-white/70 px-4 py-3 shadow-[0_8px_30px_rgba(15,23,42,0.06)] backdrop-blur-xl">
        {/* Live Table Counters */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm">
            <LayoutGrid className="h-3.5 w-3.5 text-cyan-400" />
            <span>{totalCount} طاولة إجمالاً</span>
          </div>

          <div className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm">
            <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
            <span>{occupiedCount} مشغولة</span>
          </div>

          <div className="flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-bold text-white shadow-sm">
            <span className="h-2 w-2 rounded-full bg-white" />
            <span>{availableCount} متاحة</span>
          </div>

          {reservedCount > 0 && (
            <div className="flex items-center gap-1.5 rounded-xl bg-orange-500 px-3 py-1.5 text-xs font-bold text-white shadow-sm">
              <span className="h-2 w-2 rounded-full bg-white" />
              <span>{reservedCount} محجوزة</span>
            </div>
          )}
        </div>

        {/* Customization Action Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden lg:flex items-center gap-1.5 px-2 text-sm font-extrabold text-slate-800">
            <span>تخصيص الطاولات</span>
            <span className="text-slate-400">•</span>
            <span className="text-xs font-semibold text-slate-500">Customize Layout</span>
          </div>

          <button
            type="button"
            onClick={handleAddTable}
            className="flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white/90 px-3 py-2 text-xs font-bold text-slate-800 shadow-sm transition hover:bg-white hover:shadow active:scale-95"
          >
            <Plus className="h-3.5 w-3.5 text-blue-600" />
            <span>إضافة طاولة</span>
          </button>

          <button
            type="button"
            onClick={() => setIsCustomizeMode((prev) => !prev)}
            className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold shadow-sm transition active:scale-95 ${
              isCustomizeMode
                ? "border-blue-300 bg-blue-50 text-blue-700"
                : "border-slate-200/90 bg-white/90 text-slate-700 hover:bg-white"
            }`}
          >
            <Pencil className="h-3.5 w-3.5" />
            <span>{isCustomizeMode ? "وضع التعديل مفعل" : "تعديل المخطط"}</span>
          </button>

          <button
            type="button"
            onClick={handleResetLayout}
            title="إعادة ضبط التوزيع"
            className="flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white/90 px-3 py-2 text-xs font-bold text-slate-700 shadow-sm transition hover:bg-white active:scale-95"
          >
            <RotateCcw className="h-3.5 w-3.5 text-slate-500" />
            <span>ضبط</span>
          </button>

          <button
            type="button"
            onClick={() => setIsCustomizeMode(false)}
            className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-emerald-500 px-4 py-2 text-xs font-bold text-white shadow-md shadow-blue-600/20 transition hover:brightness-105 active:scale-95"
          >
            <Check className="h-3.5 w-3.5" />
            <span>حفظ Save</span>
          </button>
        </div>
      </div>

      {/* Interactive 3D Floor Canvas */}
      <div
        ref={containerRef}
        onPointerMove={handlePointerMove}
        onPointerUp={() => setDraggingId(null)}
        onPointerLeave={() => setDraggingId(null)}
        className="relative mx-auto w-full overflow-hidden rounded-3xl border border-white/80 bg-[#F6F3EC] shadow-[0_14px_40px_rgba(15,23,42,0.08)]"
      >
        {/* Base 3D Rendered Cafe Floor Image (Attach your generated image here) */}
        <img
          src={floorImageSrc}
          alt="PLAYPAUSE 3D Cafe Floor Plan"
          draggable={false}
          className="block h-auto w-full object-cover pointer-events-none"
        />

        {/* Interactive Hotspot Nodes for All 16 Tables */}
        {tables.map((table) => {
          const isSelected = table.id === selectedId;
          return (
            <div
              key={table.id}
              style={{
                left: `${table.xPercent}%`,
                top: `${table.yPercent}%`,
                transform: "translate(-50%, -50%)",
              }}
              onPointerDown={() => {
                handleSelect(table);
                if (isCustomizeMode) setDraggingId(table.id);
              }}
              onDoubleClick={() => handleCycleStatus(table)}
              className={`group absolute z-10 flex flex-col items-center transition-transform duration-150 ${
                isCustomizeMode ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
              }`}
            >
              {/* Floating Liquid-Glass Quick-Edit Popover above Selected Table */}
              {isSelected && isCustomizeMode && (
                <div
                  onPointerDown={(e) => e.stopPropagation()}
                  className="mb-2.5 flex flex-col gap-2 rounded-2xl border border-white/90 bg-white/85 p-2.5 text-slate-800 shadow-[0_12px_32px_rgba(15,23,42,0.18)] backdrop-blur-xl min-w-[175px]"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 pb-1.5">
                    <span className="text-xs font-extrabold text-slate-900">
                      {table.seats} كراسي • {table.seats} Seats
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsCustomizeMode(false)}
                      className="rounded-lg p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Quick Action Row: Rotate, Cycle Status, Delete */}
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => updateSelectedTable({ rotation: (table.rotation + 45) % 360 })}
                      title="تدوير الطاولة"
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCycleStatus(table)}
                      className="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                    >
                      {getStatusLabel(table.status)}
                    </button>

                    <button
                      type="button"
                      onClick={handleDeleteSelected}
                      title="حذف الطاولة"
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Add / Remove Chair Controls */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => updateSelectedTable({ seats: Math.min(8, table.seats + 1) })}
                      className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-blue-600 px-2 py-1 text-[11px] font-bold text-white shadow-sm hover:bg-blue-700"
                    >
                      <Plus className="h-3 w-3" />
                      <span>إضافة كرسي</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => updateSelectedTable({ seats: Math.max(2, table.seats - 1) })}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                    >
                      -1
                    </button>
                  </div>
                </div>
              )}

              {/* Floating Pill Tag */}
              <div
                className={`flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-extrabold tracking-wide transition-all ${getStatusBadgeStyle(
                  table.status,
                  isSelected,
                )}`}
              >
                {isCustomizeMode && <Move className="h-3 w-3 opacity-80" />}
                <span dir="ltr">{table.label}</span>
                <span>•</span>
                <span>{isSelected ? "SELECTED" : getStatusLabel(table.status)}</span>
              </div>

              {/* Interactive Glowing Selection Ring Over 3D Table */}
              <div
                style={{ transform: `rotate(${table.rotation}deg)` }}
                className={`mt-1.5 flex h-12 w-12 md:h-14 md:w-14 items-center justify-center rounded-full transition-all ${
                  isSelected
                    ? "border-2 border-cyan-400 bg-cyan-400/20 ring-4 ring-sky-400/35 shadow-[0_0_25px_rgba(56,189,248,0.65)]"
                    : "border border-transparent bg-transparent group-hover:border-white/80 group-hover:bg-white/20"
                }`}
              >
                {isSelected && (
                  <span className="rounded-full bg-slate-900/80 px-1.5 py-0.5 text-[10px] font-bold text-cyan-300 backdrop-blur-md">
                    {table.seats}P
                  </span>
                )}
              </div>
            </div>
          );
        })}

        {/* Bottom Subtle Integration Helper Bar */}
        <div className="pointer-events-none absolute bottom-3 left-4 right-4 flex items-center justify-between text-[11px] font-semibold text-slate-600/90">
          <div className="flex items-center gap-1.5 rounded-full border border-white/80 bg-white/75 px-3 py-1 backdrop-blur-md shadow-sm">
            <Sparkles className="h-3.5 w-3.5 text-blue-600" />
            <span>اضغط مرتين على أي طاولة لتغيير الحالة • اسحب للتحريك في وضع التخصيص</span>
          </div>

          {selectedTable && (
            <div className="hidden sm:flex items-center gap-2 rounded-full border border-white/80 bg-white/80 px-3 py-1 backdrop-blur-md shadow-sm">
              <Users className="h-3.5 w-3.5 text-emerald-600" />
              <span dir="ltr" className="font-bold text-slate-800">
                {selectedTable.label}
              </span>
              <span>({selectedTable.seats} مقاعد)</span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};

export default Cafe3DFloorPlan;
