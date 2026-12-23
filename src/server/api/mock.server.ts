import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { calculateCafeCharges, type CafeChargeConfig } from "@/server/domain/cafeCharges";
import { buildBusinessInsights } from "@/server/domain/businessInsights";
import {
  CafeAiInsightsError,
  generateCafeAiInsights,
  type CafeAiInsightsSnapshot,
} from "@/server/domain/cafeAiInsights.server";
import {
  calculateInventoryWasteSummary,
  calculateMenuStockAvailability,
  computeEffectiveLineNeed,
  type CafeStockStatusResponse,
  type InventoryMovementRecord,
  type InventoryStockItem,
  type MenuRecipeRecord,
  type ReservedOrderLineInput,
} from "@/shared/recipeStock";
import {
  extractMenuDocument,
  extractSpreadsheetMenu,
  normalizedMenuName,
  parseMenuText,
} from "@/server/domain/menuParser.server";
import { saveLocalMedia } from "@/server/api/storage.server";
import { json, readJson } from "@/server/http.server";
import {
  STANDALONE_SESSION_COOKIE,
  handleGoogleOAuthSessionExchange,
  handleGoogleOAuthUrlRequest,
  hashPassword,
  isAllowedRequestOrigin,
  parseCookies,
  serializeCookie,
  signStandaloneToken,
  verifyPassword,
  verifyStandaloneToken,
} from "@/server/oauth.server";
import {
  checkMobileOtpSendLimit,
  getConfiguredOwnerPhone,
  isTwilioSmsConfigured,
  normalizeE164Phone,
  sendTwilioMobileOtp,
  verifyStoredMobileOtp,
} from "@/server/mobileOtp.server";
import {
  OWNER_ONLY_PERMISSIONS,
  parseCustomPermissions,
  resolveUserPermissions,
  sanitizeCustomPermissions,
  type CustomPermissionsMap,
  type PermissionKey,
} from "@/shared/permissions";

type Role = "management" | "kids_cashier" | "cafe_cashier";

interface MockUser {
  id: string;
  email: string;
  username: string;
  name: string;
  display_name: string;
  role: Role;
  active: boolean;
  isOwner: boolean;
  passwordHash: string;
  permissions_json?: CustomPermissionsMap | null;
  sessionVersion: number;
  createdAt: string;
}

interface MockStore {
  setupComplete: boolean;
  users: MockUser[];
  tokens: Map<string, string>;
  media: Map<string, { bytes: Uint8Array; contentType: string }>;
  unlockAttempts: Map<string, { count: number; expires: number }>;
  pricing: {
    currency: string;
    timezone: string;
    intervalMinutes: number;
    intervalRates: Array<{ interval: number; priceMinor: number; enabled: boolean }>;
    promotions: any[];
    membershipEnabled: boolean;
    membershipDiscountPercent: number;
    siblingDiscountPercent: number;
    companionFreeCount: number;
    companionFeeMinor: number;
    overtimeGraceMinutes: number;
    overtimeHalfHourMinor: number | null;
    kidsVatEnabled: boolean;
    kidsVatPercent: number;
    version: number;
  };
  cafeSettings: CafeChargeConfig & {
    kidsVatEnabled: boolean;
    kidsVatPercent: number;
    version: number;
  };
  shifts: any[];
  cashMovements: any[];
  tickets: any[];
  ticketSeq: number;
  customers: any[];
  membershipPlans: any[];
  memberships: any[];
  categories: any[];
  menuItems: any[];
  tables: any[];
  layoutMeta?: { locked: boolean; version: number; history: any[] };
  orders: any[];
  payments: any[];
  inventory: any[];
  inventoryMovements: any[];
  recipes: any[];
  stocktakes: any[];
  messages: any[];
  imports: any[];
  audit: any[];
}

declare global {
  var __playpauseMockStore: MockStore | undefined;
}

function createInitialStore(): MockStore {
  const now = new Date().toISOString();
  const catEspresso = randomUUID();
  const catHot = randomUUID();
  const catIced = randomUUID();
  const catFrappe = randomUUID();
  const catShakes = randomUUID();
  const catCold = randomUUID();
  const catDessert = randomUUID();
  const catSnacks = randomUUID();

  // Pre-hashed with scrypt; override anytime via PLAYPAUSE_OWNER_PASSWORD / PLAYPAUSE_ADMIN_PASSWORD.
  const ownerPassEnv = process.env["PLAYPAUSE_OWNER_PASSWORD"]?.trim();
  const adminPassEnv = process.env["PLAYPAUSE_ADMIN_PASSWORD"]?.trim();
  const DEFAULT_OWNER_HASH =
    "scrypt$7f3a9c12e4b80d61a2c5f09e83b74d1a$3dc6aeb96bd99f945fee733d9edd469879d578646c553d2aaf94f34022d128e4";
  const DEFAULT_ADMIN_HASH =
    "scrypt$4c8e1b90f2a75d38c6e0a4b197d2f5e3$197c5eb392a4a118b890d8f6d30c2c45f6ab911f650a379d5f54f0d9a44ba829";

  const ownerUser: MockUser = {
    id: "owner-waelyoussef",
    email: "waelyoussef.com@gmail.com",
    username: "waelyoussef",
    name: "Wael Youssef",
    display_name: "Wael Youssef",
    role: "management",
    active: true,
    isOwner: true,
    passwordHash: ownerPassEnv ? hashPassword(ownerPassEnv) : DEFAULT_OWNER_HASH,
    sessionVersion: 1,
    createdAt: now,
  };

  const adminUser: MockUser = {
    id: "admin-drwael",
    email: "dr.wael@users.playpause.app",
    username: "dr.wael",
    name: "Dr. Wael",
    display_name: "Dr. Wael",
    role: "management",
    active: true,
    isOwner: false,
    passwordHash: adminPassEnv ? hashPassword(adminPassEnv) : DEFAULT_ADMIN_HASH,
    sessionVersion: 1,
    createdAt: now,
  };

  const store: MockStore = {
    setupComplete: true,
    users: [ownerUser, adminUser],
    tokens: new Map(),
    media: new Map(),
    unlockAttempts: new Map(),
    pricing: {
      currency: "EGP",
      timezone: "Africa/Cairo",
      intervalMinutes: 30,
      intervalRates: [
        { interval: 1, priceMinor: 9000, enabled: true },
        { interval: 2, priceMinor: 16000, enabled: true },
        { interval: 3, priceMinor: 22000, enabled: true },
        { interval: 4, priceMinor: 28000, enabled: true },
      ],
      promotions: [],
      membershipEnabled: false,
      membershipDiscountPercent: 15,
      siblingDiscountPercent: 10,
      companionFreeCount: 1,
      companionFeeMinor: 5000,
      overtimeGraceMinutes: 15,
      overtimeHalfHourMinor: 8000,
      kidsVatEnabled: false,
      kidsVatPercent: 14,
      version: 1,
    },
    cafeSettings: {
      serviceEnabled: false,
      servicePercent: 12,
      vatEnabled: false,
      vatPercent: 14,
      kidsVatEnabled: false,
      kidsVatPercent: 14,
      version: 1,
    },
    shifts: [
      {
        id: randomUUID(),
        area: "kids",
        status: "open",
        currency: "EGP",
        openedBy: ownerUser.id,
        openedByUsername: ownerUser.username,
        openedByName: ownerUser.display_name,
        closedBy: null,
        closedByUsername: null,
        closedByName: null,
        openingFloatMinor: 50000,
        expectedMinor: 50000,
        actualMinor: null,
        varianceMinor: null,
        expectedInstapayMinor: 0,
        actualInstapayMinor: null,
        instapayVarianceMinor: null,
        openedAt: now,
        closedAt: null,
      },
      {
        id: randomUUID(),
        area: "cafe",
        status: "open",
        currency: "EGP",
        openedBy: ownerUser.id,
        openedByUsername: ownerUser.username,
        openedByName: ownerUser.display_name,
        closedBy: null,
        closedByUsername: null,
        closedByName: null,
        openingFloatMinor: 50000,
        expectedMinor: 50000,
        actualMinor: null,
        varianceMinor: null,
        expectedInstapayMinor: 0,
        actualInstapayMinor: null,
        instapayVarianceMinor: null,
        openedAt: now,
        closedAt: null,
      },
    ],
    cashMovements: [],
    tickets: [],
    ticketSeq: 1,
    customers: [],
    membershipPlans: [],
    memberships: [],
    categories: [
      {
        id: catEspresso,
        name: "Espresso & Coffee",
        nameAr: "إسبريسو وقهوة",
        sortOrder: 1,
        imageKey: null,
        imageUrl: null,
        active: true,
      },
      {
        id: catHot,
        name: "Hot Drinks",
        nameAr: "مشروبات ساخنة",
        sortOrder: 2,
        imageKey: null,
        imageUrl: null,
        active: true,
      },
      {
        id: catIced,
        name: "Iced Coffee",
        nameAr: "قهوة مثلجة",
        sortOrder: 3,
        imageKey: null,
        imageUrl: null,
        active: true,
      },
      {
        id: catFrappe,
        name: "Frappé",
        nameAr: "فرابيه",
        sortOrder: 4,
        imageKey: null,
        imageUrl: null,
        active: true,
      },
      {
        id: catShakes,
        name: "Milkshakes",
        nameAr: "ميلك شيك",
        sortOrder: 5,
        imageKey: null,
        imageUrl: null,
        active: true,
      },
      {
        id: catCold,
        name: "Mojito & Fresh Juice",
        nameAr: "موهيتو وعصائر طازجة",
        sortOrder: 6,
        imageKey: null,
        imageUrl: null,
        active: true,
      },
      {
        id: catDessert,
        name: "Waffles & Desserts",
        nameAr: "وافل وحلويات",
        sortOrder: 7,
        imageKey: null,
        imageUrl: null,
        active: true,
      },
      {
        id: catSnacks,
        name: "Snacks",
        nameAr: "سناكس",
        sortOrder: 8,
        imageKey: null,
        imageUrl: null,
        active: true,
      },
    ],
    menuItems: [
      {
        id: randomUUID(),
        categoryId: catEspresso,
        category: "Espresso & Coffee",
        name: "Espresso",
        nameAr: "إسبريسو",
        description: "Single or double shot espresso",
        priceMinor: 5500,
        currency: "EGP",
        variants: [
          { name: "Single", priceMinor: 0 },
          { name: "Double", priceMinor: 2000 },
        ],
        addons: [],
        imageKey: null,
        imageUrl: null,
        active: true,
        version: 1,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        categoryId: catEspresso,
        category: "Espresso & Coffee",
        name: "Cappuccino",
        nameAr: "كابتشينو",
        description: "Velvety micro-foam cappuccino",
        priceMinor: 7500,
        currency: "EGP",
        variants: [],
        addons: [
          { name: "Extra Shot", priceMinor: 2000 },
          { name: "Oat Milk", priceMinor: 2500 },
        ],
        imageKey: null,
        imageUrl: null,
        active: true,
        version: 1,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        categoryId: catEspresso,
        category: "Espresso & Coffee",
        name: "Café Latte",
        nameAr: "لاتيه",
        description: "Balanced espresso with steamed milk",
        priceMinor: 8000,
        currency: "EGP",
        variants: [],
        addons: [{ name: "Vanilla Syrup", priceMinor: 1500 }],
        imageKey: null,
        imageUrl: null,
        active: true,
        version: 1,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        categoryId: catHot,
        category: "Hot Drinks",
        name: "Hot Chocolate",
        nameAr: "هوت شوكليت",
        description: "Rich Belgian hot cocoa",
        priceMinor: 8500,
        currency: "EGP",
        variants: [],
        addons: [{ name: "Marshmallows", priceMinor: 1500 }],
        imageKey: null,
        imageUrl: null,
        active: true,
        version: 1,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        categoryId: catIced,
        category: "Iced Coffee",
        name: "Iced Spanish Latte",
        nameAr: "سبانش لاتيه مثلج",
        description: "Chilled espresso with condensed milk",
        priceMinor: 9500,
        currency: "EGP",
        variants: [],
        addons: [],
        imageKey: null,
        imageUrl: null,
        active: true,
        version: 1,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        categoryId: catFrappe,
        category: "Frappé",
        name: "Caramel Frappé",
        nameAr: "كراميل فرابيه",
        description: "Blended iced coffee with caramel drizzle",
        priceMinor: 10500,
        currency: "EGP",
        variants: [],
        addons: [],
        imageKey: null,
        imageUrl: null,
        active: true,
        version: 1,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        categoryId: catShakes,
        category: "Milkshakes",
        name: "Chocolate Milkshake",
        nameAr: "ميلك شيك شوكولاتة",
        description: "Creamy chocolate shake with whipped cream",
        priceMinor: 10000,
        currency: "EGP",
        variants: [],
        addons: [],
        imageKey: null,
        imageUrl: null,
        active: true,
        version: 1,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        categoryId: catCold,
        category: "Mojito & Fresh Juice",
        name: "Classic Mojito",
        nameAr: "موهيتو كلاسيك",
        description: "Mint, lime and sparkling soda",
        priceMinor: 8500,
        currency: "EGP",
        variants: [],
        addons: [],
        imageKey: null,
        imageUrl: null,
        active: true,
        version: 1,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        categoryId: catDessert,
        category: "Waffles & Desserts",
        name: "Belgian Waffle",
        nameAr: "وافل بلجيكي",
        description: "Warm Belgian waffle with chocolate drizzle",
        priceMinor: 11500,
        currency: "EGP",
        variants: [],
        addons: [
          { name: "Nutella", priceMinor: 2500 },
          { name: "Lotus", priceMinor: 2500 },
        ],
        imageKey: null,
        imageUrl: null,
        active: true,
        version: 1,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        categoryId: catDessert,
        category: "Waffles & Desserts",
        name: "Mini Pancakes",
        nameAr: "ميني بانكيك",
        description: "Warm mini pancakes with chocolate drizzle",
        priceMinor: 11000,
        currency: "EGP",
        variants: [],
        addons: [
          { name: "Nutella", priceMinor: 2500 },
          { name: "Lotus", priceMinor: 2500 },
        ],
        imageKey: null,
        imageUrl: null,
        active: true,
        version: 1,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        categoryId: catDessert,
        category: "Waffles & Desserts",
        name: "San Sebastian Cheesecake",
        nameAr: "سان سيباستيان تشيزكيك",
        description: "Creamy Basque burnt cheesecake",
        priceMinor: 12000,
        currency: "EGP",
        variants: [],
        addons: [],
        imageKey: null,
        imageUrl: null,
        active: true,
        version: 1,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        categoryId: catDessert,
        category: "Waffles & Desserts",
        name: "Ice Cream Scoop Duo",
        nameAr: "آيس كريم",
        description: "Two creamy scoops of artisanal gelato",
        priceMinor: 7500,
        currency: "EGP",
        variants: [],
        addons: [],
        imageKey: null,
        imageUrl: null,
        active: true,
        version: 1,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        categoryId: catSnacks,
        category: "Snacks",
        name: "Popcorn Cup",
        nameAr: "فشار",
        description: "Fresh salted or caramel popcorn",
        priceMinor: 4500,
        currency: "EGP",
        variants: [
          { name: "Salted", priceMinor: 0 },
          { name: "Caramel", priceMinor: 1500 },
        ],
        addons: [],
        imageKey: null,
        imageUrl: null,
        active: true,
        version: 1,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        categoryId: catSnacks,
        category: "Snacks",
        name: "Cotton Candy Cloud",
        nameAr: "غزل البنات",
        description: "Fresh spun sugar cotton candy",
        priceMinor: 4000,
        currency: "EGP",
        variants: [],
        addons: [],
        imageKey: null,
        imageUrl: null,
        active: true,
        version: 1,
        updatedAt: now,
      },
    ],
    tables: Array.from({ length: 20 }, (_, i) => {
      const num = i + 1;
      return {
        id: num,
        label: `Table ${num}`,
        sortOrder: num,
        tableNumber: num,
        capacity: num === 15 || num === 20 ? 6 : 4,
        reserved: false,
        posX: null as number | null,
        posY: null as number | null,
        rotation: 0,
        tableType: num === 15 || num === 20 ? "rectangular" : "round",
        statusOverride: null as string | null,
        locked: false,
        reservation: null as any,
        active: true,
        version: 1,
        status: "free",
        activeOrderId: null,
      };
    }),
    layoutMeta: { locked: false, version: 1, history: [] },
    orders: [],
    payments: [],
    inventory: [
      {
        id: randomUUID(),
        name: "Espresso Beans",
        unit: "kg",
        quantity: "8.500",
        reorderLevel: "2.000",
        active: true,
        version: 1,
        category: "Coffee",
        sku: "COF-001",
        supplier: "Roastery Co.",
        description: "",
        costMinor: 65000,
        costCurrency: "EGP",
        imageKey: null,
        imageUrl: null,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        name: "Whole Milk",
        unit: "L",
        quantity: "24.000",
        reorderLevel: "6.000",
        active: true,
        version: 1,
        category: "Dairy",
        sku: "DRY-001",
        supplier: "Fresh Dairy",
        description: "",
        costMinor: 4500,
        costCurrency: "EGP",
        imageKey: null,
        imageUrl: null,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        name: "Popcorn Kernels",
        unit: "kg",
        quantity: "5.000",
        reorderLevel: "2.000",
        active: true,
        version: 1,
        category: "Snacks",
        sku: "SNK-001",
        supplier: "Snack Supply",
        description: "",
        costMinor: 12000,
        costCurrency: "EGP",
        imageKey: null,
        imageUrl: null,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        name: "Cocoa & Syrup",
        unit: "kg",
        quantity: "6.000",
        reorderLevel: "1.500",
        active: true,
        version: 1,
        category: "Flavoring",
        sku: "SYR-001",
        supplier: "Sweet Craft",
        description: "",
        costMinor: 32000,
        costCurrency: "EGP",
        imageKey: null,
        imageUrl: null,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        name: "Waffle & Pancake Mix",
        unit: "kg",
        quantity: "7.500",
        reorderLevel: "2.000",
        active: true,
        version: 1,
        category: "Bakery",
        sku: "BAK-001",
        supplier: "Golden Mill",
        description: "",
        costMinor: 18000,
        costCurrency: "EGP",
        imageKey: null,
        imageUrl: null,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        name: "Sparkling Soda & Mint",
        unit: "L",
        quantity: "14.000",
        reorderLevel: "3.000",
        active: true,
        version: 1,
        category: "Beverages",
        sku: "BEV-001",
        supplier: "Sparkle Supply",
        description: "",
        costMinor: 3500,
        costCurrency: "EGP",
        imageKey: null,
        imageUrl: null,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        name: "Cheesecake Portion",
        unit: "piece",
        quantity: "16.000",
        reorderLevel: "4.000",
        active: true,
        version: 1,
        category: "Desserts",
        sku: "DES-001",
        supplier: "Pastry Kitchen",
        description: "",
        costMinor: 5200,
        costCurrency: "EGP",
        imageKey: null,
        imageUrl: null,
        updatedAt: now,
      },
    ],
    inventoryMovements: [],
    recipes: [],
    stocktakes: [],
    messages: [],
    imports: [],
    audit: [],
  };

  const invByName = (name: string) => store.inventory.find((i) => i.name === name);
  const menuByName = (name: string) => store.menuItems.find((m) => m.name === name);
  const recipeTemplates: Array<{
    menuName: string;
    wastePercent: number;
    lines: Array<{ invName: string; amount: string; unit: string; wastePercent?: number }>;
  }> = [
    {
      menuName: "Espresso",
      wastePercent: 4,
      lines: [{ invName: "Espresso Beans", amount: "18", unit: "g" }],
    },
    {
      menuName: "Cappuccino",
      wastePercent: 5,
      lines: [
        { invName: "Espresso Beans", amount: "18", unit: "g" },
        { invName: "Whole Milk", amount: "180", unit: "ml" },
      ],
    },
    {
      menuName: "Café Latte",
      wastePercent: 5,
      lines: [
        { invName: "Espresso Beans", amount: "18", unit: "g" },
        { invName: "Whole Milk", amount: "220", unit: "ml" },
      ],
    },
    {
      menuName: "Hot Chocolate",
      wastePercent: 5,
      lines: [
        { invName: "Cocoa & Syrup", amount: "35", unit: "g" },
        { invName: "Whole Milk", amount: "220", unit: "ml" },
      ],
    },
    {
      menuName: "Iced Spanish Latte",
      wastePercent: 6,
      lines: [
        { invName: "Espresso Beans", amount: "18", unit: "g" },
        { invName: "Whole Milk", amount: "200", unit: "ml" },
        { invName: "Cocoa & Syrup", amount: "25", unit: "g" },
      ],
    },
    {
      menuName: "Caramel Frappé",
      wastePercent: 6,
      lines: [
        { invName: "Espresso Beans", amount: "16", unit: "g" },
        { invName: "Whole Milk", amount: "180", unit: "ml" },
        { invName: "Cocoa & Syrup", amount: "30", unit: "g" },
      ],
    },
    {
      menuName: "Chocolate Milkshake",
      wastePercent: 6,
      lines: [
        { invName: "Whole Milk", amount: "240", unit: "ml" },
        { invName: "Cocoa & Syrup", amount: "40", unit: "g" },
      ],
    },
    {
      menuName: "Classic Mojito",
      wastePercent: 5,
      lines: [
        { invName: "Sparkling Soda & Mint", amount: "280", unit: "ml" },
        { invName: "Cocoa & Syrup", amount: "15", unit: "g" },
      ],
    },
    {
      menuName: "Belgian Waffle",
      wastePercent: 5,
      lines: [
        { invName: "Waffle & Pancake Mix", amount: "140", unit: "g" },
        { invName: "Cocoa & Syrup", amount: "30", unit: "g" },
      ],
    },
    {
      menuName: "Mini Pancakes",
      wastePercent: 5,
      lines: [
        { invName: "Waffle & Pancake Mix", amount: "120", unit: "g" },
        { invName: "Cocoa & Syrup", amount: "25", unit: "g" },
      ],
    },
    {
      menuName: "San Sebastian Cheesecake",
      wastePercent: 2,
      lines: [
        { invName: "Cheesecake Portion", amount: "1", unit: "piece" },
        { invName: "Cocoa & Syrup", amount: "20", unit: "g" },
      ],
    },
    {
      menuName: "Ice Cream Scoop Duo",
      wastePercent: 4,
      lines: [
        { invName: "Whole Milk", amount: "140", unit: "ml" },
        { invName: "Cocoa & Syrup", amount: "20", unit: "g" },
      ],
    },
    {
      menuName: "Popcorn Cup",
      wastePercent: 5,
      lines: [{ invName: "Popcorn Kernels", amount: "60", unit: "g" }],
    },
    {
      menuName: "Cotton Candy Cloud",
      wastePercent: 8,
      lines: [{ invName: "Cocoa & Syrup", amount: "45", unit: "g" }],
    },
  ];

  for (const tpl of recipeTemplates) {
    const mi = menuByName(tpl.menuName);
    if (!mi) continue;
    const lines = tpl.lines
      .map((line) => {
        const inv = invByName(line.invName);
        if (!inv) return null;
        return {
          inventoryItemId: inv.id,
          name: inv.name,
          amount: line.amount,
          unit: line.unit,
          inventoryUnit: inv.unit,
          wastePercent: line.wastePercent ?? 0,
        };
      })
      .filter(Boolean);
    if (lines.length > 0) {
      store.recipes.push({
        id: randomUUID(),
        menuItemId: mi.id,
        menuItemName: mi.name,
        version: 1,
        wastePercent: tpl.wastePercent,
        notes: null,
        active: true,
        createdAt: now,
        lines,
      });
    }
  }

  return store;
}

