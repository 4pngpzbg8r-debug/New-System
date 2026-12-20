export type MenuStockStatus = "untracked" | "in_stock" | "low_stock" | "out_of_stock";

export interface InventoryStockItem {
  id: string;
  name: string;
  nameAr?: string | null;
  unit: string;
  onHand: number;
  lowStockThreshold: number;
  costPerUnitMinor: number;
  active?: boolean;
}

export interface RecipeLineInput {
  inventoryItemId: string;
  quantityPerServing: number;
  unit: string;
  wastePercent?: number;
  ingredientName?: string;
  ingredientNameAr?: string | null;
}

export interface MenuRecipeRecord {
  id?: string;
  menuItemId: string;
  yieldQuantity?: number;
  wastePercent?: number;
  active?: boolean;
  lines: RecipeLineInput[];
}

export interface ReservedOrderLineInput {
  menuItemId: string;
  quantity: number;
  recipeDeductedAt?: string | null;
  recipeSnapshotLines?: RecipeLineInput[] | null;
  recipeYield?: number;
  recipeWastePercent?: number;
}

export interface InventoryMovementRecord {
  id?: string;
  inventoryItemId: string;
  movementType: string;
  quantityDelta: number;
  unitCostMinor?: number;
  createdAt?: string;
  note?: string | null;
}

export interface MenuItemStockSeed {
  id: string;
  name: string;
  nameAr?: string | null;
  active?: boolean;
}

export interface BottleneckIngredientInfo {
  inventoryItemId: string;
  name: string;
  nameAr?: string | null;
  onHand: number;
  reserved: number;
  available: number;
  unit: string;
  requiredPerServing: number;
  maxServings: number;
}

export interface MenuItemStockInfo {
  menuItemId: string;
  name: string;
  nameAr?: string | null;
  tracked: boolean;
  status: MenuStockStatus;
  producibleCount: number | null;
  reservedCount: number;
  recipeCostMinor: number;
  expectedWasteCostMinor: number;
  bottleneckIngredient: BottleneckIngredientInfo | null;
}

export interface IngredientWasteBreakdown {
  inventoryItemId: string;
  name: string;
  nameAr?: string | null;
  unit: string;
  wasteQty: number;
  damageQty: number;
  lossMinor: number;
}

export interface InventoryWasteSummary {
  wasteQty: number;
  damageQty: number;
  wasteLossMinor: number;
  damageLossMinor: number;
  totalLossMinor: number;
  expectedRecipeWasteMinor: number;
  wasteMovementsCount: number;
  damageMovementsCount: number;
  byIngredient: IngredientWasteBreakdown[];
}

export interface CafeStockStatusResponse {
  generatedAt: string;
  itemsByMenuItemId: Record<string, MenuItemStockInfo>;
  summary: {
    trackedItems: number;
    inStockItems: number;
    lowStockItems: number;
    outOfStockItems: number;
    untrackedItems: number;
  };
  wasteSummary: InventoryWasteSummary;
}

interface UnitSpec {
  group: "mass" | "volume" | "count" | "pack";
  base: number;
}

const UNIT_MAP: Record<string, UnitSpec> = {
  g: { group: "mass", base: 1 },
  gm: { group: "mass", base: 1 },
  gms: { group: "mass", base: 1 },
  gram: { group: "mass", base: 1 },
  grams: { group: "mass", base: 1 },
  "جرام": { group: "mass", base: 1 },
  "جم": { group: "mass", base: 1 },
  kg: { group: "mass", base: 1000 },
  kgs: { group: "mass", base: 1000 },
  kilogram: { group: "mass", base: 1000 },
  kilograms: { group: "mass", base: 1000 },
  "كجم": { group: "mass", base: 1000 },
  "كيلو": { group: "mass", base: 1000 },
  ml: { group: "volume", base: 1 },
  mls: { group: "volume", base: 1 },
  milliliter: { group: "volume", base: 1 },
  millilitre: { group: "volume", base: 1 },
  "مل": { group: "volume", base: 1 },
  l: { group: "volume", base: 1000 },
  lt: { group: "volume", base: 1000 },
  liter: { group: "volume", base: 1000 },
  litre: { group: "volume", base: 1000 },
  "لتر": { group: "volume", base: 1000 },
  piece: { group: "count", base: 1 },
  pieces: { group: "count", base: 1 },
  pc: { group: "count", base: 1 },
  pcs: { group: "count", base: 1 },
  unit: { group: "count", base: 1 },
  units: { group: "count", base: 1 },
  ea: { group: "count", base: 1 },
  each: { group: "count", base: 1 },
  "قطعة": { group: "count", base: 1 },
  "حبة": { group: "count", base: 1 },
  pack: { group: "pack", base: 1 },
  packs: { group: "pack", base: 1 },
  pkg: { group: "pack", base: 1 },
  box: { group: "pack", base: 1 },
  bottle: { group: "pack", base: 1 },
  bag: { group: "pack", base: 1 },
  can: { group: "pack", base: 1 },
  "عبوة": { group: "pack", base: 1 },
  "علبة": { group: "pack", base: 1 },
};

