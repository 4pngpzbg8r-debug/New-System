import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowUpDown,
  Banknote,
  BarChart3,
  BellOff,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  Download,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TrendingUp,
  Zap,
} from "lucide-react";
import { api, formatMoney, idempotencyKey, moneyMinor } from "./api.js";
import {
  DEFAULT_AGING_THRESHOLDS,
  computeInventoryAging,
  type AgingClass,
  type AgingThresholds,
} from "./inventoryAging.js";
import { computeInventoryAnalytics } from "./inventoryInsights.js";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  SectionTitle,
  TableWrap,
  Textarea,
  formatDate,
} from "./components.js";
import type { ViewProps } from "./types.js";

type IngredientDraft = {
  inventoryItemId: string;
  amount: string;
  unit: string;
  wastePercent: string;
};
type ItemDraft = {
  name: string;
  unit: string;
  quantity: string;
  reorderLevel: string;
  category: string;
  sku: string;
  supplier: string;
  description: string;
  cost: string;
  costCurrency: string;
  imageKey: string | null;
};
const emptyItem: ItemDraft = {
  name: "",
  unit: "",
  quantity: "0",
  reorderLevel: "",
  category: "",
  sku: "",
  supplier: "",
  description: "",
  cost: "",
  costCurrency: "EGP",
  imageKey: null,
};
const txt = (lang: string, en: string, ar: string) => (lang === "ar" ? ar : en);

const AGING_COLORS: Record<AgingClass, string> = {
  fast: "#1E9E56",
  normal: "#1677D4",
  slow: "#E8A61C",
  critical: "#D93832",
};

type SortKey = "name" | "quantity" | "value" | "days" | "turnover";

