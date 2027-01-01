import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  CheckCheck,
  Download,
  FileUp,
  ImagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { api, formatMoney, idempotencyKey, moneyMajorString, moneyMinor } from "./api.js";
import { getAccessToken } from "./authBridge.js";
import { isPaddedMenuPhoto, resolveCategoryPhoto, resolveMenuItemPhoto } from "./assets.js";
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
import { sortMenuCategories, sortMenuItems } from "./posHelpers.js";
import type { ViewProps } from "./types.js";

type RecipeDraftLine = {
  inventoryItemId: string;
  amount: string;
  unit: string;
  wastePercent: string;
};

export function MenuView({
  user,
  data,
  lang,
  text,
  refresh,
  notify,
  globalSearch = "",
}: ViewProps) {
  const manager = user.role === "management";
  const currentCurrency =
    data.menu.items.find((x: any) => x.active)?.currency ||
    data.bootstrap?.pricing?.currency ||
    "EGP";
  const items = data.menu.items || [];
  const categories = data.menu.categories || [];
  const sortedCategories = useMemo(() => sortMenuCategories(categories), [categories]);
  const [categoryName, setCategoryName] = useState("");
  const [categoryNameAr, setCategoryNameAr] = useState("");
  const [newName, setNewName] = useState("");
  const [newNameAr, setNewNameAr] = useState("");
  const [newPrice, setNewPrice] = useState("");
  const [newCategory, setNewCategory] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [currency, setCurrency] = useState(currentCurrency);
  const [newPhotoFile, setNewPhotoFile] = useState<File | null>(null);
  const [editPhotoFile, setEditPhotoFile] = useState<File | null>(null);
  const [newCatPhotoFile, setNewCatPhotoFile] = useState<File | null>(null);
  const [catPhotoFile, setCatPhotoFile] = useState<File | null>(null);
  const [editingCategory, setEditingCategory] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<any>(null);
  const [editing, setEditing] = useState<any>(null);
  const [draftSearch, setDraftSearch] = useState("");
  const [draftFilter, setDraftFilter] = useState<"all" | "warnings" | "add" | "update">("all");
  const [importMode, setImportMode] = useState<"update_matching" | "add_new" | "replace_all">(
    "update_matching",
  );
  const [confirmReplaceAll, setConfirmReplaceAll] = useState(false);
  const [confirmDeactivations, setConfirmDeactivations] = useState(false);
  const [confirmApplyOpen, setConfirmApplyOpen] = useState(false);
  const [deactivateTarget, setDeactivateTarget] = useState<any>(null);
  const [search, setSearch] = useState("");
  const [photoUploadingId, setPhotoUploadingId] = useState<string | null>(null);
  const editCardRef = useRef<HTMLDivElement | null>(null);

  // Inline recipe state when editing a menu item
  const [inventoryItems, setInventoryItems] = useState<any[]>(data.inventory || []);
  const [recipes, setRecipes] = useState<any[]>([]);
  const [recipeWaste, setRecipeWaste] = useState("0");
  const [recipeNotes, setRecipeNotes] = useState("");
  const [recipeLines, setRecipeLines] = useState<RecipeDraftLine[]>([]);

  const loadRecipeData = async (menuItemId: string) => {
    if (!manager) return;
    try {
      const [stockRes, recipeRes] = await Promise.all([
        api<any>("/api/public/inventory"),
        api<any>("/api/public/inventory/recipes"),
      ]);
      const stock = stockRes.items || [];
      const recs = recipeRes.recipes || [];
      setInventoryItems(stock);
      setRecipes(recs);
      const found = recs.find((r: any) => r.menuItemId === menuItemId);
      setRecipeWaste(String(found?.wastePercent ?? 0));
      setRecipeNotes(String(found?.notes || ""));
      setRecipeLines(
        (found?.lines || []).map((l: any) => ({
          inventoryItemId: l.inventoryItemId,
          amount: String(l.amount),
          unit: String(l.unit),
          wastePercent: String(l.wastePercent ?? 0),
        })),
      );
    } catch {
      // Non-fatal if inventory isn't loaded yet
    }
  };

  useEffect(() => {
    if (editing?.id && manager) {
      void loadRecipeData(editing.id);
    }
  }, [editing?.id, manager]);

  // Live local preview object URLs with automatic revocation to prevent memory leaks
  const [newPhotoPreview, setNewPhotoPreview] = useState<string | null>(null);
  const [editPhotoPreview, setEditPhotoPreview] = useState<string | null>(null);
  const [newCatPhotoPreview, setNewCatPhotoPreview] = useState<string | null>(null);
  const [catPhotoPreview, setCatPhotoPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!newPhotoFile) {
      setNewPhotoPreview(null);
      return;
    }
    const url = URL.createObjectURL(newPhotoFile);
    setNewPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [newPhotoFile]);

  useEffect(() => {
    if (!editPhotoFile) {
      setEditPhotoPreview(null);
      return;
    }
    const url = URL.createObjectURL(editPhotoFile);
    setEditPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [editPhotoFile]);

  useEffect(() => {
    if (!newCatPhotoFile) {
      setNewCatPhotoPreview(null);
      return;
    }
    const url = URL.createObjectURL(newCatPhotoFile);
    setNewCatPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [newCatPhotoFile]);

  useEffect(() => {
    if (!catPhotoFile) {
      setCatPhotoPreview(null);
      return;
    }
    const url = URL.createObjectURL(catPhotoFile);
    setCatPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [catPhotoFile]);

  const effectiveSearch = (search || globalSearch).trim().toLowerCase();
  const visibleItems = useMemo(() => {
    const filtered = items.filter((x: any) =>
      `${x.name} ${x.nameAr || ""} ${x.category || ""}`.toLowerCase().includes(effectiveSearch),
    );
    return sortMenuItems(filtered, sortedCategories);
  }, [items, effectiveSearch, sortedCategories]);

  const draftItems = useMemo(() => {
    const q = draftSearch.trim().toLowerCase();
    return (draft?.items || []).filter((x: any) => {
      if (
        draftFilter === "warnings" &&
        !((x.warnings || []).length > 0 || x.action === "review" || !x.reviewed)
      )
        return false;
      if (draftFilter === "add" && x.action !== "add" && x.action !== "create") return false;
      if (draftFilter === "update" && x.action !== "update") return false;
      if (!q) return true;
      return `${x.name || ""} ${x.nameAr || ""} ${x.category || ""} ${x.categoryAr || ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [draft, draftSearch, draftFilter]);

  const groupedDraftCategories = useMemo(() => {
    const groups = new Map<string, any[]>();
    for (const row of draftItems) {
      const cat = String(row.category || (lang === "ar" ? "أخرى" : "Uncategorized")).trim();
      const list = groups.get(cat) || [];
      list.push(row);
      groups.set(cat, list);
    }
    return Array.from(groups.entries()).map(([category, rows]) => ({
      category,
      rows,
      warningCount: rows.filter(
        (r) => (r.warnings || []).length > 0 || r.action === "review" || !r.reviewed,
      ).length,
    }));
  }, [draftItems, lang]);

  const draftSummary = useMemo(() => {
    const rows = draft?.items || [];
    const name = (row: any) => String(row.name || row.category || "Unnamed item");
    const currentFor = (row: any) => items.find((item: any) => item.id === row.matchMenuItemId);
    const sameValues = (row: any, current: any) =>
      Boolean(current) &&
      row.name === current.name &&
      (row.nameAr || null) === (current.nameAr || null) &&
      (row.description || null) === (current.description || null) &&
      row.category === current.category &&
      Number(row.priceMinor) === Number(current.priceMinor) &&
      row.currency === current.currency &&
      JSON.stringify(row.variants || []) === JSON.stringify(current.variants || []) &&
      JSON.stringify(row.addons || []) === JSON.stringify(current.addons || []);
    return [
      {
        key: "newItems",
        label: text("newItems"),
        rows: rows.filter((x: any) => x.action === "add" || x.action === "create"),
      },
      {
        key: "updatedItems",
        label: text("updatedItems"),
        rows: rows.filter((x: any) => x.action === "update"),
      },
      {
        key: "priceChanged",
        label: text("priceChanged"),
        rows: rows.filter(
          (x: any) =>
            x.action === "update" &&
            currentFor(x) &&
            (Number(x.priceMinor) !== Number(currentFor(x).priceMinor) ||
              x.currency !== currentFor(x).currency),
        ),
      },
      {
        key: "unchanged",
        label: text("unchanged"),
        rows: rows.filter(
          (x: any) =>
            x.action === "ignore" || (x.action === "update" && sameValues(x, currentFor(x))),
        ),
      },
      {
        key: "duplicate",
        label: text("duplicate"),
        rows: rows.filter((x: any) =>
          (x.warnings || []).some(
            (w: string) =>
              w.includes("duplicate") || w.includes("several_existing_items_share_this_name"),
          ),
        ),
      },
      {
        key: "needsManualReview",
        label: text("needsManualReview"),
        rows: rows.filter(
          (x: any) => x.action === "review" || !x.reviewed || (x.warnings || []).length > 0,
        ),
      },
      {
        key: "proposedDeactivate",
        label: text("proposedDeactivate"),
        rows: rows.filter((x: any) => x.action === "deactivate"),
      },
    ].map((section) => ({ ...section, count: section.rows.length, names: section.rows.map(name) }));
  }, [draft, items, text]);

  const run = async (fn: () => Promise<any>, success: string) => {
    setBusy(true);
    try {
      const result = await fn();
      notify(success, "success");
      await refresh();
      return result;
    } catch (error: any) {
      notify(error.message || "The server did not confirm this operation.", "error");
      return null;
    } finally {
      setBusy(false);
    }
  };

  const normalizePhotoFile = async (photo: File): Promise<File> => {
    const allowed = new Set(["image/png", "image/jpeg", "image/webp"]);
    if (allowed.has(photo.type.toLowerCase()) && photo.size <= 7.5 * 1024 * 1024) {
      return photo;
    }
    if (typeof window === "undefined" || typeof document === "undefined") {
      return photo;
    }
    return new Promise<File>((resolve) => {
      const objectUrl = URL.createObjectURL(photo);
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1600;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const width = Math.max(1, Math.round(img.width * scale));
          const height = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            URL.revokeObjectURL(objectUrl);
            resolve(photo);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          canvas.toBlob(
            (blob) => {
              URL.revokeObjectURL(objectUrl);
              if (blob) {
                const base = photo.name.replace(/\.[^.]+$/, "") || "menu-photo";
                resolve(new File([blob], `${base}.jpg`, { type: "image/jpeg" }));
              } else {
                resolve(photo);
              }
            },
            "image/jpeg",
            0.88,
          );
        } catch {
          URL.revokeObjectURL(objectUrl);
          resolve(photo);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(photo);
      };
      img.src = objectUrl;
    });
  };

  const uploadMenuPhoto = async (rawPhoto: File) => {
    const photo = await normalizePhotoFile(rawPhoto);
    if (photo.size > 8 * 1024 * 1024) {
      throw new Error(
        lang === "ar"
          ? "حجم الصورة يجب ألا يتجاوز 8 ميغابايت."
          : "Photo size must be 8 MiB or less.",
      );
    }
    const body = new FormData();
    body.append("kind", "menu");
    body.append("file", photo);
    const result = await api<any>("/api/public/uploads/images", { method: "POST", body });
    if (typeof result?.imageKey !== "string" || !result.imageKey) {
      throw new Error(
        lang === "ar"
          ? "لم يؤكد الخادم حفظ الصورة."
          : "The photo was not confirmed by durable project storage.",
      );
    }
    return result.imageKey as string;
  };

  const addCategory = async (event: FormEvent) => {
    event.preventDefault();
    if (!categoryName.trim()) return;
    const result = await run(
      async () => {
        const imageKey = newCatPhotoFile ? await uploadMenuPhoto(newCatPhotoFile) : null;
        return api("/api/public/menu/categories", {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            name: categoryName.trim(),
            nameAr: categoryNameAr.trim() || null,
            sortOrder: categories.length,
            imageKey,
          }),
        });
      },
      lang === "ar" ? "تم حفظ الفئة." : "Category saved.",
    );
    if (result) {
      setCategoryName("");
      setCategoryNameAr("");
      setNewCatPhotoFile(null);
      await refresh();
    }
  };

  const beginEditCategory = (cat: any) => {
    setCatPhotoFile(null);
    setEditingCategory({
      ...cat,
      name: cat.name || "",
      nameAr: cat.nameAr || "",
      sortOrder: Number(cat.sortOrder ?? 0),
      active: Boolean(cat.active ?? true),
      imageKey: cat.imageKey || null,
      imageUrl: cat.imageUrl || null,
    });
  };

  const saveCategory = async (event: FormEvent) => {
    event.preventDefault();
    if (!editingCategory || !String(editingCategory.name || "").trim()) return;
    const result = await run(
      async () => {
        const imageKey = catPhotoFile
          ? await uploadMenuPhoto(catPhotoFile)
          : editingCategory.imageKey || null;
        return api(`/api/public/menu/categories/${editingCategory.id}`, {
          method: "PATCH",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            name: String(editingCategory.name).trim(),
            nameAr: String(editingCategory.nameAr || "").trim() || null,
            sortOrder: Number(editingCategory.sortOrder ?? 0),
            active: Boolean(editingCategory.active),
            imageKey,
          }),
        });
      },
      lang === "ar" ? "تم تحديث الفئة والصورة بنجاح." : "Category & image updated.",
    );
    if (result) {
      setEditingCategory(null);
      setCatPhotoFile(null);
    }
  };

  const addItem = async (event: FormEvent) => {
    event.preventDefault();
    const category = categories.find((x: any) => x.id === newCategory);
    if (!category)
      return notify(lang === "ar" ? "اختر فئة نشطة." : "Choose an active category.", "error");
    let priceMinor: number;
    try {
      priceMinor = moneyMinor(newPrice, currency);
    } catch (error: any) {
      return notify(error.message, "error");
    }
    const result = await run(
      async () => {
        const imageKey = newPhotoFile ? await uploadMenuPhoto(newPhotoFile) : null;
        return api("/api/public/menu/items", {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            categoryId: newCategory,
            name: newName.trim(),
            nameAr: newNameAr || null,
            description: null,
            priceMinor,
            currency,
            variants: [],
            addons: [],
            active: true,
            imageKey,
          }),
        });
      },
      lang === "ar" ? "تم حفظ المنتج." : "Menu item saved.",
    );
    if (result) {
      setNewName("");
      setNewNameAr("");
      setNewPrice("");
      setNewPhotoFile(null);
      await refresh();
    }
  };

  const beginEdit = (row: any) => {
    setEditPhotoFile(null);
    setEditing({
      ...row,
      priceText: moneyMajorString(Number(row.priceMinor), row.currency),
      variantsText: JSON.stringify(row.variants || [], null, 2),
      addonsText: JSON.stringify(row.addons || [], null, 2),
    });
    setTimeout(() => {
      editCardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
  };

  const quickUploadItemPhoto = async (item: any, chosenFile: File | null) => {
    if (!chosenFile) return;
    setPhotoUploadingId(item.id);
    try {
      const imageKey = await uploadMenuPhoto(chosenFile);
      await api(`/api/public/menu/items/${item.id}`, {
        method: "PUT",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({
          expectedVersion: item.version,
          item: {
            categoryId: item.categoryId,
            name: item.name,
            nameAr: item.nameAr || null,
            description: item.description || null,
            priceMinor: Number(item.priceMinor),
            currency: item.currency,
            variants: item.variants || [],
            addons: item.addons || [],
            active: Boolean(item.active),
            imageKey,
          },
        }),
      });
      await refresh();
      notify(
        lang === "ar" ? `تم تحديث صورة "${item.name}" بنجاح.` : `Updated photo for "${item.name}".`,
        "success",
      );
    } catch (error: any) {
      notify(
        error?.message ||
          (lang === "ar" ? "تعذر تحديث صورة المنتج." : "Could not update item photo."),
        "error",
      );
    } finally {
      setPhotoUploadingId(null);
    }
  };

  const saveMenuItem = async (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    try {
      const readOptions = (value: string, label: string) => {
        const parsed = JSON.parse(value);
        if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON list.`);
        return parsed;
      };
      const item = {
        categoryId: editing.categoryId,
        name: String(editing.name).trim(),
        nameAr: String(editing.nameAr || "").trim() || null,
        description: String(editing.description || "").trim() || null,
        priceMinor: moneyMinor(editing.priceText, editing.currency),
        currency: editing.currency,
        variants: readOptions(editing.variantsText, "Variants"),
        addons: readOptions(editing.addonsText, "Add-ons"),
        active: Boolean(editing.active),
      };
      const result = await run(
        async () => {
          const imageKey = editPhotoFile
            ? await uploadMenuPhoto(editPhotoFile)
            : editing.imageKey || null;
          return api(`/api/public/menu/items/${editing.id}`, {
            method: "PUT",
            headers: { "Idempotency-Key": idempotencyKey() },
            body: JSON.stringify({ expectedVersion: editing.version, item: { ...item, imageKey } }),
          });
        },
        lang === "ar" ? "تم حفظ المنتج." : "Menu item saved.",
      );
      if (result) {
        setEditing(null);
        setEditPhotoFile(null);
      }
    } catch (error: any) {
      notify(error.message || text("error"), "error");
    }
  };

  const saveEditingRecipe = async () => {
    if (!editing?.id) return;
    if (
      !recipeLines.length ||
      recipeLines.some((line) => !line.inventoryItemId || !line.amount || !line.unit)
    ) {
      return notify(
        lang === "ar"
          ? "أكمل جميع بنود الوصفة أولاً."
          : "Complete every ingredient line before saving the recipe.",
        "error",
      );
    }
    const existingRecipe = recipes.find((r) => r.menuItemId === editing.id);
    const saved = await run(
      () =>
        api(`/api/public/inventory/recipes/${editing.id}`, {
          method: "PUT",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            expectedVersion: existingRecipe?.version ?? 0,
            wastePercent: Number(recipeWaste || 0),
            notes: recipeNotes.trim() || null,
            lines: recipeLines.map((line) => ({
              inventoryItemId: line.inventoryItemId,
              amount: line.amount,
              unit: line.unit,
              wastePercent: Number(line.wastePercent || 0),
            })),
          }),
        }),
      lang === "ar" ? "تم حفظ إصدار الوصفة بنجاح." : "Recipe version saved.",
    );
    if (saved) await loadRecipeData(editing.id);
  };

  const changeActive = async (item: any) => {
    const active = !item.active;
    if (!active && deactivateTarget?.id !== item.id) {
      setDeactivateTarget(item);
      return;
    }
    setDeactivateTarget(null);
    const payload = {
      categoryId: item.categoryId,
      name: item.name,
      nameAr: item.nameAr || null,
      description: item.description || null,
      priceMinor: Number(item.priceMinor),
      currency: item.currency,
      variants: item.variants || [],
      addons: item.addons || [],
      active,
      imageKey: item.imageKey || null,
    };
    await run(
      () =>
        api(`/api/public/menu/items/${item.id}`, {
          method: "PUT",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ expectedVersion: item.version, item: payload }),
        }),
      active
        ? lang === "ar"
          ? "تم تفعيل المنتج."
          : "Item activated."
        : lang === "ar"
          ? "تم تعطيل المنتج مع الحفاظ على سجلات الطلبات."
          : "Item deactivated; historical orders remain intact.",
    );
  };

  const importFileAsDraft = async (sourceFile: File, applyImmediately = false) => {
    if (sourceFile.size > 32 * 1024 * 1024) {
      return notify(
        lang === "ar" ? "حجم الملف لا يتجاوز 32 ميغابايت." : "Menu files are limited to 32 MiB.",
        "error",
      );
    }
    const form = new FormData();
    form.append("file", sourceFile);
    form.append("currency", currency);
    setBusy(true);
    try {
      const result = await api<any>("/api/public/menu/imports", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: form,
      });
      const created = result?.import;
      if (!created) {
        throw new Error(
          lang === "ar" ? "تعذر قراءة الملف المرفوع." : "Could not read the uploaded menu file.",
        );
      }

      const validItems = (created.items || []).filter(
        (row: any) => row.priceMinor !== null && row.action !== "ignore",
      );

      if (applyImmediately && validItems.length > 0) {
        if (importMode === "replace_all" && !confirmReplaceAll) {
          throw new Error(
            lang === "ar"
              ? "وضع الاستبدال الكامل يحتاج تأكيداً صريحاً أولاً أو استخدم مسودة المراجعة."
              : "Replace-all mode requires explicit confirmation first, or use Review Draft.",
          );
        }
        const applied = await api<any>(`/api/public/menu/imports/${created.id}/confirm`, {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            expectedVersion: created.version,
            confirmDeactivations: false,
            autoApproveValid: true,
            ignoreIncomplete: true,
            importMode,
            confirmReplaceAll,
          }),
        });
        setDraft(null);
        setFile(null);
        setConfirmDeactivations(false);
        setConfirmReplaceAll(false);
        setConfirmApplyOpen(false);
        await refresh();
        const added = Number(applied?.summary?.added || 0);
        const updated = Number(applied?.summary?.updated || 0);
        const deactivated = Number(applied?.summary?.deactivated || 0);
        notify(
          lang === "ar"
            ? `تم استيراد وتطبيق المنيو بنجاح (${added} جديد · ${updated} محدث${deactivated ? ` · ${deactivated} معطّل` : ""}).`
            : `Menu imported & applied (${added} added · ${updated} updated${deactivated ? ` · ${deactivated} deactivated` : ""}).`,
          "success",
        );
        return;
      }

      setDraft(created);
      setFile(null);
      setConfirmDeactivations(false);
      setConfirmReplaceAll(false);
      setConfirmApplyOpen(false);
      await refresh();
      const missingCount = Number(created.summary?.missingPriceCount || 0);
      notify(
        validItems.length > 0
          ? lang === "ar"
            ? `تم استخراج ${validItems.length} صنف مسعّر${missingCount > 0 ? ` (و${missingCount} بدون سعر للمراجعة)` : ""}؛ يمكنك المراجعة أو التطبيق الآن.`
            : `Extracted ${validItems.length} priced item(s)${missingCount > 0 ? ` (${missingCount} missing price)` : ""}; review or publish to live menu.`
          : lang === "ar"
            ? "تم إنشاء مسودة الاستيراد؛ راجع البنود المستخرجة قبل التطبيق."
            : "Review draft created; inspect extracted rows before applying.",
        validItems.length > 0 ? "success" : "warning",
      );
    } catch (error: any) {
      notify(
        error.message ||
          (lang === "ar" ? "تعذر استيراد ملف المنيو." : "Could not import menu file."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  };

  const loadSuppliedPdf = async (applyImmediately = false) => {
    setBusy(true);
    try {
      const token = await getAccessToken().catch(() => null);
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      const response = await fetch("/api/public/menu/source-pdf", {
        headers,
        credentials: "include",
        cache: "no-store",
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(detail.message || "The supplied menu PDF is not available.");
      }
      const blob = await response.blob();
      const supplied = new File([blob], "OUR NEW MENU.pdf", { type: "application/pdf" });
      setCurrency(currentCurrency);
      setBusy(false);
      await importFileAsDraft(supplied, applyImmediately);
    } catch (error: any) {
      setBusy(false);
      notify(error.message || text("error"), "error");
    }
  };

  const upload = async (event: FormEvent) => {
    event.preventDefault();
    if (!file)
      return notify(
        lang === "ar" ? "اختر ملف PDF أو Excel أولاً." : "Choose a PDF, Excel, or CSV file first.",
        "error",
      );
    await importFileAsDraft(file, false);
  };

  const uploadAndApplyNow = async () => {
    if (!file)
      return notify(
        lang === "ar" ? "اختر ملف PDF أو Excel أولاً." : "Choose a PDF, Excel, or CSV file first.",
        "error",
      );
    await importFileAsDraft(file, true);
  };

  const openDraft = async (id: string) => {
    setBusy(true);
    try {
      const result = await api<any>(`/api/public/menu/imports/${id}`);
      setDraft(result.import);
      setConfirmDeactivations(false);
      setConfirmApplyOpen(false);
    } catch (error: any) {
      notify(error.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const saveReview = async (row: any, form: FormData) => {
    const action = String(form.get("action") || "review");
    const matchValue = String(form.get("matchMenuItemId") || "");
    const rawPrice = String(form.get("price") || "");
    let priceMinor: number | null = null;
    if (rawPrice.trim()) {
      try {
        priceMinor = moneyMinor(rawPrice, String(form.get("currency") || currency));
      } catch (error: any) {
        notify(error.message, "error");
        return;
      }
    }
    const readJson = (name: string) => {
      const source = String(form.get(name) || "[]");
      try {
        const parsed = JSON.parse(source);
        if (!Array.isArray(parsed)) throw new Error("Expected a JSON list.");
        return parsed;
      } catch {
        throw new Error(`${name} must be a valid JSON list.`);
      }
    };
    let variants: any[];
    let addons: any[];
    try {
      variants = readJson("variants");
      addons = readJson("addons");
    } catch (error: any) {
      notify(error.message, "error");
      return;
    }
    const payload = {
      expectedVersion: row.version,
      action,
      matchMenuItemId: matchValue || null,
      name: String(form.get("name") || ""),
      nameAr: String(form.get("nameAr") || "") || null,
      category: String(form.get("category") || ""),
      categoryAr: String(form.get("categoryAr") || "") || null,
      description: String(form.get("description") || "") || null,
      priceMinor,
      currency: String(form.get("currency") || currency),
      variants,
      addons,
      acknowledgeWarnings: form.get("acknowledgeWarnings") === "on",
    };
    const updated = await run(
      () =>
        api(`/api/public/menu/imports/${draft.id}/items/${row.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        }),
      lang === "ar" ? "تم حفظ قرار مراجعة المنتج." : "Review decision saved.",
    );
    if (updated) await openDraft(draft.id);
  };

  const bulkApproveValid = async (applyImmediately: boolean) => {
    if (!draft) return;
    if (applyImmediately) {
      if (importMode === "replace_all" && !confirmReplaceAll) {
        return notify(
          lang === "ar"
            ? "فعّل خيار تأكيد استبدال المنيو بالكامل أولاً."
            : "Confirm replacing the entire active menu first.",
          "error",
        );
      }
      const deactivations = (draft.items || []).filter((x: any) => x.action === "deactivate");
      if (deactivations.length && !confirmDeactivations) {
        return notify(
          lang === "ar"
            ? "أكد تعطيل الأصناف المقترحة أولاً."
            : "Confirm optional deactivations first.",
          "error",
        );
      }
      const res = await run(
        () =>
          api<any>(`/api/public/menu/imports/${draft.id}/confirm`, {
            method: "POST",
            headers: { "Idempotency-Key": idempotencyKey() },
            body: JSON.stringify({
              expectedVersion: draft.version,
              confirmDeactivations: confirmDeactivations || deactivations.length === 0,
              autoApproveValid: true,
              ignoreIncomplete: true,
              importMode,
              confirmReplaceAll,
            }),
          }),
        lang === "ar"
          ? "تمت الموافقة الجماعية وتطبيق المنيو المحدّث بنجاح."
          : "All valid items approved & applied to the live menu.",
      );
      if (res) {
        setDraft({ ...draft, status: "applied" });
        setConfirmApplyOpen(false);
        setConfirmDeactivations(false);
        setConfirmReplaceAll(false);
        await refresh();
      }
      return;
    }
    const res = await run(
      () =>
        api<any>(`/api/public/menu/imports/${draft.id}/bulk-approve`, {
          method: "POST",
          body: JSON.stringify({
            expectedVersion: draft.version,
            ignoreMissingPrice: true,
            acknowledgeWarnings: true,
          }),
        }),
      lang === "ar"
        ? "تمت الموافقة المبدئية على جميع الأصناف الصالحة."
        : "All valid rows bulk-approved for final review.",
    );
    if (res?.import) setDraft(res.import);
  };

  const confirmDraft = async () => {
    if (!draft) return;
    if (importMode === "replace_all" && !confirmReplaceAll) {
      return notify(
        lang === "ar"
          ? "فعّل خيار تأكيد استبدال المنيو بالكامل أولاً."
          : "Confirm replacing the entire active menu first.",
        "error",
      );
    }
    const pending = (draft.items || []).filter((x: any) => x.action === "review" || !x.reviewed);
    if (pending.length) {
      return notify(
        lang === "ar"
          ? `تبقى ${pending.length} عناصر للمراجعة (بعضها بدون سعر واضح).`
          : `${pending.length} item(s) still need price/review.`,
        "error",
      );
    }
    const deactivations = (draft.items || []).filter((x: any) => x.action === "deactivate");
    if (deactivations.length && !confirmDeactivations) {
      return notify(
        lang === "ar"
          ? "أكد اختيارياً تعطيل الأصناف غير الموجودة في الملف."
          : "Explicitly confirm optional deactivations.",
        "error",
      );
    }
    const result = await run(
      () =>
        api(`/api/public/menu/imports/${draft.id}/confirm`, {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            expectedVersion: draft.version,
            confirmDeactivations: confirmDeactivations || deactivations.length === 0,
            importMode,
            confirmReplaceAll,
          }),
        }),
      lang === "ar" ? "تم تطبيق تحديثات المنيو ذرياً." : "Menu changes applied atomically.",
    );
    if (result) {
      setDraft({ ...draft, status: "applied" });
      setConfirmDeactivations(false);
      setConfirmReplaceAll(false);
      setConfirmApplyOpen(false);
      await refresh();
    }
  };

  const cancelDraft = async () => {
    if (!draft || draft.status !== "draft") return;
    const result = await run(
      () => api(`/api/public/menu/imports/${draft.id}/cancel`, { method: "POST" }),
      lang === "ar" ? "تم إلغاء المسودة." : "Draft cancelled.",
    );
    if (result) setDraft({ ...draft, status: "cancelled" });
  };

  const activeInventory = inventoryItems.filter((x: any) => x.active);

  return (
    <div className="view-stack">
      <PageHeader
        title={text("menu")}
        subtitle={
          lang === "ar"
            ? "المنيو المحفوظ هو المصدر الوحيد للمنتجات والأسعار والوصفات التي يستخدمها الكاشير."
            : "The saved menu is the single source of truth for items, prices, and recipes used by Café POS."
        }
        action={
          <Badge kind={manager ? "info" : "success"}>
            {items.filter((x: any) => x.active).length}{" "}
            {lang === "ar" ? "منتج نشط" : "active items"}
          </Badge>
        }
      />

      {manager && (
        <div className="menu-admin-grid">
          <Card className="form-card">
            <SectionTitle>{lang === "ar" ? "منتج جديد" : "Add a menu item"}</SectionTitle>
            <form className="form-grid" onSubmit={addItem}>
              <Field label={text("category")}>
                <Select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  required
                >
                  <option value="">{lang === "ar" ? "اختر فئة" : "Choose category"}</option>
                  {sortedCategories
                    .filter((x: any) => x.active)
                    .map((x: any) => (
                      <option key={x.id} value={x.id}>
                        {lang === "ar" && x.nameAr ? x.nameAr : x.name}
                      </option>
                    ))}
                </Select>
              </Field>
              <Field label={text("itemName")}>
                <Input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  maxLength={191}
                  required
                />
              </Field>
              <Field label={lang === "ar" ? "الاسم بالعربية" : "Arabic name"}>
                <Input
                  value={newNameAr}
                  onChange={(e) => setNewNameAr(e.target.value)}
                  maxLength={191}
                />
              </Field>
              <Field label={`${text("price")} (${currency})`}>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={newPrice}
                  onChange={(e) => setNewPrice(e.target.value)}
                  required
                />
              </Field>
              <Field label={lang === "ar" ? "صورة المنتج" : "Product photo"}>
                <div className="menu-img-preview-box">
                  {newPhotoPreview ? (
                    <img
                      className="menu-img-preview-thumb"
                      src={newPhotoPreview}
                      alt={newName || "Preview"}
                    />
                  ) : (
                    <div
                      className="menu-img-preview-thumb"
                      style={{ display: "grid", placeItems: "center", color: "var(--muted)" }}
                    >
                      <ImagePlus size={22} />
                    </div>
                  )}
                  <div className="stack" style={{ gap: 6, flex: 1 }}>
                    <Input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => setNewPhotoFile(e.target.files?.[0] || null)}
                    />
                    {newPhotoFile && (
                      <Button type="button" kind="quiet" onClick={() => setNewPhotoFile(null)}>
                        <X size={14} />
                        {text("removeImage")}
                      </Button>
                    )}
                  </div>
                </div>
              </Field>
              <div className="menu-form-submit-row">
                <Button type="submit" loading={busy} className="menu-primary-add-btn">
                  <Plus size={16} />
                  {lang === "ar" ? "إضافة الصنف" : "Add Menu Item"}
                </Button>
              </div>
            </form>
          </Card>

          <Card className="form-card">
            <SectionTitle>
              {lang === "ar" ? "إدارة الفئات وصورها" : "Categories & Images"}
            </SectionTitle>
            <form className="form-grid" onSubmit={addCategory}>
              <Field label={text("category")}>
                <Input
                  value={categoryName}
                  onChange={(e) => setCategoryName(e.target.value)}
                  maxLength={191}
                  required
                />
              </Field>
              <Field label={lang === "ar" ? "اسم الفئة بالعربية" : "Arabic category name"}>
                <Input
                  value={categoryNameAr}
                  onChange={(e) => setCategoryNameAr(e.target.value)}
                  maxLength={191}
                />
              </Field>
              <Field label={lang === "ar" ? "صورة الفئة (اختياري)" : "Category image (optional)"}>
                <div className="menu-img-preview-box">
                  {newCatPhotoPreview ? (
                    <img
                      className="menu-img-preview-thumb"
                      src={newCatPhotoPreview}
                      alt={categoryName || "Category"}
                    />
                  ) : (
                    <div
                      className="menu-img-preview-thumb"
                      style={{ display: "grid", placeItems: "center", color: "var(--muted)" }}
                    >
                      <ImagePlus size={20} />
                    </div>
                  )}
                  <Input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => setNewCatPhotoFile(e.target.files?.[0] || null)}
                  />
                </div>
              </Field>
              <div className="menu-form-submit-row">
                <Button type="submit" loading={busy} className="menu-primary-add-btn">
                  <Plus size={16} />
                  {lang === "ar" ? "إضافة الفئة" : "Add Category"}
                </Button>
              </div>
            </form>

            {editingCategory && (
              <form
                className="form-grid"
                onSubmit={saveCategory}
                style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--border)" }}
              >
                <SectionTitle>
                  {text("editCategory")}: {editingCategory.name}
                </SectionTitle>
                <Field label={text("category")}>
                  <Input
                    value={editingCategory.name}
                    onChange={(e) =>
                      setEditingCategory((c: any) => ({ ...c, name: e.target.value }))
                    }
                    maxLength={191}
                    required
                  />
                </Field>
                <Field label={lang === "ar" ? "اسم الفئة بالعربية" : "Arabic category name"}>
                  <Input
                    value={editingCategory.nameAr || ""}
                    onChange={(e) =>
                      setEditingCategory((c: any) => ({ ...c, nameAr: e.target.value }))
                    }
                    maxLength={191}
                  />
                </Field>
                <Field label={lang === "ar" ? "ترتيب العرض" : "Sort order"}>
                  <Input
                    type="number"
                    value={editingCategory.sortOrder}
                    onChange={(e) =>
                      setEditingCategory((c: any) => ({ ...c, sortOrder: Number(e.target.value) }))
                    }
                  />
                </Field>
                <Field label={lang === "ar" ? "صورة الفئة" : "Category image"}>
                  {(() => {
                    const catItems = items.filter(
                      (i: any) => String(i.categoryId) === String(editingCategory.id),
                    );
                    const resolved =
                      catPhotoPreview ||
                      editingCategory.imageUrl ||
                      resolveCategoryPhoto(editingCategory, catItems);
                    return (
                      <div className="menu-img-preview-box">
                        <img
                          className={`menu-img-preview-thumb ${!catPhotoPreview && isPaddedMenuPhoto(resolved) ? "pp-menu-crop-thumb" : ""}`}
                          src={resolved || undefined}
                          alt={editingCategory.name}
                        />
                        <div className="stack" style={{ gap: 8, flex: 1 }}>
                          <Input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={(e) => setCatPhotoFile(e.target.files?.[0] || null)}
                          />
                          <div className="inline-actions">
                            <Button
                              type="button"
                              kind="quiet"
                              disabled={!editingCategory.imageKey && !catPhotoFile}
                              onClick={() => {
                                setEditingCategory((c: any) => ({
                                  ...c,
                                  imageKey: null,
                                  imageUrl: null,
                                }));
                                setCatPhotoFile(null);
                              }}
                            >
                              <Trash2 size={14} />
                              {text("removeImage")}
                            </Button>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </Field>
                <div className="inline-actions">
                  <Button type="submit" loading={busy}>
                    <Save size={15} />
                    {text("save")}
                  </Button>
                  <Button
                    type="button"
                    kind="quiet"
                    onClick={() => {
                      setEditingCategory(null);
                      setCatPhotoFile(null);
                    }}
                  >
                    {text("cancel")}
                  </Button>
                </div>
              </form>
            )}

            <div
              className="stack"
              style={{ gap: 8, marginTop: 14, maxHeight: 300, overflowY: "auto" }}
            >
              {sortedCategories.map((cat: any) => {
                const catItems = items.filter((i: any) => String(i.categoryId) === String(cat.id));
                const catThumb = resolveCategoryPhoto(cat, catItems);
                return (
                  <div key={cat.id} className="menu-cat-card-row">
                    <div className="inline-actions" style={{ gap: 10 }}>
                      <img
                        className={`menu-list-image ${isPaddedMenuPhoto(catThumb) ? "pp-menu-crop-thumb" : ""}`}
                        src={catThumb || undefined}
                        alt={cat.name}
                        style={{ width: 42, height: 42, borderRadius: 10, objectFit: "cover" }}
                      />
                      <div>
                        <strong style={{ display: "block", fontSize: "0.88rem" }}>
                          {cat.name}
                        </strong>
                        <small className="subtle-note">
                          {cat.nameAr || (lang === "ar" ? "بدون اسم عربي" : "No Arabic name")}
                        </small>
                      </div>
                    </div>
                    <div className="inline-actions">
                      <Badge kind={cat.active ? "success" : "warning"}>
                        {cat.active ? text("active") : text("inactive")}
                      </Badge>
                      <Button type="button" kind="quiet" onClick={() => beginEditCategory(cat)}>
                        <Pencil size={14} />
                        {text("edit")}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      )}

      {manager && (
        <Card className="form-card">
          <SectionTitle>
            <FileUp size={18} />
            {text("importMenu")}
          </SectionTitle>
          <Alert kind="info">
            {lang === "ar"
              ? "يدعم الاستيراد ملفات PDF (النصية أو المصورة باستخدام القراءة الذكية للغات العربية والإنجليزية) وملفات Excel (.xlsx / .xls / .csv). يمكنك التطبيق مباشرة على المنيو الحي أو إنشاء مسودة مراجعة أولاً."
              : "Supports PDF (digital text or scanned/graphic menus via AI Vision OCR for Arabic & English) and Excel (.xlsx / .xls / .csv). Apply directly to the live menu or create a review draft first."}
          </Alert>
          <form className="import-form" onSubmit={upload}>
            <div className="inline-actions" style={{ flexWrap: "wrap" }}>
              <Button
                type="button"
                kind="secondary"
                loading={busy}
                onClick={() => void loadSuppliedPdf(true)}
              >
                <CheckCheck size={16} />
                {lang === "ar" ? "استيراد وتطبيق منيو PDF المرفق" : "Import & Apply Supplied PDF"}
              </Button>
              <Button
                type="button"
                kind="quiet"
                loading={busy}
                onClick={() => void loadSuppliedPdf(false)}
              >
                <Download size={16} />
                {lang === "ar" ? "مسودة مراجعة PDF المرفق" : "Review Supplied PDF Draft"}
              </Button>
            </div>
            <Field
              label={
                lang === "ar"
                  ? "ملف PDF أو Excel / CSV (حتى 32 ميغابايت)"
                  : "PDF or Excel / CSV file (up to 32 MiB)"
              }
            >
              <Input
                type="file"
                accept=".pdf,.xlsx,.xls,.csv,application/pdf,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
              />
            </Field>
            <Field label={text("currency")}>
              <Input
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                pattern="[A-Z]{3}"
                maxLength={3}
                required
              />
            </Field>
            <Field label={lang === "ar" ? "وضع الاستيراد" : "Import Mode"}>
              <Select
                value={importMode}
                onChange={(e) => {
                  const next = e.target.value as "update_matching" | "add_new" | "replace_all";
                  setImportMode(next);
                  if (next !== "replace_all") setConfirmReplaceAll(false);
                }}
              >
                <option value="update_matching">
                  {lang === "ar"
                    ? "تحديث الأصناف المتطابقة وإضافة الجديد"
                    : "Update matching & add new items"}
                </option>
                <option value="add_new">
                  {lang === "ar" ? "إضافة الأصناف الجديدة فقط" : "Add new items only"}
                </option>
                <option value="replace_all">
                  {lang === "ar"
                    ? "استبدال المنيو النشط بالكامل (يعطّل غير الموجود)"
                    : "Replace active menu (deactivate unmatched)"}
                </option>
              </Select>
            </Field>
            {importMode === "replace_all" && (
              <label className="check-option warning-check" style={{ gridColumn: "1 / -1" }}>
                <input
                  type="checkbox"
                  checked={confirmReplaceAll}
                  onChange={(e) => setConfirmReplaceAll(e.target.checked)}
                />
                <span>
                  {lang === "ar"
                    ? "أؤكد تعطيل الأصناف الحالية غير الموجودة في الملف مع بقاء الفواتير السابقة سليمة"
                    : "I confirm deactivating existing active items not in this import (historical invoices stay intact)"}
                </span>
              </label>
            )}
            <div className="menu-import-actions">
              <Button
                type="button"
                loading={busy}
                disabled={!file || (importMode === "replace_all" && !confirmReplaceAll)}
                className="menu-primary-add-btn"
                onClick={() => void uploadAndApplyNow()}
              >
                <CheckCheck size={16} />
                {lang === "ar" ? "استيراد وتطبيق مباشرة" : "Import & Apply Now"}
              </Button>
              <Button type="submit" kind="secondary" loading={busy} disabled={!file}>
                <Upload size={16} />
                {lang === "ar" ? "إنشاء مسودة مراجعة" : "Create Review Draft"}
              </Button>
            </div>
          </form>
          {file && (
            <small className="subtle-note">
              {file.name} · {(file.size / 1024 / 1024).toFixed(2)} MiB
            </small>
          )}
        </Card>
      )}

      {manager && data.imports.length > 0 && (
        <Card>
          <SectionTitle>
            {lang === "ar" ? "سجل استيراد المنيو" : "Menu import history"}
          </SectionTitle>
          <div className="import-history">
            {data.imports.slice(0, 12).map((x: any) => (
              <button
                key={x.id}
                className="import-history-row"
                onClick={() => void openDraft(x.id)}
                disabled={busy}
              >
                <span>
                  <b>{x.filename}</b>
                  <small>
                    {formatDate(x.createdAt, lang)} · {lang === "ar" ? "بواسطة" : "by"}{" "}
                    {x.createdByName || "—"}
                    {x.confirmedAt
                      ? ` · ${lang === "ar" ? "طُبق بواسطة" : "applied by"} ${x.confirmedByName || "—"}`
                      : ""}
                  </small>
                </span>
                <Badge
                  kind={
                    x.status === "applied"
                      ? "success"
                      : x.status === "draft"
                        ? "warning"
                        : "neutral"
                  }
                >
                  {x.status} · {x.extractedCount}
                </Badge>
                <span>{lang === "ar" ? "فتح التفاصيل" : "Open details"}</span>
              </button>
            ))}
          </div>
        </Card>
      )}

      {draft && (
        <Card className="import-review-card">
          <div className="review-heading">
            <div>
              <SectionTitle>
                {text("reviewMenu")}: {draft.filename}
              </SectionTitle>
              <p className="subtle-note">
                {text("importSummary")} · {lang === "ar" ? "الصفحات/الأوراق" : "pages/sheets"}{" "}
                {draft.summary?.pageCount} · {lang === "ar" ? "المستخرج" : "candidates"}{" "}
                {draft.summary?.candidateCount} · {lang === "ar" ? "بسعر مؤكد" : "priced"}{" "}
                {draft.summary?.pricedCandidates ?? "—"} · {lang === "ar" ? "يحتاج مراجعة" : "uncertain"}{" "}
                {draft.summary?.uncertainCandidates}
                {draft.summary?.textExtractor ? ` · (${draft.summary.textExtractor})` : ""}
              </p>
              <small className="subtle-note">
                {formatDate(draft.createdAt, lang)} · {lang === "ar" ? "أنشأها" : "Created by"}{" "}
                {draft.createdByName || "—"}
                {draft.confirmedAt
                  ? ` · ${lang === "ar" ? "طُبقت بواسطة" : "Applied by"} ${draft.confirmedByName || "—"}`
                  : ""}
              </small>
            </div>
            <Badge
              kind={
                draft.status === "draft"
                  ? "warning"
                  : draft.status === "applied"
                    ? "success"
                    : "neutral"
              }
            >
              {draft.status}
            </Badge>
          </div>

          {draft.summary?.unreadablePages?.length > 0 && (
            <Alert kind="warning">
              {lang === "ar" ? "صفحات لم تُقرأ بوضوح" : "Pages not readable"}:{" "}
              {draft.summary.unreadablePages.join(", ")}
              {draft.summary?.ocrUsed ? " · OCR" : ""}
            </Alert>
          )}
          {draft.summary?.parseError && <Alert kind="error">{draft.summary.parseError}</Alert>}

          {draft.status === "draft" && (
            <>
              <div className="review-toolbar">
                <label className="search-control">
                  <Search size={16} />
                  <Input
                    value={draftSearch}
                    onChange={(e) => setDraftSearch(e.target.value)}
                    placeholder={text("search")}
                  />
                </label>
                <div className="inline-actions">
                  <Button
                    kind={draftFilter === "all" ? "secondary" : "quiet"}
                    onClick={() => setDraftFilter("all")}
                  >
                    {lang === "ar" ? "الكل" : "All"} ({(draft.items || []).length})
                  </Button>
                  <Button
                    kind={draftFilter === "warnings" ? "secondary" : "quiet"}
                    onClick={() => setDraftFilter("warnings")}
                  >
                    {lang === "ar" ? "تحذيرات ومراجعة" : "Warnings"}
                  </Button>
                  <Button
                    kind={draftFilter === "add" ? "secondary" : "quiet"}
                    onClick={() => setDraftFilter("add")}
                  >
                    {lang === "ar" ? "جديد" : "New"}
                  </Button>
                  <Button
                    kind={draftFilter === "update" ? "secondary" : "quiet"}
                    onClick={() => setDraftFilter("update")}
                  >
                    {lang === "ar" ? "تحديث" : "Updates"}
                  </Button>
                  <Button kind="quiet" onClick={() => void openDraft(draft.id)}>
                    <RotateCcw size={15} />
                    {text("refresh")}
                  </Button>
                  <Button kind="quiet" loading={busy} onClick={() => void bulkApproveValid(false)}>
                    <CheckCheck size={15} />
                    {lang === "ar" ? "تجهيز الصالح للمراجعة" : "Mark Valid Reviewed"}
                  </Button>
                  <Button kind="success" loading={busy} onClick={() => void bulkApproveValid(true)}>
                    <CheckCheck size={15} />
                    {lang === "ar"
                      ? "اعتماد واستيراد الكل بنقرة واحدة"
                      : "Bulk Approve & Import All Valid"}
                  </Button>
                  <Button kind="quiet" loading={busy} onClick={() => void cancelDraft()}>
                    <X size={15} />
                    {text("cancelImport")}
                  </Button>
                </div>
              </div>

              <div className="review-summary" aria-label={text("importSummary")}>
                {draftSummary.map((section: any) => (
                  <div className="review-summary-item" key={section.key}>
                    <span>{section.label}</span>
                    <strong>{section.count}</strong>
                    <small>
                      {section.names.slice(0, 5).join(", ") || "—"}
                      {section.names.length > 5 ? ` +${section.names.length - 5}` : ""}
                    </small>
                  </div>
                ))}
              </div>

              <div className="stack" style={{ gap: "14px" }}>
                {groupedDraftCategories.map((group) => (
                  <div
                    key={group.category}
                    className="stack"
                    style={{
                      gap: "8px",
                      padding: "12px",
                      border: "1px solid var(--border)",
                      borderRadius: "16px",
                      background: "var(--surface-2)",
                    }}
                  >
                    <div className="inline-actions" style={{ justifyContent: "space-between" }}>
                      <strong>{group.category}</strong>
                      <div className="inline-actions">
                        <Badge kind="info">
                          {group.rows.length} {lang === "ar" ? "صنف" : "items"}
                        </Badge>
                        {group.warningCount > 0 && (
                          <Badge kind="warning">
                            {group.warningCount} {lang === "ar" ? "تنبيه" : "flagged"}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div className="review-items">
                      {group.rows.map((row: any) => (
                        <ReviewRow
                          key={row.id}
                          row={row}
                          existingMenuItems={items}
                          currencyDefault={currency}
                          lang={lang}
                          text={text}
                          busy={busy}
                          onSave={(form) => void saveReview(row, form)}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <div className="review-confirm-panel">
                <div>
                  <strong>{text("importSummary")}</strong>
                  <p>
                    {lang === "ar" ? "إضافات" : "Adds"}:{" "}
                    {draft.items.filter((x: any) => x.action === "add" || x.action === "create").length} ·{" "}
                    {lang === "ar" ? "تحديثات" : "updates"}:{" "}
                    {draft.items.filter((x: any) => x.action === "update").length} ·{" "}
                    {lang === "ar" ? "تعطيل" : "deactivations"}:{" "}
                    {draft.items.filter((x: any) => x.action === "deactivate").length} ·{" "}
                    {lang === "ar" ? "تجاهل" : "ignored"}:{" "}
                    {draft.items.filter((x: any) => x.action === "ignore").length} ·{" "}
                    {lang === "ar" ? "غير مكتمل" : "unreviewed"}:{" "}
                    {draft.items.filter((x: any) => x.action === "review" || !x.reviewed).length}
                  </p>
                </div>
                {draft.items.some((x: any) => x.action === "deactivate") && (
                  <label className="check-option warning-check">
                    <input
                      type="checkbox"
                      checked={confirmDeactivations}
                      onChange={(e) => setConfirmDeactivations(e.target.checked)}
                    />
                    <span>
                      {text("proposedDeactivate")} (
                      {draft.items.filter((x: any) => x.action === "deactivate").length})
                    </span>
                  </label>
                )}
                {confirmApplyOpen ? (
                  <div className="inline-actions">
                    <Button kind="success" loading={busy} onClick={() => void confirmDraft()}>
                      {lang === "ar" ? "تأكيد تطبيق المنيو الآن" : "Confirm Apply Now"}
                    </Button>
                    <Button kind="quiet" onClick={() => setConfirmApplyOpen(false)}>
                      {text("cancel")}
                    </Button>
                  </div>
                ) : (
                  <Button
                    kind="success"
                    loading={busy}
                    disabled={draft.items.some((x: any) => x.action === "review" || !x.reviewed)}
                    onClick={() => setConfirmApplyOpen(true)}
                  >
                    {text("confirmImport")}
                  </Button>
                )}
              </div>
            </>
          )}
          {draft.status === "cancelled" && (
            <Alert kind="warning">
              {lang === "ar"
                ? "أُلغيت هذه المسودة؛ لم يتغير المنيو."
                : "This draft was cancelled; the menu did not change."}
            </Alert>
          )}
          {draft.status === "applied" && (
            <Alert kind="success">
              {lang === "ar"
                ? "تم تطبيق هذه المسودة؛ لم تُحذف سجلات الطلبات التاريخية."
                : "This draft was applied. Historical order records were retained."}
            </Alert>
          )}
        </Card>
      )}

      {manager && editing && (
        <div ref={editCardRef}>
        <Card className="form-card">
          <SectionTitle>
            {text("editMenuItem")}: {editing.name}
          </SectionTitle>
          <form className="form-grid" onSubmit={saveMenuItem}>
            <Field label={text("category")}>
              <Select
                value={editing.categoryId}
                onChange={(e) => setEditing((x: any) => ({ ...x, categoryId: e.target.value }))}
                required
              >
                {sortedCategories
                  .filter((x: any) => x.active || x.id === editing.categoryId)
                  .map((x: any) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label={text("itemName")}>
              <Input
                value={editing.name}
                onChange={(e) => setEditing((x: any) => ({ ...x, name: e.target.value }))}
                maxLength={191}
                required
              />
            </Field>
            <Field label={lang === "ar" ? "الاسم بالعربية" : "Arabic name"}>
              <Input
                value={editing.nameAr || ""}
                onChange={(e) => setEditing((x: any) => ({ ...x, nameAr: e.target.value }))}
                maxLength={191}
              />
            </Field>
            <Field label={text("description")}>
              <Textarea
                value={editing.description || ""}
                onChange={(e) => setEditing((x: any) => ({ ...x, description: e.target.value }))}
                maxLength={1000}
                rows={2}
              />
            </Field>
            <Field label={`${text("price")} (${editing.currency})`}>
              <Input
                inputMode="decimal"
                value={editing.priceText}
                onChange={(e) => setEditing((x: any) => ({ ...x, priceText: e.target.value }))}
                required
              />
            </Field>
            <Field label={text("currency")}>
              <Input value={editing.currency} disabled readOnly />
            </Field>
            <Field
              label={lang === "ar" ? "الأحجام والمتغيرات (JSON)" : "Sizes and variants (JSON list)"}
            >
              <Textarea
                value={editing.variantsText}
                onChange={(e) => setEditing((x: any) => ({ ...x, variantsText: e.target.value }))}
                rows={3}
              />
            </Field>
            <Field label={`${text("addons")} (JSON)`}>
              <Textarea
                value={editing.addonsText}
                onChange={(e) => setEditing((x: any) => ({ ...x, addonsText: e.target.value }))}
                rows={3}
              />
            </Field>
            <Field label={lang === "ar" ? "صورة المنتج" : "Product photo"}>
              {(() => {
                const editPhoto =
                  editPhotoPreview ||
                  resolveMenuItemPhoto({
                    name: editing.name,
                    nameAr: editing.nameAr,
                    categoryName: editing.category,
                    imageUrl: editing.imageUrl,
                  });
                return (
                  <div className="menu-img-preview-box">
                    <img
                      className={`menu-img-preview-thumb ${!editPhotoPreview && isPaddedMenuPhoto(editPhoto) ? "pp-menu-crop-thumb" : ""}`}
                      src={editPhoto || undefined}
                      alt={editing.name}
                    />
                    <div className="stack" style={{ gap: 8, flex: 1 }}>
                      <Input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => setEditPhotoFile(e.target.files?.[0] || null)}
                      />
                      <div className="inline-actions">
                        <small className="subtle-note">
                          {editPhotoFile
                            ? `${text("replaceImage")}: ${editPhotoFile.name}`
                            : editing.imageKey
                              ? lang === "ar"
                                ? "صورة مخصصة محفوظة"
                                : "Custom image saved"
                              : lang === "ar"
                                ? "صورة افتراضية حسب الفئة"
                                : "Default category photo"}
                        </small>
                        <Button
                          type="button"
                          kind="quiet"
                          disabled={!editing.imageKey && !editPhotoFile}
                          onClick={() => {
                            setEditing((x: any) => ({ ...x, imageKey: null, imageUrl: null }));
                            setEditPhotoFile(null);
                          }}
                        >
                          <Trash2 size={14} />
                          {text("removeImage")}
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </Field>
            <div className="inline-actions">
              <Button type="submit" loading={busy}>
                <Save size={15} />
                {text("save")}
              </Button>
              <Button type="button" kind="quiet" onClick={() => setEditing(null)}>
                {text("cancel")}
              </Button>
            </div>
          </form>

          <div
            style={{ marginTop: "16px", paddingTop: "14px", borderTop: "1px solid var(--border)" }}
            className="stack"
          >
            <SectionTitle>
              {lang === "ar" ? `وصفة ومكونات الصنف (BOM)` : `Item Recipe / BOM`}
              {recipes.find((r) => r.menuItemId === editing.id) && (
                <Badge kind="info">
                  v{recipes.find((r) => r.menuItemId === editing.id).version}
                </Badge>
              )}
            </SectionTitle>
            <div
              className="form-grid"
              style={{ gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))" }}
            >
              <Field label={lang === "ar" ? "نسبة الهالك العامة %" : "Recipe waste %"}>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={recipeWaste}
                  onChange={(e) => setRecipeWaste(e.target.value)}
                />
              </Field>
              <Field label={lang === "ar" ? "ملاحظات التحضير" : "Preparation notes"}>
                <Input
                  value={recipeNotes}
                  onChange={(e) => setRecipeNotes(e.target.value)}
                  maxLength={1000}
                />
              </Field>
            </div>
            <div className="recipe-lines">
              {recipeLines.map((line, index) => (
                <div className="recipe-line" key={`${line.inventoryItemId}-${index}`}>
                  <Field label={lang === "ar" ? "المكوّن" : "Ingredient"}>
                    <Select
                      value={line.inventoryItemId}
                      onChange={(e) => {
                        const found = activeInventory.find((x: any) => x.id === e.target.value);
                        setRecipeLines((curr) =>
                          curr.map((l, i) =>
                            i === index
                              ? {
                                  ...l,
                                  inventoryItemId: e.target.value,
                                  unit: found?.unit || l.unit,
                                }
                              : l,
                          ),
                        );
                      }}
                    >
                      <option value="">
                        {lang === "ar" ? "اختر مادة مخزون" : "Select stock item"}
                      </option>
                      {activeInventory.map((x: any) => (
                        <option key={x.id} value={x.id}>
                          {x.name} ({x.quantity} {x.unit})
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={lang === "ar" ? "الكمية" : "Amount"}>
                    <Input
                      type="number"
                      min="0.001"
                      step="0.001"
                      value={line.amount}
                      onChange={(e) =>
                        setRecipeLines((curr) =>
                          curr.map((l, i) => (i === index ? { ...l, amount: e.target.value } : l)),
                        )
                      }
                    />
                  </Field>
                  <Field label={text("unit")}>
                    <Input
                      value={line.unit}
                      onChange={(e) =>
                        setRecipeLines((curr) =>
                          curr.map((l, i) => (i === index ? { ...l, unit: e.target.value } : l)),
                        )
                      }
                    />
                  </Field>
                  <Field label={lang === "ar" ? "هالك %" : "Waste %"}>
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      value={line.wastePercent}
                      onChange={(e) =>
                        setRecipeLines((curr) =>
                          curr.map((l, i) =>
                            i === index ? { ...l, wastePercent: e.target.value } : l,
                          ),
                        )
                      }
                    />
                  </Field>
                  <Button
                    type="button"
                    kind="quiet"
                    onClick={() => setRecipeLines((curr) => curr.filter((_, i) => i !== index))}
                  >
                    <Trash2 size={15} />
                  </Button>
                </div>
              ))}
            </div>
            <div className="inline-actions">
              <Button
                type="button"
                kind="secondary"
                onClick={() =>
                  setRecipeLines((curr) => [
                    ...curr,
                    { inventoryItemId: "", amount: "", unit: "", wastePercent: "0" },
                  ])
                }
              >
                <Plus size={15} />
                {lang === "ar" ? "إضافة مكوّن" : "Add ingredient"}
              </Button>
              <Button type="button" loading={busy} onClick={() => void saveEditingRecipe()}>
                <Save size={15} />
                {lang === "ar" ? "حفظ إصدار الوصفة" : "Save Recipe Version"}
              </Button>
            </div>
          </div>
        </Card>
        </div>
      )}

      <Card className="compact-table">
        <div className="table-heading">
          <SectionTitle>{lang === "ar" ? "المنتجات الحالية" : "Current menu"}</SectionTitle>
          <label className="search-control">
            <Search size={16} />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={text("search")}
            />
          </label>
        </div>
        {deactivateTarget && (
          <Alert kind="warning">
            <div
              className="inline-actions"
              style={{ justifyContent: "space-between", width: "100%" }}
            >
              <span>
                {lang === "ar"
                  ? `هل تريد تعطيل "${deactivateTarget.name}"؟ ستبقى الطلبات السابقة محفوظة.`
                  : `Deactivate "${deactivateTarget.name}"? Historical orders remain intact.`}
              </span>
              <div className="inline-actions">
                <Button
                  kind="danger"
                  loading={busy}
                  onClick={() => void changeActive(deactivateTarget)}
                >
                  {text("deactivate")}
                </Button>
                <Button kind="quiet" onClick={() => setDeactivateTarget(null)}>
                  {text("cancel")}
                </Button>
              </div>
            </div>
          </Alert>
        )}
        {visibleItems.length === 0 ? (
          <EmptyState title={lang === "ar" ? "لا توجد منتجات نشطة" : "No active menu items"} />
        ) : (
          <TableWrap>
            <thead>
              <tr>
                <th>{text("category")}</th>
                <th>{text("itemName")}</th>
                <th>{lang === "ar" ? "الاسم العربي" : "Arabic name"}</th>
                <th>{lang === "ar" ? "الصورة" : "Photo"}</th>
                <th>{text("price")}</th>
                <th>{text("status")}</th>
                {manager && <th>{text("action")}</th>}
              </tr>
            </thead>
            <tbody>
              {visibleItems.map((x: any) => {
                const rowPhoto = resolveMenuItemPhoto({
                  name: x.name,
                  nameAr: x.nameAr,
                  categoryName: x.category,
                  imageUrl: x.imageUrl,
                });
                return (
                  <tr key={x.id}>
                    <td>{x.category}</td>
                    <td>{x.name}</td>
                    <td>{x.nameAr || "—"}</td>
                    <td>
                      <div className="inline-actions" style={{ gap: 6, flexWrap: "nowrap" }}>
                        <img
                          className={`menu-list-image ${isPaddedMenuPhoto(rowPhoto) ? "pp-menu-crop-thumb" : ""}`}
                          src={rowPhoto || undefined}
                          alt={x.name}
                          loading="lazy"
                        />
                        {manager && (
                          <label
                            title={lang === "ar" ? "تغيير الصورة" : "Change photo"}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              width: 30,
                              height: 30,
                              borderRadius: 8,
                              border: "1px solid var(--border)",
                              background: "var(--surface-2)",
                              color: "var(--ink)",
                              cursor: photoUploadingId === x.id ? "wait" : "pointer",
                              opacity: photoUploadingId === x.id ? 0.55 : 1,
                              flexShrink: 0,
                            }}
                          >
                            <ImagePlus size={14} />
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              style={{ display: "none" }}
                              disabled={photoUploadingId === x.id}
                              onChange={(e) => {
                                const picked = e.target.files?.[0] || null;
                                e.currentTarget.value = "";
                                void quickUploadItemPhoto(x, picked);
                              }}
                            />
                          </label>
                        )}
                      </div>
                    </td>
                    <td>{formatMoney(x.priceMinor, x.currency, lang)}</td>
                    <td>
                      <Badge kind={x.active ? "success" : "neutral"}>
                        {x.active ? text("active") : text("inactive")}
                      </Badge>
                    </td>
                    {manager && (
                      <td>
                        <div className="inline-actions">
                          <Button kind="quiet" onClick={() => beginEdit(x)}>
                            <Pencil size={14} />
                            {text("edit")}
                          </Button>
                          <Button kind="quiet" loading={busy} onClick={() => void changeActive(x)}>
                            <X size={14} />
                            {text(x.active ? "deactivate" : "activate")}
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </TableWrap>
        )}
      </Card>
    </div>
  );
}

function ReviewRow({
  row,
  existingMenuItems,
  currencyDefault,
  lang,
  text,
  busy,
  onSave,
}: {
  row: any;
  existingMenuItems: any[];
  currencyDefault: string;
  lang: string;
  text: (key: string) => string;
  busy: boolean;
  onSave: (data: FormData) => void;
}) {
  const [action, setAction] = useState(row.action === "create" ? "add" : row.action);
  const [ack, setAck] = useState(Boolean(row.warningsAcknowledged) || !row.warnings?.length);
  const [currency, setCurrency] = useState(row.currency || currencyDefault);
  const [price, setPrice] = useState(
    row.priceMinor === null || row.priceMinor === undefined
      ? ""
      : moneyMajorString(Number(row.priceMinor), row.currency || currencyDefault),
  );
  const [name, setName] = useState(row.name || "");
  const [nameAr, setNameAr] = useState(row.nameAr || "");
  const [category, setCategory] = useState(row.category || "");
  const [categoryAr, setCategoryAr] = useState(row.categoryAr || "");
  const [description, setDescription] = useState(row.description || "");
  const [match, setMatch] = useState(row.matchMenuItemId || "");
  const [variants, setVariants] = useState(JSON.stringify(row.variants || [], null, 2));
  const [addons, setAddons] = useState(JSON.stringify(row.addons || [], null, 2));
  useEffect(() => {
    setAction(row.action === "create" ? "add" : row.action);
    setAck(Boolean(row.warningsAcknowledged) || !row.warnings?.length);
    setCurrency(row.currency || currencyDefault);
    setPrice(
      row.priceMinor === null || row.priceMinor === undefined
        ? ""
        : moneyMajorString(Number(row.priceMinor), row.currency || currencyDefault),
    );
    setName(row.name || "");
    setNameAr(row.nameAr || "");
    setCategory(row.category || "");
    setCategoryAr(row.categoryAr || "");
    setDescription(row.description || "");
    setMatch(row.matchMenuItemId || "");
    setVariants(JSON.stringify(row.variants || [], null, 2));
    setAddons(JSON.stringify(row.addons || [], null, 2));
  }, [row.id, row.version, currencyDefault]);
  const warnings = (row.warnings || []).map((warning: string) => warning.replaceAll("_", " "));

  return (
    <form
      className="review-row"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(new FormData(event.currentTarget));
      }}
    >
      <div className="review-row-head">
        <div>
          <strong>
            {row.name || row.category || (lang === "ar" ? "عنصر غير معروف" : "Unrecognized item")}
          </strong>
          <small>
            {lang === "ar" ? "الثقة" : "Confidence"}: {Math.round((row.confidence || 0) * 100)}% ·{" "}
            {row.reviewed
              ? lang === "ar"
                ? "تمت المراجعة"
                : "Reviewed"
              : lang === "ar"
                ? "لم تتم المراجعة"
                : "Needs review"}
          </small>
        </div>
        <Badge kind={row.reviewed ? "success" : row.warnings?.length ? "warning" : "neutral"}>
          {row.action}
        </Badge>
      </div>
      {warnings.length > 0 && (
        <Alert kind="warning">
          <b>{text("warnings")}:</b> {warnings.join(" · ")}
        </Alert>
      )}
      <div className="review-grid">
        <Field label={text("action")}>
          <Select name="action" value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="review">{lang === "ar" ? "بحاجة إلى مراجعة" : "Needs review"}</option>
            <option value="add">{text("add")}</option>
            <option value="update">{text("edit")}</option>
            <option value="deactivate">{text("deactivate")}</option>
            <option value="ignore">{lang === "ar" ? "تجاهل" : "Ignore"}</option>
          </Select>
        </Field>
        <Field label={lang === "ar" ? "المنتج المطابق" : "Matched existing item"}>
          <Select name="matchMenuItemId" value={match} onChange={(e) => setMatch(e.target.value)}>
            <option value="">{lang === "ar" ? "لا يوجد — منتج جديد" : "None — new item"}</option>
            {existingMenuItems.map((x: any) => (
              <option key={x.id} value={x.id}>
                {x.name}
                {x.category ? ` · ${x.category}` : ""} · {String(x.id).slice(0, 8)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={text("itemName")}>
          <Input
            name="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={191}
          />
        </Field>
        <Field label={lang === "ar" ? "الاسم بالعربية" : "Arabic name"}>
          <Input
            name="nameAr"
            value={nameAr}
            onChange={(e) => setNameAr(e.target.value)}
            maxLength={191}
          />
        </Field>
        <Field label={text("category")}>
          <Input
            name="category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            maxLength={191}
          />
        </Field>
        <Field label={lang === "ar" ? "الفئة بالعربية" : "Arabic category"}>
          <Input
            name="categoryAr"
            value={categoryAr}
            onChange={(e) => setCategoryAr(e.target.value)}
            maxLength={191}
          />
        </Field>
        <Field label={`${text("price")} (${currency})`}>
          <Input
            name="price"
            type="number"
            min="0"
            step="0.01"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </Field>
        <Field label={text("currency")}>
          <Input
            name="currency"
            value={currency}
            onChange={(e) => setCurrency(e.target.value.toUpperCase())}
            pattern="[A-Z]{3}"
            maxLength={3}
          />
        </Field>
        <Field label={text("description")}>
          <Input
            name="description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={1000}
          />
        </Field>
        <Field
          label={lang === "ar" ? "الأحجام بصيغة JSON" : "Variants (JSON)"}
          hint='[{"name":"Large","priceMinor":500}]'
        >
          <Textarea
            name="variants"
            value={variants}
            onChange={(e) => setVariants(e.target.value)}
            rows={2}
          />
        </Field>
        <Field
          label={lang === "ar" ? "الإضافات بصيغة JSON" : "Add-ons (JSON)"}
          hint='[{"name":"Extra cheese","priceMinor":250}]'
        >
          <Textarea
            name="addons"
            value={addons}
            onChange={(e) => setAddons(e.target.value)}
            rows={2}
          />
        </Field>
        {warnings.length > 0 && (
          <label className="check-option warning-check review-ack">
            <input
              name="acknowledgeWarnings"
              type="checkbox"
              checked={ack}
              onChange={(e) => setAck(e.target.checked)}
            />
            <span>{text("acknowledge")}</span>
          </label>
        )}
      </div>
      <Button type="submit" loading={busy}>
        <Save size={15} />
        {lang === "ar" ? "حفظ قرار المراجعة" : "Save review decision"}
      </Button>
    </form>
  );
}