export function normalizeStockUnit(unit: string | null | undefined): string {
  return String(unit || "unit").trim().toLowerCase();
}

export function convertRecipeAmount(
  amount: number,
  fromUnit: string | null | undefined,
  toUnit: string | null | undefined,
): number {
  const safeAmount = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  const fromNorm = normalizeStockUnit(fromUnit);
  const toNorm = normalizeStockUnit(toUnit);
  if (fromNorm === toNorm) return safeAmount;
  const fromSpec = UNIT_MAP[fromNorm];
  const toSpec = UNIT_MAP[toNorm];
  if (fromSpec && toSpec && fromSpec.group === toSpec.group) {
    return (safeAmount * fromSpec.base) / toSpec.base;
  }
  return safeAmount;
}

function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function computeEffectiveLineNeed(
  line: RecipeLineInput,
  recipeYield: number,
  recipeWastePercent: number,
  stockUnit: string,
): { perServing: number; wastePerServing: number } {
  const yieldQty = Number.isFinite(recipeYield) && recipeYield > 0 ? recipeYield : 1;
  const base = convertRecipeAmount(
    Number(line.quantityPerServing || 0) / yieldQty,
    line.unit || stockUnit,
    stockUnit,
  );
  const combinedWastePct = Math.max(
    0,
    Math.min(200, Number(recipeWastePercent || 0) + Number(line.wastePercent || 0)),
  );
  const wastePerServing = base * (combinedWastePct / 100);
  return {
    perServing: base + wastePerServing,
    wastePerServing,
  };
}