function getStore(): MockStore {
  if (!globalThis.__playpauseMockStore) {
    globalThis.__playpauseMockStore = createInitialStore();
  }
  return globalThis.__playpauseMockStore;
}

function issueStandaloneSession(store: MockStore, user: MockUser) {
  const token = signStandaloneToken(user.id, user.sessionVersion);
  store.tokens.set(token, user.id);
  return { access_token: token, refresh_token: token, mode: "standalone" as const };
}

export function createStandaloneSessionForEmail(
  email: string,
): { access_token: string; refresh_token: string; mode: "standalone" } | null {
  const store = getStore();
  const normalized = email.trim().toLowerCase();
  const user = store.users.find((u) => u.active && u.email.toLowerCase() === normalized);
  if (!user) return null;
  return issueStandaloneSession(store, user);
}

function getActor(request: Request, store: MockStore): MockUser | null {
  const header = request.headers.get("Authorization") || "";
  const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const method = request.method.toUpperCase();
  const isMutation = !["GET", "HEAD", "OPTIONS"].includes(method);

  let token = bearer;
  let fromCookie = false;
  if (!token) {
    const cookies = parseCookies(request);
    const cookieToken = cookies[STANDALONE_SESSION_COOKIE]?.trim() || "";
    if (cookieToken) {
      // Enforce same-origin Origin validation on cookie-authenticated mutations.
      if (isMutation && !isAllowedRequestOrigin(request)) return null;
      token = cookieToken;
      fromCookie = true;
    }
  }
  if (!token) return null;

  const mappedUserId = store.tokens.get(token);
  if (mappedUserId) {
    return store.users.find((u) => u.id === mappedUserId && u.active) || null;
  }

  // Stateless HMAC-signed token verification (survives cold starts & multi-instance Cloud Run)
  const verified = verifyStandaloneToken(token);
  if (!verified) return null;
  const user = store.users.find(
    (u) => u.id === verified.userId && u.active && u.sessionVersion === verified.sessionVersion,
  );
  if (!user && fromCookie) return null;
  return user || null;
}

function requireActor(request: Request, store: MockStore, roles?: Role[]): MockUser | Response {
  const actor = getActor(request, store);
  if (!actor) return json({ error: "authentication_required" }, 401);
  if (roles && !roles.includes(actor.role)) return json({ error: "permission_denied" }, 403);
  return actor;
}

function requireActorPermission(
  request: Request,
  store: MockStore,
  required: PermissionKey | ReadonlyArray<PermissionKey>,
): MockUser | Response {
  const actor = getActor(request, store);
  if (!actor) return json({ error: "authentication_required" }, 401);
  if (actor.isOwner) return actor;
  const resolved = resolveUserPermissions(actor.role, actor.isOwner, actor.permissions_json);
  const needed = Array.isArray(required) ? required : [required];
  if (!needed.some((p) => resolved.includes(p))) {
    return json(
      {
        error: "permission_denied",
        message: "You do not have permission to perform this operation.",
      },
      403,
    );
  }
  return actor;
}

function serializeMockUser(u: MockUser) {
  const customPermissions = parseCustomPermissions(u.permissions_json);
  const permissions = resolveUserPermissions(u.role, u.isOwner, u.permissions_json);
  const { passwordHash: _p, ...rest } = u;
  return { ...rest, permissions, customPermissions };
}

function computeTicketQuote(
  store: MockStore,
  durationMinutes: number,
  siblings = 0,
  companions = 1,
  membershipId?: string | null,
) {
  const p = store.pricing;
  const intervals = Math.max(1, Math.ceil(durationMinutes / p.intervalMinutes));
  const sortedRates = [...p.intervalRates]
    .filter((r) => r.enabled)
    .sort((a, b) => a.interval - b.interval);
  const exact = sortedRates.find((r) => r.interval === intervals);
  const childBase = exact ? exact.priceMinor : (sortedRates[0]?.priceMinor ?? 9000) * intervals;
  const siblingDiscount = Math.round(childBase * (p.siblingDiscountPercent / 100));
  const siblingsTotal = siblings * Math.max(0, childBase - siblingDiscount);
  const extraCompanions = Math.max(0, companions - p.companionFreeCount);
  const companionFee = extraCompanions * p.companionFeeMinor;
  const baseMinor = childBase + siblingsTotal + companionFee;
  let discountMinor = 0;
  const applied: any[] = [];
  if (membershipId && p.membershipEnabled) {
    const m = store.memberships.find((x) => x.id === membershipId && x.status === "active");
    if (m) {
      const pct = Number(m.planSnapshot?.discountPercent ?? p.membershipDiscountPercent ?? 0);
      discountMinor = Math.round(baseMinor * (pct / 100));
      if (discountMinor > 0)
        applied.push({ id: m.id, name: m.planName, kind: "membership", discountMinor });
    }
  }
  const subtotalAfterDiscount = Math.max(0, baseMinor - discountMinor);
  const vatEnabled = Boolean(store.cafeSettings.kidsVatEnabled ?? p.kidsVatEnabled);
  const vatPercent = Number(store.cafeSettings.kidsVatPercent ?? p.kidsVatPercent ?? 14);
  const vatMinor = vatEnabled ? Math.round((subtotalAfterDiscount * vatPercent) / 100) : 0;
  const totalMinor = subtotalAfterDiscount + vatMinor;
  return {
    currency: p.currency,
    timezone: p.timezone,
    configVersion: p.version,
    durationMinutes,
    baseMinor,
    discountMinor,
    vatEnabled,
    vatPercent,
    vatMinor,
    totalMinor,
    companionFeeMinor: companionFee,
    applied,
  };
}

function matchPath(pattern: string, path: string): Record<string, string> | null {
  const pParts = pattern.split("/").filter(Boolean);
  const sParts = path.split("/").filter(Boolean);
  if (pParts.length !== sParts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pParts.length; i++) {
    const p = pParts[i]!;
    const s = sParts[i]!;
    if (p.startsWith(":")) params[p.slice(1)] = decodeURIComponent(s);
    else if (p !== s) return null;
  }
  return params;
}

function addAudit(
  store: MockStore,
  actor: MockUser,
  action: string,
  entity: string,
  entityId: string,
  before: any = null,
  after: any = null,
) {
  store.audit.unshift({
    id: randomUUID(),
    actorId: actor.id,
    actorName: actor.display_name,
    actorEmail: actor.email,
    action,
    entity,
    entityId,
    before,
    after,
    createdAt: new Date().toISOString(),
  });
}

