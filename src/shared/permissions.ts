export type StaffRole = "management" | "kids_cashier" | "cafe_cashier";

export type PermissionKey =
  | "view_dashboard"
  | "view_cafe"
  | "operate_cafe_pos"
  | "view_cafe_invoices"
  | "manage_cafe_tables"
  | "view_kids"
  | "issue_kids_tickets"
  | "extend_kids_sessions"
  | "view_financial_reports"
  | "view_inventory"
  | "manage_inventory"
  | "view_employees"
  | "manage_employees"
  | "manage_prices"
  | "manage_offers"
  | "view_shift_reports"
  | "manage_system_settings";

export type PermissionGroup = "overview" | "cafe" | "kids" | "inventory" | "admin";

export interface PermissionDefinition {
  key: PermissionKey;
  group: PermissionGroup;
  labelEn: string;
  labelAr: string;
  descriptionEn: string;
  descriptionAr: string;
  ownerOnly?: boolean;
}

export const PERMISSION_CATALOG: ReadonlyArray<PermissionDefinition> = [
  {
    key: "view_dashboard",
    group: "overview",
    labelEn: "View Dashboard",
    labelAr: "عرض لوحة القيادة",
    descriptionEn: "Access executive overview and live operational KPIs.",
    descriptionAr: "الدخول إلى لوحة القيادة الرئيسية ومؤشرات التشغيل المباشرة.",
  },
  {
    key: "view_financial_reports",
    group: "overview",
    labelEn: "View Financial Reports",
    labelAr: "عرض التقارير المالية",
    descriptionEn: "Inspect daily/range revenue breakdowns, Cash vs InstaPay, and export reports.",
    descriptionAr:
      "الاطلاع على التقارير المالية اليومية والدورية وتفصيل النقدي وإنستا باي وتصديرها.",
  },
  {
    key: "view_shift_reports",
    group: "overview",
    labelEn: "View & Operate Shifts",
    labelAr: "عرض وإدارة الورديات",
    descriptionEn: "View shift summaries, drawer totals, and cash/InstaPay reconciliations.",
    descriptionAr: "عرض ملخصات الورديات وإجماليات الدرج ومطابقة النقدي وإنستا باي.",
  },
  {
    key: "view_cafe",
    group: "cafe",
    labelEn: "View Café Workspace",
    labelAr: "عرض قسم المقهى",
    descriptionEn: "Open Café POS screen, table floor plan, and live menu.",
    descriptionAr: "فتح شاشة المقهى ومخطط الطاولات ثلاثي الأبعاد وقائمة الأصناف.",
  },
  {
    key: "operate_cafe_pos",
    group: "cafe",
    labelEn: "Operate Café POS",
    labelAr: "تشغيل كاشير المقهى",
    descriptionEn: "Create orders, add items, record payments, and print Café receipts.",
    descriptionAr: "إنشاء طلبات المقهى وإضافة الأصناف وتسجيل المدفوعات وطباعة الإيصالات.",
  },
  {
    key: "view_cafe_invoices",
    group: "cafe",
    labelEn: "View Café Invoices",
    labelAr: "عرض فواتير المقهى",
    descriptionEn: "Inspect open and historical Café invoices and totals.",
    descriptionAr: "مراجعة الفواتير المفتوحة والسابقة وإجماليات المقهى.",
  },
  {
    key: "manage_cafe_tables",
    group: "cafe",
    labelEn: "Manage Café Tables & Layout",
    labelAr: "إدارة وتعديل طاولات المقهى",
    descriptionEn: "Add/remove Café tables and drag-arrange the 3D floor plan layout.",
    descriptionAr: "إضافة وحذف الطاولات وتعديل ترتيب مخطط المقهى ثلاثي الأبعاد.",
  },
  {
    key: "view_kids",
    group: "kids",
    labelEn: "View Kids Area",
    labelAr: "عرض منطقة الأطفال",
    descriptionEn: "Access live Kids Area sessions, timeline, and occupancy tracker.",
    descriptionAr: "عرض الجلسات النشطة والجدول الزمني ومعدل إشغال منطقة الأطفال.",
  },
  {
    key: "issue_kids_tickets",
    group: "kids",
    labelEn: "Issue Kids Tickets",
    labelAr: "إصدار تذاكر الأطفال",
    descriptionEn: "Register children, collect ticket payments, and print wristband receipts.",
    descriptionAr: "تسجيل الأطفال وتحصيل رسوم التذاكر وطباعة الإيصالات.",
  },
  {
    key: "extend_kids_sessions",
    group: "kids",
    labelEn: "Extend / Adjust Sessions",
    labelAr: "تمديد وتعديل الجلسات",
    descriptionEn: "Extend, reduce, or check out active Kids Area sessions.",
    descriptionAr: "تمديد أو تقليص مدة الجلسات النشطة وإنهاء التذاكر.",
  },
  {
    key: "view_inventory",
    group: "inventory",
    labelEn: "View Inventory & Analytics",
    labelAr: "عرض المخزون والتحليلات",
    descriptionEn: "Inspect stock quantities, aging analytics, and AI stock recommendations.",
    descriptionAr: "مراجعة أرصدة المخزون وتحليلات الأعمار وتوصيات المخزون الذكية.",
  },
  {
    key: "manage_inventory",
    group: "inventory",
    labelEn: "Manage Inventory & Stock",
    labelAr: "إدارة المخزون والحركات",
    descriptionEn: "Create items, record purchases/waste, edit recipes, and run stocktakes.",
    descriptionAr: "إضافة الأصناف وتسجيل المشتريات والهالك وتعديل الوصفات وإجراء الجرد.",
  },
  {
    key: "manage_prices",
    group: "admin",
    labelEn: "Manage Prices & Menu",
    labelAr: "إدارة الأسعار وقائمة المقهى",
    descriptionEn: "Modify Kids Area interval rates and Café menu pricing.",
    descriptionAr: "تعديل أسعار فترات منطقة الأطفال وأسعار قائمة المقهى.",
  },
  {
    key: "manage_offers",
    group: "admin",
    labelEn: "Manage Offers & Memberships",
    labelAr: "إدارة العروض والعضويات",
    descriptionEn: "Configure promotions, discounts, and membership plans.",
    descriptionAr: "إعداد العروض والخصومات وخطط العضويات.",
  },
  {
    key: "view_employees",
    group: "admin",
    labelEn: "View Employees & Audit",
    labelAr: "عرض الموظفين وسجل المراجعة",
    descriptionEn: "Inspect staff accounts and operational audit trail.",
    descriptionAr: "الاطلاع على حسابات الموظفين وسجل التدقيق التشغيلي.",
  },
  {
    key: "manage_employees",
    group: "admin",
    labelEn: "Manage Employees & Access",
    labelAr: "إدارة الموظفين والصلاحيات",
    descriptionEn: "Create employee accounts, reset passwords, and customize access.",
    descriptionAr: "إنشاء حسابات الموظفين وإعادة تعيين كلمات المرور وتخصيص الصلاحيات.",
    ownerOnly: true,
  },
  {
    key: "manage_system_settings",
    group: "admin",
    labelEn: "Manage System Settings",
    labelAr: "إدارة إعدادات النظام",
    descriptionEn: "Configure service charges, VAT percentages, and system policies.",
    descriptionAr: "ضبط رسوم الخدمة وضريبة القيمة المضافة وإعدادات النظام العامة.",
    ownerOnly: true,
  },
];

