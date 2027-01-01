import React, { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ArrowUpDown,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  Coffee,
  CreditCard,
  Download,
  Eye,
  FileSpreadsheet,
  LayoutGrid,
  List,
  Lock,
  Minus,
  Moon,
  Plus,
  Printer,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Table2,
  TrendingUp,
  Unlock,
  Users,
  Wallet,
  WalletCards,
} from "lucide-react";
import { api, idempotencyKey, moneyMajorString, moneyMinor } from "../api.js";
import {
  brandAssets,
  isPaddedMenuPhoto,
  resolveCategoryPhoto,
  resolveMenuItemPhoto,
} from "../assets.js";
import { hasPermission } from "../../shared/permissions.js";
import type { CafeStockStatusResponse, MenuItemStockInfo } from "../../shared/recipeStock.js";
import type { User } from "../types.js";
import {
  openReceiptPrint,
  receiptPaperOptions,
  shiftSummaryReceiptMarkup,
  type ReceiptPaper,
} from "../receiptTemplates.js";
import CafeGlassPopup from "./CafeGlassPopup.js";
import { getCafeTableCropStyle } from "./CafePosStage.js";
import ReportsTrendsChart, { type DailyTrendPoint } from "./ReportsTrendsChart.js";
import type { CafeTable } from "./cafeFloorGeometry.js";

const ACTIVE_ORDER_STATES = ["open", "sent", "preparing", "ready", "served"];

export interface MenuRecord {
  id: string;
  categoryId?: string | number;
  name: string;
  nameAr?: string | null;
  description?: string | null;
  priceMinor: number;
  currency?: string;
  active?: boolean;
  imageUrl?: string | null;
  variants?: Array<{ name: string; priceMinor: number }>;
  addons?: Array<{ name: string; priceMinor: number }>;
}

export interface CategoryRecord {
  id: string | number;
  name: string;
  nameAr?: string | null;
  imageUrl?: string | null;
  sortOrder?: number;
}

export interface OrderRecord {
  id: string;
  tableId?: number | null;
  orderType?: "dine_in" | "takeaway";
  takeawayNumber?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  stationLabel?: string | null;
  invoiceNumber?: string | null;
  status: string;
  subtotalMinor?: number;
  discountMinor?: number;
  serviceChargeMinor?: number;
  serviceChargeEnabled?: boolean;
  serviceChargePercent?: number;
  vatMinor?: number;
  vatEnabled?: boolean;
  vatPercent?: number;
  totalMinor: number;
  paidMinor?: number;
  dueMinor?: number;
  currency?: string;
  notes?: string | null;
  createdAt?: string | null;
  cashierName?: string | null;
  cashierId?: string | null;
  items?: Array<{
    id: string;
    menuItemId?: string;
    name: string;
    nameAr?: string | null;
    quantity: number;
    unitMinor?: number;
    lineMinor?: number;
    notes?: string | null;
    modifiers?: Array<{ name: string; priceMinor?: number; type?: string }>;
  }>;
  payments?: Array<{
    id?: string;
    method?: string;
    amountMinor?: number;
    kind?: string;
    createdAt?: string;
  }>;
  receiptSnapshot?: Record<string, unknown> | null;
  version?: number;
}

export interface ShiftRecord {
  id: string;
  area: string;
  status: string;
  currency?: string;
  openedBy?: string | null;
  openedByUsername?: string | null;
  openedByName?: string | null;
  closedByName?: string | null;
  openingFloatMinor?: number;
  expectedMinor?: number;
  actualMinor?: number | null;
  varianceMinor?: number | null;
  openedAt?: string | null;
  closedAt?: string | null;
}

/* ============================================================================
   1. MENU POPUP + NESTED PRODUCT CUSTOMIZATION POPUP
   ========================================================================== */

export interface CafeMenuPopupProps {
  open: boolean;
  onClose: () => void;
  lang: "ar" | "en";
  categories: CategoryRecord[];
  items: MenuRecord[];
  selectedTable: CafeTable | null;
  activeOrder: OrderRecord | null;
  stockByMenuItem?: Record<string, MenuItemStockInfo>;
  currency: string;
  canManageMenu: boolean;
  hasOpenShift: boolean;
  fmt: (minor: number, code?: string) => string;
  onQuickAdd: (product: MenuRecord) => void;
  onAddCustomized: (
    product: MenuRecord,
    line: { quantity: number; variant: string | null; addons: string[]; notes: string | null },
  ) => void;
  onStepProduct: (product: MenuRecord, delta: number) => void;
  onOpenMenuManager?: () => void;
}