export async function handleMockApiRequest(
  method: string,
  path: string,
  request: Request,
): Promise<Response> {
  const store = getStore();
  const url = new URL(request.url);
  const search = url.searchParams;

  // Auth routes
  if (method === "GET" && path === "/api/me") {
    const actor = getActor(request, store);
    if (actor) {
      const customPermissions = parseCustomPermissions(actor.permissions_json);
      const permissions = resolveUserPermissions(actor.role, actor.isOwner, actor.permissions_json);
      return json({
        authenticated: true,
        user: {
          id: actor.id,
          email: actor.email,
          username: actor.username,
          name: actor.display_name,
          role: actor.role,
          isOwner: actor.isOwner,
          permissions,
          customPermissions,
          hasLocalPassword: true,
          authMethod: "local",
          createdAt: actor.createdAt,
        },
      });
    }
    if (!store.setupComplete && store.users.length === 0) {
      return json({ authenticated: false, setupRequired: true });
    }
    return json({ authenticated: false });
  }

  if (method === "GET" && path === "/api/auth/google/url") {
    return handleGoogleOAuthUrlRequest();
  }

  if (method === "POST" && path === "/api/auth/google/session") {
    return handleGoogleOAuthSessionExchange(request);
  }

  if (method === "POST" && path === "/api/auth/setup-owner") {
    if (store.setupComplete || store.users.length > 0) {
      return json({ error: "setup_closed", message: "The owner account already exists." }, 409);
    }
    const body = await readJson(request);
    const username = String(body?.username || "")
      .trim()
      .toLowerCase();
    const displayName = String(body?.displayName || "").trim();
    const password = String(body?.password || "");
    if (!/^[a-z0-9._-]{3,32}$/.test(username) || !displayName || password.length < 8) {
      return json(
        {
          error: "invalid_owner",
          message:
            "Username: 3–32 letters, numbers, dot, dash or underscore. Password: at least 8 characters.",
        },
        400,
      );
    }
    const user: MockUser = {
      id: randomUUID(),
      email: `${username}@users.playpause.app`,
      username,
      name: displayName,
      display_name: displayName,
      role: "management",
      active: true,
      isOwner: true,
      passwordHash: hashPassword(password),
      sessionVersion: Date.now(),
      createdAt: new Date().toISOString(),
    };
    store.users.push(user);
    store.setupComplete = true;
    addAudit(store, user, "owner.setup", "user", user.id, null, { username, displayName });
    return json({ ok: true }, 201);
  }

  if (method === "POST" && path === "/api/auth/login") {
    const body = await readJson(request);
    const login = String(body?.login || "")
      .trim()
      .toLowerCase();
    const compactLogin = login.replace(/\s+/g, "");
    const password = String(body?.password || "");
    const candidates = store.users.filter(
      (u) =>
        u.active &&
        (u.username.toLowerCase() === login ||
          u.username.toLowerCase() === compactLogin ||
          u.email.toLowerCase() === login ||
          u.display_name.toLowerCase() === login),
    );
    const user = candidates.find((u) => verifyPassword(password, u.passwordHash));
    if (!user)
      return json(
        { error: "invalid_credentials", message: "Incorrect username or password." },
        401,
      );
    const session = issueStandaloneSession(store, user);
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    headers.append(
      "Set-Cookie",
      serializeCookie(STANDALONE_SESSION_COOKIE, session.access_token, {
        path: "/",
        maxAge: 7 * 24 * 60 * 60,
        httpOnly: true,
        secure: true,
        sameSite: "None",
      }),
    );
    return new Response(JSON.stringify(session), { status: 200, headers });
  }

  if (method === "POST" && path === "/api/auth/mobile/send") {
    const body = await readJson(request);
    const phone = normalizeE164Phone(body?.phone);
    if (!phone) {
      return json(
        {
          error: "invalid_phone",
          message: "Enter a valid mobile number with country code (e.g. +201012345678).",
        },
        400,
      );
    }
    if (!isTwilioSmsConfigured()) {
      return json(
        {
          error: "sms_not_configured",
          message:
            "Mobile SMS verification is not configured yet. Add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER in Settings > Secrets, or sign in with your username and password.",
        },
        503,
      );
    }
    const ownerPhone = getConfiguredOwnerPhone();
    if (!ownerPhone || ownerPhone !== phone) {
      return json(
        {
          error: "phone_not_authorized",
          message:
            "This mobile number is not assigned to an active PLAYPAUSE account. Set PLAYPAUSE_OWNER_PHONE in Settings > Secrets.",
        },
        403,
      );
    }
    if (!checkMobileOtpSendLimit(`send|${phone}`)) {
      return json(
        {
          error: "otp_rate_limited",
          message: "Too many verification code requests. Wait a few minutes and try again.",
        },
        429,
      );
    }
    const sent = await sendTwilioMobileOtp(phone);
    if (!sent.ok) {
      return json({ error: sent.error, message: sent.message }, sent.status);
    }
    return json({ ok: true, phone });
  }

  if (method === "POST" && path === "/api/auth/mobile/verify") {
    const body = await readJson(request);
    const phone = normalizeE164Phone(body?.phone);
    const code = String(body?.code || "").trim();
    if (!phone) {
      return json(
        {
          error: "invalid_phone",
          message: "Enter a valid mobile number with country code (e.g. +201012345678).",
        },
        400,
      );
    }
    const ownerPhone = getConfiguredOwnerPhone();
    if (!ownerPhone || ownerPhone !== phone) {
      return json(
        {
          error: "phone_not_authorized",
          message: "This mobile number is not assigned to an active PLAYPAUSE account.",
        },
        403,
      );
    }
    const verified = verifyStoredMobileOtp(phone, code);
    if (!verified.ok) {
      return json({ error: verified.error, message: verified.message }, verified.status);
    }
    const owner = store.users.find((u) => u.active && u.isOwner);
    if (!owner) {
      return json({ error: "account_not_authorized", message: "No active owner account." }, 403);
    }
    const session = issueStandaloneSession(store, owner);
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    headers.append(
      "Set-Cookie",
      serializeCookie(STANDALONE_SESSION_COOKIE, session.access_token, {
        path: "/",
        maxAge: 7 * 24 * 60 * 60,
        httpOnly: true,
        secure: true,
        sameSite: "None",
      }),
    );
    return new Response(JSON.stringify(session), { status: 200, headers });
  }

  if (method === "POST" && path === "/api/auth/unlock") {
    const actor = requireActor(request, store);
    if (actor instanceof Response) return actor;
    const now = Date.now();
    const win = store.unlockAttempts.get(actor.id) || { count: 0, expires: now + 5 * 60_000 };
    if (win.expires <= now) {
      win.count = 0;
      win.expires = now + 5 * 60_000;
    }
    win.count += 1;
    store.unlockAttempts.set(actor.id, win);
    if (win.count > 10)
      return json(
        { error: "unlock_rate_limited", message: "Too many unlock attempts. Try again shortly." },
        429,
      );
    const body = await readJson(request);
    const passStr = String(body?.password || "");
    const matched = verifyPassword(passStr, actor.passwordHash);
    if (!matched)
      return json(
        { error: "invalid_unlock_password", message: "Incorrect password for the locked account." },
        401,
      );
    store.unlockAttempts.delete(actor.id);
    addAudit(
      store,
      actor,
      "auth.session_unlocked",
      "user",
      actor.id,
      { locked: true },
      { locked: false },
    );
    return json({ unlocked: true, userId: actor.id });
  }

  if (method === "POST" && path === "/api/logout") {
    const header = request.headers.get("Authorization") || "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (token) store.tokens.delete(token);
    const cookies = parseCookies(request);
    const cookieToken = cookies[STANDALONE_SESSION_COOKIE];
    if (cookieToken) store.tokens.delete(cookieToken);
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    headers.append(
      "Set-Cookie",
      serializeCookie(STANDALONE_SESSION_COOKIE, "", {
        path: "/",
        maxAge: 0,
        httpOnly: true,
        secure: true,
        sameSite: "None",
      }),
    );
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  }

  if (method === "POST" && path === "/api/auth/local-credentials") {
    const actor = requireActor(request, store);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    if (!verifyPassword(String(body?.currentPassword || ""), actor.passwordHash)) {
      return json(
        {
          error: "current_password_required",
          message: "Enter the current password before changing local credentials.",
        },
        403,
      );
    }
    if (body?.displayName) {
      actor.display_name = String(body.displayName).trim();
      actor.name = actor.display_name;
    }
    if (body?.password) actor.passwordHash = hashPassword(String(body.password));
    actor.sessionVersion = Date.now();
    return json({
      ok: true,
      username: actor.username,
      isOwner: actor.isOwner,
      user: serializeMockUser(actor),
    });
  }

  // Bootstrap
  if (method === "GET" && path === "/api/bootstrap") {
    const actor = requireActor(request, store);
    if (actor instanceof Response) return actor;
    const customPermissions = parseCustomPermissions(actor.permissions_json);
    const permissions = resolveUserPermissions(actor.role, actor.isOwner, actor.permissions_json);
    return json({
      user: {
        id: actor.id,
        email: actor.email,
        username: actor.username,
        name: actor.display_name,
        role: actor.role,
        isOwner: actor.isOwner,
        permissions,
        customPermissions,
      },
      membershipEnabled: store.pricing.membershipEnabled,
      cafeCharges: store.cafeSettings,
      pricing: store.pricing,
      shifts: store.shifts,
      tickets: store.tickets.filter((t) => t.status === "active"),
      customers: store.customers,
      membershipPlans: store.membershipPlans,
      memberships: store.memberships,
      menu: {
        categories: [...store.categories]
          .filter((c) => c.active)
          .sort((a, b) => Number(a.sortOrder || 99) - Number(b.sortOrder || 99)),
        items: store.menuItems.filter((i) => i.active),
      },
      orders: store.orders.filter((o) => !["paid", "cancelled", "refunded"].includes(o.status)),
      users: store.users,
      inventory: store.inventory,
      messages: store.messages,
    });
  }

  // Kids tickets & pricing
  if ((method === "GET" || method === "POST") && path === "/api/kids/tickets/preview") {
    const actor = requireActor(request, store, ["management", "kids_cashier"]);
    if (actor instanceof Response) return actor;
    const body = method === "POST" ? await readJson(request) : {};
    const duration = Number(body.durationMinutes ?? search.get("durationMinutes") ?? 60);
    const siblings = Number(body.siblings ?? search.get("siblings") ?? 0);
    const companions = Number(
      body.companionCount ?? body.supervisors ?? search.get("companions") ?? 1,
    );
    const membershipId = body.membershipId ?? search.get("membershipId") ?? null;
    const quote = computeTicketQuote(store, duration, siblings, companions, membershipId);
    return json({ quote, ...quote });
  }

  if (method === "GET" && path === "/api/kids/tickets") {
    const actor = requireActor(request, store, ["management", "kids_cashier"]);
    if (actor instanceof Response) return actor;
    const status = search.get("status") || "active";
    const list =
      status === "all" ? store.tickets : store.tickets.filter((t) => t.status === status);
    return json({ tickets: list });
  }

  if (method === "POST" && path === "/api/kids/tickets") {
    const actor = requireActor(request, store, ["management", "kids_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const openShift = store.shifts.find((s) => s.area === "kids" && s.status === "open");
    if (!openShift)
      return json({ error: "shift_required", message: "Open a Kids Area shift first." }, 409);
    const durationMinutes = Number(body.durationMinutes || 60);
    const siblings = Number(body.siblings || 0);
    const companions = Number(body.companions ?? body.supervisors ?? 1);
    const quote = computeTicketQuote(
      store,
      durationMinutes,
      siblings,
      companions,
      body.membershipId,
    );
    const startedAt = new Date();
    const expectedEndAt = new Date(startedAt.getTime() + durationMinutes * 60_000);
    const num = store.ticketSeq++;
    const paidMinor = Number(body.paidMinor || 0);
    const ticket = {
      id: randomUUID(),
      code: 1000 + num,
      businessDate: startedAt.toISOString().slice(0, 10),
      dailyNumber: num,
      ticketNumber: num,
      invoiceNumber: `KIDS-${startedAt.toISOString().slice(0, 10).replace(/-/g, "")}-${String(num).padStart(4, "0")}`,
      childName: body.childName,
      childAge: body.childAge ?? null,
      parentName: body.parentName || null,
      parentPhone: body.parentPhone || null,
      customerId: body.customerId || null,
      siblings,
      siblingNames: body.siblingNames || [],
      supervisors: companions,
      companionCount: companions,
      durationMinutes,
      startedAt: startedAt.toISOString(),
      expectedEndAt: expectedEndAt.toISOString(),
      checkedOutAt: null,
      expirationNotifiedAt: null,
      overtimeBilledIntervals: 0,
      status: "active",
      baseMinor: quote.baseMinor,
      discountMinor: quote.discountMinor,
      totalMinor: quote.totalMinor,
      paidMinor,
      currency: quote.currency,
      membershipId: body.membershipId || null,
      shiftId: openShift.id,
    };
    store.tickets.unshift(ticket);
    if (paidMinor > 0) {
      store.payments.push({
        id: randomUUID(),
        business_type: "kids_ticket",
        business_id: ticket.id,
        shift_id: openShift.id,
        kind: "payment",
        amountMinor: paidMinor,
        currency: ticket.currency,
        method: body.paymentMethod || "cash",
        createdAt: startedAt.toISOString(),
      });
    }
    addAudit(store, actor, "ticket.created", "ticket", ticket.id, null, {
      childName: ticket.childName,
      totalMinor: ticket.totalMinor,
    });
    return json({ ticket }, 201);
  }

  let params = matchPath("/api/kids/tickets/:id/extend", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store, ["management", "kids_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const ticket = store.tickets.find((t) => t.id === params!.id);
    if (!ticket) return json({ error: "ticket_not_found" }, 404);
    const extraMinutes = Number(body.extraMinutes ?? body.additionalMinutes ?? 30);
    ticket.durationMinutes += extraMinutes;
    ticket.expectedEndAt = new Date(
      new Date(ticket.expectedEndAt).getTime() + extraMinutes * 60_000,
    ).toISOString();
    const q = computeTicketQuote(
      store,
      ticket.durationMinutes,
      ticket.siblings,
      ticket.companionCount,
      ticket.membershipId,
    );
    ticket.baseMinor = q.baseMinor;
    ticket.discountMinor = q.discountMinor;
    ticket.totalMinor = Math.max(ticket.totalMinor, q.totalMinor);
    return json({ ticket });
  }

  params = matchPath("/api/kids/tickets/:id/adjust-duration", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store, ["management", "kids_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const ticket = store.tickets.find((t) => t.id === params!.id);
    if (!ticket || ticket.status !== "active")
      return json(
        { error: "ticket_not_active", message: "Only an active ticket can be adjusted." },
        409,
      );
    const deltaMinutes = Number(body?.deltaMinutes || 0);
    if (!Number.isInteger(deltaMinutes) || deltaMinutes === 0 || deltaMinutes % 30 !== 0) {
      return json(
        {
          error: "invalid_duration_adjustment",
          message: "Duration adjustment must be a non-zero 30-minute increment.",
        },
        400,
      );
    }
    const originalDurationMinutes = Number(ticket.durationMinutes);
    const revisedDurationMinutes = originalDurationMinutes + deltaMinutes;
    if (revisedDurationMinutes < 30 || revisedDurationMinutes > 24 * 60) {
      return json(
        {
          error: "duration_limit",
          message: "Ticket duration must stay between 30 minutes and 24 hours.",
        },
        400,
      );
    }
    const q = computeTicketQuote(
      store,
      revisedDurationMinutes,
      ticket.siblings || 0,
      ticket.companionCount ?? 1,
      ticket.membershipId,
    );
    const originalTotalMinor = Number(ticket.totalMinor);
    const paidMinor = Number(ticket.paidMinor || 0);
    const revisedTotalMinor =
      deltaMinutes > 0 ? Math.max(originalTotalMinor, q.totalMinor) : q.totalMinor;
    const refundDueMinor = Math.max(0, paidMinor - revisedTotalMinor);
    const remainingDueMinor = Math.max(0, revisedTotalMinor - paidMinor);

    if (body?.preview) {
      return json({
        preview: true,
        ticketId: ticket.id,
        originalDurationMinutes,
        revisedDurationMinutes,
        deltaMinutes,
        originalTotalMinor,
        revisedTotalMinor,
        paidMinor,
        refundDueMinor,
        remainingDueMinor,
        currency: ticket.currency,
        requiresRefundConfirmation: refundDueMinor > 0,
        managerRequiredForRefund: refundDueMinor > 0,
      });
    }

    if (deltaMinutes < 0 && actor.role !== "management" && paidMinor > 0 && !body?.preview) {
      return json(
        {
          error: "manager_authorization_required",
          message:
            "Manager authorization is required to reduce paid session duration. Submit an approval request.",
        },
        403,
      );
    }

    if (refundDueMinor > 0) {
      if (!body?.confirmRefund) {
        return json(
          {
            error: "refund_confirmation_required",
            message:
              "Explicit refund confirmation is required before reducing paid session duration.",
            details: {
              originalTotalMinor,
              revisedTotalMinor,
              paidMinor,
              refundDueMinor,
              remainingDueMinor,
            },
          },
          409,
        );
      }
      if (actor.role !== "management") {
        return json(
          {
            error: "manager_authorization_required",
            message:
              "Manager authorization is required to issue a refund when reducing paid session duration.",
          },
          403,
        );
      }
      const refundMethod = ["cash", "instapay", "card", "other"].includes(body?.refundMethod)
        ? body.refundMethod
        : "cash";
      store.payments.push({
        id: randomUUID(),
        business_type: "kids_ticket",
        business_id: ticket.id,
        shift_id: ticket.shiftId,
        kind: "refund",
        amountMinor: refundDueMinor,
        currency: ticket.currency,
        method: refundMethod,
        createdAt: new Date().toISOString(),
      });
      ticket.paidMinor = paidMinor - refundDueMinor;
    }

    ticket.durationMinutes = revisedDurationMinutes;
    ticket.expectedEndAt = new Date(
      new Date(ticket.expectedEndAt).getTime() + deltaMinutes * 60_000,
    ).toISOString();
    ticket.baseMinor = q.baseMinor;
    ticket.discountMinor = q.discountMinor;
    ticket.totalMinor = revisedTotalMinor;
    addAudit(
      store,
      actor,
      "ticket.duration_adjusted",
      "ticket",
      ticket.id,
      { durationMinutes: originalDurationMinutes, totalMinor: originalTotalMinor, paidMinor },
      {
        durationMinutes: revisedDurationMinutes,
        totalMinor: revisedTotalMinor,
        paidMinor: ticket.paidMinor,
        deltaMinutes,
        refundedMinor: refundDueMinor,
        reason: body?.reason || null,
      },
    );
    return json({
      ticket,
      originalDurationMinutes,
      revisedDurationMinutes,
      originalTotalMinor,
      revisedTotalMinor,
      refundedMinor: refundDueMinor,
      remainingDueMinor,
    });
  }

  params = matchPath("/api/kids/tickets/:id/checkout", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store, ["management", "kids_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const ticket = store.tickets.find((t) => t.id === params!.id);
    if (!ticket) return json({ error: "ticket_not_found" }, 404);
    const payMinor = Number(body.paymentMinor ?? Math.max(0, ticket.totalMinor - ticket.paidMinor));
    ticket.paidMinor += payMinor;
    ticket.status = "checked_out";
    ticket.checkedOutAt = new Date().toISOString();
    if (payMinor > 0) {
      store.payments.push({
        id: randomUUID(),
        business_type: "kids_ticket",
        business_id: ticket.id,
        shift_id: ticket.shiftId,
        kind: "payment",
        amountMinor: payMinor,
        currency: ticket.currency,
        method: body.paymentMethod || "cash",
        createdAt: new Date().toISOString(),
      });
    }
    addAudit(store, actor, "ticket.checked_out", "ticket", ticket.id);
    return json({ ticket });
  }

  params = matchPath("/api/kids/tickets/:id/refund", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const ticket = store.tickets.find((t) => t.id === params!.id);
    if (!ticket) return json({ error: "ticket_not_found" }, 404);
    const amount = Number(body.amountMinor || 0);
    ticket.status = "refunded";
    if (amount > 0) {
      store.payments.push({
        id: randomUUID(),
        business_type: "kids_ticket",
        business_id: ticket.id,
        shift_id: ticket.shiftId,
        kind: "refund",
        amountMinor: amount,
        currency: ticket.currency,
        method: body.method || "cash",
        createdAt: new Date().toISOString(),
      });
    }
    return json({ ticket });
  }

  params = matchPath("/api/kids/tickets/:id", path);
  if (method === "GET" && params) {
    const actor = requireActor(request, store, ["management", "kids_cashier"]);
    if (actor instanceof Response) return actor;
    const ticket = store.tickets.find((t) => t.id === params!.id);
    if (!ticket) return json({ error: "ticket_not_found" }, 404);
    return json({ ticket });
  }

  if (method === "POST" && path === "/api/kids/overtime/sweep") {
    const actor = requireActor(request, store, ["management", "kids_cashier"]);
    if (actor instanceof Response) return actor;
    return json({ eventCount: 0 });
  }

  if (method === "PUT" && path === "/api/kids/pricing") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    store.pricing = { ...store.pricing, ...body, version: store.pricing.version + 1 };
    addAudit(store, actor, "pricing.updated", "pricing", "1");
    return json({ config: store.pricing });
  }

  // Customers & Memberships
  if (method === "GET" && path === "/api/customers") {
    const actor = requireActor(request, store, ["management", "kids_cashier"]);
    if (actor instanceof Response) return actor;
    return json({ customers: store.customers });
  }
  if (method === "POST" && path === "/api/customers") {
    const actor = requireActor(request, store, ["management", "kids_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const customer = {
      id: randomUUID(),
      name: body.name,
      phone: body.phone || null,
      email: body.email || null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    store.customers.unshift(customer);
    return json({ customer }, 201);
  }
  if (method === "GET" && path === "/api/memberships") {
    const actor = requireActor(request, store, ["management", "kids_cashier"]);
    if (actor instanceof Response) return actor;
    return json({
      enabled: store.pricing.membershipEnabled,
      plans: store.membershipPlans,
      memberships: store.memberships,
    });
  }
  if (method === "POST" && path === "/api/membership-plans") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const plan = { id: randomUUID(), ...body, version: 1 };
    store.membershipPlans.push(plan);
    return json({ plan }, 201);
  }
  params = matchPath("/api/membership-plans/:id", path);
  if (method === "PUT" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const idx = store.membershipPlans.findIndex((p) => p.id === params!.id);
    if (idx < 0) return json({ error: "plan_not_found" }, 404);
    store.membershipPlans[idx] = {
      ...store.membershipPlans[idx],
      ...(body.plan || body),
      version: (store.membershipPlans[idx].version || 1) + 1,
    };
    return json({ plan: store.membershipPlans[idx] });
  }
  if (method === "POST" && path === "/api/memberships") {
    const actor = requireActor(request, store, ["management", "kids_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const customer = store.customers.find((c) => c.id === body.customerId);
    const plan = store.membershipPlans.find((p) => p.id === body.planId);
    if (!customer || !plan) return json({ error: "invalid_membership" }, 400);
    const now = new Date();
    const expires = new Date(now.getTime() + plan.validityDays * 86_400_000);
    const membership = {
      id: randomUUID(),
      customerId: customer.id,
      customerName: customer.name,
      planId: plan.id,
      planName: plan.name,
      startsAt: now.toISOString(),
      expiresAt: expires.toISOString(),
      status: "active",
      usesCount: 0,
      usageLimit: plan.usageLimit ?? null,
      version: 1,
      planSnapshot: plan,
    };
    store.memberships.unshift(membership);
    return json({ membership }, 201);
  }
  params = matchPath("/api/memberships/:id/status", path);
  if (method === "PATCH" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const m = store.memberships.find((x) => x.id === params!.id);
    if (!m) return json({ error: "membership_not_found" }, 404);
    m.status = body.status || m.status;
    m.version = (m.version || 1) + 1;
    return json({ membership: m });
  }

  // Media uploads & serving (preview/mock mode)
  if (method === "POST" && path === "/api/uploads/images") {
    const actor = requireActor(request, store, ["management", "kids_cashier"]);
    if (actor instanceof Response) return actor;
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return json({ error: "invalid_image_upload" }, 400);
    }
    const file = form.get("file");
    const kind = form.get("kind");
    const isBlobLike =
      file != null &&
      typeof file === "object" &&
      typeof (file as Blob).arrayBuffer === "function" &&
      typeof (file as Blob).size === "number";
    if (!isBlobLike || (kind !== "inventory" && kind !== "menu" && kind !== "membership")) {
      return json({ error: "image_and_kind_required" }, 400);
    }
    const uploadBlob = file as Blob;
    if (kind !== "membership" && actor.role !== "management")
      return json({ error: "permission_denied" }, 403);
    if (uploadBlob.size > 8 * 1024 * 1024)
      return json(
        { error: "image_too_large", message: "Product photos are limited to 8 MiB." },
        413,
      );
    const bytes = new Uint8Array(await uploadBlob.arrayBuffer());
    let actual: { mime: string; ext: string } | null = null;
    if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b))
      actual = { mime: "image/png", ext: "png" };
    else if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
      actual = { mime: "image/jpeg", ext: "jpg" };
    else if (
      bytes.length >= 12 &&
      bytes[0] === 82 &&
      bytes[1] === 73 &&
      bytes[2] === 70 &&
      bytes[3] === 70 &&
      bytes[8] === 87 &&
      bytes[9] === 69 &&
      bytes[10] === 66 &&
      bytes[11] === 80
    )
      actual = { mime: "image/webp", ext: "webp" };
    const declaredType = (uploadBlob.type || "").trim().toLowerCase();
    const declaredOk =
      !declaredType ||
      declaredType === "application/octet-stream" ||
      declaredType === actual?.mime ||
      (declaredType === "image/jpg" && actual?.mime === "image/jpeg") ||
      declaredType.startsWith("image/");
    if (!actual || !declaredOk) {
      return json(
        { error: "unsupported_image", message: "Use a valid PNG, JPEG or WebP photo." },
        400,
      );
    }
    const imageKey = `playpause/${kind}/${randomUUID()}.${actual.ext}`;
    store.media.set(imageKey, { bytes, contentType: actual.mime });
    saveLocalMedia(imageKey, bytes, actual.mime);
    return json(
      {
        imageKey,
        imageUrl: `/api/public/media/${imageKey}`,
        contentType: actual.mime,
        bytes: uploadBlob.size,
      },
      201,
    );
  }
  if (method === "GET" && path.startsWith("/api/media/")) {
    const key = decodeURIComponent(path.slice("/api/media/".length));
    const entry = store.media.get(key);
    if (!entry) return json({ error: "media_not_found" }, 404);
    return new Response(new Uint8Array(entry.bytes), {
      status: 200,
      headers: {
        "Content-Type": entry.contentType,
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  // Menu
  if (method === "GET" && path === "/api/menu") {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const includeInactive = actor.role === "management" && search.get("includeInactive") === "true";
    const cats = (includeInactive ? store.categories : store.categories.filter((c) => c.active))
      .slice()
      .sort((a, b) => Number(a.sortOrder || 99) - Number(b.sortOrder || 99));
    return json({
      categories: cats,
      items: includeInactive ? store.menuItems : store.menuItems.filter((i) => i.active),
    });
  }
  if (method === "POST" && path === "/api/menu/categories") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const imageKey = body.imageKey || null;
    const category = {
      id: randomUUID(),
      name: body.name,
      nameAr: body.nameAr || null,
      sortOrder: Number(body.sortOrder || 0),
      imageKey,
      imageUrl: imageKey ? `/api/public/media/${imageKey}` : null,
      active: true,
    };
    store.categories.push(category);
    addAudit(store, actor, "menu.category_created", "menu_category", category.id, null, category);
    return json({ category }, 201);
  }
  params = matchPath("/api/menu/categories/:id", path);
  if ((method === "PATCH" || method === "PUT") && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const idx = store.categories.findIndex((c) => c.id === params!.id);
    if (idx < 0) return json({ error: "category_not_found" }, 404);
    const current = store.categories[idx];
    const nextImageKey =
      body.imageKey === undefined ? (current.imageKey ?? null) : body.imageKey || null;
    const updated = {
      ...current,
      name: body.name !== undefined ? String(body.name).trim() : current.name,
      nameAr:
        body.nameAr !== undefined
          ? body.nameAr
            ? String(body.nameAr).trim()
            : null
          : current.nameAr,
      sortOrder: body.sortOrder !== undefined ? Number(body.sortOrder) : current.sortOrder,
      active: body.active !== undefined ? Boolean(body.active) : current.active,
      imageKey: nextImageKey,
      imageUrl: nextImageKey ? `/api/public/media/${nextImageKey}` : null,
    };
    store.categories[idx] = updated;
    addAudit(
      store,
      actor,
      "menu.category_updated",
      "menu_category",
      updated.id,
      { name: current.name, imageKey: current.imageKey },
      { name: updated.name, imageKey: updated.imageKey },
    );
    return json({ category: updated });
  }
  if (method === "POST" && path === "/api/menu/items") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const cat = store.categories.find((c) => c.id === body.categoryId);
    const imageKey = body.imageKey || null;
    const item = {
      id: randomUUID(),
      ...body,
      category: cat?.name || "Menu",
      imageKey,
      imageUrl: imageKey ? `/api/public/media/${imageKey}` : null,
      version: 1,
      updatedAt: new Date().toISOString(),
    };
    store.menuItems.push(item);
    addAudit(store, actor, "menu.item_created", "menu_item", item.id, null, {
      name: item.name,
      priceMinor: item.priceMinor,
    });
    return json({ item }, 201);
  }
  params = matchPath("/api/menu/items/:id", path);
  if ((method === "PATCH" || method === "PUT") && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const idx = store.menuItems.findIndex((i) => i.id === params!.id);
    if (idx < 0) return json({ error: "menu_item_not_found" }, 404);
    const current = store.menuItems[idx];
    const patch = body?.item && typeof body.item === "object" ? body.item : body;
    const nextCategoryId = patch.categoryId ?? current.categoryId;
    const cat = store.categories.find((c) => c.id === nextCategoryId);
    const nextImageKey =
      patch.imageKey === undefined ? (current.imageKey ?? null) : patch.imageKey || null;
    const updated = {
      ...current,
      ...patch,
      id: current.id,
      categoryId: nextCategoryId,
      category: cat?.name || current.category,
      imageKey: nextImageKey,
      imageUrl: nextImageKey ? `/api/public/media/${nextImageKey}` : null,
      version: (current.version || 1) + 1,
      updatedAt: new Date().toISOString(),
    };
    store.menuItems[idx] = updated;
    addAudit(
      store,
      actor,
      "menu.item_updated",
      "menu_item",
      updated.id,
      { name: current.name, priceMinor: current.priceMinor, imageKey: current.imageKey },
      { name: updated.name, priceMinor: updated.priceMinor, imageKey: updated.imageKey },
    );
    return json({ item: updated });
  }
  if (method === "GET" && path === "/api/menu/source-pdf") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const candidates = [
      join(process.cwd(), "src/images/OUR NEW MENU.pdf"),
      join(process.cwd(), "public/assets/OUR NEW MENU.pdf"),
    ];
    const found = candidates.find((p) => existsSync(p));
    if (!found) {
      return json(
        {
          error: "source_menu_unavailable",
          message: "The supplied source PDF was not included in this deployment.",
        },
        404,
      );
    }
    const bytes = await readFile(found);
    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'inline; filename="OUR NEW MENU.pdf"',
        "Cache-Control": "private, max-age=300",
      },
    });
  }
  if (method === "GET" && path === "/api/menu/imports") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    return json({ imports: store.imports });
  }
  if (method === "POST" && path === "/api/menu/imports") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return json(
        { error: "invalid_menu_upload", message: "Upload a PDF, Excel, or CSV file." },
        400,
      );
    }
    const file = form.get("file");
    const currency = String(form.get("currency") || store.pricing.currency || "EGP")
      .trim()
      .toUpperCase();
    const isBlob =
      file != null && typeof file === "object" && typeof (file as Blob).arrayBuffer === "function";
    if (!isBlob) {
      return json(
        { error: "menu_file_required", message: "Choose a PDF, Excel, or CSV file." },
        400,
      );
    }
    const uploadFile = file as File;
    if (uploadFile.size > 32 * 1024 * 1024) {
      return json(
        { error: "menu_file_too_large", message: "Menu files are limited to 32 MiB." },
        413,
      );
    }
    const filename = String(uploadFile.name || "menu.pdf");
    const ext = filename.toLowerCase().split(".").pop() || "";
    const bytes = new Uint8Array(await uploadFile.arrayBuffer());
    const sha = createHash("sha256").update(bytes).digest("hex");

    let candidates: ReturnType<typeof parseMenuText> = [];
    let summary: Record<string, any> = {
      pageCount: 1,
      candidateCount: 0,
      pricedCandidates: 0,
      uncertainCandidates: 0,
      possibleRemovals: 0,
      unreadablePages: [],
      ocrUsed: false,
      ocrAvailable: true,
      textExtractor: ext || "pdf",
      parseError: null,
    };
    try {
      if (
        ["xlsx", "xls", "csv"].includes(ext) ||
        /spreadsheet|excel|csv/i.test(uploadFile.type || "")
      ) {
        const res = extractSpreadsheetMenu(bytes, currency);
        candidates = res.candidates;
        summary = {
          ...summary,
          method: "spreadsheet",
          pages: res.sheetCount,
          pageCount: res.sheetCount,
          textExtractor: "xlsx-sheet",
        };
      } else {
        const isPlainText = ext === "txt" || /^text\/plain/i.test(uploadFile.type || "");
        const extracted = await extractMenuDocument(bytes, isPlainText, undefined, currency);
        candidates =
          extracted.candidates && extracted.candidates.length > 0
            ? extracted.candidates
            : parseMenuText(extracted.text, currency);
        summary = {
          ...summary,
          method: extracted.textExtractor,
          pages: extracted.pageCount,
          pageCount: extracted.pageCount,
          unreadablePages: extracted.unreadablePages,
          ocrApplied: extracted.ocrUsed,
          ocrUsed: extracted.ocrUsed,
          ocrAvailable: extracted.ocrAvailable,
          textExtractor: extracted.textExtractor,
        };
      }
    } catch (error: any) {
      return json(
        {
          error: "menu_file_unparseable",
          message:
            error?.message ||
            "Could not extract menu items from this file. Check that the PDF is readable or use an Excel/CSV sheet.",
        },
        422,
      );
    }

    if (!candidates.length) {
      return json(
        {
          error: "menu_no_items_detected",
          message:
            "No menu items with prices were detected in this file. Try a clearer PDF or Excel (.xlsx / .csv) with Name, Category, and Price columns.",
        },
        422,
      );
    }

    const importId = randomUUID();
    const importItems = candidates.map((cand) => {
      const candNorm = normalizedMenuName(cand.name);
      const catNorm = normalizedMenuName(cand.category || "");
      const sameName = store.menuItems.filter((m) => normalizedMenuName(m.name) === candNorm);
      const existing =
        sameName.find((m) => normalizedMenuName(m.category || "") === catNorm) ||
        (sameName.length === 1 ? sameName[0] : undefined);
      const warnings = [...(cand.warnings || [])];
      const hasPrice = cand.priceMinor != null && Number.isSafeInteger(cand.priceMinor);
      const reviewed = hasPrice && warnings.length === 0;
      return {
        id: randomUUID(),
        name: cand.name,
        nameAr: cand.nameAr || null,
        category: cand.category || "Uncategorized",
        categoryAr: cand.categoryAr || null,
        description: cand.description || null,
        priceMinor: cand.priceMinor,
        currency: cand.currency || currency,
        variants: cand.variants || [],
        addons: [],
        action: hasPrice ? (existing ? "update" : "add") : "review",
        matchMenuItemId: existing?.id || null,
        confidence: cand.confidence,
        warnings,
        warningsAcknowledged: warnings.length === 0,
        reviewed,
        reviewedBy: reviewed ? actor.id : null,
        reviewedAt: reviewed ? new Date().toISOString() : null,
        version: 1,
      };
    });

    summary = {
      ...summary,
      candidateCount: importItems.length,
      pricedCandidates: importItems.filter((x) => x.priceMinor != null).length,
      uncertainCandidates: importItems.filter(
        (x) => (x.warnings || []).length > 0 || x.priceMinor == null,
      ).length,
    };

    const draftRecord = {
      id: importId,
      filename,
      sourceSha256: sha,
      status: "draft",
      extractedCount: importItems.length,
      summary,
      version: 1,
      createdAt: new Date().toISOString(),
      createdBy: actor.id,
      createdByName: actor.display_name,
      confirmedAt: null,
      confirmedBy: null,
      confirmedByName: null,
      items: importItems,
    };
    store.imports.unshift(draftRecord);
    addAudit(store, actor, "menu.import_created", "menu_import", importId, null, {
      filename,
      extractedCount: importItems.length,
    });
    return json({ import: draftRecord }, 201);
  }
  params = matchPath("/api/menu/imports/:id", path);
  if (method === "GET" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const imp = store.imports.find((x) => x.id === params!.id);
    if (!imp) return json({ error: "import_not_found" }, 404);
    return json({ import: imp });
  }
  params = matchPath("/api/menu/imports/:id/items/:itemId", path);
  if (method === "PATCH" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const imp = store.imports.find((x) => x.id === params!.id);
    if (!imp) return json({ error: "import_not_found" }, 404);
    const row = (imp.items || []).find((x: any) => x.id === params!.itemId);
    if (!row) return json({ error: "import_item_not_found" }, 404);
    const body = await readJson(request);
    Object.assign(row, {
      action: body.action === "create" ? "add" : (body.action ?? row.action),
      matchMenuItemId:
        body.matchMenuItemId !== undefined ? body.matchMenuItemId : row.matchMenuItemId,
      name: body.name !== undefined ? String(body.name).trim() : row.name,
      nameAr: body.nameAr !== undefined ? body.nameAr : row.nameAr,
      category: body.category !== undefined ? String(body.category).trim() : row.category,
      categoryAr: body.categoryAr !== undefined ? body.categoryAr : row.categoryAr,
      description: body.description !== undefined ? body.description : row.description,
      priceMinor: body.priceMinor !== undefined ? body.priceMinor : row.priceMinor,
      currency: body.currency !== undefined ? body.currency : row.currency,
      variants: Array.isArray(body.variants) ? body.variants : row.variants,
      addons: Array.isArray(body.addons) ? body.addons : row.addons,
      warnings: body.acknowledgeWarnings ? [] : row.warnings,
      warningsAcknowledged: Boolean(body.acknowledgeWarnings || !(row.warnings || []).length),
      reviewed: true,
      reviewedBy: actor.id,
      reviewedAt: new Date().toISOString(),
      version: (row.version || 1) + 1,
    });
    imp.version = (imp.version || 1) + 1;
    return json({ item: row, import: imp });
  }
  params = matchPath("/api/menu/imports/:id/bulk-approve", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const imp = store.imports.find((x) => x.id === params!.id);
    if (!imp) return json({ error: "import_not_found" }, 404);
    const nowIso = new Date().toISOString();
    for (const row of imp.items || []) {
      if (row.priceMinor == null) {
        row.action = "ignore";
      } else if (row.action === "review" || row.action === "create") {
        row.action = row.matchMenuItemId ? "update" : "add";
      }
      row.warningsAcknowledged = true;
      row.reviewed = true;
      row.reviewedBy = actor.id;
      row.reviewedAt = nowIso;
    }
    imp.version = (imp.version || 1) + 1;
    return json({ import: imp });
  }
  params = matchPath("/api/menu/imports/:id/confirm", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const imp = store.imports.find((x) => x.id === params!.id);
    if (!imp) return json({ error: "import_not_found" }, 404);
    if (imp.status !== "draft") return json({ error: "import_not_draft" }, 409);
    const body = await readJson(request);
    const nowIso = new Date().toISOString();
    let createdCount = 0;
    let updatedCount = 0;
    let ignoredCount = 0;
    let deactivatedCount = 0;

    const ensureCat = (catName: string, catNameAr: string | null) => {
      const normalized = (catName || "Uncategorized").trim() || "Uncategorized";
      const targetNorm = normalizedMenuName(normalized);
      let cat = store.categories.find((c) => normalizedMenuName(c.name) === targetNorm);
      if (!cat) {
        cat = {
          id: randomUUID(),
          name: normalized,
          nameAr: catNameAr || null,
          sortOrder: store.categories.length + 1,
          imageKey: null,
          imageUrl: null,
          active: true,
        };
        store.categories.push(cat);
      } else {
        if (!cat.active) cat.active = true;
        if (catNameAr && !cat.nameAr) cat.nameAr = catNameAr;
      }
      return cat;
    };

    for (const row of imp.items || []) {
      let action = row.action === "create" ? "add" : row.action;
      if (body.autoApproveValid && action === "review") {
        action = row.priceMinor != null ? (row.matchMenuItemId ? "update" : "add") : "ignore";
      }
      if (action === "ignore" || row.priceMinor == null) {
        ignoredCount += 1;
        continue;
      }
      if (action === "deactivate" && row.matchMenuItemId) {
        const existing = store.menuItems.find((m) => m.id === row.matchMenuItemId);
        if (existing) {
          existing.active = false;
          deactivatedCount += 1;
        }
        continue;
      }
      const cat = ensureCat(row.category, row.categoryAr || null);
      if (action === "update" && row.matchMenuItemId) {
        const existing = store.menuItems.find((m) => m.id === row.matchMenuItemId);
        if (existing) {
          existing.categoryId = cat.id;
          existing.category = cat.name;
          existing.name = row.name;
          if (row.nameAr) existing.nameAr = row.nameAr;
          if (row.description !== undefined && row.description !== null)
            existing.description = row.description;
          existing.priceMinor = Number(row.priceMinor);
          existing.currency = row.currency || store.pricing.currency;
          if (Array.isArray(row.variants) && row.variants.length) existing.variants = row.variants;
          if (Array.isArray(row.addons) && row.addons.length) existing.addons = row.addons;
          existing.active = true;
          existing.version = (existing.version || 1) + 1;
          existing.updatedAt = nowIso;
          updatedCount += 1;
          continue;
        }
      }
      // Create new item (or upsert by normalized name + category)
      const rowNorm = normalizedMenuName(String(row.name || ""));
      const catNorm = normalizedMenuName(cat.name);
      const dup = store.menuItems.find(
        (m) =>
          normalizedMenuName(m.name) === rowNorm &&
          normalizedMenuName(m.category || "") === catNorm,
      );
      if (dup) {
        dup.categoryId = cat.id;
        dup.category = cat.name;
        dup.priceMinor = Number(row.priceMinor);
        if (row.nameAr) dup.nameAr = row.nameAr;
        if (row.description) dup.description = row.description;
        if (Array.isArray(row.variants) && row.variants.length) dup.variants = row.variants;
        dup.active = true;
        dup.version = (dup.version || 1) + 1;
        dup.updatedAt = nowIso;
        updatedCount += 1;
      } else {
        store.menuItems.push({
          id: randomUUID(),
          categoryId: cat.id,
          category: cat.name,
          name: row.name,
          nameAr: row.nameAr || null,
          description: row.description || null,
          priceMinor: Number(row.priceMinor),
          currency: row.currency || store.pricing.currency,
          variants: Array.isArray(row.variants) ? row.variants : [],
          addons: Array.isArray(row.addons) ? row.addons : [],
          imageKey: null,
          imageUrl: null,
          active: true,
          version: 1,
          updatedAt: nowIso,
        });
        createdCount += 1;
      }
    }

    imp.status = "applied";
    imp.confirmedAt = nowIso;
    imp.confirmedBy = actor.id;
    imp.confirmedByName = actor.display_name;
    const summary = {
      ...(imp.summary || {}),
      added: createdCount,
      updated: updatedCount,
      ignored: ignoredCount,
      deactivated: deactivatedCount,
      appliedAt: nowIso,
      appliedBy: actor.id,
    };
    imp.summary = summary;
    return json({
      ok: true,
      importId: imp.id,
      status: "applied",
      summary,
      import: imp,
      createdCount,
      updatedCount,
    });
  }
  params = matchPath("/api/menu/imports/:id/cancel", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const imp = store.imports.find((x) => x.id === params!.id);
    if (!imp) return json({ error: "import_not_found" }, 404);
    imp.status = "cancelled";
    imp.version = (imp.version || 1) + 1;
    return json({ import: imp });
  }

  // Café tables, orders, settings & financial charges
  if (method === "GET" && (path === "/api/cafe/charges" || path === "/api/settings/charges")) {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    return json({ charges: store.cafeSettings });
  }
  if (method === "PATCH" && (path === "/api/cafe/charges" || path === "/api/settings/charges")) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const servicePercent = Number(body.servicePercent ?? store.cafeSettings.servicePercent ?? 0);
    const vatPercent = Number(body.vatPercent ?? store.cafeSettings.vatPercent ?? 14);
    const kidsVatEnabled =
      body.kidsVatEnabled !== undefined
        ? Boolean(body.kidsVatEnabled)
        : Boolean(store.cafeSettings.kidsVatEnabled);
    const kidsVatPercent = Number(body.kidsVatPercent ?? store.cafeSettings.kidsVatPercent ?? 14);
    if (
      [servicePercent, vatPercent, kidsVatPercent].some(
        (n) => !Number.isFinite(n) || n < 0 || n > 100,
      )
    ) {
      return json(
        {
          error: "invalid_cafe_charge_settings",
          message: "Percentages must be between 0 and 100.",
        },
        400,
      );
    }
    const before = { ...store.cafeSettings };
    store.cafeSettings = {
      serviceEnabled: Boolean(body.serviceEnabled),
      servicePercent: Math.round(servicePercent * 100) / 100,
      vatEnabled: Boolean(body.vatEnabled),
      vatPercent: Math.round(vatPercent * 100) / 100,
      kidsVatEnabled,
      kidsVatPercent: Math.round(kidsVatPercent * 100) / 100,
      version: store.cafeSettings.version + 1,
    };
    store.pricing.kidsVatEnabled = store.cafeSettings.kidsVatEnabled;
    store.pricing.kidsVatPercent = store.cafeSettings.kidsVatPercent;
    addAudit(
      store,
      actor,
      "cafe.charges_updated",
      "pricing_config",
      "1",
      before,
      store.cafeSettings,
    );
    return json({ charges: store.cafeSettings });
  }
  if (method === "GET" && path === "/api/cafe/settings") {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    return json({ settings: store.cafeSettings });
  }
  if (method === "PUT" && path === "/api/cafe/settings") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    store.cafeSettings = {
      ...store.cafeSettings,
      ...body,
      version: store.cafeSettings.version + 1,
    };
    return json({ settings: store.cafeSettings });
  }
  const activeCafeOrderStates = ["open", "sent", "preparing", "ready", "served"];
  const ensureMockLayoutMeta = () => {
    if (!store.layoutMeta) store.layoutMeta = { locked: false, version: 1, history: [] };
    return store.layoutMeta;
  };
  const computeMockTableView = (t: any) => {
    const activeOrder = store.orders.find(
      (o) => Number(o.tableId) === Number(t.id) && activeCafeOrderStates.includes(o.status),
    );
    let status = "free";
    if (activeOrder) {
      const due = Number(activeOrder.totalMinor || 0) - Number(activeOrder.paidMinor || 0);
      status = activeOrder.status === "served" && due > 0 ? "unpaid" : "occupied";
    } else if (t.statusOverride === "cleaning") status = "cleaning";
    else if (t.statusOverride === "unavailable") status = "unavailable";
    else if (t.statusOverride === "reserved" || t.reserved) status = "reserved";
    return {
      ...t,
      rotation: Number(t.rotation ?? 0),
      tableType:
        t.tableType || (t.tableNumber === 15 || t.tableNumber === 20 ? "rectangular" : "round"),
      statusOverride: t.statusOverride ?? null,
      locked: Boolean(t.locked ?? false),
      reservation: t.reservation ?? null,
      status,
      activeOrderId: activeOrder ? activeOrder.id : null,
      orderStatus: activeOrder?.status ?? null,
      orderInvoiceNumber: activeOrder?.invoiceNumber ?? null,
      orderTotalMinor: activeOrder ? Number(activeOrder.totalMinor || 0) : null,
      orderPaidMinor: activeOrder ? Number(activeOrder.paidMinor || 0) : null,
      orderDueMinor: activeOrder
        ? Math.max(0, Number(activeOrder.totalMinor || 0) - Number(activeOrder.paidMinor || 0))
        : null,
      orderCreatedAt: activeOrder?.createdAt ?? null,
      orderCashierName: activeOrder?.cashierName ?? null,
      currency: activeOrder?.currency ?? null,
    };
  };

  if (method === "GET" && path === "/api/cafe/tables") {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const meta = ensureMockLayoutMeta();
    const visible =
      actor.role === "management" ? store.tables : store.tables.filter((t) => t.active !== false);
    return json({
      layoutMeta: { locked: meta.locked, version: meta.version },
      tables: visible.map(computeMockTableView),
    });
  }
  if (method === "POST" && path === "/api/cafe/tables") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const nextId = store.tables.reduce((m, t) => Math.max(m, Number(t.id)), 0) + 1;
    const nextNumber = body.tableNumber !== undefined ? Number(body.tableNumber) : nextId;
    if (
      store.tables.some(
        (t) => t.active !== false && Number(t.tableNumber ?? t.sortOrder) === nextNumber,
      )
    ) {
      return json(
        {
          error: "duplicate_table_number",
          message: `Table number ${nextNumber} is already in use.`,
        },
        409,
      );
    }
    const table = {
      id: nextId,
      label: body.label || `Table ${nextNumber}`,
      sortOrder: nextId,
      tableNumber: nextNumber,
      capacity: body.capacity !== undefined ? Math.max(1, Math.min(40, Number(body.capacity))) : 4,
      reserved: Boolean(body.reserved ?? false),
      posX: body.posX !== undefined && body.posX !== null ? Number(body.posX) : null,
      posY: body.posY !== undefined && body.posY !== null ? Number(body.posY) : null,
      rotation: body.rotation !== undefined ? Number(body.rotation) : 0,
      tableType: ["round", "rectangular", "booth"].includes(String(body.tableType))
        ? String(body.tableType)
        : "round",
      statusOverride: body.reserved ? "reserved" : null,
      locked: Boolean(body.locked ?? false),
      reservation: null,
      active: true,
      version: 1,
      status: body.reserved ? "reserved" : "free",
      activeOrderId: null,
    };
    store.tables.push(table);
    return json({ table: computeMockTableView(table) }, 201);
  }
  if (method === "POST" && path === "/api/cafe/tables/layout") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const meta = ensureMockLayoutMeta();
    if (
      body.expectedLayoutVersion !== undefined &&
      Number(body.expectedLayoutVersion) !== meta.version
    ) {
      return json(
        { error: "layout_version_conflict", message: "Layout changed on another device." },
        409,
      );
    }
    if (body.action === "lock") {
      meta.locked = Boolean(body.locked);
      meta.version += 1;
      return json({
        ok: true,
        action: "lock",
        layoutMeta: { locked: meta.locked, version: meta.version },
      });
    }
    if (body.action === "reset") {
      for (const t of store.tables) {
        t.posX = null;
        t.posY = null;
        t.rotation = 0;
        t.locked = false;
        t.sortOrder = t.id;
        t.version += 1;
      }
      meta.locked = false;
      meta.version += 1;
      return json({
        ok: true,
        action: "reset",
        layoutMeta: { locked: meta.locked, version: meta.version },
      });
    }
    if (body.action === "save" && Array.isArray(body.positions)) {
      if (meta.locked && body.layoutLocked !== false) {
        return json({ error: "layout_locked", message: "Floor plan layout is locked." }, 409);
      }
      for (const p of body.positions) {
        const t = store.tables.find((x) => x.id === Number(p.id));
        if (!t) continue;
        t.posX = p.posX ?? null;
        t.posY = p.posY ?? null;
        if (p.rotation !== undefined) t.rotation = Number(p.rotation);
        if (p.tableType !== undefined) t.tableType = String(p.tableType);
        if (typeof p.locked === "boolean") t.locked = p.locked;
        if (p.capacity !== undefined && Number.isFinite(Number(p.capacity))) {
          t.capacity = Math.max(1, Math.min(40, Math.round(Number(p.capacity))));
        }
        if (p.sortOrder !== undefined) t.sortOrder = Number(p.sortOrder);
        t.version += 1;
      }
      if (typeof body.layoutLocked === "boolean") meta.locked = body.layoutLocked;
      meta.version += 1;
      meta.history = [
        { version: meta.version, savedAt: new Date().toISOString(), positions: body.positions },
        ...meta.history,
      ].slice(0, 20);
      return json({
        ok: true,
        action: "save",
        layoutMeta: { locked: meta.locked, version: meta.version },
      });
    }
    return json({ error: "invalid_layout_action" }, 400);
  }
  if (method === "POST" && path === "/api/cafe/tables/merge") {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const sourceTableId = Number(body.sourceTableId);
    const targetTableId = Number(body.targetTableId);
    if (
      !Number.isSafeInteger(sourceTableId) ||
      !Number.isSafeInteger(targetTableId) ||
      sourceTableId === targetTableId
    )
      return json({ error: "invalid_merge_request" }, 400);
    const srcOrder = store.orders.find(
      (o) => Number(o.tableId) === sourceTableId && activeCafeOrderStates.includes(o.status),
    );
    const dstOrder = store.orders.find(
      (o) => Number(o.tableId) === targetTableId && activeCafeOrderStates.includes(o.status),
    );
    if (!srcOrder)
      return json(
        { error: "source_order_missing", message: "Source table has no active order." },
        409,
      );
    const targetTable = store.tables.find((t) => Number(t.id) === targetTableId);
    const sourceTable = store.tables.find((t) => Number(t.id) === sourceTableId);
    if (!targetTable || !targetTable.active)
      return json({ error: "target_table_unavailable" }, 409);
    if (!dstOrder) {
      srcOrder.tableId = targetTableId;
      srcOrder.stationLabel = `Table ${targetTable.label}`;
      srcOrder.version += 1;
      if (sourceTable) {
        sourceTable.status = "free";
        sourceTable.activeOrderId = null;
      }
      targetTable.status = "occupied";
      targetTable.activeOrderId = srcOrder.id;
      targetTable.reserved = false;
      targetTable.statusOverride = null;
      targetTable.reservation = null;
      return json({ order: srcOrder, mergedFromOrderId: null, sourceTableId, targetTableId });
    }
    dstOrder.items = [...(dstOrder.items || []), ...(srcOrder.items || [])];
    dstOrder.payments = [...(dstOrder.payments || []), ...(srcOrder.payments || [])];
    dstOrder.subtotalMinor = dstOrder.items.reduce(
      (s: number, l: any) => s + Number(l.lineMinor || 0),
      0,
    );
    dstOrder.paidMinor = Number(dstOrder.paidMinor || 0) + Number(srcOrder.paidMinor || 0);
    const charges = calculateCafeCharges(
      dstOrder.subtotalMinor,
      Number(dstOrder.discountMinor || 0),
      {
        serviceEnabled: Boolean(dstOrder.serviceChargeEnabled),
        servicePercent: Number(dstOrder.serviceChargePercent || 0),
        vatEnabled: Boolean(dstOrder.vatEnabled),
        vatPercent: Number(dstOrder.vatPercent || 0),
      },
    );
    dstOrder.serviceChargeMinor = charges.serviceMinor;
    dstOrder.vatMinor = charges.vatMinor;
    dstOrder.totalMinor = charges.totalMinor;
    dstOrder.dueMinor = Math.max(0, charges.totalMinor - dstOrder.paidMinor);
    dstOrder.version += 1;
    srcOrder.status = "cancelled";
    srcOrder.items = [];
    srcOrder.subtotalMinor = 0;
    srcOrder.totalMinor = 0;
    srcOrder.paidMinor = 0;
    srcOrder.dueMinor = 0;
    srcOrder.version += 1;
    if (sourceTable) {
      sourceTable.status = "free";
      sourceTable.activeOrderId = null;
    }
    return json({ order: dstOrder, mergedFromOrderId: srcOrder.id, sourceTableId, targetTableId });
  }
  params = matchPath("/api/cafe/tables/:id/history", path);
  if (method === "GET" && params) {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const tid = Number(params.id);
    const tableOrders = store.orders.filter((o) => Number(o.tableId) === tid).slice(0, 30);
    const paidOrders = tableOrders.filter((o) => o.status === "paid");
    const totalSalesMinor = paidOrders.reduce((s, o) => s + Number(o.totalMinor || 0), 0);
    const invoiceCount = paidOrders.length;
    const avgInvoiceMinor = invoiceCount ? Math.round(totalSalesMinor / invoiceCount) : 0;
    const active = tableOrders.find((o) => activeCafeOrderStates.includes(o.status));
    const activeDurationMinutes = active?.createdAt
      ? Math.max(0, Math.floor((Date.now() - new Date(active.createdAt).getTime()) / 60_000))
      : 0;
    return json({
      tableId: tid,
      stats: { invoiceCount, totalSalesMinor, avgInvoiceMinor, activeDurationMinutes },
      invoices: tableOrders,
    });
  }
  params = matchPath("/api/cafe/tables/:id/status", path);
  if (method === "PATCH" && params) {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const table = store.tables.find((t) => String(t.id) === params!.id);
    if (!table || !table.active) return json({ error: "cafe_table_not_found" }, 404);
    const hasActive = store.orders.some(
      (o) => Number(o.tableId) === Number(table.id) && activeCafeOrderStates.includes(o.status),
    );
    if (hasActive)
      return json(
        {
          error: "cafe_table_occupied",
          message: "Cannot change status while table has an active order.",
        },
        409,
      );
    let nextOverride: string | null = null;
    if (body.statusOverride !== undefined) {
      nextOverride =
        body.statusOverride === null || body.statusOverride === "available"
          ? null
          : String(body.statusOverride);
    } else if (body.reserved !== undefined) {
      nextOverride = body.reserved ? "reserved" : null;
    }
    table.statusOverride = nextOverride;
    table.reserved = nextOverride === "reserved" || body.reserved === true;
    table.reservation =
      table.reserved && body.reservation !== undefined
        ? body.reservation
        : table.reserved
          ? (table.reservation ?? null)
          : null;
    table.version += 1;
    return json({ table: computeMockTableView(table) });
  }
  params = matchPath("/api/cafe/tables/:id", path);
  if (method === "PATCH" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const table = store.tables.find((t) => String(t.id) === params!.id);
    if (!table) return json({ error: "table_not_found" }, 404);
    const hasActive = store.orders.some(
      (o) => Number(o.tableId) === Number(table.id) && activeCafeOrderStates.includes(o.status),
    );
    if (
      hasActive &&
      (body.active === false ||
        body.reserved === true ||
        body.statusOverride === "cleaning" ||
        body.statusOverride === "unavailable")
    ) {
      return json(
        {
          error: "cafe_table_occupied",
          message: "Settle active order before changing table status.",
        },
        409,
      );
    }
    const nextActive = body.active !== undefined ? Boolean(body.active) : Boolean(table.active);
    if (body.tableNumber !== undefined) {
      const nextNum = Number(body.tableNumber);
      if (
        nextActive &&
        store.tables.some(
          (t) =>
            t.id !== table.id &&
            t.active !== false &&
            Number(t.tableNumber ?? t.sortOrder) === nextNum,
        )
      ) {
        return json(
          {
            error: "duplicate_table_number",
            message: `Table number ${nextNum} is already in use.`,
          },
          409,
        );
      }
      table.tableNumber = nextNum;
    }
    if (body.label !== undefined) table.label = body.label;
    if (body.active !== undefined) table.active = nextActive;
    if (body.capacity !== undefined) table.capacity = Number(body.capacity);
    if (body.sortOrder !== undefined) table.sortOrder = Number(body.sortOrder);
    if (body.posX !== undefined) table.posX = body.posX;
    if (body.posY !== undefined) table.posY = body.posY;
    if (body.rotation !== undefined) table.rotation = Number(body.rotation);
    if (body.tableType !== undefined) table.tableType = String(body.tableType);
    if (body.locked !== undefined) table.locked = Boolean(body.locked);
    if (body.statusOverride !== undefined) {
      table.statusOverride =
        body.statusOverride === null || body.statusOverride === "available"
          ? null
          : String(body.statusOverride);
      table.reserved = table.statusOverride === "reserved";
    } else if (body.reserved !== undefined) {
      table.reserved = Boolean(body.reserved);
      if (table.reserved) table.statusOverride = "reserved";
      else if (table.statusOverride === "reserved") table.statusOverride = null;
    }
    if (body.reservation !== undefined) table.reservation = body.reservation;
    table.version += 1;
    return json({ table: computeMockTableView(table) });
  }
  if (method === "DELETE" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const tid = Number(params.id);
    const idx = store.tables.findIndex((t) => Number(t.id) === tid);
    if (idx < 0) return json({ error: "cafe_table_not_found" }, 404);
    const hasActive = store.orders.some(
      (o) => Number(o.tableId) === tid && activeCafeOrderStates.includes(o.status),
    );
    if (hasActive)
      return json(
        {
          error: "cafe_table_occupied",
          message: "Cannot delete a table while it has an active or unpaid order.",
        },
        409,
      );
    const hasAnyOrder = store.orders.some((o) => Number(o.tableId) === tid);
    const soft = new URL(request.url).searchParams.get("soft") === "1";
    if (hasAnyOrder) {
      if (soft) {
        store.tables[idx].active = false;
        store.tables[idx].version += 1;
        return json({ deletedId: tid, archived: true });
      }
      return json(
        {
          error: "table_has_orders",
          message: "This table has order history; deactivate it instead of deleting.",
        },
        409,
      );
    }
    store.tables.splice(idx, 1);
    return json({ deletedId: tid });
  }
  if (method === "GET" && path === "/api/cafe/orders") {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    return json({ orders: store.orders });
  }
  params = matchPath("/api/cafe/orders/:id", path);
  if (method === "GET" && params) {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const order = store.orders.find((o) => o.id === params!.id);
    if (!order) return json({ error: "order_not_found" }, 404);
    return json({ order });
  }
  const buildMockOrderLines = (rawItems: any[]) => {
    const out: any[] = [];
    for (const line of rawItems || []) {
      const mi = store.menuItems.find((m) => m.id === line.menuItemId);
      if (!mi || mi.active === false) {
        return {
          error: json(
            {
              error: "menu_item_unavailable",
              message: "Menu item is unavailable; refresh the menu.",
            },
            409,
          ),
        };
      }
      const qty = Math.max(1, Math.min(30, Math.round(Number(line.quantity || 1))));
      const variants = Array.isArray(mi.variants) ? mi.variants : [];
      const resolvedVariant =
        line.variant || (variants.length > 0 ? String(variants[0].name) : null);
      const variantObj = resolvedVariant
        ? variants.find((v: any) => v.name === resolvedVariant)
        : null;
      if (resolvedVariant && variants.length > 0 && !variantObj) {
        return {
          error: json(
            { error: "invalid_variant", message: "Selected variant is not available." },
            400,
          ),
        };
      }
      const variantExtra = Number(variantObj?.priceMinor || 0);
      const addonsList: string[] = Array.isArray(line.addons) ? line.addons : [];
      const addonsExtra = addonsList.reduce(
        (acc: number, a: string) =>
          acc + Number(mi.addons?.find((x: any) => x.name === a)?.priceMinor || 0),
        0,
      );
      const unitMinor = Number(mi.priceMinor || 0) + variantExtra + addonsExtra;
      out.push({
        id: randomUUID(),
        menuItemId: mi.id,
        name: mi.name || "Item",
        nameAr: mi.nameAr || null,
        category: mi.category || "Menu",
        quantity: qty,
        unitMinor,
        lineMinor: unitMinor * qty,
        modifiers: [
          resolvedVariant ? { type: "variant", name: resolvedVariant, priceMinor: variantExtra } : null,
          ...addonsList.map((a: string) => ({
            type: "addon",
            name: a,
            priceMinor: Number(mi.addons?.find((x: any) => x.name === a)?.priceMinor || 0),
          })),
        ].filter(Boolean),
        notes: typeof line.notes === "string" && line.notes.trim() ? line.notes.trim() : null,
      });
    }
    return { items: out };
  };

  const recalcMockOrder = (order: any) => {
    const subtotalMinor = (order.items || []).reduce(
      (s: number, l: any) => s + Number(l.lineMinor || 0),
      0,
    );
    const discountMinor = Math.min(Number(order.discountMinor || 0), subtotalMinor);
    const orderType = order.orderType === "takeaway" ? "takeaway" : "dine_in";
    const charges = calculateCafeCharges(
      subtotalMinor,
      discountMinor,
      {
        serviceEnabled: Boolean(order.serviceChargeEnabled),
        servicePercent: Number(order.serviceChargePercent || 0),
        vatEnabled: Boolean(order.vatEnabled),
        vatPercent: Number(order.vatPercent || 0),
      },
      orderType,
    );
    return { subtotalMinor, discountMinor, charges };
  };

  if (method === "POST" && path === "/api/cafe/orders") {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const openShift = store.shifts.find((s) => s.area === "cafe" && s.status === "open");
    if (!openShift)
      return json({ error: "cafe_shift_required", message: "Open a Café shift first." }, 409);
    const body = await readJson(request);
    if (!Array.isArray(body.items) || body.items.length === 0) {
      return json({ error: "invalid_order", message: "Order must include at least one item." }, 400);
    }
    const table =
      body.tableId !== undefined && body.tableId !== null
        ? store.tables.find((t) => Number(t.id) === Number(body.tableId))
        : null;
    if (body.tableId !== undefined && body.tableId !== null) {
      if (!table || !table.active || table.statusOverride === "unavailable") {
        return json(
          { error: "cafe_table_unavailable", message: "Selected table is unavailable." },
          409,
        );
      }
      const existingActive = store.orders.find(
        (o) => Number(o.tableId) === Number(table.id) && activeCafeOrderStates.includes(o.status),
      );
      if (existingActive) {
        return json(
          {
            error: "cafe_table_occupied",
            message: "This table already has an active order; reopen that order instead.",
            activeOrderId: existingActive.id,
          },
          409,
        );
      }
    }
    const orderType: "dine_in" | "takeaway" =
      body.orderType === "takeaway" ? "takeaway" : !table ? "takeaway" : "dine_in";
    const isTakeaway = orderType === "takeaway";
    const takeawaySeq = store.orders.filter((o) => o.orderType === "takeaway").length + 1;
    const takeawayNumber = isTakeaway ? `TA-${String(takeawaySeq).padStart(3, "0")}` : null;
    const customerName =
      typeof body.customerName === "string" && body.customerName.trim()
        ? body.customerName.trim().slice(0, 120)
        : null;
    const customerPhone =
      typeof body.customerPhone === "string" && body.customerPhone.trim()
        ? body.customerPhone.trim().slice(0, 40)
        : null;
    const built = buildMockOrderLines(body.items);
    if ("error" in built && built.error) return built.error;
    const items = built.items || [];
    const subtotalMinor = items.reduce((s: number, x: any) => s + x.lineMinor, 0);
    const charges = calculateCafeCharges(subtotalMinor, 0, store.cafeSettings, orderType);
    const invoiceNumber = `#${String(store.orders.length + 1).padStart(3, "0")}`;
    const order = {
      id: randomUUID(),
      tableId: table ? Number(table.id) : null,
      orderType,
      takeawayNumber,
      customerName,
      customerPhone,
      stationLabel: table
        ? `Table ${table.label}`
        : body.stationLabel || takeawayNumber || "Takeaway",
      status: "open",
      subtotalMinor,
      discountMinor: 0,
      serviceChargeEnabled: isTakeaway ? false : store.cafeSettings.serviceEnabled,
      serviceChargePercent: isTakeaway ? 0 : store.cafeSettings.servicePercent,
      serviceChargeMinor: charges.serviceMinor,
      vatEnabled: store.cafeSettings.vatEnabled,
      vatPercent: store.cafeSettings.vatPercent,
      vatMinor: charges.vatMinor,
      totalMinor: charges.totalMinor,
      paidMinor: 0,
      dueMinor: charges.totalMinor,
      currency: openShift.currency,
      shiftId: openShift.id,
      version: 1,
      invoiceNumber,
      notes: typeof body.notes === "string" && body.notes.trim() ? body.notes.trim() : null,
      cashierName: actor.display_name || actor.username,
      items,
      payments: [],
      createdAt: new Date().toISOString(),
    };
    store.orders.unshift(order);
    if (table) {
      table.status = "occupied";
      table.activeOrderId = order.id;
      table.reserved = false;
      table.statusOverride = null;
      table.reservation = null;
    }
    return json({ order }, 201);
  }

  params = matchPath("/api/cafe/orders/:id/items", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const order = store.orders.find((o) => o.id === params!.id);
    if (!order || !activeCafeOrderStates.includes(order.status)) {
      return json(
        { error: "order_not_editable", message: "Only an active, unsettled invoice can be changed." },
        409,
      );
    }
    if (body.version !== undefined && Number(body.version) !== Number(order.version)) {
      return json(
        {
          error: "order_version_conflict",
          message: "This order changed on another device; refresh it before editing.",
        },
        409,
      );
    }
    const built = buildMockOrderLines(body.items || []);
    if ("error" in built && built.error) return built.error;
    const addedItems = built.items || [];
    if (addedItems.length === 0) {
      return json({ error: "invalid_order_update" }, 400);
    }
    order.items = [...(order.items || []), ...addedItems];
    const { subtotalMinor, discountMinor, charges } = recalcMockOrder(order);
    order.subtotalMinor = subtotalMinor;
    order.discountMinor = discountMinor;
    order.serviceChargeMinor = charges.serviceMinor;
    order.vatMinor = charges.vatMinor;
    order.totalMinor = charges.totalMinor;
    order.dueMinor = Math.max(0, charges.totalMinor - Number(order.paidMinor || 0));
    order.version = Number(order.version || 1) + 1;
    if (order.tableId) {
      const t = store.tables.find((x) => Number(x.id) === Number(order.tableId));
      if (t) {
        t.status = "occupied";
        t.activeOrderId = order.id;
      }
    }
    return json({ order });
  }

  params = matchPath("/api/cafe/orders/:id/items/:itemId", path);
  if (method === "PATCH" && params) {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const order = store.orders.find((o) => o.id === params!.id);
    if (!order || !activeCafeOrderStates.includes(order.status)) {
      return json(
        { error: "order_not_editable", message: "Only an active, unsettled invoice can be edited." },
        409,
      );
    }
    if (body.version !== undefined && Number(body.version) !== Number(order.version)) {
      return json(
        {
          error: "order_version_conflict",
          message: "This order changed on another device; refresh it before editing.",
        },
        409,
      );
    }
    const line = (order.items || []).find((l: any) => l.id === params!.itemId);
    if (!line) return json({ error: "order_item_not_found" }, 404);
    const nextQty =
      body.quantity !== undefined
        ? Math.max(1, Math.min(30, Math.round(Number(body.quantity))))
        : Number(line.quantity);
    const prevQty = line.quantity;
    const prevLineMinor = line.lineMinor;
    line.quantity = nextQty;
    line.lineMinor = Number(line.unitMinor) * nextQty;
    if (body.notes !== undefined) {
      line.notes = typeof body.notes === "string" && body.notes.trim() ? body.notes.trim() : null;
    }
    const { subtotalMinor, discountMinor, charges } = recalcMockOrder(order);
    if (charges.totalMinor < Number(order.paidMinor || 0)) {
      line.quantity = prevQty;
      line.lineMinor = prevLineMinor;
      return json(
        {
          error: "total_below_paid",
          message: "Order total cannot drop below the already paid amount.",
        },
        409,
      );
    }
    order.subtotalMinor = subtotalMinor;
    order.discountMinor = discountMinor;
    order.serviceChargeMinor = charges.serviceMinor;
    order.vatMinor = charges.vatMinor;
    order.totalMinor = charges.totalMinor;
    order.dueMinor = Math.max(0, charges.totalMinor - Number(order.paidMinor || 0));
    order.version = Number(order.version || 1) + 1;
    return json({ order });
  }

  params = matchPath("/api/cafe/orders/:id/items/:itemId", path);
  if (method === "DELETE" && params) {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const order = store.orders.find((o) => o.id === params!.id);
    if (!order || !activeCafeOrderStates.includes(order.status)) {
      return json(
        { error: "order_not_editable", message: "Only an active, unsettled invoice can be edited." },
        409,
      );
    }
    const versionParam = Number(search.get("version"));
    if (
      Number.isSafeInteger(versionParam) &&
      versionParam >= 1 &&
      versionParam !== Number(order.version)
    ) {
      return json(
        {
          error: "order_version_conflict",
          message: "This order changed on another device; refresh it before editing.",
        },
        409,
      );
    }
    const idx = (order.items || []).findIndex((l: any) => l.id === params!.itemId);
    if (idx < 0) return json({ error: "order_item_not_found" }, 404);
    const nextItems = (order.items || []).filter((l: any) => l.id !== params!.itemId);
    const nextSubtotal = nextItems.reduce((s: number, l: any) => s + Number(l.lineMinor || 0), 0);
    const nextDiscount = Math.min(Number(order.discountMinor || 0), nextSubtotal);
    const charges = calculateCafeCharges(
      nextSubtotal,
      nextDiscount,
      {
        serviceEnabled: Boolean(order.serviceChargeEnabled),
        servicePercent: Number(order.serviceChargePercent || 0),
        vatEnabled: Boolean(order.vatEnabled),
        vatPercent: Number(order.vatPercent || 0),
      },
      order.orderType === "takeaway" ? "takeaway" : "dine_in",
    );
    if (charges.totalMinor < Number(order.paidMinor || 0)) {
      return json(
        { error: "total_below_paid", message: "Cannot remove item below already paid amount." },
        409,
      );
    }
    order.items = nextItems;
    const cleared = nextItems.length === 0 && Number(order.paidMinor || 0) === 0;
    if (cleared) {
      order.status = "cancelled";
      order.subtotalMinor = 0;
      order.discountMinor = 0;
      order.serviceChargeMinor = 0;
      order.vatMinor = 0;
      order.totalMinor = 0;
      order.dueMinor = 0;
      if (order.tableId) {
        const t = store.tables.find((x) => Number(x.id) === Number(order.tableId));
        if (t && t.activeOrderId === order.id) {
          t.status = "free";
          t.activeOrderId = null;
        }
      }
    } else {
      order.subtotalMinor = nextSubtotal;
      order.discountMinor = nextDiscount;
      order.serviceChargeMinor = charges.serviceMinor;
      order.vatMinor = charges.vatMinor;
      order.totalMinor = charges.totalMinor;
      order.dueMinor = Math.max(0, charges.totalMinor - Number(order.paidMinor || 0));
    }
    order.version = Number(order.version || 1) + 1;
    return json({ order, cleared });
  }

  params = matchPath("/api/cafe/orders/:id/transfer", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const order = store.orders.find((o) => o.id === params!.id);
    if (!order || !activeCafeOrderStates.includes(order.status))
      return json({ error: "order_not_transferable" }, 409);
    const targetTableId = Number(body.targetTableId);
    const targetTable = store.tables.find((t) => Number(t.id) === targetTableId);
    if (!targetTable || !targetTable.active || targetTable.statusOverride === "unavailable")
      return json({ error: "target_table_unavailable" }, 409);
    if (
      store.orders.some(
        (o) => Number(o.tableId) === targetTableId && activeCafeOrderStates.includes(o.status),
      )
    )
      return json({ error: "target_table_occupied", message: "Target table is occupied." }, 409);
    const fromTableId = order.tableId ?? null;
    if (fromTableId !== null) {
      const prev = store.tables.find((t) => Number(t.id) === Number(fromTableId));
      if (prev) {
        prev.status = "free";
        prev.activeOrderId = null;
      }
    }
    order.tableId = targetTableId;
    order.stationLabel = `Table ${targetTable.label}`;
    order.version += 1;
    targetTable.status = "occupied";
    targetTable.activeOrderId = order.id;
    targetTable.reserved = false;
    targetTable.statusOverride = null;
    targetTable.reservation = null;
    return json({ order, fromTableId, targetTableId });
  }
  params = matchPath("/api/cafe/orders/:id/split", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const order = store.orders.find((o) => o.id === params!.id);
    if (!order || !activeCafeOrderStates.includes(order.status))
      return json({ error: "order_not_splittable" }, 409);
    const itemIds = new Set<string>(Array.isArray(body.itemIds) ? body.itemIds : []);
    const moving = (order.items || []).filter((l: any) => itemIds.has(l.id));
    const staying = (order.items || []).filter((l: any) => !itemIds.has(l.id));
    if (!moving.length || !staying.length) return json({ error: "invalid_split_selection" }, 400);
    const targetTableId =
      body.targetTableId !== undefined && body.targetTableId !== null
        ? Number(body.targetTableId)
        : null;
    let targetTable: any = null;
    if (targetTableId !== null) {
      targetTable = store.tables.find((t) => Number(t.id) === targetTableId);
      if (!targetTable || !targetTable.active)
        return json({ error: "target_table_unavailable" }, 409);
      if (
        store.orders.some(
          (o) => Number(o.tableId) === targetTableId && activeCafeOrderStates.includes(o.status),
        )
      )
        return json({ error: "target_table_occupied" }, 409);
    }
    const cfg = {
      serviceEnabled: Boolean(order.serviceChargeEnabled),
      servicePercent: Number(order.serviceChargePercent || 0),
      vatEnabled: Boolean(order.vatEnabled),
      vatPercent: Number(order.vatPercent || 0),
    };
    const stayingSub = staying.reduce((s: number, l: any) => s + Number(l.lineMinor || 0), 0);
    const movingSub = moving.reduce((s: number, l: any) => s + Number(l.lineMinor || 0), 0);
    const orderType = order.orderType === "takeaway" ? "takeaway" : "dine_in";
    const stayingCh = calculateCafeCharges(
      stayingSub,
      Number(order.discountMinor || 0),
      cfg,
      orderType,
    );
    if (stayingCh.totalMinor < Number(order.paidMinor || 0))
      return json({ error: "total_below_paid" }, 409);
    const movingCh = calculateCafeCharges(movingSub, 0, cfg, orderType);
    order.items = staying;
    order.subtotalMinor = stayingSub;
    order.serviceChargeMinor = stayingCh.serviceMinor;
    order.vatMinor = stayingCh.vatMinor;
    order.totalMinor = stayingCh.totalMinor;
    order.dueMinor = Math.max(0, stayingCh.totalMinor - Number(order.paidMinor || 0));
    order.version += 1;
    const splitOrder = {
      ...order,
      id: randomUUID(),
      tableId: targetTableId,
      stationLabel: targetTable ? `Table ${targetTable.label}` : `${order.stationLabel} (Split)`,
      invoiceNumber: `#${String(store.orders.length + 1).padStart(3, "0")}`,
      items: moving,
      payments: [],
      subtotalMinor: movingSub,
      discountMinor: 0,
      serviceChargeMinor: movingCh.serviceMinor,
      vatMinor: movingCh.vatMinor,
      totalMinor: movingCh.totalMinor,
      paidMinor: 0,
      dueMinor: movingCh.totalMinor,
      status: "open",
      version: 1,
      createdAt: new Date().toISOString(),
    };
    store.orders.unshift(splitOrder);
    if (targetTable) {
      targetTable.status = "occupied";
      targetTable.activeOrderId = splitOrder.id;
      targetTable.reserved = false;
      targetTable.statusOverride = null;
      targetTable.reservation = null;
    }
    return json({ originalOrder: order, splitOrder }, 201);
  }
  params = matchPath("/api/cafe/orders/:id/reopen", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const order = store.orders.find((o) => o.id === params!.id);
    if (!order || !["paid", "cancelled"].includes(order.status))
      return json({ error: "order_not_reopenable" }, 409);
    if (
      order.tableId &&
      store.orders.some(
        (o) =>
          Number(o.tableId) === Number(order.tableId) && activeCafeOrderStates.includes(o.status),
      )
    )
      return json({ error: "cafe_table_occupied" }, 409);
    order.status = "open";
    order.settledAt = null;
    order.version += 1;
    if (order.tableId) {
      const t = store.tables.find((x) => Number(x.id) === Number(order.tableId));
      if (t) {
        t.status = "occupied";
        t.activeOrderId = order.id;
      }
    }
    return json({ order });
  }
  params = matchPath("/api/cafe/orders/:id/notes", path);
  if (method === "PATCH" && params) {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const order = store.orders.find((o) => o.id === params!.id);
    if (!order) return json({ error: "order_not_found" }, 404);
    order.notes = body.notes ? String(body.notes).trim() : null;
    order.version += 1;
    return json({ order });
  }
  params = matchPath("/api/cafe/orders/:id/type", path);
  if (method === "PATCH" && params) {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const order = store.orders.find((o) => o.id === params!.id);
    if (!order) return json({ error: "order_not_found" }, 404);
    if (!activeCafeOrderStates.includes(order.status)) {
      return json(
        { error: "order_not_editable", message: "Only an active, unsettled invoice can be changed." },
        409,
      );
    }
    if (body.version !== undefined && Number(body.version) !== Number(order.version)) {
      return json(
        {
          error: "order_version_conflict",
          message: "This order changed on another device; refresh it before editing.",
        },
        409,
      );
    }
    if (body.orderType !== "dine_in" && body.orderType !== "takeaway") {
      return json({ error: "invalid_order_type", message: "Order type must be dine_in or takeaway." }, 400);
    }
    const nextType: "dine_in" | "takeaway" = body.orderType;
    const isTakeaway = nextType === "takeaway";
    order.orderType = nextType;
    if (isTakeaway && !order.takeawayNumber) {
      const takeawaySeq = store.orders.filter((o) => o.orderType === "takeaway").length;
      order.takeawayNumber = `TA-${String(Math.max(1, takeawaySeq)).padStart(3, "0")}`;
    }
    if (body.customerName !== undefined) {
      order.customerName =
        typeof body.customerName === "string" && body.customerName.trim()
          ? body.customerName.trim().slice(0, 120)
          : null;
    }
    if (body.customerPhone !== undefined) {
      order.customerPhone =
        typeof body.customerPhone === "string" && body.customerPhone.trim()
          ? body.customerPhone.trim().slice(0, 40)
          : null;
    }
    order.serviceChargeEnabled = isTakeaway ? false : Boolean(store.cafeSettings.serviceEnabled);
    order.serviceChargePercent = isTakeaway ? 0 : Number(store.cafeSettings.servicePercent || 0);
    const { subtotalMinor, discountMinor, charges } = recalcMockOrder(order);
    if (charges.totalMinor < Number(order.paidMinor || 0)) {
      return json(
        { error: "total_below_paid", message: "Order total cannot drop below the already paid amount." },
        409,
      );
    }
    order.subtotalMinor = subtotalMinor;
    order.discountMinor = discountMinor;
    order.serviceChargeMinor = charges.serviceMinor;
    order.vatMinor = charges.vatMinor;
    order.totalMinor = charges.totalMinor;
    order.dueMinor = Math.max(0, charges.totalMinor - Number(order.paidMinor || 0));
    order.version = Number(order.version || 1) + 1;
    return json({ order });
  }
  params = matchPath("/api/cafe/orders/:id/status", path);
  if (method === "PATCH" && params) {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const order = store.orders.find((o) => o.id === params!.id);
    if (!order) return json({ error: "order_not_found" }, 404);
    if (
      body.status === "cancelled" &&
      actor.role !== "management" &&
      (String(order.status) !== "open" || Number(order.paidMinor || 0) > 0)
    ) {
      return json(
        {
          error: "manager_approval_required",
          message:
            "Manager authorization is required to cancel a committed or paid order. Submit an approval request.",
        },
        403,
      );
    }
    if (body.status === "cancelled" && Number(order.paidMinor || 0) > 0) {
      return json(
        {
          error: "refund_required_before_cancel",
          message: "Refund the paid amount before cancelling the order.",
        },
        409,
      );
    }
    order.status = body.status;
    order.version += 1;
    if (["cancelled"].includes(order.status) && order.tableId) {
      const t = store.tables.find((x) => Number(x.id) === Number(order.tableId));
      if (t) {
        t.status = "free";
        t.activeOrderId = null;
      }
    }
    return json({ order });
  }
  params =
    matchPath("/api/cafe/orders/:id/payments", path) || matchPath("/api/cafe/orders/:id/pay", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const order = store.orders.find((o) => o.id === params!.id);
    if (!order) return json({ error: "order_not_found" }, 404);
    if (!activeCafeOrderStates.includes(order.status)) {
      return json({ error: "order_not_payable" }, 409);
    }
    const due = Math.max(0, Number(order.totalMinor) - Number(order.paidMinor));
    const amountMinor = Number(body.amountMinor ?? due);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || amountMinor > due) {
      return json(
        { error: "overpayment_rejected", message: "Payment cannot exceed the outstanding amount." },
        400,
      );
    }
    if (order.paidMinor + amountMinor >= order.totalMinor) {
      // Atomic recipe stock validation & deduction on full settlement
      const deductions = new Map<string, number>();
      for (const orderLine of order.items || []) {
        if (orderLine.recipeDeductedAt) continue;
        const recipe = store.recipes.find(
          (r) => r.menuItemId === orderLine.menuItemId && r.active !== false,
        );
        if (!recipe || !Array.isArray(recipe.lines)) continue;
        const qty = Math.max(0, Number(orderLine.quantity || 0));
        if (!qty) continue;
        for (const rLine of recipe.lines) {
          const inv = store.inventory.find((x) => x.id === rLine.inventoryItemId);
          if (!inv || inv.active === false) {
            return json(
              {
                error: "recipe_ingredient_inactive",
                message: `Recipe ingredient for ${orderLine.name} is inactive.`,
              },
              409,
            );
          }
          const { perServing } = computeEffectiveLineNeed(
            {
              inventoryItemId: rLine.inventoryItemId,
              quantityPerServing: Number(rLine.amount || 0),
              unit: String(rLine.unit || inv.unit),
              wastePercent: Number(rLine.wastePercent || 0),
            },
            1,
            Number(recipe.wastePercent || 0),
            inv.unit,
          );
          deductions.set(inv.id, (deductions.get(inv.id) || 0) + perServing * qty);
        }
      }
      for (const [invId, need] of deductions.entries()) {
        const inv = store.inventory.find((x) => x.id === invId)!;
        const before = Number(inv.quantity || 0);
        if (before + 1e-6 < need) {
          return json(
            {
              error: "insufficient_inventory_stock",
              message: `Insufficient stock for "${inv.name}". Needed ${need.toFixed(3)} ${inv.unit}; available ${before.toFixed(3)} ${inv.unit}.`,
            },
            409,
          );
        }
      }
      const settledTs = new Date().toISOString();
      for (const [invId, need] of deductions.entries()) {
        const inv = store.inventory.find((x) => x.id === invId)!;
        const before = Number(inv.quantity || 0);
        const after = Math.max(0, before - need);
        inv.quantity = after.toFixed(3);
        inv.version = (inv.version || 1) + 1;
        inv.updatedAt = settledTs;
        store.inventoryMovements.unshift({
          id: randomUUID(),
          itemId: inv.id,
          itemName: inv.name,
          unit: inv.unit,
          delta: -need,
          before,
          after,
          reason: `Recipe consumption for Café order ${order.id}`,
          movementType: "sale",
          orderId: order.id,
          createdAt: settledTs,
        });
      }
      for (const orderLine of order.items || []) {
        if (!orderLine.recipeDeductedAt) orderLine.recipeDeductedAt = settledTs;
      }
    }
    order.paidMinor += amountMinor;
    order.dueMinor = Math.max(0, order.totalMinor - order.paidMinor);
    const payment = {
      id: randomUUID(),
      kind: "payment",
      method: body.method || "cash",
      amountMinor,
      currency: order.currency,
      createdAt: new Date().toISOString(),
    };
    order.payments.push(payment);
    store.payments.push({
      id: payment.id,
      business_type: "cafe_order",
      business_id: order.id,
      shift_id: order.shiftId,
      kind: "payment",
      amountMinor,
      currency: order.currency,
      method: payment.method,
      createdAt: payment.createdAt,
    });
    if (order.paidMinor >= order.totalMinor) {
      order.status = "paid";
      order.paymentMethod = payment.method;
      order.settledAt = new Date().toISOString();
      order.invoiceNumber =
        order.invoiceNumber || `#${String(store.orders.length).padStart(3, "0")}`;
      order.receiptSnapshot = {
        schemaVersion: 1,
        brand: "PLAYPAUSE",
        invoiceNumber: order.invoiceNumber,
        orderId: order.id,
        issuedAt: order.settledAt,
        stationLabel: order.stationLabel,
        tableLabel: order.stationLabel,
        cashierName: actor.display_name || actor.username,
        shiftId: order.shiftId,
        paymentMethod: order.paymentMethod,
        createdAt: order.createdAt,
        currency: order.currency,
        subtotalMinor: order.subtotalMinor,
        discountMinor: order.discountMinor,
        serviceEnabled: order.serviceChargeEnabled,
        serviceRatePercent: order.serviceChargePercent,
        serviceMinor: order.serviceChargeMinor,
        vatEnabled: order.vatEnabled,
        vatRatePercent: order.vatPercent,
        taxMinor: order.vatMinor,
        totalMinor: order.totalMinor,
        paidMinor: order.paidMinor,
        dueMinor: 0,
        items: order.items,
        payments: order.payments,
      };
      if (order.tableId) {
        const t = store.tables.find((x) => Number(x.id) === Number(order.tableId));
        if (t) {
          t.status = "free";
          t.activeOrderId = null;
        }
      }
    }
    order.version += 1;
    return json({ order, paidMinor: amountMinor });
  }
  params = matchPath("/api/cafe/orders/:id/refunds", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const order = store.orders.find((o) => o.id === params!.id);
    if (!order) return json({ error: "order_not_found" }, 404);
    const amountMinor = Number(body.amountMinor || 0);
    if (
      !Number.isSafeInteger(amountMinor) ||
      amountMinor <= 0 ||
      amountMinor > Number(order.paidMinor || 0)
    ) {
      return json({ error: "invalid_refund_amount" }, 400);
    }
    order.paidMinor = Math.max(0, Number(order.paidMinor) - amountMinor);
    order.dueMinor = Math.max(0, Number(order.totalMinor) - order.paidMinor);
    if (order.paidMinor === 0) order.status = "refunded";
    const refundEntry = {
      id: randomUUID(),
      kind: "refund",
      method: body.method || "cash",
      amountMinor,
      currency: order.currency,
      reason: body.reason || "",
      createdAt: new Date().toISOString(),
    };
    order.payments.push(refundEntry);
    store.payments.push({
      id: refundEntry.id,
      business_type: "cafe_order",
      business_id: order.id,
      shift_id: order.shiftId,
      kind: "refund",
      amountMinor,
      currency: order.currency,
      method: refundEntry.method,
      createdAt: refundEntry.createdAt,
    });
    order.version += 1;
    return json({ order, refundedMinor: amountMinor });
  }

  // Shifts
  if (method === "GET" && path === "/api/shifts") {
    const actor = requireActor(request, store);
    if (actor instanceof Response) return actor;
    return json({ shifts: store.shifts });
  }
  if (method === "POST" && path === "/api/shifts/open") {
    const actor = requireActor(request, store);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const area = body.area === "cafe" ? "cafe" : "kids";
    if (store.shifts.some((s) => s.area === area && s.status === "open")) {
      return json(
        { error: "shift_already_open", message: "This area already has an open shift." },
        409,
      );
    }
    const shift = {
      id: randomUUID(),
      area,
      status: "open",
      currency: store.pricing.currency,
      openedBy: actor.id,
      openedByUsername: actor.username || actor.display_name,
      openedByName: actor.display_name,
      closedBy: null,
      closedByUsername: null,
      closedByName: null,
      openingFloatMinor: Number(body.openingFloatMinor || 0),
      expectedMinor: Number(body.openingFloatMinor || 0),
      actualMinor: null,
      varianceMinor: null,
      expectedInstapayMinor: 0,
      actualInstapayMinor: null,
      instapayVarianceMinor: null,
      openedAt: new Date().toISOString(),
      closedAt: null,
    };
    store.shifts.unshift(shift);
    return json({ shift }, 201);
  }
  params = matchPath("/api/shifts/:id/summary", path);
  if (method === "GET" && params) {
    const actor = requireActor(request, store);
    if (actor instanceof Response) return actor;
    const shift = store.shifts.find((s) => s.id === params!.id);
    if (!shift) return json({ error: "shift_not_found" }, 404);
    const sp = store.payments.filter((p) => p.shift_id === shift.id);
    const cashPaymentsMinor = sp
      .filter((p) => p.method === "cash" && p.kind === "payment")
      .reduce((a, b) => a + b.amountMinor, 0);
    const cashRefundsMinor = sp
      .filter((p) => p.method === "cash" && p.kind === "refund")
      .reduce((a, b) => a + b.amountMinor, 0);
    const instapayPaymentsMinor = sp
      .filter((p) => p.method === "instapay" && p.kind === "payment")
      .reduce((a, b) => a + b.amountMinor, 0);
    const instapayRefundsMinor = sp
      .filter((p) => p.method === "instapay" && p.kind === "refund")
      .reduce((a, b) => a + b.amountMinor, 0);
    const cardPaymentsMinor = sp
      .filter((p) => p.method === "card" && p.kind === "payment")
      .reduce((a, b) => a + b.amountMinor, 0);
    const cardRefundsMinor = sp
      .filter((p) => p.method === "card" && p.kind === "refund")
      .reduce((a, b) => a + b.amountMinor, 0);
    const otherPaymentsMinor = sp
      .filter((p) => p.method === "other" && p.kind === "payment")
      .reduce((a, b) => a + b.amountMinor, 0);
    const otherRefundsMinor = sp
      .filter((p) => p.method === "other" && p.kind === "refund")
      .reduce((a, b) => a + b.amountMinor, 0);
    const totalCollectedMinor = sp
      .filter((p) => p.kind === "payment")
      .reduce((a, b) => a + b.amountMinor, 0);
    const totalRefundsMinor = sp
      .filter((p) => p.kind === "refund")
      .reduce((a, b) => a + b.amountMinor, 0);
    const netSalesMinor = totalCollectedMinor - totalRefundsMinor;
    const shiftOrders = store.orders.filter(
      (o) => o.shiftId === shift.id && o.status !== "cancelled",
    );
    const settledOrders = shiftOrders.filter(
      (o) => o.status === "paid" || o.status === "refunded" || Number(o.paidMinor || 0) > 0,
    );
    const openOrderCount = shiftOrders.filter((o) =>
      ["open", "sent", "preparing", "ready", "served"].includes(o.status),
    ).length;
    const serviceChargeTotalMinor = settledOrders.reduce(
      (a, b) => a + Number(b.serviceChargeMinor || 0),
      0,
    );
    const vatTotalMinor = settledOrders.reduce((a, b) => a + Number(b.vatMinor || 0), 0);
    const grossSalesMinor =
      settledOrders.reduce((a, b) => a + Number(b.totalMinor || 0), 0) || totalCollectedMinor;
    const sm = store.cashMovements.filter((m) => m.shiftId === shift.id);
    const cashInMinor = sm
      .filter((m) => m.direction === "in")
      .reduce((a, b) => a + b.amountMinor, 0);
    const cashOutMinor = sm
      .filter((m) => m.direction === "out")
      .reduce((a, b) => a + b.amountMinor, 0);
    const expectedMinor =
      shift.openingFloatMinor + cashPaymentsMinor - cashRefundsMinor + cashInMinor - cashOutMinor;
    const expectedInstapayMinor = instapayPaymentsMinor - instapayRefundsMinor;
    return json({
      summary: {
        shiftId: shift.id,
        area: shift.area,
        status: shift.status,
        currency: shift.currency,
        openedBy: shift.openedBy ?? null,
        openedByUsername: shift.openedByUsername ?? null,
        openedByName: shift.openedByName ?? null,
        closedBy: shift.closedBy ?? null,
        closedByUsername: shift.closedByUsername ?? null,
        closedByName: shift.closedByName ?? null,
        openingFloatMinor: shift.openingFloatMinor,
        expectedMinor,
        actualMinor: shift.actualMinor,
        expectedInstapayMinor,
        actualInstapayMinor: shift.actualInstapayMinor,
        instapayVarianceMinor: shift.instapayVarianceMinor,
        cashPaymentsMinor,
        cashRefundsMinor,
        instapayPaymentsMinor,
        instapayRefundsMinor,
        cardPaymentsMinor,
        cardRefundsMinor,
        otherPaymentsMinor,
        otherRefundsMinor,
        cashInMinor,
        cashOutMinor,
        invoiceCount: settledOrders.length,
        openOrderCount,
        serviceChargeTotalMinor,
        vatTotalMinor,
        grossSalesMinor,
        totalCollectedMinor,
        totalRefundsMinor,
        netSalesMinor,
        byMethod: {
          cash: cashPaymentsMinor - cashRefundsMinor,
          instapay: instapayPaymentsMinor - instapayRefundsMinor,
          card: cardPaymentsMinor - cardRefundsMinor,
          other: otherPaymentsMinor - otherRefundsMinor,
        },
      },
    });
  }
  params = matchPath("/api/shifts/:id/cash-movements", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const movement = {
      id: randomUUID(),
      shiftId: params.id,
      direction: body.direction,
      amountMinor: Number(body.amountMinor),
      currency: store.pricing.currency,
      reason: body.reason,
      createdBy: actor.id,
      actorName: actor.display_name,
      createdAt: new Date().toISOString(),
    };
    store.cashMovements.unshift(movement);
    return json({ movement }, 201);
  }
  if (method === "GET" && params) {
    const actor = requireActor(request, store);
    if (actor instanceof Response) return actor;
    return json({ movements: store.cashMovements.filter((m) => m.shiftId === params!.id) });
  }
  params = matchPath("/api/shifts/:id/close", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const shift = store.shifts.find((s) => s.id === params!.id);
    if (!shift) return json({ error: "shift_not_found" }, 404);
    shift.status = "closed";
    shift.closedBy = actor.id;
    shift.closedByUsername = actor.username || actor.display_name;
    shift.closedByName = actor.display_name;
    shift.actualMinor = Number(body.actualMinor ?? 0);
    shift.varianceMinor = shift.actualMinor - shift.expectedMinor;
    shift.actualInstapayMinor = body.actualInstapayMinor ?? null;
    shift.instapayVarianceMinor =
      shift.actualInstapayMinor != null
        ? shift.actualInstapayMinor - (shift.expectedInstapayMinor || 0)
        : null;
    shift.closedAt = new Date().toISOString();
    return json({ shift });
  }

  // Inventory
  if (method === "GET" && path === "/api/inventory") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    return json({ items: store.inventory });
  }
  if (method === "POST" && path === "/api/inventory") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const item = {
      id: randomUUID(),
      ...body,
      active: true,
      version: 1,
      updatedAt: new Date().toISOString(),
    };
    store.inventory.push(item);
    return json({ item }, 201);
  }
  params = matchPath("/api/inventory/:id", path);
  if (method === "PATCH" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const item = store.inventory.find((x) => x.id === params!.id);
    if (!item) return json({ error: "inventory_not_found" }, 404);
    Object.assign(item, body, {
      version: (item.version || 1) + 1,
      updatedAt: new Date().toISOString(),
    });
    return json({ item });
  }
  params = matchPath("/api/inventory/:id/movements", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const item = store.inventory.find((x) => x.id === params!.id);
    if (!item) return json({ error: "inventory_not_found" }, 404);
    const before = Number(item.quantity);
    const after = Math.max(0, before + Number(body.delta || 0));
    item.quantity = after.toFixed(3);
    item.version += 1;
    const movement = {
      id: randomUUID(),
      itemId: item.id,
      itemName: item.name,
      delta: Number(body.delta),
      before,
      after,
      reason: body.reason,
      movementType: body.type || "adjustment",
      createdAt: new Date().toISOString(),
    };
    store.inventoryMovements.unshift(movement);
    return json({ item, movement }, 201);
  }
  const buildMockStockStatus = (): CafeStockStatusResponse => {
    const inventoryItems: InventoryStockItem[] = store.inventory
      .filter((i) => i.active !== false)
      .map((i) => ({
        id: String(i.id),
        name: String(i.name),
        unit: String(i.unit),
        onHand: Number(i.quantity || 0),
        lowStockThreshold: i.reorderLevel != null ? Number(i.reorderLevel) : 0,
        costPerUnitMinor: i.costMinor != null ? Number(i.costMinor) : 0,
        active: i.active !== false,
      }));

    const recipes: MenuRecipeRecord[] = store.recipes
      .filter((r) => r.active !== false)
      .map((r) => ({
        id: String(r.id),
        menuItemId: String(r.menuItemId),
        yieldQuantity: 1,
        wastePercent: Number(r.wastePercent || 0),
        active: r.active !== false,
        lines: (r.lines || []).map((l: any) => ({
          inventoryItemId: String(l.inventoryItemId),
          quantityPerServing: Number(l.amount || 0),
          unit: String(l.unit || "unit"),
          wastePercent: Number(l.wastePercent || 0),
          ingredientName: l.name ? String(l.name) : undefined,
        })),
      }));

    const reservedOrderLines: ReservedOrderLineInput[] = [];
    const soldLines: Array<{ menuItemId: string; quantity: number }> = [];
    for (const order of store.orders) {
      if (activeCafeOrderStates.includes(order.status)) {
        for (const item of order.items || []) {
          reservedOrderLines.push({
            menuItemId: String(item.menuItemId),
            quantity: Number(item.quantity || 0),
            recipeDeductedAt: item.recipeDeductedAt ?? null,
          });
        }
      } else if (order.status === "paid") {
        for (const item of order.items || []) {
          soldLines.push({
            menuItemId: String(item.menuItemId),
            quantity: Number(item.quantity || 0),
          });
        }
      }
    }

    const stockCalc = calculateMenuStockAvailability({
      menuItems: store.menuItems
        .filter((m) => m.active !== false)
        .map((m) => ({
          id: String(m.id),
          name: String(m.name),
          nameAr: m.nameAr ?? null,
          active: m.active !== false,
        })),
      inventoryItems,
      recipes,
      reservedOrderLines,
    });

    const movements: InventoryMovementRecord[] = store.inventoryMovements.map((mv) => ({
      id: mv.id,
      inventoryItemId: String(mv.itemId),
      movementType: String(mv.movementType || mv.type || ""),
      quantityDelta: Number(mv.delta || 0),
      createdAt: mv.createdAt,
      note: mv.reason ?? null,
    }));

    const wasteSummary = calculateInventoryWasteSummary({
      inventoryItems,
      movements,
      recipes,
      soldLines,
    });

    return {
      generatedAt: new Date().toISOString(),
      itemsByMenuItemId: stockCalc.itemsByMenuItemId,
      summary: stockCalc.summary,
      wasteSummary,
    };
  };

  if (method === "GET" && path === "/api/cafe/stock-status") {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    return json(buildMockStockStatus());
  }

  if (method === "POST" && path === "/api/cafe/ai-insights") {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request).catch(() => ({}));
    const lang: "en" | "ar" = body?.lang === "ar" ? "ar" : "en";
    const stockStatus = buildMockStockStatus();
    const activeTables = store.tables.filter((t) => t.active !== false);
    const tableViews = activeTables.map(computeMockTableView);
    const occupied = tableViews.filter((t) => t.status === "occupied").length;
    const free = tableViews.filter((t) => t.status === "free").length;
    const reserved = tableViews.filter((t) => t.status === "reserved").length;
    const cleaning = tableViews.filter((t) => t.status === "cleaning").length;
    const unavailable = tableViews.filter((t) => t.status === "unavailable").length;
    const openShift = store.shifts.find((s) => s.area === "cafe" && s.status === "open") || null;
    const activeOrders = store.orders.filter((o) => activeCafeOrderStates.includes(o.status));
    const paidOrders = store.orders.filter((o) => o.status === "paid");
    const paidRevenueMinor = paidOrders.reduce((s, o) => s + Number(o.totalMinor || 0), 0);
    const itemStats = new Map<string, { name: string; quantity: number; revenueMinor: number }>();
    for (const o of [...activeOrders, ...paidOrders]) {
      for (const l of o.items || []) {
        const keyName = String(l.name || "Item");
        const cur = itemStats.get(keyName) || { name: keyName, quantity: 0, revenueMinor: 0 };
        cur.quantity += Number(l.quantity || 0);
        cur.revenueMinor += Number(l.lineMinor || 0);
        itemStats.set(keyName, cur);
      }
    }
    const lowestCapacityItems = Object.values(stockStatus.itemsByMenuItemId)
      .filter((item) => item.tracked)
      .sort((a, b) => (a.producibleCount ?? 9999) - (b.producibleCount ?? 9999))
      .slice(0, 5)
      .map((item) => ({
        name: lang === "ar" ? item.nameAr || item.name : item.name,
        status: item.status,
        producibleCount: item.producibleCount,
        bottleneckName: item.bottleneckIngredient
          ? lang === "ar"
            ? item.bottleneckIngredient.nameAr || item.bottleneckIngredient.name
            : item.bottleneckIngredient.name
          : null,
      }));
    const snapshot: CafeAiInsightsSnapshot = {
      lang,
      currency: store.pricing.currency,
      shift: openShift
        ? {
            status: String(openShift.status),
            openedAt: openShift.openedAt ?? null,
            invoiceCount: paidOrders.length,
            openOrderCount: activeOrders.length,
            grossSalesMinor: paidRevenueMinor,
            netSalesMinor: paidRevenueMinor,
            totalRefundsMinor: 0,
          }
        : null,
      tables: { total: tableViews.length, occupied, free, reserved, cleaning, unavailable },
      orders: {
        activeCount: activeOrders.length,
        paidTodayCount: paidOrders.length,
        paidTodayRevenueMinor: paidRevenueMinor,
        averageTicketMinor: paidOrders.length ? Math.round(paidRevenueMinor / paidOrders.length) : 0,
        topItems: [...itemStats.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 5),
      },
      stockAndWaste: {
        trackedItems: stockStatus.summary.trackedItems,
        inStockItems: stockStatus.summary.inStockItems,
        lowStockItems: stockStatus.summary.lowStockItems,
        outOfStockItems: stockStatus.summary.outOfStockItems,
        wasteLossMinor: stockStatus.wasteSummary.wasteLossMinor,
        damageLossMinor: stockStatus.wasteSummary.damageLossMinor,
        totalLossMinor: stockStatus.wasteSummary.totalLossMinor,
        expectedRecipeWasteMinor: stockStatus.wasteSummary.expectedRecipeWasteMinor,
        lowestCapacityItems,
      },
    };
    try {
      const insights = await generateCafeAiInsights(snapshot);
      return json({ insights, snapshot });
    } catch (error) {
      if (error instanceof CafeAiInsightsError) {
        return json({ error: error.code, message: error.message }, error.status);
      }
      throw error;
    }
  }

  if (method === "GET" && path === "/api/inventory/recipes") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    return json({ recipes: store.recipes.filter((r) => r.active !== false) });
  }
  params = matchPath("/api/inventory/recipes/:menuItemId", path);
  if (method === "PUT" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const mi = store.menuItems.find((m) => m.id === params!.menuItemId);
    if (!mi) return json({ error: "menu_item_not_found" }, 404);
    const prior = store.recipes.find((r) => r.menuItemId === mi.id && r.active !== false);
    const priorVersion = prior ? Number(prior.version || 1) : 0;
    if (body.expectedVersion !== undefined && Number(body.expectedVersion) !== priorVersion) {
      return json(
        { error: "recipe_version_conflict", message: "Recipe changed on another device." },
        409,
      );
    }
    const rawLines = Array.isArray(body.lines) ? body.lines : [];
    if (!rawLines.length) {
      return json({ error: "invalid_recipe", message: "Recipe needs at least one ingredient." }, 400);
    }
    const lines = [];
    for (const line of rawLines) {
      const inv = store.inventory.find((x) => x.id === line.inventoryItemId && x.active !== false);
      if (!inv) {
        return json(
          { error: "recipe_ingredient_invalid", message: "Ingredient was not found." },
          400,
        );
      }
      lines.push({
        inventoryItemId: inv.id,
        name: inv.name,
        amount: String(line.amount),
        unit: String(line.unit || inv.unit),
        inventoryUnit: inv.unit,
        wastePercent: Number(line.wastePercent || 0),
      });
    }
    if (prior) prior.active = false;
    const recipe = {
      id: randomUUID(),
      menuItemId: mi.id,
      menuItemName: mi.name,
      version: priorVersion + 1,
      wastePercent: Number(body.wastePercent || 0),
      notes: body.notes ? String(body.notes) : null,
      active: true,
      createdAt: new Date().toISOString(),
      lines,
    };
    store.recipes.unshift(recipe);
    return json({ recipe });
  }
  if (method === "GET" && path === "/api/inventory/stocktakes") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    return json({ stocktakes: store.stocktakes });
  }
  if (method === "GET" && path === "/api/inventory/movements") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    return json({ movements: store.inventoryMovements });
  }
  if (method === "GET" && path === "/api/inventory/waste-report") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const byItem = new Map<
      string,
      {
        itemId: string;
        name: string;
        unit: string;
        wasteQty: number;
        wasteCount: number;
        costMinor: number | null;
        costCurrency: string;
        lastWasteAt: string | null;
      }
    >();
    for (const mv of store.inventoryMovements) {
      const kind = mv.movementType || mv.type;
      if (kind !== "waste" && kind !== "damage") continue;
      const item = store.inventory.find((x) => x.id === mv.itemId);
      const qty = Math.abs(Number(mv.delta || 0));
      const existing = byItem.get(mv.itemId) || {
        itemId: mv.itemId,
        name: item?.name || mv.itemName || "Item",
        unit: item?.unit || mv.unit || "unit",
        wasteQty: 0,
        wasteCount: 0,
        costMinor: item?.costMinor ?? null,
        costCurrency: item?.costCurrency || "EGP",
        lastWasteAt: mv.createdAt || null,
      };
      existing.wasteQty = Number((existing.wasteQty + qty).toFixed(3));
      existing.wasteCount += 1;
      if (mv.createdAt && (!existing.lastWasteAt || mv.createdAt > existing.lastWasteAt)) {
        existing.lastWasteAt = mv.createdAt;
      }
      byItem.set(mv.itemId, existing);
    }
    const topWasted = [...byItem.values()]
      .sort((a, b) => b.wasteQty - a.wasteQty)
      .map((row) => ({
        itemId: row.itemId,
        name: row.name,
        unit: row.unit,
        wasteQty: row.wasteQty.toFixed(3),
        wasteCount: row.wasteCount,
        estimatedCostMinor: row.costMinor == null ? null : Math.round(row.wasteQty * row.costMinor),
        costCurrency: row.costCurrency,
        lastWasteAt: row.lastWasteAt,
      }));
    return json({ topWasted, variances: [], spikes: [] });
  }
  if (method === "GET" && path === "/api/inventory/export.csv") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const header = "name,sku,category,quantity,unit,reorder_level,cost_minor,currency\n";
    const rows = store.inventory
      .map((item) =>
        [
          item.name,
          item.sku || "",
          item.category || "",
          item.quantity,
          item.unit,
          item.reorderLevel || "",
          item.costMinor ?? "",
          item.costCurrency || "EGP",
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(","),
      )
      .join("\n");
    return new Response(header + rows, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="playpause-inventory.csv"',
      },
    });
  }
  params = matchPath("/api/inventory/:id/acknowledge-alert", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const item = store.inventory.find((x) => x.id === params!.id);
    if (!item) return json({ error: "not_found", message: "Inventory item not found." }, 404);
    item.alertUnacknowledged = false;
    return json({ item });
  }

  // Team & Messages
  if (method === "GET" && path === "/api/team/users") {
    const actor = requireActorPermission(request, store, ["view_employees", "manage_employees"]);
    if (actor instanceof Response) return actor;
    return json({ users: store.users.map(serializeMockUser) });
  }
  if (method === "POST" && path === "/api/team/local-users") {
    const actor = requireActorPermission(request, store, ["manage_employees"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const role: Role = body.role || "kids_cashier";
    if (role === "management" && !actor.isOwner) {
      return json(
        {
          error: "owner_required",
          message: "Only the PLAYPAUSE owner can create another management account.",
        },
        403,
      );
    }
    let customPermissions: CustomPermissionsMap | null = null;
    if (body.permissions !== undefined) {
      try {
        customPermissions = sanitizeCustomPermissions(body.permissions);
      } catch (err: any) {
        return json({ error: "invalid_permissions", message: err.message }, 400);
      }
      if (customPermissions && !actor.isOwner) {
        const touchesOwner = Object.entries(customPermissions).some(
          ([k, v]) => v === true && OWNER_ONLY_PERMISSIONS.has(k as any),
        );
        if (touchesOwner)
          return json(
            {
              error: "owner_required",
              message: "Only the PLAYPAUSE owner can grant owner-only permissions.",
            },
            403,
          );
      }
    }
    const username = String(body.username || "")
      .trim()
      .toLowerCase();
    const initialPassword = body.password || `PP-${randomUUID().slice(0, 12)}`;
    const user: MockUser = {
      id: randomUUID(),
      email: body.email || `${username}@users.playpause.app`,
      username,
      name: body.displayName || body.name || username,
      display_name: body.displayName || body.name || username,
      role,
      active: true,
      isOwner: false,
      passwordHash: hashPassword(initialPassword),
      permissions_json: customPermissions,
      sessionVersion: Date.now(),
      createdAt: new Date().toISOString(),
    };
    store.users.push(user);
    return json(
      { user: serializeMockUser(user), ...(!body.password ? { initialPassword } : {}) },
      201,
    );
  }
  params = matchPath("/api/team/users/:id", path);
  if (method === "PATCH" && params) {
    const actor = requireActorPermission(request, store, ["manage_employees"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const hasPerms = Object.prototype.hasOwnProperty.call(body || {}, "permissions");
    if (params.id === actor.id && hasPerms) {
      return json(
        {
          error: "self_permission_edit_forbidden",
          message: "You cannot modify your own permissions.",
        },
        403,
      );
    }
    const target = store.users.find((u) => u.id === params!.id);
    if (!target) return json({ error: "user_not_found" }, 404);
    if (
      target.isOwner &&
      (body.active === false || (body.role && body.role !== "management") || hasPerms)
    ) {
      return json(
        {
          error: "owner_account_protected",
          message: "The PLAYPAUSE owner account cannot be restricted.",
        },
        409,
      );
    }
    if ((target.role === "management" || body.role === "management") && !actor.isOwner) {
      return json(
        {
          error: "owner_required",
          message: "Only the PLAYPAUSE owner can modify management accounts.",
        },
        403,
      );
    }
    if (hasPerms) {
      let sanitized: CustomPermissionsMap | null = null;
      try {
        sanitized = sanitizeCustomPermissions(body.permissions);
      } catch (err: any) {
        return json({ error: "invalid_permissions", message: err.message }, 400);
      }
      if (sanitized && !actor.isOwner) {
        const touchesOwner = Object.entries(sanitized).some(
          ([k, v]) => v === true && OWNER_ONLY_PERMISSIONS.has(k as any),
        );
        if (touchesOwner)
          return json(
            {
              error: "owner_required",
              message: "Only the PLAYPAUSE owner can grant owner-only permissions.",
            },
            403,
          );
      }
      target.permissions_json = sanitized;
      addAudit(store, actor, "user.permissions_updated", "user", target.id, null, {
        permissions: sanitized,
      });
    }
    if (body.role) target.role = body.role;
    if (body.active !== undefined) target.active = Boolean(body.active);
    if (body.displayName) {
      target.display_name = body.displayName;
      target.name = body.displayName;
    }
    target.sessionVersion = Date.now();
    return json({ user: serializeMockUser(target) });
  }
  params = matchPath("/api/team/users/:id/local-password", path);
  if (method === "POST" && params) {
    const actor = requireActorPermission(request, store, ["manage_employees"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const target = store.users.find((u) => u.id === params!.id);
    if (!target) return json({ error: "user_not_found" }, 404);
    const nextPassword = String(body.password || body.newPassword || "");
    if (nextPassword.length < 8) {
      return json(
        { error: "invalid_password", message: "Password must be at least 8 characters." },
        400,
      );
    }
    target.passwordHash = hashPassword(nextPassword);
    target.sessionVersion = Date.now();
    return json({ user: serializeMockUser(target) });
  }
  if (method === "GET" && path === "/api/messages/recipients") {
    const actor = requireActor(request, store);
    if (actor instanceof Response) return actor;
    return json({
      recipients: store.users
        .filter((u) => u.id !== actor.id && u.active)
        .map((u) => ({ id: u.id, name: u.display_name, role: u.role })),
    });
  }
  if (method === "GET" && path === "/api/messages") {
    const actor = requireActor(request, store);
    if (actor instanceof Response) return actor;
    return json({ messages: store.messages });
  }
  if (method === "POST" && path === "/api/messages") {
    const actor = requireActor(request, store);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const recipient = body.recipientId ? store.users.find((u) => u.id === body.recipientId) : null;
    const message = {
      id: randomUUID(),
      channel: body.channel || "team",
      body: String(body.body || "").trim(),
      senderId: actor.id,
      senderName: actor.display_name,
      recipientId: body.recipientId || null,
      recipientName: recipient?.display_name || null,
      conversationKey: body.recipientId
        ? [actor.id, body.recipientId].sort().join(":")
        : `group:${body.channel || "team"}`,
      createdAt: new Date().toISOString(),
      readAt: null,
      unread: false,
    };
    store.messages.push(message);
    return json({ message }, 201);
  }
  if (method === "POST" && path === "/api/messages/read") {
    const actor = requireActor(request, store);
    if (actor instanceof Response) return actor;
    return json({ read: 0 });
  }

  // Audit & Reports
  if (method === "GET" && path === "/api/audit") {
    const actor = requireActorPermission(request, store, [
      "view_employees",
      "view_financial_reports",
    ]);
    if (actor instanceof Response) return actor;
    return json({ entries: store.audit.slice(0, 100) });
  }
  if (method === "GET" && path === "/api/reports/daily") {
    const actor = requireActorPermission(request, store, ["view_financial_reports"]);
    if (actor instanceof Response) return actor;
    const today = new Date().toISOString().slice(0, 10);
    const from = search.get("from") || today;
    const to = search.get("to") || from;
    const businessType = search.get("businessType") || "all";
    const isKidsOnly = businessType === "kids" || businessType === "kids_ticket";
    const isCafeOnly = businessType === "cafe" || businessType === "cafe_order";
    const filteredPayments = store.payments.filter((p) => {
      const d = String(p.createdAt || today).slice(0, 10);
      if (d < from || d > to) return false;
      if (isKidsOnly && p.business_type !== "kids_ticket") return false;
      if (isCafeOnly && p.business_type !== "cafe_order") return false;
      return true;
    });
    const groupedMap = new Map<string, any>();
    const dailyMap = new Map<string, any>();
    for (const p of filteredPayments) {
      const k = `${p.business_type}|${p.kind}|${p.method}|${p.currency}`;
      const existing = groupedMap.get(k) || {
        business_type: p.business_type,
        kind: p.kind,
        method: p.method,
        currency: p.currency,
        totalMinor: 0,
        count: 0,
      };
      existing.totalMinor += Number(p.amountMinor || 0);
      existing.count += 1;
      groupedMap.set(k, existing);

      const day = String(p.createdAt || today).slice(0, 10);
      const dk = `${day}|${p.business_type}|${p.kind}|${p.currency}`;
      const dExisting = dailyMap.get(dk) || {
        day,
        businessType: p.business_type,
        business_type: p.business_type,
        kind: p.kind,
        currency: p.currency,
        totalMinor: 0,
        count: 0,
      };
      dExisting.totalMinor += Number(p.amountMinor || 0);
      dExisting.count += 1;
      dailyMap.set(dk, dExisting);
    }
    const paymentRows = Array.from(groupedMap.values());
    const dailyPayments = Array.from(dailyMap.values()).sort((a, b) => a.day.localeCompare(b.day));

    // Build dailyTrends covering 7-day rolling window on single-day view or full [from..to] range
    const trendExpanded = from === to;
    const trendFrom = trendExpanded
      ? new Date(Date.parse(`${to}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10)
      : from;
    const trendTo = to;
    const trendByDay = new Map<
      string,
      {
        day: string;
        kidsCheckins: number;
        kidsChildren: number;
        cafeRevenueMinor: number;
        kidsRevenueMinor: number;
        cafeOrders: number;
      }
    >();
    const startMs = Date.parse(`${trendFrom}T00:00:00Z`);
    const endMs = Date.parse(`${trendTo}T00:00:00Z`);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && startMs <= endMs) {
      const maxSpanEnd = Math.min(endMs, startMs + 366 * 86_400_000);
      for (let ms = startMs; ms <= maxSpanEnd; ms += 86_400_000) {
        const dayIso = new Date(ms).toISOString().slice(0, 10);
        trendByDay.set(dayIso, {
          day: dayIso,
          kidsCheckins: 0,
          kidsChildren: 0,
          cafeRevenueMinor: 0,
          kidsRevenueMinor: 0,
          cafeOrders: 0,
        });
      }
    }
    for (const p of store.payments) {
      const dayIso = String(p.createdAt || today).slice(0, 10);
      const entry = trendByDay.get(dayIso);
      if (!entry) continue;
      const sign = p.kind === "refund" ? -1 : p.kind === "payment" ? 1 : 0;
      const delta = sign * Number(p.amountMinor || 0);
      if (p.business_type === "cafe_order") entry.cafeRevenueMinor += delta;
      if (p.business_type === "kids_ticket") entry.kidsRevenueMinor += delta;
    }
    for (const t of store.tickets) {
      if (t.status === "cancelled") continue;
      const dayIso = String(t.businessDate || t.startedAt || "").slice(0, 10);
      const entry = trendByDay.get(dayIso);
      if (!entry) continue;
      entry.kidsCheckins += 1;
      const siblingsCount = Array.isArray(t.siblings)
        ? t.siblings.length
        : Math.max(0, Number(t.siblings || 0));
      entry.kidsChildren += 1 + siblingsCount;
    }
    for (const o of store.orders) {
      if (o.status === "cancelled") continue;
      const dayIso = String(o.createdAt || "").slice(0, 10);
      const entry = trendByDay.get(dayIso);
      if (!entry) continue;
      entry.cafeOrders += 1;
    }
    const dailyTrends = Array.from(trendByDay.values());

    // Group ticket & order status counts consistently with Postgres dailyReport
    const ticketCountMap = new Map<string, number>();
    if (!isCafeOnly) {
      for (const t of store.tickets) {
        const d = String(t.businessDate || t.startedAt || "").slice(0, 10);
        if (d >= from && d <= to) {
          const st = String(t.status || "active");
          ticketCountMap.set(st, (ticketCountMap.get(st) || 0) + 1);
        }
      }
    }
    const orderCountMap = new Map<string, number>();
    if (!isKidsOnly) {
      for (const o of store.orders) {
        const d = String(o.createdAt || "").slice(0, 10);
        if (d >= from && d <= to) {
          const st = String(o.status || "open");
          orderCountMap.set(st, (orderCountMap.get(st) || 0) + 1);
        }
      }
    }

    const netTotal = filteredPayments.reduce(
      (acc, p) => acc + (p.kind === "refund" ? -p.amountMinor : p.amountMinor),
      0,
    );
    const lowStock = store.inventory.filter(
      (x) => Number(x.quantity) > 0 && Number(x.quantity) <= Number(x.reorderLevel),
    ).length;
    const outOfStock = store.inventory.filter((x) => Number(x.quantity) <= 0).length;
    return json({
      date: from === to ? from : null,
      from,
      to,
      timezone: store.pricing.timezone,
      currency: store.pricing.currency,
      businessType,
      payments: paymentRows,
      dailyPayments,
      dailyTrends,
      trendRange: { from: trendFrom, to: trendTo, expandedFromSingleDay: trendExpanded },
      previousPayments: [],
      previousFrom: from,
      previousTo: to,
      tickets: Array.from(ticketCountMap.entries()).map(([status, count]) => ({ status, count })),
      orders: Array.from(orderCountMap.entries()).map(([status, count]) => ({ status, count })),
      cashMovements: store.cashMovements,
      inventoryMovements: store.inventoryMovements,
      inventory: { lowStock, outOfStock },
      netSales: [{ currency: store.pricing.currency, totalMinor: netTotal }],
      profit: { available: false, reason: "In-memory preview mode." },
      insights: buildBusinessInsights(paymentRows, { lowStock, outOfStock }),
    });
  }

  // =========================================================================
  // MANAGER APPROVAL REQUESTS & IMMUTABLE AUDIT TRAIL
  // =========================================================================
  const approvalList = ((store as any).approvals ||= []) as Array<any>;
  if (method === "GET" && path === "/api/approvals") {
    const actor = requireActor(request, store);
    if (actor instanceof Response) return actor;
    const url = new URL(request.url);
    const statusFilter = url.searchParams.get("status");
    let items =
      actor.role === "management"
        ? [...approvalList]
        : approvalList.filter((a) => a.requestedBy === actor.id);
    if (statusFilter && ["pending", "approved", "rejected"].includes(statusFilter)) {
      items = items.filter((a) => a.status === statusFilter);
    }
    items.sort((a, b) => String(b.requestedAt).localeCompare(String(a.requestedAt)));
    return json({
      approvals: items,
      pendingCount: items.filter((a) => a.status === "pending").length,
    });
  }

  if (method === "POST" && path === "/api/approvals") {
    const actor = requireActor(request, store);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const validActions = [
      "kids_refund",
      "kids_time_reduction",
      "kids_cancel",
      "cafe_refund",
      "cafe_cancel",
    ];
    if (
      !validActions.includes(body?.actionType) ||
      !["kids_ticket", "cafe_order"].includes(body?.entityType) ||
      !body?.entityId ||
      String(body?.reason || "").trim().length < 3
    ) {
      return json(
        {
          error: "invalid_approval_request",
          message: "Provide a valid action type, target reference, and reason.",
        },
        400,
      );
    }
    if (actor.role === "cafe_cashier" && body.entityType === "kids_ticket") {
      return json({ error: "forbidden_domain" }, 403);
    }
    if (actor.role === "kids_cashier" && body.entityType === "cafe_order") {
      return json({ error: "forbidden_domain" }, 403);
    }
    const nowIso = new Date().toISOString();
    const record = {
      id: randomUUID(),
      actionType: body.actionType,
      entityType: body.entityType,
      entityId: String(body.entityId),
      referenceLabel: body.referenceLabel ? String(body.referenceLabel) : null,
      originalAmountMinor: Math.max(0, Math.round(Number(body.originalAmountMinor || 0))),
      adjustedAmountMinor: Math.max(0, Math.round(Number(body.adjustedAmountMinor || 0))),
      deltaMinutes: body.deltaMinutes != null ? Number(body.deltaMinutes) : null,
      reason: String(body.reason).trim().slice(0, 500),
      status: "pending",
      requestedBy: actor.id,
      requestedByName: actor.display_name || actor.username,
      requestedAt: nowIso,
      decidedBy: null,
      decidedByName: null,
      decidedAt: null,
      decisionNote: null,
    };
    approvalList.unshift(record);
    store.audit.unshift({
      id: randomUUID(),
      actorId: actor.id,
      actorName: actor.display_name || actor.username,
      entityType: "approval_request",
      entityId: record.id,
      action: "requested",
      details: {
        actionType: record.actionType,
        targetId: record.entityId,
        originalAmountMinor: record.originalAmountMinor,
        adjustedAmountMinor: record.adjustedAmountMinor,
        reason: record.reason,
      },
      createdAt: nowIso,
    });
    return json({ approval: record }, 201);
  }

  params = matchPath("/api/approvals/:id/decision", path);
  if (method === "POST" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    if (!["approved", "rejected"].includes(body?.decision)) {
      return json({ error: "invalid_decision" }, 400);
    }
    const record = approvalList.find((a) => a.id === params!.id);
    if (!record) return json({ error: "approval_not_found" }, 404);
    if (record.status !== "pending") {
      return json({ error: "approval_already_decided" }, 409);
    }
    if (record.requestedBy === actor.id) {
      return json(
        {
          error: "self_approval_forbidden",
          message: "You cannot approve or reject your own request.",
        },
        403,
      );
    }
    const nowIso = new Date().toISOString();
    record.status = body.decision;
    record.decidedBy = actor.id;
    record.decidedByName = actor.display_name || actor.username;
    record.decidedAt = nowIso;
    record.decisionNote = body.note ? String(body.note).trim().slice(0, 500) : null;
    store.audit.unshift({
      id: randomUUID(),
      actorId: actor.id,
      actorName: actor.display_name || actor.username,
      entityType: "approval_request",
      entityId: record.id,
      action: body.decision,
      details: {
        requestedBy: record.requestedBy,
        approvingManager: actor.id,
        actionType: record.actionType,
        targetId: record.entityId,
        originalAmountMinor: record.originalAmountMinor,
        adjustedAmountMinor: record.adjustedAmountMinor,
        reason: record.reason,
        decisionNote: record.decisionNote,
      },
      createdAt: nowIso,
    });
    return json({ approval: record });
  }

  // =========================================================================
  // DATA MANAGEMENT & EXPORT (SECRET-STRIPPED) + CONTROLLED PERIOD RESET
  // =========================================================================
  if (method === "GET" && path === "/api/data/export") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const url = new URL(request.url);
    const reqCats = (url.searchParams.get("categories") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const safeStrip = (val: unknown): unknown => {
      if (Array.isArray(val)) return val.map(safeStrip);
      if (val && typeof val === "object") {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
          if (/(password|passcode|hash|secret|token|apikey|api_key|private_key)/i.test(k)) continue;
          out[k] = safeStrip(v);
        }
        return out;
      }
      return val;
    };
    const pool: Record<string, unknown[]> = {
      customers: store.customers,
      kidsTickets: store.tickets,
      cafeOrders: store.orders,
      payments: store.payments,
      shifts: store.shifts,
      menuItems: store.menuItems,
      inventory: store.inventory,
      pricing: [store.pricing],
      audit: store.audit,
      approvals: approvalList,
    };
    const cats = reqCats.length ? reqCats.filter((c) => c in pool) : Object.keys(pool);
    const data: Record<string, unknown[]> = {};
    for (const c of cats) data[c] = safeStrip(pool[c] || []) as unknown[];
    store.audit.unshift({
      id: randomUUID(),
      actorId: actor.id,
      actorName: actor.display_name || actor.username,
      entityType: "data_export",
      entityId: randomUUID(),
      action: "exported",
      details: { categories: cats },
      createdAt: new Date().toISOString(),
    });
    return json({
      exportedAt: new Date().toISOString(),
      exportedBy: actor.display_name || actor.username,
      categories: cats,
      counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])),
      data,
    });
  }

  if (method === "POST" && path === "/api/data/reset") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    if (
      !body?.acknowledged ||
      body?.confirmPhrase !== "RESET" ||
      !["reporting_period", "operational_counters", "archive_snapshot"].includes(body?.mode)
    ) {
      return json(
        {
          error: "confirmation_required",
          message: "Type RESET and acknowledge the warning to continue.",
        },
        400,
      );
    }
    const nowIso = new Date().toISOString();
    const refId = randomUUID();
    const summary = {
      id: refId,
      mode: body.mode,
      periodLabel: body.periodLabel || nowIso.slice(0, 10),
      executedBy: actor.display_name || actor.username,
      executedAt: nowIso,
      historicalFinancialRecordsPreserved: true,
      note: body.note || null,
    };
    store.audit.unshift({
      id: randomUUID(),
      actorId: actor.id,
      actorName: actor.display_name || actor.username,
      entityType: "system_reset",
      entityId: refId,
      action: body.mode,
      details: {
        ...summary,
        preserved: ["orders", "payments", "tickets", "audit", "shifts"],
      },
      createdAt: nowIso,
    });
    return json({
      ok: true,
      reset: summary,
      message:
        "Operational period recorded safely. All historical invoices, payments, tickets, and audit records remain intact.",
    });
  }

  return json({ error: "api_route_not_found" }, 404);
}