export const ALL_PERMISSIONS: ReadonlyArray<PermissionKey> = PERMISSION_CATALOG.map((p) => p.key);
export const PERMISSION_SET = new Set<string>(ALL_PERMISSIONS);
export const OWNER_ONLY_PERMISSIONS = new Set<PermissionKey>(
  PERMISSION_CATALOG.filter((p) => p.ownerOnly).map((p) => p.key),
);

export const PERMISSION_GROUPS: ReadonlyArray<{
  key: PermissionGroup;
  labelEn: string;
  labelAr: string;
}> = [
  { key: "overview", labelEn: "Dashboard & Reports", labelAr: "لوحة القيادة والتقارير" },
  { key: "cafe", labelEn: "Café POS & Floor Plan", labelAr: "المقهى والطاولات" },
  { key: "kids", labelEn: "Kids Area & Sessions", labelAr: "منطقة الأطفال والجلسات" },
  { key: "inventory", labelEn: "Inventory & Recipes", labelAr: "المخزون والوصفات" },
  { key: "admin", labelEn: "Pricing, Staff & System", labelAr: "الأسعار والموظفين والنظام" },
];

export const DEFAULT_ROLE_PERMISSIONS: Record<StaffRole, ReadonlyArray<PermissionKey>> = {
  management: [...ALL_PERMISSIONS],
  cafe_cashier: ["view_cafe", "operate_cafe_pos", "view_cafe_invoices", "view_shift_reports"],
  kids_cashier: ["view_kids", "issue_kids_tickets", "extend_kids_sessions", "view_shift_reports"],
};

export type CustomPermissionsMap = Partial<Record<PermissionKey, boolean>>;

/**
 * Safely parses stored `permissions_json` from Postgres or mock state.
 * Accepts either `{ [permissionKey]: boolean }` map or `string[]` list of granted keys.
 */
