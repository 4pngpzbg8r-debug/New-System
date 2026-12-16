import { randomUUID } from "node:crypto";
import { calculateCafeCharges, type CafeChargeConfig } from "@/server/domain/cafeCharges";
import { buildBusinessInsights } from "@/server/domain/businessInsights";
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
    version: number;
  };
  cafeSettings: CafeChargeConfig & { version: number };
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

  return {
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
      version: 1,
    },
    cafeSettings: {
      serviceEnabled: false,
      servicePercent: 12,
      vatEnabled: false,
      vatPercent: 14,
      version: 1,
    },
    shifts: [
      {
        id: randomUUID(),
        area: "kids",
        status: "open",
        currency: "EGP",
        openedBy: "system",
        openedByUsername: "system",
        openedByName: "System",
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
        openedBy: "system",
        openedByUsername: "system",
        openedByName: "System",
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
    tables: Array.from({ length: 16 }, (_, i) => ({
      id: i + 1,
      label: `Table ${i + 1}`,
      sortOrder: i + 1,
      tableNumber: i + 1,
      capacity: 4,
      reserved: false,
      posX: null as number | null,
      posY: null as number | null,
      active: true,
      version: 1,
      status: "free",
      activeOrderId: null,
    })),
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
    ],
    inventoryMovements: [],
    recipes: [],
    stocktakes: [],
    messages: [],
    imports: [],
    audit: [],
  };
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
  const totalMinor = Math.max(0, baseMinor - discountMinor);
  return {
    currency: p.currency,
    timezone: p.timezone,
    configVersion: p.version,
    durationMinutes,
    baseMinor,
    discountMinor,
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
    const user = store.users.find(
      (u) =>
        u.active &&
        (u.username.toLowerCase() === login ||
          u.username.toLowerCase() === compactLogin ||
          u.email.toLowerCase() === login ||
          u.display_name.toLowerCase() === login) &&
        verifyPassword(password, u.passwordHash),
    );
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
        name: actor.display_name,
        role: actor.role,
        isOwner: actor.isOwner,
        permissions,
        customPermissions,
      },
      membershipEnabled: store.pricing.membershipEnabled,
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
  if (method === "GET" && path === "/api/menu/imports") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    return json({ imports: store.imports });
  }

  // Café tables, orders, settings & charges
  if (method === "GET" && path === "/api/cafe/charges") {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    return json({ charges: store.cafeSettings });
  }
  if (method === "PATCH" && path === "/api/cafe/charges") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    store.cafeSettings = {
      serviceEnabled: Boolean(body.serviceEnabled),
      servicePercent: Number(body.servicePercent ?? 0),
      vatEnabled: Boolean(body.vatEnabled),
      vatPercent: Number(body.vatPercent ?? 0),
      version: store.cafeSettings.version + 1,
    };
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
  if (method === "GET" && path === "/api/cafe/tables") {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    return json({ tables: store.tables });
  }
  if (method === "POST" && path === "/api/cafe/tables") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const nextId = store.tables.length + 1;
    const table = {
      id: nextId,
      label: body.label || `Table ${nextId}`,
      sortOrder: nextId,
      active: true,
      version: 1,
      status: "free",
      activeOrderId: null,
    };
    store.tables.push(table);
    return json({ table }, 201);
  }
  if (method === "POST" && path === "/api/cafe/tables/layout") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    if (body.action === "reset") {
      for (const t of store.tables) {
        t.posX = null;
        t.posY = null;
        t.sortOrder = t.id;
        t.version += 1;
      }
      return json({ ok: true, action: "reset" });
    }
    if (body.action === "save" && Array.isArray(body.positions)) {
      for (const p of body.positions) {
        const t = store.tables.find((x) => x.id === Number(p.id));
        if (!t) continue;
        t.posX = p.posX ?? null;
        t.posY = p.posY ?? null;
        if (p.sortOrder !== undefined) t.sortOrder = Number(p.sortOrder);
        t.version += 1;
      }
      return json({ ok: true, action: "save" });
    }
    return json({ error: "invalid_layout_action" }, 400);
  }
  params = matchPath("/api/cafe/tables/:id", path);
  if (method === "PATCH" && params) {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const table = store.tables.find((t) => String(t.id) === params!.id);
    if (!table) return json({ error: "table_not_found" }, 404);
    if (body.label !== undefined) table.label = body.label;
    if (body.active !== undefined) table.active = Boolean(body.active);
    if (body.reserved !== undefined) table.reserved = Boolean(body.reserved);
    table.version += 1;
    return json({ table });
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
  if (method === "POST" && path === "/api/cafe/orders") {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const openShift = store.shifts.find((s) => s.area === "cafe" && s.status === "open");
    if (!openShift)
      return json({ error: "shift_required", message: "Open a Café shift first." }, 409);
    const body = await readJson(request);
    const items = (body.items || []).map((line: any) => {
      const mi = store.menuItems.find((m) => m.id === line.menuItemId);
      const variantExtra = mi?.variants?.find((v: any) => v.name === line.variant)?.priceMinor || 0;
      const addonsExtra = (line.addons || []).reduce(
        (acc: number, a: string) =>
          acc + (mi?.addons?.find((x: any) => x.name === a)?.priceMinor || 0),
        0,
      );
      const unitMinor = (mi?.priceMinor || 0) + variantExtra + addonsExtra;
      return {
        id: randomUUID(),
        menuItemId: line.menuItemId,
        name: mi?.name || "Item",
        category: mi?.category || "Menu",
        quantity: line.quantity,
        unitMinor,
        lineMinor: unitMinor * line.quantity,
        modifiers: [
          line.variant ? { type: "variant", name: line.variant } : null,
          ...(line.addons || []).map((a: string) => ({ type: "addon", name: a })),
        ].filter(Boolean),
        notes: line.notes || null,
      };
    });
    const subtotalMinor = items.reduce((s: number, x: any) => s + x.lineMinor, 0);
    const charges = calculateCafeCharges(subtotalMinor, 0, store.cafeSettings);
    const table = body.tableId ? store.tables.find((t) => t.id === Number(body.tableId)) : null;
    const invoiceNumber = `#${String(store.orders.length + 1).padStart(3, "0")}`;
    const order = {
      id: randomUUID(),
      tableId: table ? table.id : null,
      stationLabel: table ? table.label : body.stationLabel || "Takeaway",
      status: "open",
      subtotalMinor,
      discountMinor: 0,
      serviceChargeEnabled: store.cafeSettings.serviceEnabled,
      serviceChargePercent: store.cafeSettings.servicePercent,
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
      notes: body.notes || null,
      items,
      payments: [],
      createdAt: new Date().toISOString(),
    };
    store.orders.unshift(order);
    if (table) {
      table.status = "occupied";
      table.activeOrderId = order.id;
    }
    return json({ order }, 201);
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
  params = matchPath("/api/cafe/orders/:id/status", path);
  if (method === "PATCH" && params) {
    const actor = requireActor(request, store, ["management", "cafe_cashier"]);
    if (actor instanceof Response) return actor;
    const body = await readJson(request);
    const order = store.orders.find((o) => o.id === params!.id);
    if (!order) return json({ error: "order_not_found" }, 404);
    order.status = body.status;
    order.version += 1;
    if (["cancelled"].includes(order.status) && order.tableId) {
      const t = store.tables.find((x) => x.id === order.tableId);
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
    const amountMinor = Number(body.amountMinor || order.totalMinor - order.paidMinor);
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
      if (order.tableId) {
        const t = store.tables.find((x) => x.id === order.tableId);
        if (t) {
          t.status = "free";
          t.activeOrderId = null;
        }
      }
    }
    order.version += 1;
    return json({ order });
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
  if (method === "GET" && path === "/api/inventory/recipes") {
    const actor = requireActor(request, store, ["management"]);
    if (actor instanceof Response) return actor;
    return json({ recipes: store.recipes });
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
      if (mv.type !== "waste" && mv.type !== "damage") continue;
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
    if (!item) return err(404, "not_found", "Inventory item not found.");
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
    const filteredPayments = store.payments.filter((p) => {
      const d = String(p.createdAt || today).slice(0, 10);
      if (d < from || d > to) return false;
      if (businessType === "kids" && p.business_type !== "kids_ticket") return false;
      if (businessType === "cafe" && p.business_type !== "cafe_order") return false;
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
      const dk = `${day}|${p.business_type}|${p.kind}|${p.method}|${p.currency}`;
      const dExisting = dailyMap.get(dk) || {
        day,
        business_type: p.business_type,
        kind: p.kind,
        method: p.method,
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
      previousPayments: [],
      previousFrom: from,
      previousTo: to,
      tickets: store.tickets.filter(
        (t) =>
          String(t.businessDate || t.startedAt || "").slice(0, 10) >= from &&
          String(t.businessDate || t.startedAt || "").slice(0, 10) <= to,
      ),
      orders: store.orders.filter(
        (o) =>
          String(o.createdAt || "").slice(0, 10) >= from &&
          String(o.createdAt || "").slice(0, 10) <= to,
      ),
      cashMovements: store.cashMovements,
      inventoryMovements: store.inventoryMovements,
      inventory: { lowStock, outOfStock },
      netSales: [{ currency: store.pricing.currency, totalMinor: netTotal }],
      profit: { available: false, reason: "In-memory preview mode." },
      insights: buildBusinessInsights(paymentRows, { lowStock, outOfStock }),
    });
  }

  return json({ error: "api_route_not_found" }, 404);
}