export function calculateMenuStockAvailability(params: {
  menuItems: MenuItemStockSeed[];
  inventoryItems: InventoryStockItem[];
  recipes: MenuRecipeRecord[];
  reservedOrderLines?: ReservedOrderLineInput[];
}): {
  itemsByMenuItemId: Record<string, MenuItemStockInfo>;
  summary: CafeStockStatusResponse["summary"];
  reservedByInventoryId: Record<string, number>;
  reservedByMenuItemId: Record<string, number>;
} {
  const inventoryById = new Map<string, InventoryStockItem>();
  for (const inv of params.inventoryItems) {
    if (inv.active === false) continue;
    inventoryById.set(inv.id, inv);
  }

  const recipeByMenuId = new Map<string, MenuRecipeRecord>();
  for (const recipe of params.recipes) {
    if (recipe.active === false) continue;
    if (!recipe.lines || recipe.lines.length === 0) continue;
    recipeByMenuId.set(recipe.menuItemId, recipe);
  }

  const reservedByInventoryId: Record<string, number> = {};
  const reservedByMenuItemId: Record<string, number> = {};

  for (const orderLine of params.reservedOrderLines || []) {
    if (orderLine.recipeDeductedAt) continue;
    const qty = Math.max(0, Number(orderLine.quantity || 0));
    if (qty <= 0) continue;
    reservedByMenuItemId[orderLine.menuItemId] =
      (reservedByMenuItemId[orderLine.menuItemId] || 0) + qty;

    const fallbackRecipe = recipeByMenuId.get(orderLine.menuItemId);
    const linesToUse =
      orderLine.recipeSnapshotLines && orderLine.recipeSnapshotLines.length > 0
        ? orderLine.recipeSnapshotLines
        : fallbackRecipe?.lines || [];
    const yieldQty = orderLine.recipeYield ?? fallbackRecipe?.yieldQuantity ?? 1;
    const wastePct = orderLine.recipeWastePercent ?? fallbackRecipe?.wastePercent ?? 0;

    for (const rLine of linesToUse) {
      const stock = inventoryById.get(rLine.inventoryItemId);
      if (!stock) continue;
      const { perServing } = computeEffectiveLineNeed(rLine, yieldQty, wastePct, stock.unit);
      reservedByInventoryId[stock.id] =
        (reservedByInventoryId[stock.id] || 0) + perServing * qty;
    }
  }

  const itemsByMenuItemId: Record<string, MenuItemStockInfo> = {};
  let trackedItems = 0;
  let inStockItems = 0;
  let lowStockItems = 0;
  let outOfStockItems = 0;
  let untrackedItems = 0;

  for (const item of params.menuItems) {
    const recipe = recipeByMenuId.get(item.id);
    const reservedCount = reservedByMenuItemId[item.id] || 0;

    if (!recipe || !recipe.lines.length) {
      untrackedItems += 1;
      itemsByMenuItemId[item.id] = {
        menuItemId: item.id,
        name: item.name,
        nameAr: item.nameAr ?? null,
        tracked: false,
        status: "untracked",
        producibleCount: null,
        reservedCount,
        recipeCostMinor: 0,
        expectedWasteCostMinor: 0,
        bottleneckIngredient: null,
      };
      continue;
    }

    const yieldQty = Number(recipe.yieldQuantity || 1) > 0 ? Number(recipe.yieldQuantity || 1) : 1;
    const wastePct = Number(recipe.wastePercent || 0);
    let minServings = Number.POSITIVE_INFINITY;
    let bottleneck: BottleneckIngredientInfo | null = null;
    let bottleneckThreshold = 0;
    let recipeCostMinor = 0;
    let expectedWasteCostMinor = 0;
    let validLines = 0;

    for (const line of recipe.lines) {
      const stock = inventoryById.get(line.inventoryItemId);
      if (!stock) {
        validLines += 1;
        minServings = 0;
        bottleneck = {
          inventoryItemId: line.inventoryItemId,
          name: line.ingredientName || "Missing Ingredient",
          nameAr: line.ingredientNameAr ?? null,
          onHand: 0,
          reserved: 0,
          available: 0,
          unit: line.unit || "unit",
          requiredPerServing: Number(line.quantityPerServing || 0),
          maxServings: 0,
        };
        bottleneckThreshold = 0;
        continue;
      }

      const { perServing, wastePerServing } = computeEffectiveLineNeed(
        line,
        yieldQty,
        wastePct,
        stock.unit,
      );
      if (perServing <= 0) continue;
      validLines += 1;

      const onHand = Math.max(0, Number(stock.onHand || 0));
      const reserved = Math.max(0, Number(reservedByInventoryId[stock.id] || 0));
      const available = Math.max(0, onHand - reserved);
      const maxServings = Math.max(0, Math.floor((available + 1e-9) / perServing));

      recipeCostMinor += Math.round(perServing * Number(stock.costPerUnitMinor || 0));
      expectedWasteCostMinor += Math.round(wastePerServing * Number(stock.costPerUnitMinor || 0));

      if (maxServings < minServings) {
        minServings = maxServings;
        bottleneckThreshold = Math.max(0, Number(stock.lowStockThreshold || 0));
        bottleneck = {
          inventoryItemId: stock.id,
          name: stock.name,
          nameAr: stock.nameAr ?? null,
          onHand: roundQty(onHand),
          reserved: roundQty(reserved),
          available: roundQty(available),
          unit: stock.unit,
          requiredPerServing: roundQty(perServing),
          maxServings,
        };
      }
    }

    if (validLines === 0 || !Number.isFinite(minServings)) {
      untrackedItems += 1;
      itemsByMenuItemId[item.id] = {
        menuItemId: item.id,
        name: item.name,
        nameAr: item.nameAr ?? null,
        tracked: false,
        status: "untracked",
        producibleCount: null,
        reservedCount,
        recipeCostMinor: 0,
        expectedWasteCostMinor: 0,
        bottleneckIngredient: null,
      };
      continue;
    }

    trackedItems += 1;
    let status: MenuStockStatus = "in_stock";
    if (minServings <= 0) {
      status = "out_of_stock";
      outOfStockItems += 1;
    } else if (
      minServings <= 5 ||
      (bottleneck && bottleneckThreshold > 0 && bottleneck.available <= bottleneckThreshold)
    ) {
      status = "low_stock";
      lowStockItems += 1;
    } else {
      inStockItems += 1;
    }

    itemsByMenuItemId[item.id] = {
      menuItemId: item.id,
      name: item.name,
      nameAr: item.nameAr ?? null,
      tracked: true,
      status,
      producibleCount: minServings,
      reservedCount,
      recipeCostMinor,
      expectedWasteCostMinor,
      bottleneckIngredient: bottleneck,
    };
  }

  return {
    itemsByMenuItemId,
    summary: {
      trackedItems,
      inStockItems,
      lowStockItems,
      outOfStockItems,
      untrackedItems,
    },
    reservedByInventoryId,
    reservedByMenuItemId,
  };
}