export function parseCustomPermissions(raw: unknown): CustomPermissionsMap | null {
  if (!raw) return null;
  let value: unknown = raw;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    try {
      value = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (Array.isArray(value)) {
    const out: CustomPermissionsMap = {};
    for (const key of ALL_PERMISSIONS) {
      out[key] = value.includes(key);
    }
    return out;
  }
  if (typeof value === "object" && value !== null) {
    const out: CustomPermissionsMap = {};
    let hasAny = false;
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (PERMISSION_SET.has(key) && typeof val === "boolean") {
        out[key as PermissionKey] = val;
        hasAny = true;
      }
    }
    return hasAny ? out : null;
  }
  return null;
}

/**
 * Sanitizes incoming API payloads for custom permissions.
 * Returns `null` when explicitly clearing overrides (reset to role defaults).
 */
export function sanitizeCustomPermissions(input: unknown): CustomPermissionsMap | null {
  if (input === null || input === undefined) return null;
  if (typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Permissions must be an object mapping permission keys to booleans.");
  }
  const out: CustomPermissionsMap = {};
  for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
    if (!PERMISSION_SET.has(key)) {
      throw new Error(`Unknown permission key: ${key}`);
    }
    if (typeof val !== "boolean") {
      throw new Error(`Permission value for ${key} must be boolean.`);
    }
    out[key as PermissionKey] = val;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Resolves the effective permission list for an authenticated staff user.
 * - Owners ALWAYS retain every permission (cannot be locked out).
 * - Other staff inherit their authoritative `role` defaults, overlaid with any
 *   server-persisted `permissions_json` boolean overrides.
 */
export function resolveUserPermissions(
  role: StaffRole,
  isOwner: boolean,
  rawPermissionsJson?: unknown,
): PermissionKey[] {
  if (isOwner) return [...ALL_PERMISSIONS];
  const base = new Set<PermissionKey>(DEFAULT_ROLE_PERMISSIONS[role] || []);
  const overrides = parseCustomPermissions(rawPermissionsJson);
  if (overrides) {
    for (const [key, granted] of Object.entries(overrides) as Array<[PermissionKey, boolean]>) {
      if (granted) base.add(key);
      else base.delete(key);
    }
  }
  return ALL_PERMISSIONS.filter((perm) => base.has(perm));
}

export interface PermissionSubject {
  role: StaffRole;
  isOwner?: boolean;
  is_owner?: boolean;
  permissions?: ReadonlyArray<PermissionKey> | null;
  permissions_json?: unknown;
  customPermissions?: CustomPermissionsMap | null;
}

export function getEffectivePermissions(
  subject: PermissionSubject | null | undefined,
): PermissionKey[] {
  if (!subject) return [];
  const isOwner = Boolean(subject.isOwner ?? subject.is_owner);
  if (isOwner) return [...ALL_PERMISSIONS];
  if (
    Array.isArray(subject.permissions) &&
    subject.permissions.length >= 0 &&
    subject.permissions !== null
  ) {
    return subject.permissions.filter((p): p is PermissionKey => PERMISSION_SET.has(p));
  }
  return resolveUserPermissions(
    subject.role,
    isOwner,
    subject.customPermissions ?? subject.permissions_json,
  );
}

export function hasPermission(
  subject: PermissionSubject | null | undefined,
  permission: PermissionKey,
): boolean {
  if (!subject) return false;
  if (subject.isOwner || subject.is_owner) return true;
  return getEffectivePermissions(subject).includes(permission);
}

export function hasAnyPermission(
  subject: PermissionSubject | null | undefined,
  permissions: ReadonlyArray<PermissionKey>,
): boolean {
  if (!subject) return false;
  if (subject.isOwner || subject.is_owner) return true;
  const effective = new Set(getEffectivePermissions(subject));
  return permissions.some((p) => effective.has(p));
}

export const PAGE_REQUIRED_PERMISSIONS: Record<string, ReadonlyArray<PermissionKey>> = {
  dashboard: ["view_dashboard"],
  kids: ["view_kids"],
  cafe: ["view_cafe"],
  menu: ["view_cafe", "manage_prices"],
  pricing: ["manage_prices", "manage_offers"],
  memberships: ["view_kids", "manage_offers"],
  shifts: ["view_shift_reports"],
  inventory: ["view_inventory", "manage_inventory"],
  reports: ["view_financial_reports"],
  audit: ["view_employees", "view_financial_reports"],
  team: ["view_employees", "manage_employees"],
  settings: ["manage_system_settings"],
  messages: [], // Every active authenticated staff member can access team messages
};

export function canAccessPage(
  subject: PermissionSubject | null | undefined,
  page: string,
): boolean {
  if (!subject) return false;
  if (subject.isOwner || subject.is_owner) return true;
  const required = PAGE_REQUIRED_PERMISSIONS[page];
  if (!required || required.length === 0) return true;
  return hasAnyPermission(subject, required);
}