export const CafeMenuPopup: React.FC<CafeMenuPopupProps> = ({
  open,
  onClose,
  lang,
  categories,
  items,
  selectedTable,
  activeOrder,
  stockByMenuItem = {},
  currency,
  canManageMenu,
  hasOpenShift,
  fmt,
  onQuickAdd,
  onAddCustomized,
  onStepProduct,
  onOpenMenuManager,
}) => {
  const isAr = lang === "ar";
  const [search, setSearch] = useState("");
  const [selectedCat, setSelectedCat] = useState<string>("all");
  const [availabilityFilter, setAvailabilityFilter] = useState<"available" | "all">("available");

  // Nested customization popup state
  const [customItem, setCustomItem] = useState<MenuRecord | null>(null);
  const [variant, setVariant] = useState<string>("");
  const [selectedAddons, setSelectedAddons] = useState<string[]>([]);
  const [qty, setQty] = useState<number>(1);
  const [notes, setNotes] = useState<string>("");

  const categoryMap = useMemo(() => {
    const m = new Map<string, CategoryRecord>();
    for (const c of categories) m.set(String(c.id), c);
    return m;
  }, [categories]);

  const qtyMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const line of activeOrder?.items || []) {
      if (line.menuItemId) {
        m.set(line.menuItemId, (m.get(line.menuItemId) || 0) + Number(line.quantity || 0));
      }
    }
    return m;
  }, [activeOrder?.items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    return items.filter((item) => {
      if (availabilityFilter === "available" && item.active === false) return false;
      if (selectedCat !== "all" && String(item.categoryId) !== selectedCat) return false;
      if (q) {
        const hay = `${item.name || ""} ${item.nameAr || ""} ${item.description || ""}`.toLocaleLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, availabilityFilter, selectedCat, search]);

  const openCustomize = (product: MenuRecord) => {
    setCustomItem(product);
    setVariant(product.variants && product.variants.length > 0 ? product.variants[0]!.name : "");
    setSelectedAddons([]);
    setQty(1);
    setNotes("");
  };

  const customUnitMinor = useMemo(() => {
    if (!customItem) return 0;
    const base = Number(customItem.priceMinor || 0);
    const vExtra =
      customItem.variants?.find((v) => v.name === variant)?.priceMinor ?? 0;
    const aExtra = (customItem.addons || [])
      .filter((a) => selectedAddons.includes(a.name))
      .reduce((s, a) => s + Number(a.priceMinor || 0), 0);
    return base + Number(vExtra) + aExtra;
  }, [customItem, variant, selectedAddons]);

  const submitCustomize = (e: FormEvent) => {
    e.preventDefault();
    if (!customItem) return;
    const stockInfo = stockByMenuItem[customItem.id];
    const maxAllowed =
      stockInfo && stockInfo.tracked && stockInfo.producibleCount !== null
        ? Math.max(0, Math.min(30, stockInfo.producibleCount))
        : 30;
    if (maxAllowed <= 0) return;
    onAddCustomized(customItem, {
      quantity: Math.max(1, Math.min(maxAllowed, qty)),
      variant: variant || null,
      addons: selectedAddons,
      notes: notes.trim() || null,
    });
    setCustomItem(null);
  };

  const activeItemsCount = items.filter((i) => i.active !== false).length;

  return (
    <>
      <CafeGlassPopup
        open={open}
        onClose={onClose}
        dir={isAr ? "rtl" : "ltr"}
        size="xl"
        icon={<Coffee size={20} />}
        title={isAr ? "قائمة المقهى" : "Café Menu"}
        subtitle={
          selectedTable
            ? isAr
              ? `إضافة مباشرة إلى طاولة ${selectedTable.label} · ${activeItemsCount} صنف متاح`
              : `Adding to Table ${selectedTable.label} · ${activeItemsCount} available products`
            : isAr
              ? `${activeItemsCount} صنف متاح · اختر طاولة للطلب`
              : `${activeItemsCount} available products · select a table to order`
        }
        headerExtra={
          canManageMenu && onOpenMenuManager ? (
            <button
              type="button"
              className="pp-popup-action-btn"
              onClick={() => {
                onClose();
                onOpenMenuManager();
              }}
            >
              <FileSpreadsheet size={14} />
              <span>{isAr ? "إدارة / استيراد PDF" : "Manage / Import PDF"}</span>
            </button>
          ) : null
        }
      >
        {/* Search & Availability Bar */}
        <div className="pp-menu-popup-toolbar">
          <label className="pp-popup-search">
            <Search size={16} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                isAr ? "ابحث باسم الصنف بالعربية أو الإنجليزية..." : "Search products in Arabic or English..."
              }
            />
          </label>
          <div className="pp-popup-seg-tabs">
            <button
              type="button"
              className={availabilityFilter === "available" ? "is-active" : ""}
              onClick={() => setAvailabilityFilter("available")}
            >
              {isAr ? "المتاح فقط" : "Available"} ({activeItemsCount})
            </button>
            <button
              type="button"
              className={availabilityFilter === "all" ? "is-active" : ""}
              onClick={() => setAvailabilityFilter("all")}
            >
              {isAr ? "الكل" : "All"} ({items.length})
            </button>
          </div>
        </div>

        {/* Category Strip */}
        <div className="pp-menu-popup-cats" role="tablist" aria-label={isAr ? "التصنيفات" : "Categories"}>
          <button
            type="button"
            role="tab"
            aria-selected={selectedCat === "all"}
            className={`pp-menu-cat-chip${selectedCat === "all" ? " is-active" : ""}`}
            onClick={() => setSelectedCat("all")}
          >
            <img src={brandAssets.menuCover} alt="" loading="lazy" />
            <span>{isAr ? "الكل" : "All"}</span>
          </button>
          {categories.map((cat) => {
            const catItems = items.filter((i) => String(i.categoryId) === String(cat.id));
            const photo = resolveCategoryPhoto(cat, catItems);
            const label = isAr ? cat.nameAr || cat.name : cat.name || cat.nameAr || "";
            return (
              <button
                key={String(cat.id)}
                type="button"
                role="tab"
                aria-selected={selectedCat === String(cat.id)}
                className={`pp-menu-cat-chip${selectedCat === String(cat.id) ? " is-active" : ""}`}
                onClick={() => setSelectedCat(String(cat.id))}
              >
                <img
                  src={photo}
                  alt=""
                  loading="lazy"
                  className={isPaddedMenuPhoto(photo) ? "pp-menu-crop" : undefined}
                />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Shift / Table Guard Banner */}
        {!hasOpenShift && (
          <div className="pp-popup-inline-warn">
            <AlertTriangle size={15} />
            <span>
              {isAr
                ? "افتح وردية المقهى أولاً لتتمكن من إضافة الأصناف للفاتورة."
                : "Open the Café shift first to add items to an invoice."}
            </span>
          </div>
        )}

        {/* Product Grid */}
        {filtered.length === 0 ? (
          <div className="pp-popup-empty">
            <Coffee size={32} />
            <p>{isAr ? "لا توجد أصناف مطابقة للبحث." : "No matching menu products found."}</p>
          </div>
        ) : (
          <div className="pp-menu-popup-grid">
            {filtered.map((product) => {
              const cat = categoryMap.get(String(product.categoryId));
              const photo = resolveMenuItemPhoto({
                imageUrl: product.imageUrl,
                name: product.name,
                nameAr: product.nameAr,
                categoryName: cat?.name || cat?.nameAr || "",
              });
              const inCartQty = qtyMap.get(product.id) || 0;
              const stockInfo = stockByMenuItem[product.id];
              const isOutOfStock =
                Boolean(stockInfo?.tracked) &&
                stockInfo?.producibleCount !== null &&
                (stockInfo?.producibleCount ?? 0) <= 0;
              const isUnavailable = product.active === false || isOutOfStock;
              const hasOptions =
                (product.variants && product.variants.length > 0) ||
                (product.addons && product.addons.length > 0);
              const primaryName = isAr ? product.nameAr || product.name : product.name;
              const secondaryName = isAr ? product.name : product.nameAr || "";
              const disabled = isUnavailable || !hasOpenShift;

              return (
                <article
                  key={product.id}
                  className={`pp-menu-item-card${inCartQty > 0 ? " is-in-cart" : ""}${isUnavailable ? " is-disabled is-unavailable" : ""}`}
                >
                  <button
                    type="button"
                    className="pp-menu-item-media"
                    disabled={disabled}
                    onClick={() => (hasOptions ? openCustomize(product) : onQuickAdd(product))}
                  >
                    {photo ? (
                      <img
                        src={photo}
                        alt={primaryName}
                        loading="lazy"
                        decoding="async"
                        className={isPaddedMenuPhoto(photo) ? "pp-menu-crop" : undefined}
                      />
                    ) : (
                      <Coffee size={28} />
                    )}
                    {inCartQty > 0 && (
                      <span className="pp-menu-item-qty-badge">{inCartQty}</span>
                    )}
                    {stockInfo?.tracked && stockInfo.producibleCount !== null && (
                      <span
                        className={`pp-menu-stock-pill ${
                          stockInfo.status === "out_of_stock"
                            ? "is-out"
                            : stockInfo.status === "low_stock"
                              ? "is-low"
                              : "is-ok"
                        }`}
                      >
                        {stockInfo.producibleCount <= 0
                          ? isAr
                            ? "نفد"
                            : "Out"
                          : isAr
                            ? `${stockInfo.producibleCount} متاح`
                            : `${stockInfo.producibleCount} avail`}
                      </span>
                    )}
                    {isUnavailable && (
                      <span className="pp-menu-item-unavail">
                        {isAr ? "غير متاح" : "Sold Out"}
                      </span>
                    )}
                  </button>

                  <div className="pp-menu-item-info">
                    <div className="pp-menu-item-titles">
                      <strong>{primaryName}</strong>
                      {secondaryName && secondaryName !== primaryName && (
                        <small>{secondaryName}</small>
                      )}
                      {stockInfo?.tracked && stockInfo.bottleneckIngredient && (
                        <small
                          className={`pp-menu-stock-note${stockInfo.status !== "in_stock" ? " is-warn" : ""}`}
                        >
                          {isAr
                            ? stockInfo.bottleneckIngredient.nameAr || stockInfo.bottleneckIngredient.name
                            : stockInfo.bottleneckIngredient.name}{" "}
                          ({stockInfo.bottleneckIngredient.available}{" "}
                          {stockInfo.bottleneckIngredient.unit})
                        </small>
                      )}
                    </div>
                    <div className="pp-menu-item-price-row">
                      <span className="pp-menu-item-price" dir="ltr">
                        {fmt(product.priceMinor, product.currency || currency)}
                      </span>
                      <button
                        type="button"
                        className="pp-menu-customize-btn"
                        disabled={isUnavailable}
                        title={isAr ? "تخصيص وملاحظات" : "Customize & notes"}
                        onClick={() => openCustomize(product)}
                      >
                        <SlidersHorizontal size={13} />
                      </button>
                    </div>
                  </div>

                  <div className="pp-menu-item-actions">
                    <button
                      type="button"
                      disabled={!hasOpenShift || product.active === false || inCartQty === 0}
                      onClick={() => onStepProduct(product, -1)}
                      aria-label={isAr ? "إنقاص" : "Decrease"}
                    >
                      <Minus size={13} />
                    </button>
                    <button
                      type="button"
                      className="pp-menu-add-main"
                      disabled={disabled}
                      onClick={() => onQuickAdd(product)}
                    >
                      <Plus size={13} />
                      <span>{isOutOfStock ? (isAr ? "نفد" : "Out") : isAr ? "إضافة" : "Add"}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </CafeGlassPopup>

      {/* Secondary Nested Product Customization Popup */}
      <CafeGlassPopup
        open={Boolean(customItem)}
        onClose={() => setCustomItem(null)}
        dir={isAr ? "rtl" : "ltr"}
        size="sm"
        zIndex={160}
        icon={<SlidersHorizontal size={18} />}
        title={
          customItem
            ? isAr
              ? customItem.nameAr || customItem.name
              : customItem.name
            : ""
        }
        subtitle={
          customItem
            ? `${fmt(customUnitMinor, customItem.currency || currency)} × ${qty} = ${fmt(customUnitMinor * qty, customItem.currency || currency)}`
            : undefined
        }
      >
        {customItem && (
          <form className="pp-customize-form" onSubmit={submitCustomize}>
            {customItem.description && (
              <p className="pp-customize-desc">{customItem.description}</p>
            )}

            {customItem.variants && customItem.variants.length > 0 && (
              <div className="pp-customize-section">
                <label className="pp-customize-label">
                  {isAr ? "الحجم / الاختيار" : "Size / Variant"}
                </label>
                <div className="pp-customize-chips">
                  {customItem.variants.map((v) => {
                    const active = variant === v.name;
                    return (
                      <button
                        key={v.name}
                        type="button"
                        className={`pp-customize-chip${active ? " is-active" : ""}`}
                        onClick={() => setVariant(v.name)}
                      >
                        <span>{v.name}</span>
                        {v.priceMinor > 0 && (
                          <small dir="ltr">+{fmt(v.priceMinor, customItem.currency || currency)}</small>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {customItem.addons && customItem.addons.length > 0 && (
              <div className="pp-customize-section">
                <label className="pp-customize-label">
                  {isAr ? "الإضافات والاختيارات" : "Add-ons & Extras"}
                </label>
                <div className="pp-customize-addons">
                  {customItem.addons.map((a) => {
                    const checked = selectedAddons.includes(a.name);
                    return (
                      <label
                        key={a.name}
                        className={`pp-customize-addon-row${checked ? " is-checked" : ""}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedAddons((prev) =>
                              e.target.checked
                                ? [...prev, a.name]
                                : prev.filter((x) => x !== a.name),
                            )
                          }
                        />
                        <span>{a.name}</span>
                        <b dir="ltr">+{fmt(a.priceMinor, customItem.currency || currency)}</b>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="pp-customize-section">
              <label className="pp-customize-label">{isAr ? "الكمية" : "Quantity"}</label>
              {(() => {
                const st = stockByMenuItem[customItem.id];
                const cap =
                  st && st.tracked && st.producibleCount !== null
                    ? Math.max(1, Math.min(30, st.producibleCount))
                    : 30;
                return (
                  <div className="pp-customize-qty-stepper">
                    <button
                      type="button"
                      onClick={() => setQty((q) => Math.max(1, q - 1))}
                      aria-label="Decrease"
                    >
                      <Minus size={15} />
                    </button>
                    <strong>{qty}</strong>
                    <button
                      type="button"
                      disabled={qty >= cap}
                      onClick={() => setQty((q) => Math.min(cap, q + 1))}
                      aria-label="Increase"
                    >
                      <Plus size={15} />
                    </button>
                  </div>
                );
              })()}
            </div>

            <div className="pp-customize-section">
              <label className="pp-customize-label" htmlFor="pp-custom-notes">
                {isAr ? "ملاحظات وتعليمات خاصة" : "Notes & Special Instructions"}
              </label>
              <textarea
                id="pp-custom-notes"
                rows={2}
                maxLength={500}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={
                  isAr
                    ? "مثال: سكر أقل، بدون ثلج، حليب خالي الدسم..."
                    : "e.g. less sugar, no ice, lactose-free milk..."
                }
                className="pp-popup-textarea"
              />
            </div>

            <div className="pp-customize-footer-actions">
              <button
                type="button"
                className="pp-popup-btn-ghost"
                onClick={() => setCustomItem(null)}
              >
                {isAr ? "إلغاء" : "Cancel"}
              </button>
              <button
                type="submit"
                disabled={
                  !hasOpenShift ||
                  (Boolean(stockByMenuItem[customItem.id]?.tracked) &&
                    (stockByMenuItem[customItem.id]?.producibleCount ?? 0) <= 0)
                }
                className="pp-popup-btn-primary"
              >
                <Plus size={15} />
                <span>
                  {isAr ? "إضافة للفاتورة" : "Add to Invoice"} ·{" "}
                  {fmt(customUnitMinor * qty, customItem.currency || currency)}
                </span>
              </button>
            </div>
          </form>
        )}
      </CafeGlassPopup>
    </>
  );
};

/* ============================================================================
   2. ORDERS POPUP
   ========================================================================== */

export interface CafeOrdersPopupProps {
  open: boolean;
  onClose: () => void;
  lang: "ar" | "en";
  dark?: boolean;
  orders: OrderRecord[];
  currency: string;
  canRefund: boolean;
  canReopen: boolean;
  fmt: (minor: number, code?: string) => string;
  onSelectOrderTable: (order: OrderRecord) => void;
  onPayOrder: (order: OrderRecord) => void;
  onPrintOrder: (order: OrderRecord) => void;
  onRefundOrder: (order: OrderRecord) => void;
  onCancelOrder: (order: OrderRecord) => void;
  onReopenOrder: (orderId: string) => void;
  onRefresh: () => void;
}

type OrderSortMode = "newest" | "oldest" | "table_asc" | "amount_desc";

function resolveOrderTableNum(order: OrderRecord): number {
  const fromId = Number(order.tableId);
  if (Number.isFinite(fromId) && fromId >= 1) return Math.floor(fromId);
  const digits = Number(String(order.stationLabel || "").replace(/\D/g, ""));
  if (Number.isFinite(digits) && digits >= 1) return Math.floor(digits);
  return 1;
}

export const CafeOrdersPopup: React.FC<CafeOrdersPopupProps> = ({
  open,
  onClose,
  lang,
  dark = false,
  orders,
  currency,
  canRefund,
  canReopen,
  fmt,
  onSelectOrderTable,
  onPayOrder,
  onPrintOrder,
  onRefundOrder,
  onCancelOrder,
  onReopenOrder,
  onRefresh,
}) => {
  const isAr = lang === "ar";
  const [tab, setTab] = useState<"active" | "pending" | "completed" | "cancelled" | "all">("active");
  const [typeFilter, setTypeFilter] = useState<"all" | "dine_in" | "takeaway">("all");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<OrderSortMode>("newest");
  const [cardDensity, setCardDensity] = useState<"comfort" | "compact">("comfort");
  const [showFees, setShowFees] = useState<boolean>(true);
  const [previewOrderId, setPreviewOrderId] = useState<string | null>(null);

  const counts = useMemo(() => {
    let active = 0;
    let pending = 0;
    let completed = 0;
    let cancelled = 0;
    for (const o of orders) {
      if (ACTIVE_ORDER_STATES.includes(o.status)) {
        active++;
        if (Number(o.dueMinor ?? o.totalMinor) > 0) pending++;
      } else if (o.status === "paid") {
        completed++;
      } else {
        cancelled++;
      }
    }
    return { active, pending, completed, cancelled, all: orders.length };
  }, [orders]);

  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    const list = orders.filter((o) => {
      if (tab === "active" && !ACTIVE_ORDER_STATES.includes(o.status)) return false;
      if (
        tab === "pending" &&
        !(ACTIVE_ORDER_STATES.includes(o.status) && Number(o.dueMinor ?? o.totalMinor) > 0)
      ) {
        return false;
      }
      if (tab === "completed" && o.status !== "paid") return false;
      if (tab === "cancelled" && o.status !== "cancelled" && o.status !== "refunded") return false;
      const isTakeaway = o.orderType === "takeaway" || o.tableId == null;
      if (typeFilter === "takeaway" && !isTakeaway) return false;
      if (typeFilter === "dine_in" && isTakeaway) return false;

      if (q) {
        const itemsText = (o.items || []).map((i) => `${i.name} ${i.nameAr || ""}`).join(" ");
        const hay = `${o.invoiceNumber || ""} ${o.takeawayNumber || ""} ${o.customerName || ""} ${o.customerPhone || ""} ${o.id} ${o.stationLabel || ""} ${o.tableId ?? ""} ${o.status} ${o.createdAt || ""} ${itemsText}`.toLocaleLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === "table_asc") {
        return resolveOrderTableNum(a) - resolveOrderTableNum(b);
      }
      if (sortBy === "amount_desc") {
        return Number(b.totalMinor ?? 0) - Number(a.totalMinor ?? 0);
      }
      const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
      const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
      return sortBy === "oldest" ? ta - tb : tb - ta;
    });
    return sorted;
  }, [orders, tab, typeFilter, search, sortBy]);

  const previewedOrder = useMemo(
    () => orders.find((o) => o.id === previewOrderId) || null,
    [orders, previewOrderId],
  );

  const statusText = (st: string) => {
    const map: Record<string, { ar: string; en: string; cls: string }> = {
      open: { ar: "مفتوحة", en: "Open", cls: "is-blue" },
      sent: { ar: "مُرسلة", en: "Sent", cls: "is-orange" },
      preparing: { ar: "قيد التحضير", en: "Preparing", cls: "is-orange" },
      ready: { ar: "جاهزة", en: "Ready", cls: "is-orange" },
      served: { ar: "بانتظار الدفع", en: "Payment Pending", cls: "is-amber" },
      paid: { ar: "مدفوعة", en: "Completed", cls: "is-green" },
      cancelled: { ar: "ملغاة", en: "Cancelled", cls: "is-slate" },
      refunded: { ar: "مستردة", en: "Refunded", cls: "is-rose" },
    };
    return map[st] || { ar: st, en: st, cls: "is-slate" };
  };

  return (
    <>
      <CafeGlassPopup
        open={open}
        onClose={onClose}
        dir={isAr ? "rtl" : "ltr"}
        size="xl"
        icon={<ReceiptText size={20} />}
        title={isAr ? "الطلبات والفواتير" : "Orders & Invoices"}
        subtitle={
          isAr
            ? `${counts.active} نشط · ${counts.completed} مكتمل · ${counts.all} إجمالي`
            : `${counts.active} active · ${counts.completed} completed · ${counts.all} total`
        }
        headerExtra={
          <button type="button" className="pp-popup-action-btn" onClick={onRefresh}>
            <RefreshCw size={14} />
            <span>{isAr ? "تحديث" : "Refresh"}</span>
          </button>
        }
      >
        <div className="pp-orders-custom-bar">
          <label className="pp-popup-search">
            <Search size={16} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                isAr
                  ? "بحث برقم الفاتورة أو الطاولة أو الصنف..."
                  : "Search invoice #, table #, or item..."
              }
            />
          </label>

          <div className="pp-orders-custom-controls">
            <label className="pp-orders-sort-wrap">
              <ArrowUpDown size={13} />
              <select
                className="pp-popup-select"
                value={sortBy}
                aria-label={isAr ? "ترتيب الطلبات" : "Sort orders"}
                onChange={(e) => setSortBy(e.target.value as OrderSortMode)}
              >
                <option value="newest">{isAr ? "الأحدث أولاً" : "Newest first"}</option>
                <option value="oldest">{isAr ? "الأقدم أولاً" : "Oldest first"}</option>
                <option value="table_asc">{isAr ? "رقم الطاولة" : "Table #"}</option>
                <option value="amount_desc">{isAr ? "الأعلى قيمة" : "Highest amount"}</option>
              </select>
            </label>

            <button
              type="button"
              className={`pp-popup-action-btn${showFees ? " is-active-pill" : ""}`}
              onClick={() => setShowFees((v) => !v)}
              title={isAr ? "إظهار تفاصيل الرسوم والضرائب" : "Toggle fees & tax breakdown"}
            >
              <SlidersHorizontal size={13} />
              <span>{isAr ? "الرسوم" : "Fees"}</span>
            </button>

            <div className="pp-orders-density-switch" role="group" aria-label={isAr ? "تخطيط البطاقات" : "Card layout"}>
              <button
                type="button"
                className={cardDensity === "comfort" ? "is-active" : ""}
                onClick={() => setCardDensity("comfort")}
                title={isAr ? "بطاقات 3D كبيرة" : "3D Comfort Cards"}
              >
                <LayoutGrid size={14} />
              </button>
              <button
                type="button"
                className={cardDensity === "compact" ? "is-active" : ""}
                onClick={() => setCardDensity("compact")}
                title={isAr ? "شبكة مدمجة" : "Compact Grid"}
              >
                <List size={14} />
              </button>
            </div>
          </div>
        </div>

        <div className="pp-popup-seg-tabs pp-orders-tabs-strip">
          {(
            [
              { id: "active", label: isAr ? "النشطة" : "Active", count: counts.active },
              { id: "pending", label: isAr ? "معلقة الدفع" : "Pending Pay", count: counts.pending },
              { id: "completed", label: isAr ? "المكتملة" : "Completed", count: counts.completed },
              { id: "cancelled", label: isAr ? "الملغاة/المستردة" : "Cancelled", count: counts.cancelled },
              { id: "all", label: isAr ? "الكل" : "All", count: counts.all },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              className={tab === item.id ? "is-active" : ""}
              onClick={() => setTab(item.id)}
            >
              {item.label} ({item.count})
            </button>
          ))}
          <span className="pp-orders-type-sep" aria-hidden="true" />
          {(
            [
              { id: "all", label: isAr ? "الكل" : "All Types" },
              { id: "dine_in", label: isAr ? "صالة" : "Dine-in" },
              { id: "takeaway", label: isAr ? "تيك أواي" : "Takeaway" },
            ] as const
          ).map((tf) => (
            <button
              key={tf.id}
              type="button"
              className={`pp-orders-type-pill${typeFilter === tf.id ? " is-active" : ""}`}
              onClick={() => setTypeFilter(tf.id)}
            >
              {tf.label}
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <div className="pp-popup-empty">
            <ReceiptText size={34} />
            <p>{isAr ? "لا توجد طلبات ضمن هذا الفلتر." : "No orders match this filter."}</p>
          </div>
        ) : (
          <div className={`pp-orders-3d-grid${cardDensity === "compact" ? " is-compact" : ""}`}>
            {filtered.map((order) => {
              const st = statusText(order.status);
              const isTakeaway = order.orderType === "takeaway" || order.tableId == null;
              const tableNum = resolveOrderTableNum(order);
              const tableLabel = isTakeaway
                ? order.takeawayNumber || order.stationLabel || (isAr ? "تيك أواي" : "Takeaway")
                : order.stationLabel || String(tableNum);
              const qtySum = (order.items || []).reduce((s, i) => s + Number(i.quantity || 1), 0);
              const cur = order.currency || currency;
              const subtotalMinor = Number(order.subtotalMinor ?? order.totalMinor ?? 0);
              const feesMinor =
                Number(order.serviceChargeMinor ?? 0) + Number(order.vatMinor ?? 0);
              const dueMinor = Number(order.dueMinor ?? order.totalMinor ?? 0);
              const isSelectedCard = previewOrderId === order.id;

              return (
                <button
                  key={order.id}
                  type="button"
                  className={`pp-order-3d-card ${st.cls}${isTakeaway ? " is-takeaway" : ""}${isSelectedCard ? " is-selected" : ""}`}
                  onClick={() => setPreviewOrderId(order.id)}
                >
                  <div className="pp-order-3d-visual">
                    <div
                      className="pp-order-3d-photo"
                      style={getCafeTableCropStyle(tableNum, dark)}
                      aria-hidden="true"
                    />
                    <div className="pp-order-3d-scrim" aria-hidden="true" />
                    <span className={`pp-order-3d-table-pill pp-tabular${isTakeaway ? " is-takeaway" : ""}`}>
                      {isTakeaway ? <Coffee size={13} /> : <Table2 size={13} />}
                      <strong>
                        {isTakeaway
                          ? `${isAr ? "تيك أواي" : "TAKEAWAY"} · ${tableLabel}`
                          : isAr
                            ? `طاولة ${tableLabel}`
                            : `Table ${tableLabel}`}
                      </strong>
                    </span>
                    <span className={`pp-order-status-tag pp-order-3d-status ${st.cls}`}>
                      {isAr ? st.ar : st.en}
                    </span>
                    <div className="pp-order-3d-caption pp-tabular">
                      <span>
                        {order.invoiceNumber || `#${order.id.slice(0, 6).toUpperCase()}`}
                      </span>
                      {order.createdAt && (
                        <span>
                          <Clock size={11} />{" "}
                          {new Date(order.createdAt).toLocaleTimeString(
                            isAr ? "ar-EG-u-nu-latn" : "en-GB",
                            { hour: "2-digit", minute: "2-digit" },
                          )}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="pp-order-3d-body">
                    <div className="pp-order-3d-items-preview">
                      {(order.items || []).slice(0, cardDensity === "compact" ? 2 : 3).map((line) => (
                        <div key={line.id} className="pp-order-3d-line">
                          <span>
                            <b className="pp-tabular">{line.quantity}×</b>{" "}
                            {isAr ? line.nameAr || line.name : line.name}
                          </span>
                          <em className="pp-tabular" dir="ltr">
                            {fmt(
                              line.lineMinor ??
                                Number(line.unitMinor || 0) * Number(line.quantity || 1),
                              cur,
                            )}
                          </em>
                        </div>
                      ))}
                      {(order.items || []).length > (cardDensity === "compact" ? 2 : 3) && (
                        <small className="pp-order-3d-more">
                          +{ (order.items || []).length - (cardDensity === "compact" ? 2 : 3) }{" "}
                          {isAr ? "أصناف أخرى" : "more items"} ({qtySum}{" "}
                          {isAr ? "وحدة" : "qty"})
                        </small>
                      )}
                    </div>

                    {showFees && (
                      <div className="pp-order-3d-fees">
                        <div>
                          <span>{isAr ? "الفرعي" : "Subtotal"}</span>
                          <b className="pp-tabular" dir="ltr">
                            {fmt(subtotalMinor, cur)}
                          </b>
                        </div>
                        <div>
                          <span>{isAr ? "الرسوم والضريبة" : "Fees & VAT"}</span>
                          <b className="pp-tabular" dir="ltr">
                            {fmt(feesMinor, cur)}
                          </b>
                        </div>
                        {ACTIVE_ORDER_STATES.includes(order.status) && dueMinor > 0 && (
                          <div className="is-due">
                            <span>{isAr ? "المستحق" : "Required"}</span>
                            <b className="pp-tabular" dir="ltr">
                              {fmt(dueMinor, cur)}
                            </b>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="pp-order-3d-foot">
                      <div className="pp-order-3d-total-block">
                        <small>{isAr ? "الإجمالي" : "Total"}</small>
                        <strong className="pp-tabular" dir="ltr">
                          {fmt(order.totalMinor, cur)}
                        </strong>
                      </div>
                      <span className="pp-order-3d-open-chip">
                        <Eye size={13} />
                        <span>{isAr ? "معاينة الفاتورة" : "Inspect"}</span>
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </CafeGlassPopup>

      {/* LARGE INTERACTIVE TABLE INVOICE PREVIEW POPUP */}
      <CafeGlassPopup
        open={Boolean(previewedOrder)}
        onClose={() => setPreviewOrderId(null)}
        dir={isAr ? "rtl" : "ltr"}
        size="lg"
        zIndex={160}
        icon={<ReceiptText size={20} />}
        title={
          previewedOrder
            ? previewedOrder.orderType === "takeaway" || previewedOrder.tableId == null
              ? isAr
                ? `معاينة فاتورة تيك أواي ${previewedOrder.takeawayNumber || ""}`
                : `Takeaway Invoice ${previewedOrder.takeawayNumber || ""}`
              : isAr
                ? `معاينة فاتورة طاولة ${previewedOrder.stationLabel || resolveOrderTableNum(previewedOrder)}`
                : `Table ${previewedOrder.stationLabel || resolveOrderTableNum(previewedOrder)} Invoice Preview`
            : ""
        }
        subtitle={
          previewedOrder
            ? `${previewedOrder.invoiceNumber || `#${previewedOrder.id.slice(0, 8).toUpperCase()}`}${
                previewedOrder.cashierName ? ` · ${previewedOrder.cashierName}` : ""
              }${
                previewedOrder.createdAt
                  ? ` · ${new Date(previewedOrder.createdAt).toLocaleString(
                      isAr ? "ar-EG-u-nu-latn" : "en-GB",
                    )}`
                  : ""
              }`
            : undefined
        }
        headerExtra={
          previewedOrder ? (
            <span className={`pp-order-status-tag ${statusText(previewedOrder.status).cls}`}>
              {isAr
                ? statusText(previewedOrder.status).ar
                : statusText(previewedOrder.status).en}
            </span>
          ) : undefined
        }
      >
        {previewedOrder && (() => {
          const tableNum = resolveOrderTableNum(previewedOrder);
          const cur = previewedOrder.currency || currency;
          const subtotalMinor = Number(
            previewedOrder.subtotalMinor ?? previewedOrder.totalMinor ?? 0,
          );
          const svcMinor = Number(previewedOrder.serviceChargeMinor ?? 0);
          const vatMinor = Number(previewedOrder.vatMinor ?? 0);
          const discMinor = Number(previewedOrder.discountMinor ?? 0);
          const paidMinor = Number(previewedOrder.paidMinor ?? 0);
          const dueMinor = Number(
            previewedOrder.dueMinor ?? Math.max(0, previewedOrder.totalMinor - paidMinor),
          );

          return (
            <div className="pp-order-preview-modal-body">
              <div className="pp-order-preview-banner">
                <div
                  className="pp-order-preview-table-photo"
                  style={getCafeTableCropStyle(tableNum, dark)}
                  aria-hidden="true"
                />
                <div className="pp-order-preview-banner-info">
                  <div className="pp-order-preview-kpis">
                    <div>
                      <small>{isAr ? "الطاولة" : "Table"}</small>
                      <strong className="pp-tabular">
                        #{previewedOrder.stationLabel || tableNum}
                      </strong>
                    </div>
                    <div>
                      <small>{isAr ? "عدد الأصناف" : "Items"}</small>
                      <strong className="pp-tabular">
                        {(previewedOrder.items || []).reduce(
                          (s, i) => s + Number(i.quantity || 1),
                          0,
                        )}
                      </strong>
                    </div>
                    <div>
                      <small>{isAr ? "الرسوم والضرائب" : "Service & VAT"}</small>
                      <strong className="pp-tabular" dir="ltr">
                        {fmt(svcMinor + vatMinor, cur)}
                      </strong>
                    </div>
                    <div className="is-accent">
                      <small>{isAr ? "المبلغ المطلوب" : "Amount Due"}</small>
                      <strong className="pp-tabular" dir="ltr">
                        {fmt(dueMinor > 0 ? dueMinor : previewedOrder.totalMinor, cur)}
                      </strong>
                    </div>
                  </div>
                </div>
              </div>

              <div className="pp-order-preview-columns">
                <div className="pp-order-preview-items-panel">
                  <h4>{isAr ? "الأصناف المطلوبة" : "Ordered Items"}</h4>
                  <div className="pp-order-preview-items-list">
                    {(previewedOrder.items || []).map((line) => (
                      <div key={line.id} className="pp-order-preview-line">
                        <div className="pp-order-preview-line-main">
                          <span className="pp-order-preview-qty pp-tabular">
                            {line.quantity}×
                          </span>
                          <div>
                            <strong>{isAr ? line.nameAr || line.name : line.name}</strong>
                            {line.modifiers && line.modifiers.length > 0 && (
                              <small>{line.modifiers.map((m) => m.name).join(" · ")}</small>
                            )}
                            {line.notes && <em>{line.notes}</em>}
                          </div>
                        </div>
                        <b className="pp-tabular" dir="ltr">
                          {fmt(
                            line.lineMinor ??
                              Number(line.unitMinor || 0) * Number(line.quantity || 1),
                            cur,
                          )}
                        </b>
                      </div>
                    ))}
                  </div>
                  {previewedOrder.notes && (
                    <div className="pp-popup-inline-note">
                      {isAr ? "ملاحظات الفاتورة" : "Order notes"}: {previewedOrder.notes}
                    </div>
                  )}
                </div>

                <div className="pp-order-preview-summary-panel">
                  <h4>{isAr ? "تفاصيل الرسوم والتحصيل" : "Fees & Settlement"}</h4>
                  <div className="pp-order-detail-totals pp-order-preview-totals">
                    <div>
                      <span>{isAr ? "الإجمالي الفرعي" : "Subtotal"}</span>
                      <b className="pp-tabular" dir="ltr">
                        {fmt(subtotalMinor, cur)}
                      </b>
                    </div>
                    {discMinor > 0 && (
                      <div>
                        <span>{isAr ? "الخصم" : "Discount"}</span>
                        <b className="pp-tabular" dir="ltr">
                          −{fmt(discMinor, cur)}
                        </b>
                      </div>
                    )}
                    <div>
                      <span>
                        {isAr ? "رسوم الخدمة" : "Service Charge"}
                        {previewedOrder.serviceChargePercent
                          ? ` (${previewedOrder.serviceChargePercent}%)`
                          : ""}
                      </span>
                      <b className="pp-tabular" dir="ltr">
                        {fmt(svcMinor, cur)}
                      </b>
                    </div>
                    <div>
                      <span>
                        {isAr ? "ضريبة القيمة المضافة" : "VAT"}
                        {previewedOrder.vatPercent ? ` (${previewedOrder.vatPercent}%)` : ""}
                      </span>
                      <b className="pp-tabular" dir="ltr">
                        {fmt(vatMinor, cur)}
                      </b>
                    </div>
                    <div className="is-grand">
                      <span>{isAr ? "الإجمالي الكلي" : "Grand Total"}</span>
                      <strong className="pp-tabular" dir="ltr">
                        {fmt(previewedOrder.totalMinor, cur)}
                      </strong>
                    </div>
                    {paidMinor > 0 && (
                      <div>
                        <span>{isAr ? "المدفوع" : "Paid"}</span>
                        <b className="pp-tabular" dir="ltr">
                          {fmt(paidMinor, cur)}
                        </b>
                      </div>
                    )}
                    {dueMinor > 0 && (
                      <div className="is-due-row">
                        <span>{isAr ? "المتبقي المطلوب" : "Required Balance"}</span>
                        <strong className="pp-tabular" dir="ltr">
                          {fmt(dueMinor, cur)}
                        </strong>
                      </div>
                    )}
                  </div>

                  <div className="pp-order-preview-actions-stack">
                    {ACTIVE_ORDER_STATES.includes(previewedOrder.status) && (
                      <>
                        <button
                          type="button"
                          className="pp-sem-btn is-blue-cta"
                          onClick={() => {
                            const target = previewedOrder;
                            setPreviewOrderId(null);
                            onPayOrder(target);
                            onClose();
                          }}
                        >
                          <CreditCard size={15} />
                          <span>{isAr ? "تحصيل الدفع وإغلاق الفاتورة" : "Pay & Settle Invoice"}</span>
                        </button>
                        {previewedOrder.tableId && (
                          <button
                            type="button"
                            className="pp-sem-btn is-green"
                            onClick={() => {
                              const target = previewedOrder;
                              setPreviewOrderId(null);
                              onSelectOrderTable(target);
                              onClose();
                            }}
                          >
                            <Table2 size={14} />
                            <span>
                              {isAr ? "فتح نافذة الطاولة وتعديل الأصناف" : "Open Table & Edit Items"}
                            </span>
                          </button>
                        )}
                      </>
                    )}

                    <button
                      type="button"
                      className="pp-sem-btn is-orange"
                      onClick={() => {
                        onPrintOrder(previewedOrder);
                      }}
                    >
                      <Printer size={14} />
                      <span>
                        {isAr ? "معاينة وطباعة الإيصال الحراري" : "Thermal Receipt Preview & Print"}
                      </span>
                    </button>

                    <div className="pp-order-preview-secondary-row">
                      {ACTIVE_ORDER_STATES.includes(previewedOrder.status) && (
                        <button
                          type="button"
                          className="pp-popup-btn-danger"
                          onClick={() => {
                            const target = previewedOrder;
                            setPreviewOrderId(null);
                            onCancelOrder(target);
                          }}
                        >
                          {isAr ? "إلغاء الطلب" : "Cancel Invoice"}
                        </button>
                      )}

                      {canRefund &&
                        paidMinor > 0 &&
                        previewedOrder.status !== "refunded" && (
                          <button
                            type="button"
                            className="pp-popup-btn-danger"
                            onClick={() => {
                              const target = previewedOrder;
                              setPreviewOrderId(null);
                              onRefundOrder(target);
                            }}
                          >
                            <RotateCcw size={14} />
                            <span>{isAr ? "تسجيل استرداد" : "Refund"}</span>
                          </button>
                        )}

                      {canReopen &&
                        (previewedOrder.status === "paid" ||
                          previewedOrder.status === "cancelled") && (
                          <button
                            type="button"
                            className="pp-popup-btn-ghost"
                            onClick={() => {
                              const id = previewedOrder.id;
                              setPreviewOrderId(null);
                              onReopenOrder(id);
                            }}
                          >
                            <RotateCcw size={14} />
                            <span>{isAr ? "إعادة فتح الفاتورة" : "Reopen Invoice"}</span>
                          </button>
                        )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
      </CafeGlassPopup>
    </>
  );
};

/* ============================================================================
   3. REPORTS POPUP
   ========================================================================== */

export interface CafeReportsPopupProps {
  open: boolean;
  onClose: () => void;
  lang: "ar" | "en";
  orders: OrderRecord[];
  categories: CategoryRecord[];
  menuItems: MenuRecord[];
  tables: CafeTable[];
  stockStatus?: CafeStockStatusResponse | null;
  currency: string;
  canViewReports: boolean;
  fmt: (minor: number, code?: string) => string;
}

export const CafeReportsPopup: React.FC<CafeReportsPopupProps> = ({
  open,
  onClose,
  lang,
  orders,
  categories,
  menuItems,
  tables,
  stockStatus,
  currency,
  canViewReports,
  fmt,
}) => {
  const isAr = lang === "ar";
  const todayIso = new Date().toISOString().slice(0, 10);
  const [fromDate, setFromDate] = useState(todayIso);
  const [toDate, setToDate] = useState(todayIso);
  const [loading, setLoading] = useState(false);
  const [serverReport, setServerReport] = useState<{
    dailyTrends?: DailyTrendPoint[];
    trendRange?: { from: string; to: string; expandedFromSingleDay?: boolean } | null;
    payments?: Array<{
      business_type: string;
      kind: string;
      method: string;
      totalMinor: number;
      count: number;
    }>;
  } | null>(null);

  useEffect(() => {
    if (!open || !canViewReports) return;
    let cancelled = false;
    setLoading(true);
    api<{
      dailyTrends?: DailyTrendPoint[];
      trendRange?: { from: string; to: string; expandedFromSingleDay?: boolean } | null;
      payments?: Array<{
        business_type: string;
        kind: string;
        method: string;
        totalMinor: number;
        count: number;
      }>;
    }>(`/api/public/reports/daily?from=${fromDate}&to=${toDate}&businessType=cafe_order`)
      .then((res) => {
        if (!cancelled) setServerReport(res);
      })
      .catch(() => {
        if (!cancelled) setServerReport(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, fromDate, toDate, canViewReports]);

  const setPreset = (daysBack: number) => {
    const end = new Date();
    const start = new Date(end.getTime() - daysBack * 86_400_000);
    setFromDate(start.toISOString().slice(0, 10));
    setToDate(end.toISOString().slice(0, 10));
  };

  const analytics = useMemo(() => {
    const inRange = orders.filter((o) => {
      if (!o.createdAt) return true;
      const d = String(o.createdAt).slice(0, 10);
      return d >= fromDate && d <= toDate;
    });
    const validOrders = inRange.filter((o) => o.status !== "cancelled");
    const paidOrders = validOrders.filter(
      (o) => o.status === "paid" || Number(o.paidMinor || 0) > 0,
    );
    const totalSalesMinor = validOrders.reduce((s, o) => s + Number(o.totalMinor || 0), 0);
    const serviceMinor = validOrders.reduce((s, o) => s + Number(o.serviceChargeMinor || 0), 0);
    const vatMinor = validOrders.reduce((s, o) => s + Number(o.vatMinor || 0), 0);
    const discountMinor = validOrders.reduce((s, o) => s + Number(o.discountMinor || 0), 0);
    const refundsMinor = inRange
      .filter((o) => o.status === "refunded")
      .reduce((s, o) => s + Number(o.totalMinor || 0), 0);

    const byMethod = { cash: 0, instapay: 0, card: 0, other: 0 };
    if (serverReport?.payments && serverReport.payments.length > 0) {
      for (const p of serverReport.payments) {
        if (p.business_type !== "cafe_order") continue;
        const sign = p.kind === "refund" ? -1 : 1;
        const amt = sign * Number(p.totalMinor || 0);
        if (p.method === "cash") byMethod.cash += amt;
        else if (p.method === "instapay") byMethod.instapay += amt;
        else if (p.method === "card") byMethod.card += amt;
        else byMethod.other += amt;
      }
    } else {
      for (const o of paidOrders) {
        for (const p of o.payments || []) {
          const sign = p.kind === "refund" ? -1 : 1;
          const amt = sign * Number(p.amountMinor || 0);
          if (p.method === "cash") byMethod.cash += amt;
          else if (p.method === "instapay") byMethod.instapay += amt;
          else if (p.method === "card") byMethod.card += amt;
          else byMethod.other += amt;
        }
      }
    }

    const catById = new Map<string, string>();
    for (const c of categories) {
      catById.set(String(c.id), isAr ? c.nameAr || c.name : c.name || c.nameAr || "");
    }
    const itemCatMap = new Map<string, string>();
    for (const it of menuItems) {
      itemCatMap.set(it.id, catById.get(String(it.categoryId)) || (isAr ? "أخرى" : "Other"));
    }

    const categoryTotals = new Map<string, number>();
    const productTotals = new Map<string, { name: string; qty: number; rev: number }>();
    const cashierTotals = new Map<string, { name: string; count: number; rev: number }>();
    const tableTotals = new Map<string, { label: string; count: number; rev: number }>();
    const hourlyBuckets = new Array<number>(24).fill(0);

    for (const o of validOrders) {
      const cName = o.cashierName || (isAr ? "غير محدد" : "Staff");
      const cEntry = cashierTotals.get(cName) || { name: cName, count: 0, rev: 0 };
      cEntry.count += 1;
      cEntry.rev += Number(o.totalMinor || 0);
      cashierTotals.set(cName, cEntry);

      const tLabel = String(o.stationLabel || o.tableId || "—");
      const tEntry = tableTotals.get(tLabel) || { label: tLabel, count: 0, rev: 0 };
      tEntry.count += 1;
      tEntry.rev += Number(o.totalMinor || 0);
      tableTotals.set(tLabel, tEntry);

      if (o.createdAt) {
        const hr = new Date(o.createdAt).getHours();
        if (hr >= 0 && hr < 24) hourlyBuckets[hr] += Number(o.totalMinor || 0);
      }

      for (const line of o.items || []) {
        const rev = Number(line.lineMinor ?? Number(line.unitMinor || 0) * Number(line.quantity || 1));
        const catName = itemCatMap.get(line.menuItemId || "") || (isAr ? "أخرى" : "Other");
        categoryTotals.set(catName, (categoryTotals.get(catName) || 0) + rev);

        const pName = isAr ? line.nameAr || line.name : line.name;
        const pEntry = productTotals.get(pName) || { name: pName, qty: 0, rev: 0 };
        pEntry.qty += Number(line.quantity || 1);
        pEntry.rev += rev;
        productTotals.set(pName, pEntry);
      }
    }

    const activeTablesCount = tables.filter((t) => Boolean(t.orderId)).length;

    return {
      totalSalesMinor,
      invoiceCount: validOrders.length,
      avgInvoiceMinor: validOrders.length > 0 ? Math.round(totalSalesMinor / validOrders.length) : 0,
      serviceMinor,
      vatMinor,
      discountMinor,
      refundsMinor,
      byMethod,
      byCategory: Array.from(categoryTotals.entries())
        .map(([name, rev]) => ({ name, rev }))
        .sort((a, b) => b.rev - a.rev)
        .slice(0, 6),
      bestSellers: Array.from(productTotals.values())
        .sort((a, b) => b.qty - a.qty)
        .slice(0, 6),
      byCashier: Array.from(cashierTotals.values()).sort((a, b) => b.rev - a.rev).slice(0, 5),
      byTable: Array.from(tableTotals.values()).sort((a, b) => b.rev - a.rev).slice(0, 6),
      hourlyBuckets,
      occupiedPct: tables.length > 0 ? Math.round((activeTablesCount / tables.length) * 100) : 0,
    };
  }, [orders, fromDate, toDate, serverReport, categories, menuItems, tables, isAr]);

  const maxCatRev = Math.max(1, ...analytics.byCategory.map((c) => c.rev));
  const maxHourRev = Math.max(1, ...analytics.hourlyBuckets);

  return (
    <CafeGlassPopup
      open={open}
      onClose={onClose}
      dir={isAr ? "rtl" : "ltr"}
      size="xl"
      icon={<BarChart3 size={20} />}
      title={isAr ? "تقارير ومبيعات المقهى" : "Café Reports & Analytics"}
      subtitle={
        isAr
          ? `بيانات فعلية من الخادم · ${fromDate} إلى ${toDate}`
          : `Live backend records · ${fromDate} to ${toDate}`
      }
      headerExtra={
        <div className="pp-reports-presets">
          <button type="button" onClick={() => setPreset(0)}>
            {isAr ? "اليوم" : "Today"}
          </button>
          <button type="button" onClick={() => setPreset(6)}>
            {isAr ? "7 أيام" : "7 Days"}
          </button>
          <button type="button" onClick={() => setPreset(29)}>
            {isAr ? "30 يوم" : "30 Days"}
          </button>
        </div>
      }
    >
      {/* Date Filters */}
      <div className="pp-reports-filter-row">
        <label>
          <span>{isAr ? "من" : "From"}</span>
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
        </label>
        <label>
          <span>{isAr ? "إلى" : "To"}</span>
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
        </label>
        {loading && <span className="pp-popup-loading-tag">{isAr ? "جارٍ التحديث…" : "Updating…"}</span>}
      </div>

      {/* Primary KPI Strip */}
      <div className="pp-reports-kpi-grid">
        <div className="pp-reports-kpi-card is-blue">
          <small>{isAr ? "إجمالي المبيعات" : "Total Sales"}</small>
          <strong dir="ltr">{fmt(analytics.totalSalesMinor, currency)}</strong>
        </div>
        <div className="pp-reports-kpi-card">
          <small>{isAr ? "عدد الفواتير" : "Invoices"}</small>
          <strong>{analytics.invoiceCount}</strong>
        </div>
        <div className="pp-reports-kpi-card">
          <small>{isAr ? "متوسط الفاتورة" : "Avg Invoice"}</small>
          <strong dir="ltr">{fmt(analytics.avgInvoiceMinor, currency)}</strong>
        </div>
        <div className="pp-reports-kpi-card">
          <small>{isAr ? "نسبة إشغال الطاولات" : "Table Utilization"}</small>
          <strong>{analytics.occupiedPct}%</strong>
        </div>
        <div className="pp-reports-kpi-card is-green">
          <small>{isAr ? "كاش" : "Cash"}</small>
          <strong dir="ltr">{fmt(analytics.byMethod.cash, currency)}</strong>
        </div>
        <div className="pp-reports-kpi-card is-purple">
          <small>{isAr ? "إنستاباي" : "InstaPay"}</small>
          <strong dir="ltr">{fmt(analytics.byMethod.instapay, currency)}</strong>
        </div>
        <div className="pp-reports-kpi-card is-cyan">
          <small>{isAr ? "فيزا / بطاقة" : "Visa / Card"}</small>
          <strong dir="ltr">{fmt(analytics.byMethod.card, currency)}</strong>
        </div>
        <div className="pp-reports-kpi-card">
          <small>{isAr ? "الخدمة / الضريبة" : "Service / VAT"}</small>
          <strong dir="ltr">
            {fmt(analytics.serviceMinor + analytics.vatMinor, currency)}
          </strong>
        </div>
      </div>

      <div className="pp-reports-sub-metrics">
        <span>
          {isAr ? "الخدمة" : "Service"}: <b dir="ltr">{fmt(analytics.serviceMinor, currency)}</b>
        </span>
        <span>
          {isAr ? "ضريبة القيمة المضافة" : "VAT"}: <b dir="ltr">{fmt(analytics.vatMinor, currency)}</b>
        </span>
        <span>
          {isAr ? "الخصومات" : "Discounts"}: <b dir="ltr">{fmt(analytics.discountMinor, currency)}</b>
        </span>
        <span>
          {isAr ? "المستردات" : "Refunds"}: <b dir="ltr">{fmt(analytics.refundsMinor, currency)}</b>
        </span>
      </div>

      {/* Recharts Daily Trend Chart */}
      {serverReport?.dailyTrends && serverReport.dailyTrends.length > 0 && (
        <div className="pp-reports-chart-box">
          <ReportsTrendsChart
            data={serverReport.dailyTrends}
            currency={currency}
            lang={lang}
            trendRange={serverReport.trendRange}
          />
        </div>
      )}

      {/* Breakdown Panels */}
      <div className="pp-reports-panels-grid">
        <div className="pp-reports-panel">
          <h4>
            <TrendingUp size={15} /> {isAr ? "المبيعات حسب التصنيف" : "Sales by Category"}
          </h4>
          {analytics.byCategory.length === 0 ? (
            <p className="pp-popup-muted">{isAr ? "لا توجد مبيعات في هذه الفترة." : "No sales in this range."}</p>
          ) : (
            <div className="pp-bar-list">
              {analytics.byCategory.map((c) => (
                <div key={c.name} className="pp-bar-row">
                  <div className="pp-bar-label">
                    <span>{c.name}</span>
                    <b dir="ltr">{fmt(c.rev, currency)}</b>
                  </div>
                  <div className="pp-bar-track">
                    <i style={{ width: `${Math.max(4, (c.rev / maxCatRev) * 100)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="pp-reports-panel">
          <h4>
            <Coffee size={15} /> {isAr ? "الأكثر مبيعاً" : "Best-Selling Products"}
          </h4>
          {analytics.bestSellers.length === 0 ? (
            <p className="pp-popup-muted">{isAr ? "لا توجد بيانات بعد." : "No product sales yet."}</p>
          ) : (
            <div className="pp-simple-rank-list">
              {analytics.bestSellers.map((p, idx) => (
                <div key={p.name} className="pp-simple-rank-row">
                  <span className="pp-rank-num">{idx + 1}</span>
                  <strong>{p.name}</strong>
                  <small>×{p.qty}</small>
                  <b dir="ltr">{fmt(p.rev, currency)}</b>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="pp-reports-panel">
          <h4>
            <Clock size={15} /> {isAr ? "المبيعات بالساعة" : "Hourly Sales"}
          </h4>
          <div className="pp-hourly-bars" dir="ltr">
            {analytics.hourlyBuckets.slice(8, 24).map((val, idx) => {
              const hr = idx + 8;
              const pct = Math.round((val / maxHourRev) * 100);
              return (
                <div key={hr} className="pp-hourly-col" title={`${hr}:00 — ${fmt(val, currency)}`}>
                  <span className="pp-hourly-bar-wrap">
                    <i style={{ height: `${val > 0 ? Math.max(8, pct) : 2}%` }} />
                  </span>
                  <small>{hr}</small>
                </div>
              );
            })}
          </div>
        </div>

        <div className="pp-reports-panel">
          <h4>
            <Users size={15} /> {isAr ? "المبيعات حسب الكاشير والطاولة" : "By Cashier & Table"}
          </h4>
          <div className="pp-simple-rank-list">
            {analytics.byCashier.map((c) => (
              <div key={c.name} className="pp-simple-rank-row">
                <strong>{c.name}</strong>
                <small>{c.count} {isAr ? "فاتورة" : "inv"}</small>
                <b dir="ltr">{fmt(c.rev, currency)}</b>
              </div>
            ))}
            {analytics.byTable.slice(0, 4).map((t) => (
              <div key={`t-${t.label}`} className="pp-simple-rank-row is-sub">
                <span>
                  <Table2 size={12} /> {isAr ? `طاولة ${t.label}` : `Table ${t.label}`}
                </span>
                <small>{t.count}</small>
                <b dir="ltr">{fmt(t.rev, currency)}</b>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Inventory Waste, Financial Losses & Recipe Capacity */}
      {stockStatus && (
        <div className="pp-reports-waste-section">
          <h4>
            <AlertTriangle size={16} />
            {isAr
              ? "الهدر والتوالف وقدرة الإنتاج حسب الوصفات"
              : "Inventory Waste, Losses & Recipe Capacity"}
          </h4>

          <div className="pp-reports-waste-kpis">
            <div className="pp-reports-waste-kpi is-danger">
              <small>{isAr ? "إجمالي خسائر الهدر والتوالف" : "Total Waste & Damage Loss"}</small>
              <strong dir="ltr">{fmt(stockStatus.wasteSummary.totalLossMinor, currency)}</strong>
            </div>
            <div className="pp-reports-waste-kpi">
              <small>{isAr ? "خسارة الهدر" : "Waste Loss"}</small>
              <strong dir="ltr">{fmt(stockStatus.wasteSummary.wasteLossMinor, currency)}</strong>
            </div>
            <div className="pp-reports-waste-kpi">
              <small>{isAr ? "خسارة التوالف" : "Damage Loss"}</small>
              <strong dir="ltr">{fmt(stockStatus.wasteSummary.damageLossMinor, currency)}</strong>
            </div>
            <div className="pp-reports-waste-kpi">
              <small>{isAr ? "هدر الوصفات المتوقع" : "Expected Recipe Waste"}</small>
              <strong dir="ltr">
                {fmt(stockStatus.wasteSummary.expectedRecipeWasteMinor, currency)}
              </strong>
            </div>
          </div>

          <div className="pp-reports-panels-grid">
            <div className="pp-reports-panel">
              <h4>{isAr ? "قدرة الإنتاج من المخزون" : "Recipe Production Capacity"}</h4>
              <div className="pp-simple-rank-list">
                {Object.values(stockStatus.itemsByMenuItemId)
                  .filter((it) => it.tracked)
                  .sort(
                    (a, b) =>
                      Number(a.producibleCount ?? 9999) - Number(b.producibleCount ?? 9999),
                  )
                  .slice(0, 6)
                  .map((it) => {
                    const menu = menuItems.find((m) => m.id === it.menuItemId);
                    const name = menu
                      ? isAr
                        ? menu.nameAr || menu.name
                        : menu.name
                      : it.menuItemId;
                    return (
                      <div key={it.menuItemId} className="pp-simple-rank-row">
                        <strong>{name}</strong>
                        <small>
                          {it.bottleneckIngredient
                            ? isAr
                              ? it.bottleneckIngredient.nameAr || it.bottleneckIngredient.name
                              : it.bottleneckIngredient.name
                            : "—"}
                        </small>
                        <b className="pp-tabular">
                          {it.producibleCount ?? "∞"}{" "}
                          {isAr ? "حصة" : "servings"}
                        </b>
                      </div>
                    );
                  })}
              </div>
            </div>

            <div className="pp-reports-panel">
              <h4>{isAr ? "تفاصيل الخامات المهدرة" : "Waste & Damage by Ingredient"}</h4>
              {stockStatus.wasteSummary.byIngredient.length === 0 ? (
                <p className="pp-popup-muted">
                  {isAr ? "لا توجد سجلات هدر أو تلف حالياً." : "No recorded waste or damage losses."}
                </p>
              ) : (
                <div className="pp-simple-rank-list">
                  {stockStatus.wasteSummary.byIngredient.slice(0, 6).map((row) => (
                    <div key={row.inventoryItemId} className="pp-simple-rank-row">
                      <strong>{isAr ? row.nameAr || row.name : row.name}</strong>
                      <small className="pp-tabular">
                        {Math.round((row.wasteQty + row.damageQty) * 1000) / 1000} {row.unit}
                      </small>
                      <b dir="ltr">{fmt(row.lossMinor, currency)}</b>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </CafeGlassPopup>
  );
};

/* ============================================================================
   4. SHIFT SUMMARY POPUP (WITH OPEN / CLOSE SHIFT WORKFLOW)
   ========================================================================== */

export interface CafeShiftSummaryPopupProps {
  open: boolean;
  onClose: () => void;
  lang: "ar" | "en";
  user: User;
  activeShift: ShiftRecord | null;
  openOrdersCount: number;
  currency: string;
  fmt: (minor: number, code?: string) => string;
  notify: (message: string, type?: "success" | "error" | "info" | "warning") => void;
  onShiftChanged: () => Promise<void>;
}

export const CafeShiftSummaryPopup: React.FC<CafeShiftSummaryPopupProps> = ({
  open,
  onClose,
  lang,
  user,
  activeShift,
  openOrdersCount,
  currency,
  fmt,
  notify,
  onShiftChanged,
}) => {
  const isAr = lang === "ar";
  const [summary, setSummary] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [openingCash, setOpeningCash] = useState("500");
  const [closingCash, setClosingCash] = useState("");
  const [closingInstapay, setClosingInstapay] = useState("");
  const [showCloseForm, setShowCloseForm] = useState(false);

  const loadSummary = async () => {
    if (!activeShift) {
      setSummary(null);
      return;
    }
    setLoading(true);
    try {
      const res = await api<{ summary: Record<string, unknown> }>(
        `/api/public/shifts/${activeShift.id}/summary`,
      );
      setSummary(res.summary || null);
      const expCash = Number(res.summary?.["expectedMinor"] ?? activeShift.openingFloatMinor ?? 0);
      const expInsta = Number(res.summary?.["expectedInstapayMinor"] ?? 0);
      setClosingCash(moneyMajorString(expCash, activeShift.currency || currency));
      setClosingInstapay(moneyMajorString(expInsta, activeShift.currency || currency));
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : isAr
            ? "تعذر تحميل ملخص الوردية."
            : "Could not load shift summary.",
        "error",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      setShowCloseForm(false);
      void loadSummary();
    }
  }, [open, activeShift?.id]);

  const handleOpenShift = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const floatMinor = moneyMinor(openingCash || "0", currency);
      await api("/api/public/shifts/open", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({ area: "cafe", openingFloatMinor: floatMinor }),
      });
      notify(isAr ? "تم فتح وردية المقهى بنجاح." : "Café shift opened.", "success");
      await onShiftChanged();
    } catch (error) {
      notify(
        error instanceof Error ? error.message : isAr ? "تعذر فتح الوردية." : "Failed to open shift.",
        "error",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCloseShift = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    setBusy(true);
    try {
      const actualMinor = moneyMinor(closingCash || "0", activeShift.currency || currency);
      const actualInstapayMinor = moneyMinor(
        closingInstapay || "0",
        activeShift.currency || currency,
      );
      await api(`/api/public/shifts/${activeShift.id}/close`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({ actualMinor, actualInstapayMinor }),
      });
      notify(
        isAr
          ? "تم إغلاق الوردية وحفظ الجرد. الفواتير المفتوحة محفوظة بأمان."
          : "Shift closed and reconciled. Open invoices remain safely preserved.",
        "success",
      );
      setShowCloseForm(false);
      await onShiftChanged();
    } catch (error) {
      notify(
        error instanceof Error ? error.message : isAr ? "تعذر إغلاق الوردية." : "Failed to close shift.",
        "error",
      );
    } finally {
      setBusy(false);
    }
  };

  const shiftDuration = useMemo(() => {
    if (!activeShift?.openedAt) return "—";
    const mins = Math.max(0, Math.floor((Date.now() - Date.parse(activeShift.openedAt)) / 60_000));
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return isAr ? `${h} س ${m} د` : `${h}h ${m}m`;
  }, [activeShift?.openedAt, isAr]);

  const exportCsv = () => {
    if (!activeShift || !summary) return;
    const rows = [
      ["Metric", "Value"],
      ["Shift ID", activeShift.id],
      ["Cashier", String(summary["openedByName"] || user.name)],
      ["Opened At", activeShift.openedAt || ""],
      ["Duration", shiftDuration],
      ["Invoices", String(summary["invoiceCount"] ?? 0)],
      ["Open Orders", String(summary["openOrderCount"] ?? openOrdersCount)],
      ["Gross Sales", String(Number(summary["grossSalesMinor"] ?? 0) / 100)],
      ["Net Sales", String(Number(summary["netSalesMinor"] ?? 0) / 100)],
      ["Cash Payments", String(Number(summary["cashPaymentsMinor"] ?? 0) / 100)],
      ["InstaPay Payments", String(Number(summary["instapayPaymentsMinor"] ?? 0) / 100)],
      ["Visa/Card Payments", String(Number(summary["cardPaymentsMinor"] ?? 0) / 100)],
      ["Refunds", String(Number(summary["totalRefundsMinor"] ?? 0) / 100)],
      ["Service Charge", String(Number(summary["serviceChargeTotalMinor"] ?? 0) / 100)],
      ["VAT", String(Number(summary["vatTotalMinor"] ?? 0) / 100)],
      ["Opening Float", String(Number(summary["openingFloatMinor"] ?? 0) / 100)],
      ["Expected Cash", String(Number(summary["expectedMinor"] ?? 0) / 100)],
    ];
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `playpause-cafe-shift-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const sc = activeShift?.currency || currency;

  return (
    <CafeGlassPopup
      open={open}
      onClose={onClose}
      dir={isAr ? "rtl" : "ltr"}
      size="lg"
      icon={<WalletCards size={20} />}
      title={isAr ? "ملخص الوردية" : "Shift Summary"}
      subtitle={
        activeShift
          ? isAr
            ? `الوردية مفتوحة · المدة: ${shiftDuration} · الكاشير: ${String(summary?.["openedByUsername"] || activeShift.openedByUsername || user.name)}`
            : `Active shift · Duration: ${shiftDuration} · Cashier: ${String(summary?.["openedByUsername"] || activeShift.openedByUsername || user.name)}`
          : isAr
            ? "لا توجد وردية مقهى مفتوحة حالياً"
            : "No active Café shift"
      }
      headerExtra={
        activeShift ? (
          <div className="inline-actions" style={{ gap: 6 }}>
            <button type="button" className="pp-popup-action-btn" onClick={exportCsv}>
              <Download size={14} />
              <span>CSV</span>
            </button>
            <button
              type="button"
              className="pp-popup-action-btn"
              onClick={() => {
                const markup = shiftSummaryReceiptMarkup(
                  {
                    title: isAr ? "ملخص وردية الكافيه" : "Café Shift Summary",
                    shiftId: activeShift.id,
                    cashier: String(summary?.["openedByName"] || activeShift.openedByName || user.name),
                    openedAt: activeShift.openedAt
                      ? new Date(activeShift.openedAt).toLocaleString(isAr ? "ar-EG" : "en-GB")
                      : "—",
                    duration: shiftDuration,
                    currency: sc,
                    rows: [
                      { label: isAr ? "إجمالي المبيعات" : "Gross Sales", value: fmt(Number(summary?.["grossSalesMinor"] ?? 0), sc) },
                      { label: isAr ? "صافي المبيعات" : "Net Sales", value: fmt(Number(summary?.["netSalesMinor"] ?? 0), sc) },
                      { label: isAr ? "الفواتير المسددة" : "Invoices", value: String(summary?.["invoiceCount"] ?? 0) },
                      { label: isAr ? "مدفوعات كاش" : "Cash Payments", value: fmt(Number(summary?.["cashPaymentsMinor"] ?? 0), sc) },
                      { label: isAr ? "مدفوعات إنستاباي" : "InstaPay", value: fmt(Number(summary?.["instapayPaymentsMinor"] ?? 0), sc) },
                      { label: isAr ? "مدفوعات بطاقة/فيزا" : "Visa/Card", value: fmt(Number(summary?.["cardPaymentsMinor"] ?? 0), sc) },
                      { label: isAr ? "المرتجعات" : "Refunds", value: fmt(Number(summary?.["totalRefundsMinor"] ?? 0), sc) },
                      { label: isAr ? "العهدة الافتتاحية" : "Opening Float", value: fmt(Number(summary?.["openingFloatMinor"] ?? 0), sc) },
                      { label: isAr ? "الكاش المتوقع" : "Expected Cash", value: fmt(Number(summary?.["expectedMinor"] ?? 0), sc) },
                    ],
                  },
                  isAr ? "ar" : "en",
                  "roll",
                );
                openReceiptPrint(markup, isAr ? "ملخص وردية الكافيه" : "Café Shift Summary", undefined, "roll");
              }}
            >
              <Printer size={14} />
              <span>{isAr ? "طباعة" : "Print"}</span>
            </button>
          </div>
        ) : null
      }
    >
      {!activeShift ? (
        <form className="pp-shift-open-box" onSubmit={(e) => void handleOpenShift(e)}>
          <WalletCards size={36} />
          <h3>{isAr ? "افتح وردية المقهى الجديدة" : "Open a New Café Shift"}</h3>
          <p>
            {isAr
              ? "أدخل العهدة الافتتاحية في الدرج لبدء تسجيل طلبات الطاولات والتحصيل."
              : "Enter the opening cash float in the drawer to begin taking orders and payments."}
          </p>
          <label className="pp-popup-field">
            <span>{isAr ? `العهدة الافتتاحية (${currency})` : `Opening Float (${currency})`}</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={openingCash}
              onChange={(e) => setOpeningCash(e.target.value)}
              required
            />
          </label>
          <button type="submit" disabled={busy} className="pp-popup-btn-primary">
            <CheckCircle2 size={15} />
            <span>{busy ? (isAr ? "جارٍ الفتح…" : "Opening…") : isAr ? "فتح الوردية الآن" : "Open Shift Now"}</span>
          </button>
        </form>
      ) : loading ? (
        <div className="pp-popup-empty">
          <RefreshCw size={26} className="spin" />
          <p>{isAr ? "جارٍ تحميل بيانات الوردية…" : "Loading shift summary…"}</p>
        </div>
      ) : (
        <div className="pp-shift-body">
          <div className="pp-reports-kpi-grid">
            <div className="pp-reports-kpi-card is-blue">
              <small>{isAr ? "إجمالي المبيعات" : "Gross Sales"}</small>
              <strong dir="ltr">{fmt(Number(summary?.["grossSalesMinor"] ?? 0), sc)}</strong>
            </div>
            <div className="pp-reports-kpi-card is-green">
              <small>{isAr ? "صافي المبيعات" : "Net Sales"}</small>
              <strong dir="ltr">{fmt(Number(summary?.["netSalesMinor"] ?? 0), sc)}</strong>
            </div>
            <div className="pp-reports-kpi-card">
              <small>{isAr ? "الفواتير المسددة" : "Invoices"}</small>
              <strong>{Number(summary?.["invoiceCount"] ?? 0)}</strong>
            </div>
            <div className="pp-reports-kpi-card is-amber">
              <small>{isAr ? "طلبات مفتوحة" : "Open Orders"}</small>
              <strong>{Number(summary?.["openOrderCount"] ?? openOrdersCount)}</strong>
            </div>
          </div>

          <div className="pp-shift-rows-grid">
            <div className="pp-shift-row">
              <span><Wallet size={14} /> {isAr ? "مدفوعات كاش" : "Cash Payments"}</span>
              <b dir="ltr">{fmt(Number(summary?.["cashPaymentsMinor"] ?? 0), sc)}</b>
            </div>
            <div className="pp-shift-row">
              <span><Smartphone size={14} /> {isAr ? "إنستاباي" : "InstaPay"}</span>
              <b dir="ltr">{fmt(Number(summary?.["instapayPaymentsMinor"] ?? 0), sc)}</b>
            </div>
            <div className="pp-shift-row">
              <span><CreditCard size={14} /> {isAr ? "فيزا / بطاقة" : "Visa / Card"}</span>
              <b dir="ltr">{fmt(Number(summary?.["cardPaymentsMinor"] ?? 0), sc)}</b>
            </div>
            <div className="pp-shift-row">
              <span>{isAr ? "رسوم الخدمة" : "Service Charge"}</span>
              <b dir="ltr">{fmt(Number(summary?.["serviceChargeTotalMinor"] ?? 0), sc)}</b>
            </div>
            <div className="pp-shift-row">
              <span>{isAr ? "ضريبة القيمة المضافة" : "VAT"}</span>
              <b dir="ltr">{fmt(Number(summary?.["vatTotalMinor"] ?? 0), sc)}</b>
            </div>
            <div className="pp-shift-row">
              <span>{isAr ? "المستردات" : "Refunds"}</span>
              <b dir="ltr" className="is-danger">
                −{fmt(Number(summary?.["totalRefundsMinor"] ?? 0), sc)}
              </b>
            </div>
            <div className="pp-shift-row">
              <span>{isAr ? "العهدة الافتتاحية" : "Opening Float"}</span>
              <b dir="ltr">{fmt(Number(summary?.["openingFloatMinor"] ?? 0), sc)}</b>
            </div>
            <div className="pp-shift-row is-highlight">
              <span>{isAr ? "الرصيد النقدي المتوقع بالدرج" : "Expected Cash Balance"}</span>
              <strong dir="ltr">{fmt(Number(summary?.["expectedMinor"] ?? 0), sc)}</strong>
            </div>
          </div>

          {openOrdersCount > 0 && (
            <div className="pp-popup-inline-warn">
              <AlertTriangle size={15} />
              <span>
                {isAr
                  ? `توجد ${openOrdersCount} فاتورة مفتوحة حالياً — إغلاق الوردية لا يحذف أو يُغلق الطاولات المفتوحة أبداً.`
                  : `${openOrdersCount} open invoice(s) currently active — closing this shift never drops or loses open tables.`}
              </span>
            </div>
          )}

          {!showCloseForm ? (
            <div className="pp-shift-footer-bar">
              <button
                type="button"
                className="pp-popup-btn-ghost"
                onClick={() => void loadSummary()}
              >
                <RefreshCw size={14} />
                <span>{isAr ? "تحديث الأرقام" : "Refresh"}</span>
              </button>
              <button
                type="button"
                className="pp-popup-btn-danger"
                onClick={() => setShowCloseForm(true)}
              >
                <Lock size={14} />
                <span>{isAr ? "إغلاق وجرد الوردية" : "Close & Reconcile Shift"}</span>
              </button>
            </div>
          ) : (
            <form className="pp-shift-close-form" onSubmit={(e) => void handleCloseShift(e)}>
              <div className="pp-form-two-col">
                <label className="pp-popup-field">
                  <span>{isAr ? `النقدية الفعلية بالدرج (${sc})` : `Actual Cash Count (${sc})`}</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={closingCash}
                    onChange={(e) => setClosingCash(e.target.value)}
                    required
                  />
                </label>
                <label className="pp-popup-field">
                  <span>{isAr ? `إجمالي إنستاباي الفعلي (${sc})` : `Actual InstaPay Total (${sc})`}</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={closingInstapay}
                    onChange={(e) => setClosingInstapay(e.target.value)}
                    required
                  />
                </label>
              </div>
              <div className="pp-shift-footer-bar">
                <button
                  type="button"
                  className="pp-popup-btn-ghost"
                  onClick={() => setShowCloseForm(false)}
                >
                  {isAr ? "تراجع" : "Cancel"}
                </button>
                <button type="submit" disabled={busy} className="pp-popup-btn-danger">
                  <Check size={15} />
                  <span>
                    {busy ? (isAr ? "جارٍ الإغلاق…" : "Closing…") : isAr ? "تأكيد إغلاق الوردية" : "Confirm Close Shift"}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </CafeGlassPopup>
  );
};

/* ============================================================================
   5. SETTINGS POPUP (General, Tables, Menu, Financial, Printer, Permissions)
   ========================================================================== */

export interface ChargeConfigState {
  serviceEnabled: boolean;
  servicePercent: number;
  vatEnabled: boolean;
  vatPercent: number;
  kidsVatEnabled?: boolean;
  kidsVatPercent?: number;
  version?: number;
}

export interface CafeSettingsPopupProps {
  open: boolean;
  onClose: () => void;
  lang: "ar" | "en";
  dark?: boolean;
  user: User;
  tables: CafeTable[];
  menuCount: number;
  categoryCount: number;
  usersList: Array<{ id: string; name: string; username?: string | null; role: string }>;
  charges: ChargeConfigState;
  receiptPaper: ReceiptPaper;
  layoutLocked: boolean;
  editLayoutMode: boolean;
  onToggleLang?: () => void;
  onToggleDark?: () => void;
  onChangePaper: (paper: ReceiptPaper) => void;
  onToggleLayoutLock: (locked: boolean) => void;
  onToggleEditLayout: () => void;
  onResetLayout: () => void;
  onSaveTableLabel: (table: CafeTable, label: string) => void;
  onAddTable: (label: string) => void;
  onSaveCharges: (next: ChargeConfigState) => Promise<void>;
  onOpenMenuManager?: () => void;
  onOpenTeamManager?: () => void;
  onTestReceipt?: () => void;
}

export const CafeSettingsPopup: React.FC<CafeSettingsPopupProps> = ({
  open,
  onClose,
  lang,
  dark = false,
  user,
  tables,
  menuCount,
  categoryCount,
  usersList,
  charges,
  receiptPaper,
  layoutLocked,
  editLayoutMode,
  onToggleLang,
  onToggleDark,
  onChangePaper,
  onToggleLayoutLock,
  onToggleEditLayout,
  onResetLayout,
  onSaveTableLabel,
  onAddTable,
  onSaveCharges,
  onOpenMenuManager,
  onOpenTeamManager,
  onTestReceipt,
}) => {
  const isAr = lang === "ar";
  const canManageTables = hasPermission(user, "manage_cafe_tables");
  const canManagePrices = hasPermission(user, "manage_prices");
  const canManageTeam = hasPermission(user, "manage_employees");

  const [activeTab, setActiveTab] = useState<
    "general" | "tables" | "menu" | "financial" | "printer" | "permissions"
  >("general");

  const [draftCharges, setDraftCharges] = useState<ChargeConfigState>(charges);
  const [savingCharges, setSavingCharges] = useState(false);
  const [labelEdits, setLabelEdits] = useState<Record<string, string>>({});
  const [newTableName, setNewTableName] = useState("");

  useEffect(() => {
    setDraftCharges(charges);
  }, [charges, open]);

  const handleSaveChargesSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSavingCharges(true);
    try {
      await onSaveCharges(draftCharges);
    } finally {
      setSavingCharges(false);
    }
  };

  const tabs = [
    { id: "general" as const, icon: Settings2, label: isAr ? "عام" : "General" },
    { id: "tables" as const, icon: Table2, label: isAr ? "الطاولات" : "Tables" },
    { id: "menu" as const, icon: Coffee, label: isAr ? "القائمة" : "Menu" },
    { id: "financial" as const, icon: Wallet, label: isAr ? "المالية والضرائب" : "Financial" },
    { id: "printer" as const, icon: Printer, label: isAr ? "الطابعة" : "Printer" },
    { id: "permissions" as const, icon: ShieldCheck, label: isAr ? "الصلاحيات" : "Permissions" },
  ];

  return (
    <CafeGlassPopup
      open={open}
      onClose={onClose}
      dir={isAr ? "rtl" : "ltr"}
      size="lg"
      icon={<Settings2 size={20} />}
      title={isAr ? "إعدادات نظام الكافيه" : "Café POS Settings"}
      subtitle={
        isAr
          ? "إدارة المظهر والطاولات والضرائب والطابعة والصلاحيات"
          : "Configure appearance, tables, taxes, printer, and permissions"
      }
    >
      <div className="pp-settings-tabs" role="tablist">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeTab === t.id}
              className={activeTab === t.id ? "is-active" : ""}
              onClick={() => setActiveTab(t.id)}
            >
              <Icon size={14} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      <div className="pp-settings-content">
        {activeTab === "general" && (
          <div className="pp-settings-cards">
            <div className="pp-settings-row-card">
              <div>
                <strong>{isAr ? "اللغة واتجاه الواجهة" : "Language & Direction"}</strong>
                <small>
                  {isAr ? "العربية (من اليمين لليسار) أو الإنجليزية (من اليسار لليمين)" : "Arabic (RTL) or English (LTR)"}
                </small>
              </div>
              {onToggleLang && (
                <button type="button" className="pp-popup-btn-primary" onClick={onToggleLang}>
                  {isAr ? "Switch to English" : "التبديل إلى العربية"}
                </button>
              )}
            </div>

            <div className="pp-settings-row-card">
              <div>
                <strong>{isAr ? "مظهر النظام (فاتح / داكن)" : "Theme Mode"}</strong>
                <small>
                  {dark ? (isAr ? "الوضع الداكن نشط" : "Dark mode active") : isAr ? "الوضع الفاتح نشط" : "Light mode active"}
                </small>
              </div>
              {onToggleDark && (
                <button type="button" className="pp-popup-btn-ghost" onClick={onToggleDark}>
                  {dark ? <Sun size={15} /> : <Moon size={15} />}
                  <span>{dark ? (isAr ? "تفعيل الفاتح" : "Light Mode") : isAr ? "تفعيل الداكن" : "Dark Mode"}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {activeTab === "tables" && (
          <div className="pp-settings-cards">
            <div className="pp-settings-row-card">
              <div>
                <strong>{isAr ? "مخطط الصالة (20 طاولة)" : "Floor Plan Layout (20 tables)"}</strong>
                <small>
                  {layoutLocked
                    ? isAr
                      ? "المخطط مقفل لمنع التغيير بالخطأ"
                      : "Layout is locked to prevent accidental changes"
                    : isAr
                      ? "يمكنك تفعيل وضع سحب وتحريك الطاولات"
                      : "Drag-to-reposition edit mode is unlocked"}
                </small>
              </div>
              {canManageTables && (
                <div className="inline-actions" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="pp-popup-btn-ghost"
                    onClick={() => onToggleLayoutLock(!layoutLocked)}
                  >
                    {layoutLocked ? <Unlock size={14} /> : <Lock size={14} />}
                    <span>{layoutLocked ? (isAr ? "فك القفل" : "Unlock") : isAr ? "قفل" : "Lock"}</span>
                  </button>
                  <button
                    type="button"
                    className="pp-popup-btn-primary"
                    disabled={layoutLocked}
                    onClick={() => {
                      onToggleEditLayout();
                      onClose();
                    }}
                  >
                    <span>{editLayoutMode ? (isAr ? "إنهاء التعديل" : "Done Editing") : isAr ? "تحريك الطاولات" : "Edit Layout"}</span>
                  </button>
                  <button
                    type="button"
                    className="pp-popup-btn-ghost"
                    disabled={layoutLocked}
                    onClick={onResetLayout}
                  >
                    <RotateCcw size={14} />
                  </button>
                </div>
              )}
            </div>

            {canManageTables && (
              <form
                className="pp-settings-add-table"
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = newTableName.trim();
                  if (!name) return;
                  onAddTable(name);
                  setNewTableName("");
                }}
              >
                <input
                  type="text"
                  value={newTableName}
                  onChange={(e) => setNewTableName(e.target.value)}
                  placeholder={isAr ? "إضافة طاولة جديدة (مثال: 17 أو VIP)" : "Add table (e.g. 17 or VIP)"}
                />
                <button type="submit" className="pp-popup-btn-primary">
                  <Plus size={14} />
                  <span>{isAr ? "إضافة" : "Add"}</span>
                </button>
              </form>
            )}

            <div className="pp-settings-tables-grid">
              {tables.map((t) => {
                const val = labelEdits[t.id] ?? t.label;
                return (
                  <div key={t.id} className="pp-settings-table-chip">
                    <input
                      type="text"
                      value={val}
                      disabled={!canManageTables}
                      onChange={(e) =>
                        setLabelEdits((prev) => ({ ...prev, [t.id]: e.target.value }))
                      }
                    />
                    <small>{t.seats} {isAr ? "مقاعد" : "seats"}</small>
                    {canManageTables && val.trim() !== t.label && (
                      <button
                        type="button"
                        className="pp-mini-save-btn"
                        onClick={() => onSaveTableLabel(t, val.trim())}
                      >
                        <Check size={12} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === "menu" && (
          <div className="pp-settings-cards">
            <div className="pp-settings-row-card">
              <div>
                <strong>{isAr ? "قاعدة بيانات القائمة الحالية" : "Live Café Menu Database"}</strong>
                <small>
                  {isAr
                    ? `${menuCount} صنف موزعة على ${categoryCount} تصنيف مع صور المنتجات الأصلية`
                    : `${menuCount} products across ${categoryCount} categories with uploaded assets`}
                </small>
              </div>
              {canManagePrices && onOpenMenuManager && (
                <button
                  type="button"
                  className="pp-popup-btn-primary"
                  onClick={() => {
                    onClose();
                    onOpenMenuManager();
                  }}
                >
                  <FileSpreadsheet size={14} />
                  <span>{isAr ? "فتح إدارة القائمة واستيراد PDF" : "Open Menu Manager & PDF Import"}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {activeTab === "financial" && (
          <form className="pp-settings-cards" onSubmit={(e) => void handleSaveChargesSubmit(e)}>
            <div className="pp-settings-row-card">
              <div>
                <strong>{isAr ? "رسوم الخدمة (Service Charge)" : "Service Charge"}</strong>
                <small>{isAr ? "تطبيق تلقائي على الفواتير المفتوحة والجديدة" : "Automatically applied to café invoices"}</small>
              </div>
              <div className="pp-charge-control">
                <input
                  type="number"
                  min="0"
                  max="50"
                  step="0.5"
                  disabled={!canManagePrices}
                  value={draftCharges.servicePercent}
                  onChange={(e) =>
                    setDraftCharges((p) => ({ ...p, servicePercent: Number(e.target.value) || 0 }))
                  }
                />
                <span>%</span>
                <button
                  type="button"
                  role="switch"
                  disabled={!canManagePrices}
                  aria-checked={draftCharges.serviceEnabled}
                  className={`pp-toggle-switch${draftCharges.serviceEnabled ? " is-on" : ""}`}
                  onClick={() =>
                    setDraftCharges((p) => ({ ...p, serviceEnabled: !p.serviceEnabled }))
                  }
                >
                  <i />
                </button>
              </div>
            </div>

            <div className="pp-settings-row-card">
              <div>
                <strong>{isAr ? "ضريبة القيمة المضافة (VAT)" : "Value Added Tax (VAT)"}</strong>
                <small>{isAr ? "النسبة الافتراضية 14%" : "Default rate 14%"}</small>
              </div>
              <div className="pp-charge-control">
                <input
                  type="number"
                  min="0"
                  max="50"
                  step="0.5"
                  disabled={!canManagePrices}
                  value={draftCharges.vatPercent}
                  onChange={(e) =>
                    setDraftCharges((p) => ({ ...p, vatPercent: Number(e.target.value) || 0 }))
                  }
                />
                <span>%</span>
                <button
                  type="button"
                  role="switch"
                  disabled={!canManagePrices}
                  aria-checked={draftCharges.vatEnabled}
                  className={`pp-toggle-switch${draftCharges.vatEnabled ? " is-on" : ""}`}
                  onClick={() =>
                    setDraftCharges((p) => ({ ...p, vatEnabled: !p.vatEnabled }))
                  }
                >
                  <i />
                </button>
              </div>
            </div>

            {canManagePrices ? (
              <div className="pp-shift-footer-bar">
                <span className="pp-popup-muted">
                  {isAr ? "تُحفظ الإعدادات على الخادم وتُطبق فوراً." : "Saved on server and applied immediately."}
                </span>
                <button type="submit" disabled={savingCharges} className="pp-popup-btn-primary">
                  <Check size={14} />
                  <span>{savingCharges ? (isAr ? "جارٍ الحفظ…" : "Saving…") : isAr ? "حفظ الإعدادات المالية" : "Save Financial Settings"}</span>
                </button>
              </div>
            ) : (
              <p className="pp-popup-muted">
                {isAr ? "تعديل الضرائب والخدمة متاح للمديرين فقط." : "Only managers can change tax & service settings."}
              </p>
            )}
          </form>
        )}

        {activeTab === "printer" && (
          <div className="pp-settings-cards">
            <div className="pp-settings-row-card">
              <div>
                <strong>{isAr ? "مقاس ورق الإيصال الحراري" : "Thermal Receipt Paper Size"}</strong>
                <small>{isAr ? "اختر مقاس الطابعة المتصلة بنقطة البيع" : "Select the connected POS receipt format"}</small>
              </div>
              <div className="inline-actions" style={{ gap: 8 }}>
                <select
                  className="pp-popup-select"
                  value={receiptPaper}
                  onChange={(e) => onChangePaper(e.target.value as ReceiptPaper)}
                >
                  {receiptPaperOptions(lang).map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                {onTestReceipt && (
                  <button type="button" className="pp-popup-btn-ghost" onClick={onTestReceipt}>
                    <Printer size={14} />
                    <span>{isAr ? "اختبار" : "Test"}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === "permissions" && (
          <div className="pp-settings-cards">
            <div className="pp-settings-row-card">
              <div>
                <strong>{user.name}</strong>
                <small>
                  @{user.username || user.email} · {user.role}
                </small>
              </div>
              {canManageTeam && onOpenTeamManager && (
                <button
                  type="button"
                  className="pp-popup-btn-primary"
                  onClick={() => {
                    onClose();
                    onOpenTeamManager();
                  }}
                >
                  <ShieldCheck size={14} />
                  <span>{isAr ? "إدارة الموظفين والصلاحيات" : "Manage Staff & Roles"}</span>
                </button>
              )}
            </div>
            {usersList.length > 0 && (
              <div className="pp-settings-tables-grid">
                {usersList.slice(0, 12).map((u) => (
                  <div key={u.id} className="pp-settings-table-chip">
                    <strong>{u.name}</strong>
                    <small>{u.role}</small>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </CafeGlassPopup>
  );
};