export function InventoryView({ data, lang, text, refresh, notify, globalSearch = "" }: ViewProps) {
  const [items, setItems] = useState<any[]>(data.inventory || []);
  const [recipes, setRecipes] = useState<any[]>([]);
  const [movements, setMovements] = useState<any[]>([]);
  const [stocktakes, setStocktakes] = useState<any[]>([]);
  const [wasteReport, setWasteReport] = useState<any>(data.wasteReport || null);
  const [wasteWindowDays, setWasteWindowDays] = useState<"7" | "30" | "all">("30");
  const [selectedStocktake, setSelectedStocktake] = useState<any>(null);
  const [selectedMenuItem, setSelectedMenuItem] = useState("");
  const [recipeLines, setRecipeLines] = useState<IngredientDraft[]>([]);
  const [recipeWaste, setRecipeWaste] = useState("0");
  const [recipeNotes, setRecipeNotes] = useState("");
  const [draft, setDraft] = useState<ItemDraft>(emptyItem);
  const [editing, setEditing] = useState<Record<string, ItemDraft>>({});
  const [adjustments, setAdjustments] = useState<
    Record<string, { delta: string; reason: string; type: string }>
  >({});
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [search, setSearch] = useState("");
  const [agingFilter, setAgingFilter] = useState<"all" | AgingClass | "low">("all");
  const [sortBy, setSortBy] = useState<SortKey>("days");
  const [sortAsc, setSortAsc] = useState(false);
  const [pageIdx, setPageIdx] = useState(0);
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [thresholds, setThresholds] = useState<AgingThresholds>(DEFAULT_AGING_THRESHOLDS);
  const [showCriteriaEdit, setShowCriteriaEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");

  const menuItems = (data.menu?.items || []).filter((item: any) => item.active);
  const effectiveSearch = (search || globalSearch).trim().toLocaleLowerCase();

  const load = async () => {
    try {
      const [stock, recipeResult, takeResult, movementResult, wasteResult] = await Promise.all([
        api<any>("/api/public/inventory"),
        api<any>("/api/public/inventory/recipes"),
        api<any>("/api/public/inventory/stocktakes"),
        api<any>("/api/public/inventory/movements?limit=250"),
        api<any>("/api/public/inventory/waste-report"),
      ]);
      setItems(stock.items || []);
      setRecipes(recipeResult.recipes || []);
      setStocktakes(takeResult.stocktakes || []);
      setMovements(movementResult.movements || []);
      setWasteReport(wasteResult);
      setLoadError("");
    } catch (error: any) {
      setLoadError(
        error?.message || txt(lang, "Could not load inventory data.", "تعذر تحميل بيانات المخزون."),
      );
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (data.inventory?.length) setItems((current) => (current.length ? current : data.inventory));
  }, [data.inventory]);

  const isOutOfStockItem = (item: any) => Number(item.quantity ?? 0) <= 0;
  const getReorderThreshold = (item: any): number | null => {
    const raw = item.reorderLevel;
    if (raw === null || raw === undefined || raw === "") return null;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : null;
  };
  const isBelowReorderLevel = (item: any) => {
    if (isOutOfStockItem(item)) return false;
    if (item.belowReorder) return true;
    const threshold = getReorderThreshold(item);
    return threshold !== null && Number(item.quantity ?? 0) < threshold;
  };

  const activeItems = useMemo(() => items.filter((item) => item.active), [items]);
  const outOfStock = activeItems.filter(isOutOfStockItem).length;
  const lowStock = activeItems.filter(isBelowReorderLevel).length;
  const unacknowledgedLow = activeItems.filter((item) => item.alertUnacknowledged).length;

  // Dynamic Reference-5 Inventory Aging & Stock Movement Analysis from REAL records
  const agingAnalysis = useMemo(
    () => computeInventoryAging(items, movements, thresholds),
    [items, movements, thresholds],
  );

  // Real-data Consumption Trends, Stock vs Reorder & AI Insights Engine
  const analytics = useMemo(() => computeInventoryAnalytics(items, movements), [items, movements]);

  const filteredRows = useMemo(() => {
    const base = agingAnalysis.rows.filter((row) => {
      const item = row.item;
      if (effectiveSearch) {
        const hay =
          `${item.name} ${row.itemCode} ${item.sku || ""} ${item.category || ""} ${item.supplier || ""}`.toLocaleLowerCase();
        if (!hay.includes(effectiveSearch)) return false;
      }
      if (agingFilter === "low")
        return item.active !== false && (isBelowReorderLevel(item) || isOutOfStockItem(item));
      if (agingFilter !== "all") return item.active !== false && row.agingClass === agingFilter;
      return true;
    });
    const dir = sortAsc ? 1 : -1;
    return [...base].sort((a, b) => {
      switch (sortBy) {
        case "name":
          return a.item.name.localeCompare(b.item.name) * dir;
        case "quantity":
          return (a.quantityNum - b.quantityNum) * dir;
        case "value":
          return (a.stockValueMinor - b.stockValueMinor) * dir;
        case "turnover":
          return (a.turnoverRatio - b.turnoverRatio) * dir;
        case "days":
        default:
          return (a.daysInStock - b.daysInStock) * dir;
      }
    });
  }, [agingAnalysis.rows, effectiveSearch, agingFilter, sortBy, sortAsc]);

  const PAGE_SIZE = 15;
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePageIdx = Math.min(pageIdx, totalPages - 1);
  const pagedRows = useMemo(
    () => filteredRows.slice(safePageIdx * PAGE_SIZE, (safePageIdx + 1) * PAGE_SIZE),
    [filteredRows, safePageIdx],
  );

  useEffect(() => {
    setPageIdx(0);
  }, [effectiveSearch, agingFilter, sortBy, sortAsc]);

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) setSortAsc((prev) => !prev);
    else {
      setSortBy(key);
      setSortAsc(key === "name");
    }
  };

  // Donut chart geometry for Stock Distribution by Aging
  const agingDonut = useMemo(() => {
    const s = agingAnalysis.summary;
    const total = s.totalSkus;
    const circumference = 2 * Math.PI * 56;
    const entries: Array<{ key: AgingClass; label: string; count: number; color: string }> = [
      {
        key: "fast",
        label: txt(
          lang,
          `Fast Moving (0–${thresholds.fastMaxDays}d)`,
          `سريع الحركة (0–${thresholds.fastMaxDays} يوم)`,
        ),
        count: s.fastCount,
        color: AGING_COLORS.fast,
      },
      {
        key: "normal",
        label: txt(
          lang,
          `Normal (${thresholds.fastMaxDays + 1}–${thresholds.normalMaxDays}d)`,
          `متوسط (${thresholds.fastMaxDays + 1}–${thresholds.normalMaxDays} يوم)`,
        ),
        count: s.normalCount,
        color: AGING_COLORS.normal,
      },
      {
        key: "slow",
        label: txt(
          lang,
          `Slow (${thresholds.normalMaxDays + 1}–${thresholds.slowMaxDays}d)`,
          `بطيء (${thresholds.normalMaxDays + 1}–${thresholds.slowMaxDays} يوم)`,
        ),
        count: s.slowCount,
        color: AGING_COLORS.slow,
      },
      {
        key: "critical",
        label: txt(
          lang,
          `Critical (>${thresholds.slowMaxDays}d)`,
          `حرج / راكد (>${thresholds.slowMaxDays} يوم)`,
        ),
        count: s.criticalCount,
        color: AGING_COLORS.critical,
      },
    ];
    let acc = 0;
    return entries.map((entry) => {
      const ratio = total > 0 ? entry.count / total : 0;
      const dash = ratio * circumference;
      const offset = -acc * circumference;
      acc += ratio;
      return { ...entry, pct: Math.round(ratio * 100), dash, offset, circumference };
    });
  }, [agingAnalysis.summary, thresholds, lang]);

  // Bar chart geometry for Stock Value by Aging
  const agingBars = useMemo(() => {
    const s = agingAnalysis.summary;
    const entries: Array<{
      key: AgingClass;
      label: string;
      sub: string;
      valueMinor: number;
      color: string;
    }> = [
      {
        key: "fast",
        label: txt(lang, "Fast", "سريع"),
        sub: `0–${thresholds.fastMaxDays}`,
        valueMinor: s.valueByClass.fast,
        color: AGING_COLORS.fast,
      },
      {
        key: "normal",
        label: txt(lang, "Normal", "متوسط"),
        sub: `${thresholds.fastMaxDays + 1}–${thresholds.normalMaxDays}`,
        valueMinor: s.valueByClass.normal,
        color: AGING_COLORS.normal,
      },
      {
        key: "slow",
        label: txt(lang, "Slow", "بطيء"),
        sub: `${thresholds.normalMaxDays + 1}–${thresholds.slowMaxDays}`,
        valueMinor: s.valueByClass.slow,
        color: AGING_COLORS.slow,
      },
      {
        key: "critical",
        label: txt(lang, "Critical", "حرج"),
        sub: `>${thresholds.slowMaxDays}`,
        valueMinor: s.valueByClass.critical,
        color: AGING_COLORS.critical,
      },
    ];
    const maxVal = Math.max(100, ...entries.map((e) => e.valueMinor));
    return { entries, maxVal, currency: s.currency };
  }, [agingAnalysis.summary, thresholds, lang]);

  const run = async (fn: () => Promise<any>, success: string) => {
    setBusy(true);
    try {
      const result = await fn();
      notify(success, "success");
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

  const setItemField = (key: keyof ItemDraft, value: any) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const uploadPhoto = async (file: File | null) => {
    if (!file) return null;
    if (file.size > 8 * 1024 * 1024) {
      throw new Error(
        txt(lang, "Photo size must be 8 MiB or less.", "حجم الصورة يجب ألا يتجاوز 8 ميغابايت."),
      );
    }
    const body = new FormData();
    body.append("kind", "inventory");
    body.append("file", file);
    const result = await api<any>("/api/public/uploads/images", { method: "POST", body });
    return String(result.imageKey);
  };

  const createItem = async (event: FormEvent) => {
    event.preventDefault();
    const res = await run(
      async () => {
        const imageKey = photoFile ? await uploadPhoto(photoFile) : null;
        const costMinor = draft.cost.trim() ? moneyMinor(draft.cost, draft.costCurrency) : null;
        const result = await api("/api/public/inventory", {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            name: draft.name,
            unit: draft.unit,
            quantity: draft.quantity,
            reorderLevel: draft.reorderLevel || null,
            category: draft.category || null,
            sku: draft.sku || null,
            supplier: draft.supplier || null,
            description: draft.description || null,
            costMinor,
            costCurrency: draft.costCurrency,
            imageKey,
          }),
        });
        setDraft(emptyItem);
        setPhotoFile(null);
        return result;
      },
      txt(
        lang,
        "Inventory item and opening stock recorded.",
        "تم تسجيل مادة المخزون والرصيد الافتتاحي.",
      ),
    );
    if (res) setShowAddForm(false);
  };

  const editDraft = (item: any) => {
    setExpandedItemId(item.id);
    setEditing((current) => ({
      ...current,
      [item.id]: current[item.id] || {
        name: item.name,
        unit: item.unit,
        quantity: item.quantity,
        reorderLevel: item.reorderLevel || "",
        category: item.category || "",
        sku: item.sku || "",
        supplier: item.supplier || "",
        description: item.description || "",
        cost: item.costMinor == null ? "" : String(item.costMinor / 10 ** 2),
        costCurrency: item.costCurrency || "EGP",
        imageKey: item.imageKey || null,
      },
    }));
  };

  const saveItem = async (item: any) => {
    const values = editing[item.id];
    if (!values) return;
    await run(
      async () => {
        const costMinor = values.cost.trim() ? moneyMinor(values.cost, values.costCurrency) : null;
        await api(`/api/public/inventory/${item.id}`, {
          method: "PATCH",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            name: values.name,
            unit: values.unit,
            active: item.active,
            expectedVersion: item.version,
            category: values.category || null,
            sku: values.sku || null,
            supplier: values.supplier || null,
            description: values.description || null,
            reorderLevel: values.reorderLevel || null,
            costMinor,
            costCurrency: values.costCurrency,
            imageKey: values.imageKey,
          }),
        });
        setEditing((current) => {
          const next = { ...current };
          delete next[item.id];
          return next;
        });
      },
      txt(lang, "Inventory details saved.", "تم حفظ بيانات المخزون."),
    );
  };

  const toggleItem = (item: any) =>
    void run(
      () =>
        api(`/api/public/inventory/${item.id}`, {
          method: "PATCH",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            name: item.name,
            unit: item.unit,
            active: !item.active,
            expectedVersion: item.version,
          }),
        }),
      txt(lang, "Inventory item status updated.", "تم تحديث حالة مادة المخزون."),
    );

  const acknowledgeAlert = (item: any) =>
    void run(
      () =>
        api(`/api/public/inventory/${item.id}/acknowledge-alert`, { method: "POST", body: "{}" }),
      txt(
        lang,
        "Low stock alert acknowledged (auto-resets on restock).",
        "تم تأكيد تنبيه انخفاض المخزون (يُعاد تفعيله تلقائياً بعد التوريد).",
      ),
    );

  const adjustItem = (item: any) => {
    const input = adjustments[item.id];
    if (!input?.delta || input.reason.trim().length < 2) {
      return notify(
        txt(lang, "Enter a movement quantity and clear reason.", "أدخل كمية الحركة وسبباً واضحاً."),
        "error",
      );
    }
    const rawDelta = input.delta.trim();
    const isLossType = input.type === "waste" || input.type === "damage";
    const normalizedDelta = isLossType && !rawDelta.startsWith("-") ? `-${rawDelta}` : rawDelta;
    return void run(
      () =>
        api(`/api/public/inventory/${item.id}/movements`, {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            delta: normalizedDelta,
            reason: input.reason,
            type: input.type,
            expectedVersion: item.version,
          }),
        }),
      txt(lang, "Stock movement saved.", "تم حفظ حركة المخزون."),
    );
  };

  const updateAdjustment = (id: string, patch: any) =>
    setAdjustments((current) => ({
      ...current,
      [id]: { ...(current[id] || { delta: "", reason: "", type: "adjustment" }), ...patch },
    }));

  const selectRecipeItem = (menuItemId: string) => {
    setSelectedMenuItem(menuItemId);
    const recipe = recipes.find((row) => row.menuItemId === menuItemId);
    setRecipeWaste(String(recipe?.wastePercent ?? 0));
    setRecipeNotes(String(recipe?.notes || ""));
    setRecipeLines(
      (recipe?.lines || []).map((line: any) => ({
        inventoryItemId: line.inventoryItemId,
        amount: line.amount,
        unit: line.unit,
        wastePercent: String(line.wastePercent ?? 0),
      })),
    );
  };

  const saveRecipe = async (event: FormEvent) => {
    event.preventDefault();
    const recipe = recipes.find((row) => row.menuItemId === selectedMenuItem);
    if (
      !selectedMenuItem ||
      !recipeLines.length ||
      recipeLines.some((line) => !line.inventoryItemId || !line.amount || !line.unit)
    ) {
      return notify(
        txt(
          lang,
          "Choose a menu item and complete each recipe line.",
          "اختر منتجاً وأكمل جميع مكونات الوصفة.",
        ),
        "error",
      );
    }
    await run(
      () =>
        api(`/api/public/inventory/recipes/${selectedMenuItem}`, {
          method: "PUT",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            expectedVersion: recipe?.version ?? 0,
            wastePercent: Number(recipeWaste),
            notes: recipeNotes.trim() || null,
            lines: recipeLines.map((line) => ({
              ...line,
              wastePercent: Number(line.wastePercent),
            })),
          }),
        }),
      txt(
        lang,
        "Recipe version saved. Future café settlement will use its order-time snapshot.",
        "تم حفظ إصدار الوصفة؛ ستستخدم تسوية طلبات المقهى نسخة وقت الطلب.",
      ),
    );
  };

  const updateRecipeLine = (index: number, patch: Partial<IngredientDraft>) =>
    setRecipeLines((current) =>
      current.map((line, i) => (i === index ? { ...line, ...patch } : line)),
    );

  const createStocktake = async () => {
    const result = await run(
      () =>
        api<any>("/api/public/inventory/stocktakes", {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ notes: "" }),
        }),
      txt(
        lang,
        "Draft stocktake created with current expected balances.",
        "تم إنشاء جرد أولي بالأرصدة الحالية.",
      ),
    );
    if (result?.stocktake) setSelectedStocktake(result.stocktake);
  };

  const openStocktake = async (id: string) => {
    try {
      const result = await api<any>(`/api/public/inventory/stocktakes/${id}`);
      setSelectedStocktake(result.stocktake);
    } catch (error: any) {
      notify(error.message, "error");
    }
  };

  const saveCount = async (line: any) => {
    const result = await run(
      () =>
        api<any>(
          `/api/public/inventory/stocktakes/${selectedStocktake.id}/lines/${line.inventoryItemId}`,
          {
            method: "PUT",
            headers: { "Idempotency-Key": idempotencyKey() },
            body: JSON.stringify({
              expectedVersion: selectedStocktake.version,
              counted: line.countedDraft ?? line.counted ?? line.expected,
              reason: line.reasonDraft ?? line.reason ?? null,
            }),
          },
        ),
      txt(lang, "Physical count saved.", "تم حفظ الكمية الفعلية."),
    );
    if (result) {
      const next = await api<any>(`/api/public/inventory/stocktakes/${selectedStocktake.id}`);
      setSelectedStocktake(next.stocktake);
    }
  };

  const finalizeStocktake = async () => {
    if (!selectedStocktake) return;
    await run(
      () =>
        api(`/api/public/inventory/stocktakes/${selectedStocktake.id}/finalize`, {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ expectedVersion: selectedStocktake.version }),
        }),
      txt(
        lang,
        "Stocktake finalized and ledger adjustments recorded.",
        "تم اعتماد الجرد وتسجيل الفروقات في السجل.",
      ),
    );
    setSelectedStocktake(null);
  };

  const cutoffMs = useMemo(() => {
    if (wasteWindowDays === "all") return 0;
    return Date.now() - Number(wasteWindowDays) * 86_400_000;
  }, [wasteWindowDays]);

  const filteredTopWasted = useMemo(
    () =>
      (wasteReport?.topWasted || []).filter(
        (x: any) => !cutoffMs || !x.lastWasteAt || new Date(x.lastWasteAt).getTime() >= cutoffMs,
      ),
    [wasteReport, cutoffMs],
  );
  const filteredVariances = useMemo(
    () =>
      (wasteReport?.variances || []).filter(
        (x: any) => !cutoffMs || !x.finalizedAt || new Date(x.finalizedAt).getTime() >= cutoffMs,
      ),
    [wasteReport, cutoffMs],
  );

  const agingLabel = (cls: AgingClass) => {
    if (cls === "fast") return txt(lang, "Fast", "سريع");
    if (cls === "normal") return txt(lang, "Normal", "متوسط");
    if (cls === "slow") return txt(lang, "Slow", "بطيء");
    return txt(lang, "Critical", "حرج");
  };

  const { summary } = agingAnalysis;

  return (
    <div className="view-stack inventory-workspace">
      <PageHeader
        title={txt(
          lang,
          "Inventory Aging & Stock Movement Analysis",
          "تحليل أعمار المخزون وحركة الأصناف",
        )}
        subtitle={txt(
          lang,
          "Live SKU stock levels, aging movement classification, Café BOM recipes, stocktakes & waste control.",
          "متابعة الأرصدة الحية وتصنيف حركة المخزون ووصفات المقهى والجرد الفعلي ومراقبة الهالك.",
        )}
        action={
          <div className="inline-actions">
            <Badge kind={unacknowledgedLow ? "warning" : lowStock ? "info" : "success"}>
              {lowStock} {txt(lang, "low stock", "منخفض")}
            </Badge>
            <Badge kind={outOfStock ? "danger" : "neutral"}>
              {outOfStock} {txt(lang, "out of stock", "نفد")}
            </Badge>
            <Button kind="primary" onClick={() => setShowAddForm((open) => !open)}>
              <PackagePlus size={15} />
              {txt(lang, "Add Stock Item", "إضافة مادة")}
            </Button>
            <a className="btn btn-quiet" href="/api/public/inventory/export.csv">
              <Download size={15} />
              {txt(lang, "Export CSV", "تصدير CSV")}
            </a>
            <Button kind="quiet" onClick={() => void load()}>
              <RefreshCw size={15} />
              {text("refresh")}
            </Button>
          </div>
        }
      />

      {loadError && <Alert kind="warning">{loadError}</Alert>}

      {/* Reference 5 — Top Row of 6 Prominent Colored 3D Inventory KPI Cards */}
      <section
        className="inv-aging-kpi-strip"
        aria-label={txt(lang, "Inventory aging KPIs", "مؤشرات المخزون")}
      >
        <button
          type="button"
          className={`inv-kpi-3d kpi-navy${agingFilter === "all" ? " is-selected" : ""}`}
          onClick={() => setAgingFilter("all")}
        >
          <span className="inv-kpi-3d-icon">
            <Boxes size={20} />
          </span>
          <div className="inv-kpi-3d-body">
            <small>{txt(lang, "Total SKUs", "إجمالي الأصناف")}</small>
            <strong>{summary.totalSkus}</strong>
          </div>
        </button>

        <button
          type="button"
          className={`inv-kpi-3d kpi-fast${agingFilter === "fast" ? " is-selected" : ""}`}
          onClick={() => setAgingFilter((cur) => (cur === "fast" ? "all" : "fast"))}
        >
          <span className="inv-kpi-3d-icon">
            <Zap size={20} />
          </span>
          <div className="inv-kpi-3d-body">
            <small>
              {txt(
                lang,
                `Fast Moving (0–${thresholds.fastMaxDays}d)`,
                `سريع (0–${thresholds.fastMaxDays} ي)`,
              )}
            </small>
            <strong>{summary.fastCount}</strong>
          </div>
        </button>

        <button
          type="button"
          className={`inv-kpi-3d kpi-normal${agingFilter === "normal" ? " is-selected" : ""}`}
          onClick={() => setAgingFilter((cur) => (cur === "normal" ? "all" : "normal"))}
        >
          <span className="inv-kpi-3d-icon">
            <Clock3 size={20} />
          </span>
          <div className="inv-kpi-3d-body">
            <small>
              {txt(
                lang,
                `Normal (${thresholds.fastMaxDays + 1}–${thresholds.normalMaxDays}d)`,
                `متوسط (${thresholds.fastMaxDays + 1}–${thresholds.normalMaxDays} ي)`,
              )}
            </small>
            <strong>{summary.normalCount}</strong>
          </div>
        </button>

        <button
          type="button"
          className={`inv-kpi-3d kpi-slow${agingFilter === "slow" ? " is-selected" : ""}`}
          onClick={() => setAgingFilter((cur) => (cur === "slow" ? "all" : "slow"))}
        >
          <span className="inv-kpi-3d-icon">
            <AlertTriangle size={20} />
          </span>
          <div className="inv-kpi-3d-body">
            <small>
              {txt(
                lang,
                `Slow (${thresholds.normalMaxDays + 1}–${thresholds.slowMaxDays}d)`,
                `بطيء (${thresholds.normalMaxDays + 1}–${thresholds.slowMaxDays} ي)`,
              )}
            </small>
            <strong>{summary.slowCount}</strong>
          </div>
        </button>

        <button
          type="button"
          className={`inv-kpi-3d kpi-critical${agingFilter === "critical" ? " is-selected" : ""}`}
          onClick={() => setAgingFilter((cur) => (cur === "critical" ? "all" : "critical"))}
        >
          <span className="inv-kpi-3d-icon">
            <AlertOctagon size={20} />
          </span>
          <div className="inv-kpi-3d-body">
            <small>
              {txt(
                lang,
                `Critical (>${thresholds.slowMaxDays}d)`,
                `حرج (>${thresholds.slowMaxDays} ي)`,
              )}
            </small>
            <strong>{summary.criticalCount}</strong>
          </div>
        </button>

        <button
          type="button"
          className={`inv-kpi-3d kpi-value${agingFilter === "low" ? " is-selected" : ""}`}
          onClick={() => setAgingFilter((cur) => (cur === "low" ? "all" : "low"))}
          title={txt(lang, "Click to filter low/out-of-stock SKUs", "انقر لعرض الأصناف المنخفضة")}
        >
          <span className="inv-kpi-3d-icon">
            <Banknote size={20} />
          </span>
          <div className="inv-kpi-3d-body">
            <small>{txt(lang, "Total Stock Value", "قيمة المخزون")}</small>
            <strong>{formatMoney(summary.totalValueMinor, summary.currency, lang)}</strong>
          </div>
        </button>
      </section>

      {(lowStock > 0 || outOfStock > 0) && (
        <div
          className={`inv-low-stock-banner${outOfStock > 0 ? " has-out" : ""}`}
          role="alert"
        >
          <div className="inv-low-stock-banner-main">
            <span className="inv-low-stock-banner-icon" aria-hidden="true">
              {outOfStock > 0 ? <AlertOctagon size={20} /> : <AlertTriangle size={20} />}
            </span>
            <div className="inv-low-stock-banner-text">
              <strong>
                {outOfStock > 0
                  ? txt(
                      lang,
                      `Reorder Alert: ${outOfStock} out of stock & ${lowStock} below reorder level`,
                      `تنبيه إعادة الطلب: ${outOfStock} نفد مخزونه و${lowStock} تحت حد إعادة الطلب`,
                    )
                  : txt(
                      lang,
                      `Low Stock Warning: ${lowStock} item${lowStock === 1 ? "" : "s"} below reorder level`,
                      `تحذير انخفاض المخزون: ${lowStock} أصناف تحت حد إعادة الطلب`,
                    )}
              </strong>
              <span>
                {txt(
                  lang,
                  "Highlighted items need restocking soon to prevent service interruptions.",
                  "الأصناف المميّزة بالتحذير تحتاج إلى إعادة توريد قريباً لتجنب نفاد الخدمة.",
                )}
              </span>
            </div>
          </div>
          <Button
            kind={agingFilter === "low" ? "secondary" : "primary"}
            onClick={() => setAgingFilter((cur) => (cur === "low" ? "all" : "low"))}
          >
            <AlertTriangle size={14} />
            {agingFilter === "low"
              ? txt(lang, "Show All Items", "عرض جميع الأصناف")
              : txt(lang, "View Low / Out Stock", "عرض المنخفض والمنتهي")}
          </Button>
        </div>
      )}

      {showAddForm && (
        <Card className="form-card">
          <SectionTitle
            extra={
              <Button kind="quiet" onClick={() => setShowAddForm(false)}>
                {text("cancel")}
              </Button>
            }
          >
            <PackagePlus size={17} />
            {txt(lang, "Add stock item", "إضافة مادة للمخزون")}
          </SectionTitle>
          <form
            className="inventory-create extended-inventory-form"
            onSubmit={(event) => void createItem(event)}
          >
            <Field label={text("itemName")}>
              <Input
                value={draft.name}
                onChange={(event) => setItemField("name", event.target.value)}
                maxLength={191}
                required
              />
            </Field>
            <Field label={txt(lang, "SKU / Item Code", "رمز المخزون")}>
              <Input
                value={draft.sku}
                onChange={(event) => setItemField("sku", event.target.value)}
                maxLength={100}
              />
            </Field>
            <Field label={txt(lang, "Category", "الفئة")}>
              <Input
                value={draft.category}
                onChange={(event) => setItemField("category", event.target.value)}
                maxLength={191}
              />
            </Field>
            <Field label={text("unit")}>
              <Input
                value={draft.unit}
                onChange={(event) => setItemField("unit", event.target.value)}
                maxLength={32}
                placeholder={txt(lang, "piece, g, kg, ml, L, pack", "قطعة، جم، كجم، مل، لتر، عبوة")}
                required
              />
            </Field>
            <Field label={txt(lang, "Opening quantity", "الرصيد الافتتاحي")}>
              <Input
                type="number"
                min="0"
                step="0.001"
                value={draft.quantity}
                onChange={(event) => setItemField("quantity", event.target.value)}
                required
              />
            </Field>
            <Field label={text("reorderLevel")}>
              <Input
                type="number"
                min="0"
                step="0.001"
                value={draft.reorderLevel}
                onChange={(event) => setItemField("reorderLevel", event.target.value)}
              />
            </Field>
            <Field label={txt(lang, "Supplier", "المورد")}>
              <Input
                value={draft.supplier}
                onChange={(event) => setItemField("supplier", event.target.value)}
                maxLength={191}
              />
            </Field>
            <Field label={txt(lang, "Unit purchase cost", "تكلفة الوحدة")}>
              <Input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={draft.cost}
                onChange={(event) => setItemField("cost", event.target.value)}
              />
            </Field>
            <Field label={txt(lang, "Cost currency", "عملة التكلفة")}>
              <Input
                value={draft.costCurrency}
                onChange={(event) => setItemField("costCurrency", event.target.value.toUpperCase())}
                minLength={3}
                maxLength={3}
              />
            </Field>
            <Field label={txt(lang, "Product photo", "صورة المنتج")}>
              <Input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => setPhotoFile(event.target.files?.[0] || null)}
              />
            </Field>
            <Field label={txt(lang, "Description", "الوصف")}>
              <Textarea
                value={draft.description}
                onChange={(event) => setItemField("description", event.target.value)}
                maxLength={1000}
              />
            </Field>
            <Button type="submit" loading={busy}>
              <Plus size={15} />
              {txt(lang, "Save stock item", "حفظ مادة المخزون")}
            </Button>
          </form>
        </Card>
      )}

      {/* Reference 5 — Main Data Table (Left) + Configurable Aging Criteria Panel (Right) */}
      <div className="inv-aging-main-grid">
        <Card className="inv-aging-table-card">
          <div className="inv-aging-table-head">
            <label
              className="search-control"
              style={{ margin: 0, flex: "1 1 240px", maxWidth: 360 }}
            >
              <Search size={16} />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={txt(
                  lang,
                  "Search SKU, item name, category or supplier…",
                  "ابحث بالرمز أو الاسم أو الفئة أو المورد…",
                )}
              />
            </label>
            <div className="inline-actions" style={{ gap: 6 }}>
              <Button
                kind={agingFilter === "all" ? "primary" : "quiet"}
                onClick={() => setAgingFilter("all")}
              >
                {txt(lang, "All", "الكل")} ({agingAnalysis.rows.length})
              </Button>
              <Button
                kind={agingFilter === "low" ? "danger" : "quiet"}
                onClick={() => setAgingFilter("low")}
              >
                {txt(lang, "Low / Out", "منخفض / نفد")} ({lowStock})
              </Button>
              <Button kind="quiet" onClick={() => toggleSort("value")}>
                <ArrowUpDown size={14} />
                {txt(lang, "Value", "القيمة")}
              </Button>
              <Button kind="quiet" onClick={() => toggleSort("days")}>
                <ArrowUpDown size={14} />
                {txt(lang, "Days", "الأيام")}
              </Button>
            </div>
          </div>

          {pagedRows.length === 0 ? (
            <div style={{ padding: 24 }}>
              <EmptyState
                title={text("noData")}
                detail={txt(
                  lang,
                  "Try clearing the search or aging filter.",
                  "جرب إزالة البحث أو تغيير فلتر العمر.",
                )}
              />
            </div>
          ) : (
            <div className="inv-aging-table">
              <TableWrap>
                <thead>
                  <tr>
                    <th>{txt(lang, "Item Code", "الرمز")}</th>
                    <th>{txt(lang, "Item Name", "اسم الصنف")}</th>
                    <th>{txt(lang, "Category", "الفئة")}</th>
                    <th>{txt(lang, "Qty", "الكمية")}</th>
                    <th>{txt(lang, "Unit Cost", "التكلفة")}</th>
                    <th>{txt(lang, "Stock Value", "القيمة")}</th>
                    <th>{txt(lang, "Last Movement", "آخر حركة")}</th>
                    <th>{txt(lang, "Days", "أيام")}</th>
                    <th>{txt(lang, "Aging", "التصنيف")}</th>
                    <th>{txt(lang, "Turnover", "الدوران")}</th>
                    <th>{txt(lang, "Recommended Action", "الإجراء المقترح")}</th>
                    <th>{text("action")}</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedRows.map((row) => {
                    const { item } = row;
                    const isExpanded = expandedItemId === item.id;
                    const edit = editing[item.id];
                    const itemOut = item.active !== false && isOutOfStockItem(item);
                    const itemLow = item.active !== false && isBelowReorderLevel(item);
                    const reorderThreshold = getReorderThreshold(item);
                    const qtyNum = Number(item.quantity ?? 0);
                    const shortfall =
                      reorderThreshold !== null && qtyNum < reorderThreshold
                        ? Math.round((reorderThreshold - qtyNum) * 100) / 100
                        : null;
                    const rowClass = itemOut
                      ? "inv-row-out-of-stock"
                      : itemLow
                        ? "inv-row-low-stock"
                        : undefined;
                    return [
                      <tr
                        key={item.id}
                        className={rowClass}
                        style={!item.active ? { opacity: 0.58 } : undefined}
                      >
                        <td style={{ fontWeight: 800, whiteSpace: "nowrap" }}>{row.itemCode}</td>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            {item.imageUrl ? (
                              <img
                                src={item.imageUrl}
                                alt=""
                                loading="lazy"
                                style={{
                                  width: 32,
                                  height: 32,
                                  borderRadius: 8,
                                  objectFit: "cover",
                                  flexShrink: 0,
                                }}
                              />
                            ) : null}
                            <div>
                              <strong style={{ display: "block" }}>{item.name}</strong>
                              {itemOut ? (
                                <span className="inv-stock-warn-tag is-out" role="status">
                                  <AlertOctagon size={12} />
                                  {txt(lang, "Out of stock — Restock now", "نفد المخزون — اطلب فوراً")}
                                </span>
                              ) : itemLow ? (
                                <span className="inv-stock-warn-tag is-low" role="status">
                                  <AlertTriangle size={12} />
                                  {txt(lang, "Below reorder level", "تحت حد إعادة الطلب")}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td>{item.category || "—"}</td>
                        <td style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                          <strong>{item.quantity}</strong>
                          {reorderThreshold !== null ? (
                            <small style={{ color: "var(--muted)" }}> / {reorderThreshold}</small>
                          ) : null}{" "}
                          <small>{item.unit}</small>
                          {shortfall !== null && item.active !== false && (
                            <span className="inv-reorder-readout">
                              <span
                                className={`inv-reorder-delta${itemOut ? " is-out" : ""}`}
                              >
                                {txt(lang, "Short", "نقص")}: -{shortfall} {item.unit}
                              </span>
                            </span>
                          )}
                          {Number(item.reserved || 0) > 0 && (
                            <small style={{ display: "block", color: "var(--muted)" }}>
                              {txt(lang, "Avail", "متاح")}: {item.available ?? item.quantity}
                            </small>
                          )}
                        </td>
                        <td style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                          {item.costMinor != null
                            ? formatMoney(item.costMinor, row.currency, lang)
                            : "—"}
                        </td>
                        <td
                          style={{
                            whiteSpace: "nowrap",
                            fontWeight: 800,
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {item.costMinor != null
                            ? formatMoney(row.stockValueMinor, row.currency, lang)
                            : "—"}
                        </td>
                        <td
                          style={{
                            whiteSpace: "nowrap",
                            fontSize: "0.74rem",
                            color: "var(--muted)",
                          }}
                        >
                          {row.lastMovementAt ? formatDate(row.lastMovementAt, lang) : "—"}
                        </td>
                        <td style={{ fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>
                          {row.daysInStock}
                        </td>
                        <td>
                          <span className={`inv-aging-pill aging-${row.agingClass}`}>
                            {agingLabel(row.agingClass)}
                          </span>
                        </td>
                        <td style={{ fontWeight: 750, fontVariantNumeric: "tabular-nums" }}>
                          {row.turnoverRatio.toFixed(1)}x
                        </td>
                        <td style={{ fontSize: "0.75rem", fontWeight: 700 }}>
                          {lang === "ar" ? row.recommendedActionAr : row.recommendedActionEn}
                        </td>
                        <td>
                          <div className="inline-actions" style={{ gap: 4, flexWrap: "nowrap" }}>
                            <Button
                              kind={isExpanded ? "primary" : "quiet"}
                              onClick={() =>
                                setExpandedItemId((cur) => (cur === item.id ? null : item.id))
                              }
                              title={txt(
                                lang,
                                "Record stock movement or edit item",
                                "تسجيل حركة أو تعديل الصنف",
                              )}
                            >
                              <Pencil size={13} />
                              {txt(lang, "Manage", "إدارة")}
                            </Button>
                            {item.belowReorder && item.alertUnacknowledged && (
                              <Button
                                kind="quiet"
                                disabled={busy}
                                onClick={() => acknowledgeAlert(item)}
                                title={text("acknowledge")}
                              >
                                <BellOff size={13} />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>,
                      isExpanded ? (
                        <tr key={`${item.id}-drawer`}>
                          <td colSpan={12} style={{ background: "var(--surface-2)", padding: 14 }}>
                            {edit ? (
                              <div className="stack" style={{ gap: 10 }}>
                                <div className="inventory-edit-grid">
                                  <Field label={text("itemName")}>
                                    <Input
                                      value={edit.name}
                                      onChange={(event) =>
                                        setEditing((current) => ({
                                          ...current,
                                          [item.id]: { ...edit, name: event.target.value },
                                        }))
                                      }
                                    />
                                  </Field>
                                  <Field label={text("unit")}>
                                    <Input
                                      value={edit.unit}
                                      onChange={(event) =>
                                        setEditing((current) => ({
                                          ...current,
                                          [item.id]: { ...edit, unit: event.target.value },
                                        }))
                                      }
                                    />
                                  </Field>
                                  <Field label={txt(lang, "Category", "الفئة")}>
                                    <Input
                                      value={edit.category}
                                      onChange={(event) =>
                                        setEditing((current) => ({
                                          ...current,
                                          [item.id]: { ...edit, category: event.target.value },
                                        }))
                                      }
                                    />
                                  </Field>
                                  <Field label={txt(lang, "SKU", "رمز المخزون")}>
                                    <Input
                                      value={edit.sku}
                                      onChange={(event) =>
                                        setEditing((current) => ({
                                          ...current,
                                          [item.id]: { ...edit, sku: event.target.value },
                                        }))
                                      }
                                    />
                                  </Field>
                                  <Field label={txt(lang, "Supplier", "المورد")}>
                                    <Input
                                      value={edit.supplier}
                                      onChange={(event) =>
                                        setEditing((current) => ({
                                          ...current,
                                          [item.id]: { ...edit, supplier: event.target.value },
                                        }))
                                      }
                                    />
                                  </Field>
                                  <Field label={text("reorderLevel")}>
                                    <Input
                                      type="number"
                                      min="0"
                                      step="0.001"
                                      value={edit.reorderLevel}
                                      onChange={(event) =>
                                        setEditing((current) => ({
                                          ...current,
                                          [item.id]: { ...edit, reorderLevel: event.target.value },
                                        }))
                                      }
                                    />
                                  </Field>
                                  <Field label={txt(lang, "Unit cost", "تكلفة الوحدة")}>
                                    <Input
                                      type="number"
                                      min="0"
                                      step="0.01"
                                      value={edit.cost}
                                      onChange={(event) =>
                                        setEditing((current) => ({
                                          ...current,
                                          [item.id]: { ...edit, cost: event.target.value },
                                        }))
                                      }
                                    />
                                  </Field>
                                  <Field label={txt(lang, "Cost currency", "عملة التكلفة")}>
                                    <Input
                                      value={edit.costCurrency}
                                      maxLength={3}
                                      onChange={(event) =>
                                        setEditing((current) => ({
                                          ...current,
                                          [item.id]: {
                                            ...edit,
                                            costCurrency: event.target.value.toUpperCase(),
                                          },
                                        }))
                                      }
                                    />
                                  </Field>
                                  <Field label={txt(lang, "Description", "الوصف")}>
                                    <Input
                                      value={edit.description}
                                      onChange={(event) =>
                                        setEditing((current) => ({
                                          ...current,
                                          [item.id]: { ...edit, description: event.target.value },
                                        }))
                                      }
                                    />
                                  </Field>
                                  <Field label={txt(lang, "Replace photo", "استبدال الصورة")}>
                                    <Input
                                      type="file"
                                      accept="image/png,image/jpeg,image/webp"
                                      onChange={async (event) => {
                                        const file = event.target.files?.[0];
                                        if (!file) return;
                                        try {
                                          const key = await uploadPhoto(file);
                                          setEditing((current) => ({
                                            ...current,
                                            [item.id]: { ...edit, imageKey: key },
                                          }));
                                          notify(
                                            txt(
                                              lang,
                                              "Photo uploaded; click Save to apply.",
                                              "تم رفع الصورة؛ اضغط حفظ للتأكيد.",
                                            ),
                                            "success",
                                          );
                                        } catch (error: any) {
                                          notify(error.message, "error");
                                        }
                                      }}
                                    />
                                  </Field>
                                </div>
                                <div className="inline-actions">
                                  <Button disabled={busy} onClick={() => void saveItem(item)}>
                                    <Save size={15} />
                                    {text("save")}
                                  </Button>
                                  <Button
                                    kind="quiet"
                                    onClick={() =>
                                      setEditing((current) => {
                                        const next = { ...current };
                                        delete next[item.id];
                                        return next;
                                      })
                                    }
                                  >
                                    {text("cancel")}
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <div className="stack" style={{ gap: 10 }}>
                                <div
                                  className="form-grid"
                                  style={{
                                    gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
                                  }}
                                >
                                  <Field
                                    label={txt(
                                      lang,
                                      "Movement quantity (+/-)",
                                      "كمية الحركة (+/-)",
                                    )}
                                  >
                                    <Input
                                      type="number"
                                      step="0.001"
                                      value={adjustments[item.id]?.delta || ""}
                                      placeholder="5.000 or -1.000"
                                      onChange={(event) =>
                                        updateAdjustment(item.id, { delta: event.target.value })
                                      }
                                      disabled={!item.active}
                                    />
                                  </Field>
                                  <Field label={txt(lang, "Movement type", "نوع الحركة")}>
                                    <Select
                                      value={adjustments[item.id]?.type || "adjustment"}
                                      onChange={(event) =>
                                        updateAdjustment(item.id, { type: event.target.value })
                                      }
                                    >
                                      <option value="purchase">
                                        {txt(lang, "Purchase / Received (+)", "شراء / استلام (+)")}
                                      </option>
                                      <option value="adjustment">
                                        {txt(lang, "Adjustment (+/-)", "تسوية (+/-)")}
                                      </option>
                                      <option value="damage">
                                        {txt(lang, "Damage (-)", "تالف (-)")}
                                      </option>
                                      <option value="waste">
                                        {txt(lang, "Waste / Spoilage (-)", "هالك (-)")}
                                      </option>
                                      <option value="return">{txt(lang, "Return", "مرتجع")}</option>
                                    </Select>
                                  </Field>
                                  <Field label={text("reason")}>
                                    <Input
                                      maxLength={500}
                                      value={adjustments[item.id]?.reason || ""}
                                      onChange={(event) =>
                                        updateAdjustment(item.id, { reason: event.target.value })
                                      }
                                      disabled={!item.active}
                                    />
                                  </Field>
                                </div>
                                <div className="inline-actions">
                                  <Button
                                    kind="primary"
                                    disabled={busy || !item.active}
                                    onClick={() => void adjustItem(item)}
                                  >
                                    {txt(lang, "Save Stock Movement", "حفظ حركة المخزون")}
                                  </Button>
                                  <Button
                                    kind="secondary"
                                    disabled={busy}
                                    onClick={() => editDraft(item)}
                                  >
                                    <Pencil size={14} />
                                    {txt(lang, "Edit Item & Photo", "تعديل البيانات والصورة")}
                                  </Button>
                                  <Button
                                    kind="quiet"
                                    disabled={busy}
                                    onClick={() => toggleItem(item)}
                                  >
                                    {text(item.active ? "deactivate" : "activate")}
                                  </Button>
                                  {item.belowReorder && item.alertUnacknowledged && (
                                    <Button
                                      kind="quiet"
                                      disabled={busy}
                                      onClick={() => acknowledgeAlert(item)}
                                    >
                                      <CheckCircle2 size={14} />
                                      {text("acknowledgeAlert")}
                                    </Button>
                                  )}
                                </div>
                              </div>
                            )}
                          </td>
                        </tr>
                      ) : null,
                    ];
                  })}
                </tbody>
              </TableWrap>
            </div>
          )}

          {totalPages > 1 && (
            <div
              className="inv-aging-table-head"
              style={{ borderTop: "1px solid var(--border)", borderBottom: 0 }}
            >
              <small className="subtle-note">
                {txt(
                  lang,
                  `Showing ${safePageIdx * PAGE_SIZE + 1}–${Math.min(filteredRows.length, (safePageIdx + 1) * PAGE_SIZE)} of ${filteredRows.length} SKUs`,
                  `عرض ${safePageIdx * PAGE_SIZE + 1}–${Math.min(filteredRows.length, (safePageIdx + 1) * PAGE_SIZE)} من ${filteredRows.length} صنف`,
                )}
              </small>
              <div className="inline-actions">
                <Button
                  kind="quiet"
                  disabled={safePageIdx === 0}
                  onClick={() => setPageIdx((p) => Math.max(0, p - 1))}
                >
                  {txt(lang, "Previous", "السابق")}
                </Button>
                <Badge kind="info">
                  {safePageIdx + 1} / {totalPages}
                </Badge>
                <Button
                  kind="quiet"
                  disabled={safePageIdx >= totalPages - 1}
                  onClick={() => setPageIdx((p) => Math.min(totalPages - 1, p + 1))}
                >
                  {txt(lang, "Next", "التالي")}
                </Button>
              </div>
            </div>
          )}
        </Card>

        {/* Reference 5 — Right-Side Configurable Aging Criteria & Value-at-Risk Panel */}
        <aside className="stack" style={{ gap: 14 }}>
          <div className="inv-criteria-panel">
            <div className="inv-criteria-header">
              <span>{txt(lang, "AGING CRITERIA", "معايير تصنيف الحركة")}</span>
              <button
                type="button"
                className="btn btn-quiet"
                style={{
                  minHeight: 28,
                  padding: "3px 8px",
                  fontSize: "0.7rem",
                  color: "#FFFFFF",
                  borderColor: "rgba(255,255,255,0.3)",
                  background: "rgba(255,255,255,0.14)",
                }}
                onClick={() => setShowCriteriaEdit((v) => !v)}
              >
                <SlidersHorizontal size={12} />
                {txt(lang, "Configure", "تخصيص")}
              </button>
            </div>

            {showCriteriaEdit ? (
              <div style={{ padding: 12, display: "grid", gap: 10 }}>
                <Field label={txt(lang, "Fast max days", "أقصى أيام للسريع")}>
                  <Input
                    type="number"
                    min="1"
                    max="365"
                    value={thresholds.fastMaxDays}
                    onChange={(e) =>
                      setThresholds((t) => ({
                        ...t,
                        fastMaxDays: Math.max(1, Number(e.target.value) || 30),
                      }))
                    }
                  />
                </Field>
                <Field label={txt(lang, "Normal max days", "أقصى أيام للمتوسط")}>
                  <Input
                    type="number"
                    min={thresholds.fastMaxDays + 1}
                    max="365"
                    value={thresholds.normalMaxDays}
                    onChange={(e) =>
                      setThresholds((t) => ({
                        ...t,
                        normalMaxDays: Math.max(t.fastMaxDays + 1, Number(e.target.value) || 60),
                      }))
                    }
                  />
                </Field>
                <Field label={txt(lang, "Slow max days", "أقصى أيام للبطيء")}>
                  <Input
                    type="number"
                    min={thresholds.normalMaxDays + 1}
                    max="730"
                    value={thresholds.slowMaxDays}
                    onChange={(e) =>
                      setThresholds((t) => ({
                        ...t,
                        slowMaxDays: Math.max(t.normalMaxDays + 1, Number(e.target.value) || 90),
                      }))
                    }
                  />
                </Field>
                <div className="inline-actions">
                  <Button kind="secondary" onClick={() => setThresholds(DEFAULT_AGING_THRESHOLDS)}>
                    {txt(lang, "Reset Default", "استعادة الافتراضي")}
                  </Button>
                  <Button kind="primary" onClick={() => setShowCriteriaEdit(false)}>
                    {txt(lang, "Done", "تم")}
                  </Button>
                </div>
              </div>
            ) : (
              <div>
                <div className="inv-criteria-row">
                  <span className="inv-criteria-dot" style={{ background: AGING_COLORS.fast }} />
                  <div>
                    <strong>
                      {txt(
                        lang,
                        `Fast Moving (0–${thresholds.fastMaxDays} days)`,
                        `سريع الحركة (0–${thresholds.fastMaxDays} يوم)`,
                      )}
                    </strong>
                    <div className="subtle-note">
                      {txt(
                        lang,
                        "Regularly consumed; reorder based on demand.",
                        "استهلاك منتظم؛ أعد الطلب حسب الطلب.",
                      )}
                    </div>
                  </div>
                </div>
                <div className="inv-criteria-row">
                  <span className="inv-criteria-dot" style={{ background: AGING_COLORS.normal }} />
                  <div>
                    <strong>
                      {txt(
                        lang,
                        `Normal Moving (${thresholds.fastMaxDays + 1}–${thresholds.normalMaxDays} days)`,
                        `حركة طبيعية (${thresholds.fastMaxDays + 1}–${thresholds.normalMaxDays} يوم)`,
                      )}
                    </strong>
                    <div className="subtle-note">
                      {txt(
                        lang,
                        "Moderate turnover; monitor stock levels.",
                        "دوران معتدل؛ راقب الرصيد المتاح.",
                      )}
                    </div>
                  </div>
                </div>
                <div className="inv-criteria-row">
                  <span className="inv-criteria-dot" style={{ background: AGING_COLORS.slow }} />
                  <div>
                    <strong>
                      {txt(
                        lang,
                        `Slow Moving (${thresholds.normalMaxDays + 1}–${thresholds.slowMaxDays} days)`,
                        `بطيء الحركة (${thresholds.normalMaxDays + 1}–${thresholds.slowMaxDays} يوم)`,
                      )}
                    </strong>
                    <div className="subtle-note">
                      {txt(
                        lang,
                        "Low movement; review demand & reduce replenishment.",
                        "حركة بطيئة؛ راجع الطلب وقلل الشراء.",
                      )}
                    </div>
                  </div>
                </div>
                <div className="inv-criteria-row">
                  <span
                    className="inv-criteria-dot"
                    style={{ background: AGING_COLORS.critical }}
                  />
                  <div>
                    <strong>
                      {txt(
                        lang,
                        `Critical / Non-Moving (>${thresholds.slowMaxDays} days)`,
                        `حرج / راكد (>${thresholds.slowMaxDays} يوم)`,
                      )}
                    </strong>
                    <div className="subtle-note">
                      {txt(
                        lang,
                        "Very low/no movement; investigate, promote, or liquidate.",
                        "ركود طويل؛ افحص الصلاحية أو أضف عرضاً ترويجياً.",
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="inv-criteria-panel">
            <div
              className="inv-criteria-header"
              style={{ background: "linear-gradient(180deg, #6B47B8 0%, #482987 100%)" }}
            >
              <span>{txt(lang, "VALUE AT RISK & BOM", "قيمة المخزون المعرّض للركود")}</span>
            </div>
            <div style={{ padding: 14, display: "grid", gap: 10 }}>
              <div>
                <small className="subtle-note">
                  {txt(lang, "Slow + Critical Stock Value", "قيمة الأصناف البطيئة والحرجة")}
                </small>
                <strong
                  style={{
                    display: "block",
                    fontSize: "1.28rem",
                    fontWeight: 900,
                    fontVariantNumeric: "tabular-nums",
                    color: "var(--foreground)",
                  }}
                >
                  {formatMoney(summary.valueAtRiskMinor, summary.currency, lang)}
                </strong>
              </div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: "0.78rem",
                  paddingTop: 8,
                  borderTop: "1px solid var(--border)",
                }}
              >
                <span className="subtle-note">
                  {txt(lang, "Linked Café Recipes (BOM)", "وصفات المقهى المرتبطة")}
                </span>
                <strong>{recipes.length}</strong>
              </div>
              <div
                style={{ display: "flex", justifyContent: "space-between", fontSize: "0.78rem" }}
              >
                <span className="subtle-note">
                  {txt(lang, "Recent Ledger Movements", "حركات السجل المسجلة")}
                </span>
                <strong>{movements.length}</strong>
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* Reference 5 — Bottom Analytics Charts Row: Stock Distribution Donut + Stock Value by Aging Bar Chart */}
      <div className="inv-charts-row">
        <Card>
          <SectionTitle extra={<Badge kind="info">{summary.totalSkus} SKUs</Badge>}>
            {txt(lang, "Stock Distribution by Aging", "توزيع المخزون حسب العمر")}
          </SectionTitle>
          {summary.totalSkus === 0 ? (
            <EmptyState title={text("noData")} />
          ) : (
            <div className="inv-donut-layout">
              <svg
                width="176"
                height="176"
                viewBox="0 0 156 156"
                role="img"
                aria-label={txt(lang, "Stock Distribution by Aging", "توزيع المخزون")}
              >
                <circle
                  cx="78"
                  cy="78"
                  r="56"
                  fill="none"
                  stroke="var(--pp-bg-well)"
                  strokeWidth="22"
                />
                {agingDonut.map((seg) =>
                  seg.count > 0 ? (
                    <circle
                      key={seg.key}
                      cx="78"
                      cy="78"
                      r="56"
                      fill="none"
                      stroke={seg.color}
                      strokeWidth="22"
                      strokeDasharray={`${seg.dash} ${seg.circumference - seg.dash}`}
                      strokeDashoffset={seg.offset}
                      transform="rotate(-90 78 78)"
                    />
                  ) : null,
                )}
                <text
                  x="78"
                  y="73"
                  textAnchor="middle"
                  fill="var(--muted)"
                  fontSize="10"
                  fontWeight="700"
                >
                  {txt(lang, "Total SKUs", "الإجمالي")}
                </text>
                <text
                  x="78"
                  y="93"
                  textAnchor="middle"
                  fill="var(--foreground)"
                  fontSize="20"
                  fontWeight="900"
                >
                  {summary.totalSkus}
                </text>
              </svg>
              <div className="stack" style={{ gap: 10 }}>
                {agingDonut.map((seg) => (
                  <button
                    key={seg.key}
                    type="button"
                    onClick={() => setAgingFilter((cur) => (cur === seg.key ? "all" : seg.key))}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      padding: "8px 10px",
                      borderRadius: 12,
                      border: "1px solid var(--border)",
                      background: agingFilter === seg.key ? "var(--surface-2)" : "transparent",
                      cursor: "pointer",
                      color: "var(--foreground)",
                      fontSize: "0.8rem",
                      fontWeight: 750,
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      <span
                        style={{
                          width: 11,
                          height: 11,
                          borderRadius: 3,
                          background: seg.color,
                          flexShrink: 0,
                        }}
                      />
                      {seg.label}
                    </span>
                    <strong style={{ fontVariantNumeric: "tabular-nums" }}>
                      {seg.count} ({seg.pct}%)
                    </strong>
                  </button>
                ))}
              </div>
            </div>
          )}
        </Card>

        <Card>
          <SectionTitle extra={<Badge kind="info">{agingBars.currency}</Badge>}>
            {txt(lang, "Stock Value by Aging", "قيمة المخزون حسب التصنيف")}
          </SectionTitle>
          <div className="inv-bar-chart-wrap">
            <svg
              width="100%"
              height="204"
              viewBox="0 0 420 204"
              role="img"
              aria-label={txt(lang, "Stock Value by Aging", "قيمة المخزون حسب التصنيف")}
            >
              {[0.25, 0.5, 0.75, 1].map((frac) => {
                const y = 26 + (1 - frac) * 130;
                return (
                  <line
                    key={frac}
                    x1="20"
                    x2="400"
                    y1={y}
                    y2={y}
                    stroke="var(--border)"
                    strokeDasharray="4 4"
                    strokeWidth="1"
                  />
                );
              })}
              <line x1="20" x2="400" y1="156" y2="156" stroke="var(--border)" strokeWidth="1.5" />
              {agingBars.entries.map((bar, idx) => {
                const barW = 58;
                const x = 44 + idx * 92;
                const h = Math.max(
                  bar.valueMinor > 0 ? 8 : 2,
                  (bar.valueMinor / agingBars.maxVal) * 126,
                );
                const y = 156 - h;
                return (
                  <g
                    key={bar.key}
                    style={{ cursor: "pointer" }}
                    onClick={() => setAgingFilter((cur) => (cur === bar.key ? "all" : bar.key))}
                  >
                    <rect x={x} y={y} width={barW} height={h} rx="8" fill={bar.color} />
                    <text
                      x={x + barW / 2}
                      y={y - 6}
                      textAnchor="middle"
                      fill="var(--foreground)"
                      fontSize="10.5"
                      fontWeight="800"
                    >
                      {formatMoney(bar.valueMinor, agingBars.currency, lang)}
                    </text>
                    <text
                      x={x + barW / 2}
                      y="174"
                      textAnchor="middle"
                      fill="var(--foreground)"
                      fontSize="11"
                      fontWeight="800"
                    >
                      {bar.label}
                    </text>
                    <text
                      x={x + barW / 2}
                      y="190"
                      textAnchor="middle"
                      fill="var(--muted)"
                      fontSize="10"
                      fontWeight="700"
                    >
                      ({bar.sub})
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </Card>
      </div>

      {/* Real-Data AI Inventory Insights & Replenishment Advisor */}
      <Card className="inv-ai-insights-card pp-fade-up">
        <SectionTitle
          extra={
            <div className="inv-movement-pills">
              <span className="inv-mv-pill is-consume">
                {txt(lang, "Consumed", "استهلاك")}: <b>{analytics.movementBreakdown.consumption}</b>
              </span>
              <span className="inv-mv-pill is-purchase">
                {txt(lang, "Restocked", "توريد")}: <b>{analytics.movementBreakdown.purchase}</b>
              </span>
              <span className="inv-mv-pill is-waste">
                {txt(lang, "Waste", "هالك")}: <b>{analytics.movementBreakdown.waste}</b>
              </span>
            </div>
          }
        >
          <Sparkles size={17} />{" "}
          {txt(
            lang,
            "AI Inventory Insights & Replenishment Advisor",
            "توصيات المخزون الذكية واقتراحات إعادة الطلب",
          )}
        </SectionTitle>
        {analytics.insights.length === 0 ? (
          <EmptyState
            title={txt(lang, "No inventory insights yet", "لا توجد توصيات مخزون بعد")}
            detail={txt(
              lang,
              "Add stock items and reorder thresholds to receive live data-driven recommendations.",
              "أضف أصناف المخزون وحدود إعادة الطلب لتفعيل التوصيات المبنية على البيانات الفعلية.",
            )}
          />
        ) : (
          <div className="inv-ai-grid">
            {analytics.insights.map((insight) => (
              <div key={insight.id} className={`inv-ai-item is-${insight.severity}`}>
                <div className="inv-ai-item-head">
                  <strong>{lang === "ar" ? insight.titleAr : insight.titleEn}</strong>
                  <div className="inline-actions" style={{ gap: 6 }}>
                    {insight.suggestedQty != null && insight.unit ? (
                      <span className="inv-ai-suggest-chip">
                        +{insight.suggestedQty} {insight.unit}
                      </span>
                    ) : null}
                    <Badge
                      kind={
                        insight.severity === "critical"
                          ? "danger"
                          : insight.severity === "warning"
                            ? "warning"
                            : insight.severity === "positive"
                              ? "success"
                              : "info"
                      }
                    >
                      {insight.severity === "critical"
                        ? txt(lang, "Urgent", "عاجل")
                        : insight.severity === "warning"
                          ? txt(lang, "Watch", "انتباه")
                          : insight.severity === "positive"
                            ? txt(lang, "Healthy", "متوازن")
                            : txt(lang, "Trend", "مؤشر")}
                    </Badge>
                  </div>
                </div>
                <p>{lang === "ar" ? insight.detailAr : insight.detailEn}</p>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Visual Analytics: Top Consumed Ingredients + Stock Levels vs. Reorder Thresholds */}
      <div className="inv-charts-row pp-fade-up">
        <Card>
          <SectionTitle
            extra={<Badge kind="info">{txt(lang, "14-Day Window", "آخر 14 يوماً")}</Badge>}
          >
            <Activity size={17} />{" "}
            {txt(lang, "Top Consumed Ingredients", "الأصناف الأكثر استهلاكاً")}
          </SectionTitle>
          {analytics.topConsumed.length === 0 ? (
            <EmptyState
              title={txt(
                lang,
                "No consumption movements recorded yet",
                "لم تُسجل حركات استهلاك بعد",
              )}
              detail={txt(
                lang,
                "Recipe deductions and consumption logs will appear here automatically.",
                "ستظهر خصومات الوصفات وسجلات الاستهلاك هنا تلقائياً.",
              )}
            />
          ) : (
            <div className="inv-consumption-bars">
              {(() => {
                const maxConsumed = Math.max(1, ...analytics.topConsumed.map((x) => x.consumedQty));
                return analytics.topConsumed.map((entry, idx) => {
                  const widthPct = Math.max(8, Math.round((entry.consumedQty / maxConsumed) * 100));
                  return (
                    <div
                      key={entry.itemId}
                      className="inv-bar-row"
                      style={{ animationDelay: `${idx * 40}ms` }}
                    >
                      <div className="inv-bar-row-meta">
                        <span className="inv-bar-row-name">{entry.name}</span>
                        <span className="inv-bar-row-nums">
                          <b>
                            {entry.consumedQty} {entry.unit}
                          </b>
                          <small>
                            {entry.dailyAverage}/{txt(lang, "d", "ي")}
                            {entry.daysOfCover !== null
                              ? ` · ${entry.daysOfCover}${txt(lang, "d cover", "ي كفاية")}`
                              : ""}
                          </small>
                        </span>
                      </div>
                      <div className="inv-bar-track">
                        <div
                          className="inv-bar-fill is-consume"
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          )}
        </Card>

        <Card>
          <SectionTitle
            extra={
              <Badge kind="warning">
                {analytics.stockVsReorder.length} {txt(lang, "Tracked", "مراقب")}
              </Badge>
            }
          >
            <BarChart3 size={17} />{" "}
            {txt(
              lang,
              "Stock Levels vs. Reorder Threshold",
              "مستويات المخزون مقارنة بحد إعادة الطلب",
            )}
          </SectionTitle>
          {analytics.stockVsReorder.length === 0 ? (
            <EmptyState
              title={txt(lang, "No reorder levels configured", "لم يتم تعيين حدود إعادة طلب بعد")}
              detail={txt(
                lang,
                "Set reorder thresholds on stock items to monitor coverage visually.",
                "حدد حد إعادة الطلب للأصناف لمراقبة التغطية بصرياً.",
              )}
            />
          ) : (
            <div className="inv-reorder-bars">
              {analytics.stockVsReorder.map((bar, idx) => {
                const fillPct = Math.max(
                  bar.currentQty > 0 ? 5 : 0,
                  Math.min(100, Math.round(bar.ratioPct / 2)),
                );
                const isBarOut = bar.currentQty <= 0;
                const isBarBelow = bar.currentQty < bar.reorderLevel;
                return (
                  <div
                    key={bar.itemId}
                    className="inv-bar-row"
                    style={{ animationDelay: `${idx * 40}ms` }}
                  >
                    <div className="inv-bar-row-meta">
                      <span className="inv-bar-row-name">
                        {bar.name}
                        {(isBarOut || isBarBelow) && (
                          <span
                            className={`inv-bar-warn-flag${isBarOut ? " is-out" : ""}`}
                          >
                            {isBarOut ? <AlertOctagon size={10} /> : <AlertTriangle size={10} />}
                            {isBarOut
                              ? txt(lang, "Out", "نفد")
                              : txt(lang, "Reorder", "إعادة طلب")}
                          </span>
                        )}
                      </span>
                      <span className="inv-bar-row-nums">
                        <b>{bar.currentQty}</b> / {bar.reorderLevel} {bar.unit}
                        <small className={`inv-ratio-chip is-${bar.status}`}>{bar.ratioPct}%</small>
                      </span>
                    </div>
                    <div className="inv-bar-track has-threshold">
                      <span
                        className="inv-reorder-threshold-mark"
                        title={txt(lang, "Reorder Threshold (100%)", "حد إعادة الطلب (100%)")}
                      />
                      <div
                        className={`inv-bar-fill is-${bar.status}`}
                        style={{ width: `${fillPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {/* Preserved Waste, Stocktake Variance & Consumption Spike Analytics */}
      <Card>
        <SectionTitle
          extra={
            <div className="inline-actions">
              <Button
                kind={wasteWindowDays === "7" ? "secondary" : "quiet"}
                onClick={() => setWasteWindowDays("7")}
              >
                {txt(lang, "7 Days", "٧ أيام")}
              </Button>
              <Button
                kind={wasteWindowDays === "30" ? "secondary" : "quiet"}
                onClick={() => setWasteWindowDays("30")}
              >
                {txt(lang, "30 Days", "٣٠ يوماً")}
              </Button>
              <Button
                kind={wasteWindowDays === "all" ? "secondary" : "quiet"}
                onClick={() => setWasteWindowDays("all")}
              >
                {txt(lang, "All", "الكل")}
              </Button>
            </div>
          }
        >
          <TrendingUp size={17} />{" "}
          {txt(
            lang,
            "Waste, Variance & Consumption Analytics",
            "تحليلات الهالك وفروق الجرد ومعدلات الاستهلاك",
          )}
        </SectionTitle>
        <div className="inventory-kpis" style={{ marginBottom: "12px" }}>
          <Card>
            <small>{txt(lang, "Waste / damage events", "عمليات الهالك والتلف")}</small>
            <strong>{wasteReport?.summary?.totalWasteEvents ?? 0}</strong>
          </Card>
          <Card>
            <small>{txt(lang, "Estimated waste cost", "التكلفة التقديرية للهالك")}</small>
            <strong>
              {wasteReport?.summary?.knownWasteCostMinor != null
                ? formatMoney(wasteReport.summary.knownWasteCostMinor, "EGP", lang)
                : "—"}
            </strong>
          </Card>
          <Card>
            <small>{txt(lang, "Stocktake variances", "فروق الجرد الفعلي")}</small>
            <strong>{filteredVariances.length}</strong>
          </Card>
          <Card>
            <small>{txt(lang, "Consumption spikes (>1.5x)", "قفزات استهلاك (>1.5x)")}</small>
            <strong>{wasteReport?.consumptionSpikes?.length ?? 0}</strong>
          </Card>
        </div>
        <div className="split-grid">
          <div>
            <strong style={{ display: "block", marginBottom: "8px" }}>
              {txt(lang, "Top Wasted / Damaged Items", "أكثر المواد هالكاً أو تلفاً")}
            </strong>
            {filteredTopWasted.length === 0 ? (
              <EmptyState
                title={txt(
                  lang,
                  "No recorded waste or damage events",
                  "لا توجد حالات هالك أو تلف مسجلة",
                )}
              />
            ) : (
              <div className="inventory-movement-list">
                {filteredTopWasted.slice(0, 12).map((row: any) => (
                  <div key={row.itemId} className="inventory-movement-row">
                    <div>
                      <b>{row.name}</b>
                      <small>
                        {row.wasteCount} {txt(lang, "events", "مرات")} ·{" "}
                        {row.lastWasteAt ? formatDate(row.lastWasteAt, lang) : "—"}
                      </small>
                    </div>
                    <div style={{ textAlign: "end" }}>
                      <strong className="inventory-negative">
                        -{row.wasteQty} {row.unit}
                      </strong>
                      {row.estimatedCostMinor != null && (
                        <small style={{ display: "block" }}>
                          {formatMoney(row.estimatedCostMinor, row.costCurrency || "EGP", lang)}
                        </small>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div>
            <strong style={{ display: "block", marginBottom: "8px" }}>
              {txt(lang, "Stocktake Variances & Consumption Spikes", "فروق الجرد وقفزات الاستهلاك")}
            </strong>
            {filteredVariances.length === 0 && !(wasteReport?.consumptionSpikes || []).length ? (
              <EmptyState
                title={txt(
                  lang,
                  "No variance or spike alerts",
                  "لا توجد فروق جرد أو قفزات استهلاك",
                )}
              />
            ) : (
              <div className="inventory-movement-list">
                {(wasteReport?.consumptionSpikes || []).map((spike: any) => (
                  <div key={`spike-${spike.itemId}`} className="inventory-movement-row">
                    <div>
                      <b>{spike.name}</b>
                      <small>
                        {txt(
                          lang,
                          "7d consumption vs weekly baseline",
                          "استهلاك ٧ أيام مقابل المتوسط",
                        )}
                        : {spike.last7dQty} vs {spike.weeklyBaselineQty} {spike.unit}
                      </small>
                    </div>
                    <Badge kind="warning">{spike.ratio}x</Badge>
                  </div>
                ))}
                {filteredVariances.slice(0, 12).map((v: any, idx: number) => (
                  <div key={`var-${v.itemId}-${idx}`} className="inventory-movement-row">
                    <div>
                      <b>{v.name}</b>
                      <small>
                        {v.reason || txt(lang, "Stocktake reconciliation", "تسوية جرد")} ·{" "}
                        {formatDate(v.finalizedAt, lang)}
                      </small>
                    </div>
                    <Badge kind={Number(v.varianceQty) < 0 ? "danger" : "info"}>
                      {Number(v.varianceQty) > 0 ? "+" : ""}
                      {v.varianceQty} {v.unit}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* Preserved Café Recipes / BOM (Keeps Café sales → Inventory deduction intact) */}
      <Card className="inventory-recipe-panel">
        <SectionTitle>{txt(lang, "Café recipes / BOM", "وصفات المقهى")}</SectionTitle>
        <Alert kind="info">
          {txt(
            lang,
            "Recipe changes are versioned. Each order snapshots the active recipe when its lines are created; stock is deducted once, transactionally, upon settlement.",
            "تُحفظ الوصفات بإصدارات. يسجل كل طلب نسخة من الوصفة عند إضافة البند؛ ويُخصم المخزون مرة واحدة عند تسوية الفاتورة.",
          )}
        </Alert>
        {menuItems.length === 0 ? (
          <EmptyState
            title={txt(lang, "No active menu items", "لا توجد منتجات نشطة")}
            detail={txt(
              lang,
              "Add a menu item before configuring its recipe.",
              "أضف منتجاً للقائمة قبل إعداد وصفته.",
            )}
          />
        ) : (
          <form className="stack" onSubmit={(event) => void saveRecipe(event)}>
            <Field label={txt(lang, "Menu item", "منتج القائمة")}>
              <Select
                value={selectedMenuItem}
                onChange={(event) => selectRecipeItem(event.target.value)}
              >
                <option value="">{txt(lang, "Select menu item", "اختر منتجاً")}</option>
                {menuItems.map((item: any) => (
                  <option key={item.id} value={item.id}>
                    {item.nameAr || item.name}
                  </option>
                ))}
              </Select>
            </Field>
            {selectedMenuItem && (
              <>
                <div
                  className="form-grid"
                  style={{ gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))" }}
                >
                  <Field label={txt(lang, "Recipe waste %", "هالك الوصفة %")}>
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      value={recipeWaste}
                      onChange={(event) => setRecipeWaste(event.target.value)}
                    />
                  </Field>
                  <Field label={txt(lang, "Preparation notes", "ملاحظات التحضير")}>
                    <Input
                      value={recipeNotes}
                      onChange={(event) => setRecipeNotes(event.target.value)}
                      maxLength={1000}
                    />
                  </Field>
                </div>
                <div className="recipe-lines">
                  {recipeLines.map((line, index) => (
                    <div className="recipe-line" key={`${line.inventoryItemId}-${index}`}>
                      <Field label={txt(lang, "Ingredient", "المكون")}>
                        <Select
                          value={line.inventoryItemId}
                          onChange={(event) => {
                            const item = items.find((row) => row.id === event.target.value);
                            updateRecipeLine(index, {
                              inventoryItemId: event.target.value,
                              unit: item?.unit || line.unit,
                            });
                          }}
                        >
                          <option value="">
                            {txt(lang, "Select stock item", "اختر مادة مخزون")}
                          </option>
                          {activeItems.map((item: any) => (
                            <option key={item.id} value={item.id}>
                              {item.name} · {item.quantity} {item.unit}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label={txt(lang, "Amount per item", "الكمية لكل منتج")}>
                        <Input
                          type="number"
                          min="0.001"
                          step="0.001"
                          value={line.amount}
                          onChange={(event) =>
                            updateRecipeLine(index, { amount: event.target.value })
                          }
                        />
                      </Field>
                      <Field label={text("unit")}>
                        <Input
                          value={line.unit}
                          onChange={(event) =>
                            updateRecipeLine(index, { unit: event.target.value })
                          }
                        />
                      </Field>
                      <Field label={txt(lang, "Ingredient waste %", "هالك المكون %")}>
                        <Input
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={line.wastePercent}
                          onChange={(event) =>
                            updateRecipeLine(index, { wastePercent: event.target.value })
                          }
                        />
                      </Field>
                      <Button
                        type="button"
                        kind="quiet"
                        aria-label={txt(lang, "Remove ingredient", "حذف المكون")}
                        onClick={() =>
                          setRecipeLines((current) => current.filter((_, i) => i !== index))
                        }
                      >
                        <Trash2 size={15} />
                      </Button>
                    </div>
                  ))}
                </div>
                <div className="inline-actions">
                  <Button
                    kind="secondary"
                    type="button"
                    onClick={() =>
                      setRecipeLines((current) => [
                        ...current,
                        { inventoryItemId: "", amount: "", unit: "", wastePercent: "0" },
                      ])
                    }
                  >
                    <Plus size={15} />
                    {txt(lang, "Add ingredient", "إضافة مكون")}
                  </Button>
                  <Button type="submit" loading={busy}>
                    <Save size={15} />
                    {txt(lang, "Save new recipe version", "حفظ إصدار جديد للوصفة")}
                  </Button>
                </div>
                {recipes.find((row) => row.menuItemId === selectedMenuItem) && (
                  <small>
                    {txt(lang, "Current recipe", "الوصفة الحالية")}: v
                    {recipes.find((row) => row.menuItemId === selectedMenuItem).version}
                  </small>
                )}
              </>
            )}
          </form>
        )}
      </Card>

      {/* Preserved Stocktake Workflow */}
      <Card className="inventory-stocktake-panel">
        <SectionTitle
          extra={
            <Button
              kind="secondary"
              disabled={busy || !activeItems.length}
              onClick={() => void createStocktake()}
            >
              <ClipboardCheck size={15} />
              {txt(lang, "Start stocktake", "بدء جرد")}
            </Button>
          }
        >
          {txt(lang, "Stocktake", "الجرد الفعلي")}
        </SectionTitle>
        <p className="subtle-note">
          {txt(
            lang,
            "Finalization requires a complete count, a reason for every variance, and unchanged stock versions since the count began. Corrections are appended to the ledger.",
            "يتطلب الاعتماد اكتمال العد وسبباً لكل فرق وثبات إصدارات المخزون منذ بداية الجرد. تُضاف التسويات إلى سجل الحركات.",
          )}
        </p>
        <div className="inventory-stocktake-layout">
          <div className="stocktake-list">
            {stocktakes.map((stocktake) => (
              <button
                className={`stocktake-list-item ${selectedStocktake?.id === stocktake.id ? "selected" : ""}`}
                key={stocktake.id}
                onClick={() => void openStocktake(stocktake.id)}
              >
                <b>{formatDate(stocktake.createdAt, lang)}</b>
                <span>
                  {stocktake.status} · {stocktake.countedCount}/{stocktake.lineCount}
                </span>
              </button>
            ))}
          </div>
          {selectedStocktake ? (
            <div className="stocktake-detail">
              <SectionTitle>
                {txt(lang, "Stocktake", "الجرد")} · {selectedStocktake.status} · v
                {selectedStocktake.version}
              </SectionTitle>
              {selectedStocktake.status !== "draft" && (
                <Badge kind="success">{txt(lang, "Finalized", "معتمد")}</Badge>
              )}
              {selectedStocktake.lines.map((line: any) => (
                <div className="stocktake-line" key={line.inventoryItemId}>
                  <div>
                    <b>{line.name}</b>
                    <small>
                      {txt(lang, "Expected", "المتوقع")}: {line.expected} {line.unit} ·{" "}
                      {txt(lang, "Current", "الحالي")}: {line.currentQuantity}
                    </small>
                  </div>
                  {selectedStocktake.status === "draft" ? (
                    <>
                      <Field label={txt(lang, "Counted", "الفعلي")}>
                        <Input
                          type="number"
                          min="0"
                          step="0.001"
                          value={line.countedDraft ?? line.counted ?? ""}
                          placeholder={line.expected}
                          onChange={(event) =>
                            setSelectedStocktake((current: any) => ({
                              ...current,
                              lines: current.lines.map((row: any) =>
                                row.inventoryItemId === line.inventoryItemId
                                  ? { ...row, countedDraft: event.target.value }
                                  : row,
                              ),
                            }))
                          }
                        />
                      </Field>
                      <Field label={txt(lang, "Variance reason", "سبب الفرق")}>
                        <Input
                          value={line.reasonDraft ?? line.reason ?? ""}
                          onChange={(event) =>
                            setSelectedStocktake((current: any) => ({
                              ...current,
                              lines: current.lines.map((row: any) =>
                                row.inventoryItemId === line.inventoryItemId
                                  ? { ...row, reasonDraft: event.target.value }
                                  : row,
                              ),
                            }))
                          }
                        />
                      </Field>
                      <Button kind="quiet" disabled={busy} onClick={() => void saveCount(line)}>
                        {txt(lang, "Save count", "حفظ العد")}
                      </Button>
                    </>
                  ) : (
                    <Badge kind={Number(line.variance || 0) === 0 ? "success" : "warning"}>
                      {txt(lang, "Variance", "الفرق")}: {line.variance} {line.unit}
                    </Badge>
                  )}
                </div>
              ))}
              {selectedStocktake.status === "draft" && (
                <Button
                  kind="danger"
                  disabled={
                    busy || selectedStocktake.lines.some((line: any) => line.counted == null)
                  }
                  onClick={() => void finalizeStocktake()}
                >
                  {txt(lang, "Review and finalize stocktake", "مراجعة واعتماد الجرد")}
                </Button>
              )}
            </div>
          ) : (
            <EmptyState title={txt(lang, "Select a stocktake", "اختر جرداً")} />
          )}
        </div>
      </Card>

      {/* Preserved Recent Stock Movements Ledger */}
      <Card className="compact-table">
        <SectionTitle>{txt(lang, "Recent stock movements", "حركات المخزون الأخيرة")}</SectionTitle>
        {movements.length ? (
          <div className="inventory-movement-list">
            {movements.slice(0, 60).map((movement) => (
              <div key={movement.id} className="inventory-movement-row">
                <div>
                  <b>{movement.itemName}</b>
                  <small>
                    {formatDate(movement.createdAt, lang)} · {movement.type} · {movement.reason}
                  </small>
                </div>
                <span
                  className={
                    Number(movement.delta) < 0 ? "inventory-negative" : "inventory-positive"
                  }
                >
                  {Number(movement.delta) > 0 ? "+" : ""}
                  {movement.delta} {movement.unit}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState title={text("noData")} />
        )}
      </Card>
    </div>
  );
}