export function calculateInventoryWasteSummary(params: {
  inventoryItems: InventoryStockItem[];
  movements: InventoryMovementRecord[];
  recipes?: MenuRecipeRecord[];
  soldLines?: Array<{ menuItemId: string; quantity: number }>;
}): InventoryWasteSummary {
  const inventoryById = new Map<string, InventoryStockItem>();
  for (const inv of params.inventoryItems) {
    inventoryById.set(inv.id, inv);
  }

  const byIngMap = new Map<string, IngredientWasteBreakdown>();
  let wasteQty = 0;
  let damageQty = 0;
  let wasteLossMinor = 0;
  let damageLossMinor = 0;
  let wasteMovementsCount = 0;
  let damageMovementsCount = 0;

  for (const mv of params.movements) {
    const type = String(mv.movementType || "").toLowerCase();
    if (type !== "waste" && type !== "damage") continue;
    const stock = inventoryById.get(mv.inventoryItemId);
    const absQty = Math.abs(Number(mv.quantityDelta || 0));
    if (absQty <= 0) continue;
    const unitCost = Number(mv.unitCostMinor ?? stock?.costPerUnitMinor ?? 0);
    const lossMinor = Math.round(absQty * unitCost);

    if (type === "waste") {
      wasteQty += absQty;
      wasteLossMinor += lossMinor;
      wasteMovementsCount += 1;
    } else {
      damageQty += absQty;
      damageLossMinor += lossMinor;
      damageMovementsCount += 1;
    }

    const existing = byIngMap.get(mv.inventoryItemId) || {
      inventoryItemId: mv.inventoryItemId,
      name: stock?.name || mv.inventoryItemId,
      nameAr: stock?.nameAr ?? null,
      unit: stock?.unit || "unit",
      wasteQty: 0,
      damageQty: 0,
      lossMinor: 0,
    };
    if (type === "waste") existing.wasteQty = roundQty(existing.wasteQty + absQty);
    else existing.damageQty = roundQty(existing.damageQty + absQty);
    existing.lossMinor += lossMinor;
    byIngMap.set(mv.inventoryItemId, existing);
  }

  let expectedRecipeWasteMinor = 0;
  if (params.recipes?.length && params.soldLines?.length) {
    const recipeByMenuId = new Map<string, MenuRecipeRecord>();
    for (const r of params.recipes) {
      if (r.active !== false) recipeByMenuId.set(r.menuItemId, r);
    }
    for (const sold of params.soldLines) {
      const recipe = recipeByMenuId.get(sold.menuItemId);
      if (!recipe) continue;
      const qty = Math.max(0, Number(sold.quantity || 0));
      if (!qty) continue;
      for (const line of recipe.lines) {
        const stock = inventoryById.get(line.inventoryItemId);
        if (!stock) continue;
        const { wastePerServing } = computeEffectiveLineNeed(
          line,
          recipe.yieldQuantity ?? 1,
          recipe.wastePercent ?? 0,
          stock.unit,
        );
        expectedRecipeWasteMinor += Math.round(
          wastePerServing * qty * Number(stock.costPerUnitMinor || 0),
        );
      }
    }
  }

  const byIngredient = Array.from(byIngMap.values()).sort((a, b) => b.lossMinor - a.lossMinor);

  return {
    wasteQty: roundQty(wasteQty),
    damageQty: roundQty(damageQty),
    wasteLossMinor,
    damageLossMinor,
    totalLossMinor: wasteLossMinor + damageLossMinor,
    expectedRecipeWasteMinor,
    wasteMovementsCount,
    damageMovementsCount,
    byIngredient,
  };
}
