import { GoogleGenAI } from "@google/genai";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { checkDatabaseHealth, first, fromJson, rows, withTransaction, type TxConnection } from "@/server/db.server";
import {
  calculateCafeCharges,
  resolveEffectiveCafeChargeConfig,
  type CafeChargeConfig,
  type CafeOrderType,
} from "@/server/domain/cafeCharges";
import { lockAppState, writeAudit, writeEvent, type AppUser } from "@/server/http.server";
import { canAccessPage } from "@/shared/permissions";

export type VoiceProfile = "male" | "female";
export const DAKTARA_NAME = "Daktara";
export const DAKTARA_NAME_AR = "دكترة";
export const DAKTORA_NAME = DAKTARA_NAME;
export const DAKTORA_NAME_AR = DAKTARA_NAME_AR;
export const DR_SOLLY_NAME = DAKTARA_NAME;

export interface AiToolExecutionResult {
  name: string;
  status: "success" | "awaiting_confirmation" | "denied" | "failed";
  summary: string;
  data?: unknown;
}

export interface PendingConfirmationAction {
  token: string;
  toolName: string;
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  args: Record<string, unknown>;
  expiresAt: string;
}

export type AiClientAction =
  | {
      type: "navigate";
      page: string;
      reportFrom?: string;
      reportTo?: string;
      reportDivision?: string;
    }
  | { type: "print_ticket"; ticketId: string }
  | { type: "print_invoice"; orderId: string };

export interface AiChatResponse {
  reply: string;
  voiceProfile: VoiceProfile;
  toolResults: AiToolExecutionResult[];
  clientActions: AiClientAction[];
  pendingConfirmation: PendingConfirmationAction | null;
  audioBase64: string | null;
  audioMimeType: string | null;
  status: "completed" | "awaiting_confirmation" | "failed";
}

// Lazily cached module-scope SDK clients — never read process.env eagerly at module import time.
let cachedAi: GoogleGenAI | null = null;
let cachedAiKey = "";
let cachedAudioAi: GoogleGenAI | null = null;
let cachedAudioAiKey = "";

const PLACEHOLDER_KEYS = new Set([
  "MY_GEMINI_API_KEY",
  "YOUR_GEMINI_API_KEY",
  "YOUR_API_KEY",
  "GEMINI_API_KEY",
  "REPLACE_ME",
]);

export function resolveVoiceProfile(raw?: unknown): VoiceProfile {
  return String(raw || "").trim().toLowerCase() === "female" ? "female" : "male";
}

export function isGeminiConfigured(): boolean {
  const key = process.env["GEMINI_API_KEY"]?.trim() || "";
  if (!key || key.length < 20) return false;
  if (PLACEHOLDER_KEYS.has(key.toUpperCase())) return false;
  return true;
}

function getApiKey(): string {
  if (!isGeminiConfigured()) {
    throw Object.assign(
      new Error("مفتاح خدمة دكترة (GEMINI_API_KEY) غير مضبوط بمفتاح صالح في إعدادات الخادم (Settings > Secrets)."),
      { status: 503, code: "gemini_not_configured" },
    );
  }
  return process.env["GEMINI_API_KEY"]!.trim();
}

export function formatAiProviderError(
  err: unknown,
  fallbackAr: string,
): {
  status: number;
  code: string;
  message: string;
} {
  const e = err as { status?: number; code?: string; message?: string } | null;
  if (e?.code === "gemini_not_configured" || e?.status === 503) {
    return {
      status: 503,
      code: "gemini_not_configured",
      message:
        e?.message && !e.message.includes("httpMeta")
          ? e.message
          : "مفتاح خدمة دكترة (GEMINI_API_KEY) غير مضبوط بمفتاح صالح في إعدادات الخادم (Settings > Secrets).",
    };
  }
  const msg = String(e?.message || "");
  if (e?.status === 429 || /rate.?limit|quota|429/i.test(msg)) {
    return {
      status: 429,
      code: "ai_rate_limited",
      message: "دكترة عليه ضغط لحظي دلوقتي، استنى ثواني وجرّب تاني يا ريس.",
    };
  }
  if (/API key not valid|invalid.*key|401|403/i.test(msg) || (msg.includes("400 API error") && !isGeminiConfigured())) {
    return {
      status: 503,
      code: "gemini_key_invalid",
      message: "مفتاح خدمة دكترة (GEMINI_API_KEY) غير صالح على الخادم. يرجى تحديثه في Settings > Secrets.",
    };
  }
  if (msg.includes("httpMeta")) {
    return {
      status: 502,
      code: "ai_provider_error",
      message: fallbackAr,
    };
  }
  return {
    status: 502,
    code: e?.code || "ai_unavailable",
    message: msg || fallbackAr,
  };
}

function getAiClient(): GoogleGenAI {
  const apiKey = getApiKey();
  if (!cachedAi || cachedAiKey !== apiKey) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
    cachedAiKey = apiKey;
  }
  return cachedAi;
}

function getAudioAiClient(): GoogleGenAI {
  const apiKey = getApiKey();
  if (!cachedAudioAi || cachedAudioAiKey !== apiKey) {
    cachedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
    cachedAudioAiKey = apiKey;
  }
  return cachedAudioAi;
}

function confirmSecret(): string {
  return process.env["GEMINI_API_KEY"] || process.env["SUPABASE_SERVICE_ROLE_KEY"] || "playpause-ai-confirm";
}

export function signConfirmationToken(payload: {
  userId: string;
  toolName: string;
  args: Record<string, unknown>;
  exp: number;
}): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", confirmSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyConfirmationToken(
  token: string,
  expectedUserId: string,
): {
  toolName: string;
  args: Record<string, unknown>;
} | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expectedSig = createHmac("sha256", confirmSecret()).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      userId: string;
      toolName: string;
      args: Record<string, unknown>;
      exp: number;
    };
    if (parsed.userId !== expectedUserId) return null;
    if (!Number.isFinite(parsed.exp) || Date.now() > parsed.exp) return null;
    return { toolName: parsed.toolName, args: parsed.args || {} };
  } catch {
    return null;
  }
}

const VOICE_PROFILES: Record<
  VoiceProfile,
  {
    id: VoiceProfile;
    name: string;
    nameAr: string;
    voice: string;
    style: string;
    labelAr: string;
    labelEn: string;
  }
> = {
  male: {
    id: "male",
    name: DAKTARA_NAME,
    nameAr: DAKTARA_NAME_AR,
    voice: "Puck",
    style: [
      "Speak as a lively, enthusiastic, warm, quick-witted Egyptian man from Cairo named Daktara (دكترة) using authentic everyday Egyptian colloquial Arabic (عامية مصرية قاهرية حقيقية ومبهجة).",
      "Crisp, energetic, natural conversational tempo (NEVER slow, NEVER dragging), friendly smile in the voice, smart business-partner energy, expressive pitch.",
      "Strictly avoid Modern Standard Arabic (فصحى), avoid Gulf or Levantine dialects, avoid flat IVR/monotone delivery, and never sound robotic.",
    ].join(" "),
    labelAr: "دكترة · صوت رجالي مصري حيوي",
    labelEn: "Daktara · Male Egyptian Voice",
  },
  female: {
    id: "female",
    name: DAKTARA_NAME,
    nameAr: DAKTARA_NAME_AR,
    voice: "Kore",
    style: [
      "Speak as a lively, enthusiastic, warm, quick-witted Egyptian woman from Cairo named Daktara (دكترة) using authentic everyday Egyptian colloquial Arabic (عامية مصرية قاهرية حقيقية ومبهجة).",
      "Crisp, upbeat, natural conversational tempo (NEVER slow, NEVER dragging), warm smile in the voice, smart ops-partner energy, natural intonation.",
      "Strictly avoid Modern Standard Arabic (فصحى), avoid Gulf or Levantine dialects, avoid flat IVR/monotone delivery, and never sound robotic.",
    ].join(" "),
    labelAr: "دكترة · صوت نسائي مصري حيوي",
    labelEn: "Daktara · Female Egyptian Voice",
  },
};

export function getVoiceProfiles() {
  return [VOICE_PROFILES.male, VOICE_PROFILES.female];
}

// Strict tool declarations exposed to Gemini Interactions API
const AI_TOOLS = [
  {
    type: "function" as const,
    name: "get_daily_sales",
    description: "Get today's or a specific date's sales summary in EGP (Africa/Cairo timezone). Automatically scoped to caller's authorized department.",
    parameters: {
      type: "object",
      properties: {
        date: { type: "string", description: "Optional date in YYYY-MM-DD format. Defaults to today." },
      },
    },
  },
  {
    type: "function" as const,
    name: "get_sales_by_department",
    description: "Compare Kids Area vs Café sales for a date range (Management only).",
    parameters: {
      type: "object",
      properties: {
        from: { type: "string", description: "YYYY-MM-DD" },
        to: { type: "string", description: "YYYY-MM-DD" },
      },
    },
  },
  {
    type: "function" as const,
    name: "get_shift_summary",
    description: "Get currently open and recent shifts summary (cash/instapay/variance).",
    parameters: {
      type: "object",
      properties: {
        area: { type: "string", enum: ["all", "kids", "cafe"], description: "Department area filter." },
      },
    },
  },
  {
    type: "function" as const,
    name: "search_customer",
    description: "Search permanent customer records by phone, parent name, child name, or ticket number.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Phone, parent name, child name, or ticket number." },
      },
      required: ["query"],
    },
  },
  {
    type: "function" as const,
    name: "get_open_invoices",
    description: "List currently open/active Café orders and active Kids Area tickets.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function" as const,
    name: "list_kids_tickets",
    description: "List Kids Area tickets with live remaining minutes or overtime minutes, child name, parent phone, and payment due balance.",
    parameters: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["active", "overtime", "checked_out", "all"],
          description: "Filter by status (defaults to active).",
        },
        search: { type: "string", description: "Optional search by child name, parent phone, or ticket number." },
        limit: { type: "number", description: "Max tickets to return (1-30)." },
      },
    },
  },
  {
    type: "function" as const,
    name: "get_ticket_details",
    description: "Get full details, remaining time, payment breakdown, and ID of a Kids Area ticket.",
    parameters: {
      type: "object",
      properties: {
        ticketId: { type: "string", description: "Ticket UUID." },
        ticketNumber: { type: "number", description: "Daily ticket number (e.g. 42)." },
        query: { type: "string", description: "Child name or parent phone if ticketNumber/ID not known." },
      },
    },
  },
  {
    type: "function" as const,
    name: "create_kids_ticket",
    description: "Issue and save a real Kids Area ticket using authoritative pricing, shift check, and daily sequence.",
    parameters: {
      type: "object",
      properties: {
        childName: { type: "string", description: "Child's name (required)." },
        parentName: { type: "string", description: "Parent's name (optional)." },
        parentPhone: { type: "string", description: "Parent phone number (optional)." },
        durationMinutes: { type: "number", description: "Duration in minutes (e.g. 30, 60, 90, 120; default 60)." },
        siblings: { type: "number", description: "Additional sibling count (default 0)." },
        companionCount: { type: "number", description: "Number of companions (default 1)." },
        advanceEgp: { type: "number", description: "Amount paid upfront in EGP (default 0)." },
        paymentMethod: { type: "string", enum: ["cash", "instapay", "card", "other"], description: "Payment method when advanceEgp > 0." },
        notes: { type: "string", description: "Optional ticket notes." },
      },
      required: ["childName"],
    },
  },
  {
    type: "function" as const,
    name: "trigger_print_ticket",
    description: "Open the Kids Area ticket receipt print view in the operator UI for a specific ticket.",
    parameters: {
      type: "object",
      properties: {
        ticketId: { type: "string", description: "Ticket UUID." },
        ticketNumber: { type: "number", description: "Daily ticket number." },
        query: { type: "string", description: "Child name or parent phone." },
      },
    },
  },
  {
    type: "function" as const,
    name: "search_cafe_menu",
    description: "Search live Café menu items by item name or category, returning real prices, IDs, variants, and addons.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Menu item name or Arabic/English keyword." },
        category: { type: "string", description: "Optional category name filter." },
        includeUnavailable: { type: "boolean", description: "Include inactive items (default false)." },
      },
    },
  },
  {
    type: "function" as const,
    name: "create_cafe_order",
    description: "Create a real dine-in or takeaway Café order linked to the open Café shift, validating menu items, prices, service, and VAT.",
    parameters: {
      type: "object",
      properties: {
        orderType: { type: "string", enum: ["dine_in", "takeaway"], description: "dine_in or takeaway (defaults to dine_in if tableNumber provided, otherwise takeaway)." },
        tableNumber: { type: "number", description: "Table number for dine-in (e.g. 1, 2, 5)." },
        tableLabel: { type: "string", description: "Table label if not numeric." },
        customerName: { type: "string", description: "Optional takeaway customer name." },
        customerPhone: { type: "string", description: "Optional takeaway customer phone." },
        notes: { type: "string", description: "Order preparation notes." },
        items: {
          type: "array",
          description: "Items to add to the order.",
          items: {
            type: "object",
            properties: {
              itemName: { type: "string", description: "Menu item name (Arabic or English)." },
              menuItemId: { type: "string", description: "Menu item UUID if known." },
              quantity: { type: "number", description: "Quantity (integer >= 1)." },
              variant: { type: "string", description: "Optional size/variant name." },
              addons: { type: "array", items: { type: "string" }, description: "Optional add-on names." },
              notes: { type: "string", description: "Line preparation notes." },
            },
            required: ["quantity"],
          },
        },
      },
      required: ["items"],
    },
  },
  {
    type: "function" as const,
    name: "modify_cafe_order",
    description: "Modify an active unsettled Café order: add items, update item quantity, remove an item, update notes, or advance order status.",
    parameters: {
      type: "object",
      properties: {
        orderId: { type: "string", description: "Order UUID." },
        invoiceNumber: { type: "string", description: "Invoice number (e.g. #005)." },
        tableNumber: { type: "number", description: "Table number whose active order to modify." },
        action: {
          type: "string",
          enum: ["add_items", "set_item_qty", "remove_item", "update_notes", "set_status"],
          description: "Modification operation.",
        },
        items: {
          type: "array",
          description: "Used when action is add_items.",
          items: {
            type: "object",
            properties: {
              itemName: { type: "string" },
              menuItemId: { type: "string" },
              quantity: { type: "number" },
              variant: { type: "string" },
              notes: { type: "string" },
            },
            required: ["quantity"],
          },
        },
        itemName: { type: "string", description: "Item name for set_item_qty or remove_item." },
        quantity: { type: "number", description: "New quantity for set_item_qty." },
        notes: { type: "string", description: "New order notes for update_notes." },
        status: { type: "string", enum: ["sent", "preparing", "ready", "served", "cancelled"], description: "New order status for set_status." },
      },
      required: ["action"],
    },
  },
  {
    type: "function" as const,
    name: "close_cafe_table",
    description: "Settle and pay an active Café order (by tableNumber, orderId, or invoiceNumber), deducting recipes and finalizing receipt snapshot.",
    parameters: {
      type: "object",
      properties: {
        tableNumber: { type: "number", description: "Table number to settle." },
        orderId: { type: "string", description: "Order UUID." },
        invoiceNumber: { type: "string", description: "Invoice number." },
        paymentMethod: { type: "string", enum: ["cash", "instapay", "card", "other"], description: "Payment method (defaults to cash)." },
        amountEgp: { type: "number", description: "Optional partial payment in EGP (defaults to full remaining due)." },
      },
    },
  },
  {
    type: "function" as const,
    name: "get_order_invoice",
    description: "Fetch complete Café order / invoice breakdown by table number, invoice number, or order ID.",
    parameters: {
      type: "object",
      properties: {
        tableNumber: { type: "number" },
        orderId: { type: "string" },
        invoiceNumber: { type: "string" },
      },
    },
  },
  {
    type: "function" as const,
    name: "trigger_print_invoice",
    description: "Open the Café invoice thermal print preview dialog in the operator UI for an order.",
    parameters: {
      type: "object",
      properties: {
        tableNumber: { type: "number" },
        orderId: { type: "string" },
        invoiceNumber: { type: "string" },
      },
    },
  },
  {
    type: "function" as const,
    name: "get_low_stock_items",
    description: "List inventory items that are low on stock or out of stock.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function" as const,
    name: "get_audit_history",
    description: "Retrieve recent audit log records (Management only).",
    parameters: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Max entries (1-30)." },
        department: { type: "string", description: "Optional filter: kids, cafe, management." },
      },
    },
  },
  {
    type: "function" as const,
    name: "get_system_health",
    description: "Check live database health, latency, storage usage, and record counts (Management only).",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function" as const,
    name: "get_cafe_tables_status",
    description: "Get live status of all Café tables (available, occupied, reserved, active order numbers, totals).",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function" as const,
    name: "get_top_selling_items",
    description: "Get today's or a specific date's top selling Café menu items by quantity and revenue.",
    parameters: {
      type: "object",
      properties: {
        date: { type: "string", description: "Optional YYYY-MM-DD date in Africa/Cairo timezone. Defaults to today." },
      },
    },
  },
  {
    type: "function" as const,
    name: "get_kids_overtime_alerts",
    description: "List active Kids Area tickets that are already overdue or expiring within 10 minutes.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function" as const,
    name: "navigate_ui",
    description: "Switch the user interface to a PLAYPAUSE OS page (e.g. kids, cafe, menu, inventory, reports, shifts, dashboard, settings) and optionally apply date/department filters on reports.",
    parameters: {
      type: "object",
      properties: {
        page: {
          type: "string",
          enum: [
            "dashboard",
            "kids",
            "cafe",
            "menu",
            "pricing",
            "memberships",
            "shifts",
            "inventory",
            "reports",
            "audit",
            "team",
            "messages",
            "settings",
          ],
          description: "Destination page inside PLAYPAUSE OS.",
        },
        reportFrom: { type: "string", description: "Optional YYYY-MM-DD start date when navigating to reports/dashboard." },
        reportTo: { type: "string", description: "Optional YYYY-MM-DD end date when navigating to reports/dashboard." },
        reportDivision: { type: "string", enum: ["all", "kids_ticket", "cafe_order"], description: "Optional division filter on reports." },
      },
      required: ["page"],
    },
  },
  {
    type: "function" as const,
    name: "update_product_price",
    description: "Propose updating a Café menu item price (SENSITIVE: ALWAYS requires explicit manager confirmation before modifying DB).",
    parameters: {
      type: "object",
      properties: {
        itemName: { type: "string", description: "Name of the Café menu item." },
        newPriceEgp: { type: "number", description: "New price in EGP." },
      },
      required: ["itemName", "newPriceEgp"],
    },
  },
  {
    type: "function" as const,
    name: "close_shift",
    description: "Propose closing an open shift with actual cash counted (SENSITIVE: ALWAYS requires explicit confirmation before closing).",
    parameters: {
      type: "object",
      properties: {
        shiftId: { type: "string", description: "UUID of the open shift." },
        actualCashEgp: { type: "number", description: "Actual cash counted in EGP." },
      },
      required: ["shiftId", "actualCashEgp"],
    },
  },
];

function moneyEgp(minor: number | string | null | undefined): string {
  const n = Number(minor || 0) / 100;
  return `${n.toFixed(2)} EGP`;
}

function todayCairo(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function isManagement(actor: AppUser): boolean {
  return actor.role === "management" || actor.is_owner;
}

function hasKidsAccess(actor: AppUser): boolean {
  return isManagement(actor) || actor.role === "kids_cashier" || canAccessPage(actor, "kids");
}

function hasCafeAccess(actor: AppUser): boolean {
  return isManagement(actor) || actor.role === "cafe_cashier" || canAccessPage(actor, "cafe");
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function computeTicketMinutesLeft(expectedEndAt: unknown, nowMs = Date.now()) {
  const endMs = expectedEndAt ? new Date(String(expectedEndAt)).getTime() : NaN;
  if (!Number.isFinite(endMs)) return { remainingMinutes: null, overtimeMinutes: 0 };
  const diffMin = Math.round((endMs - nowMs) / 60_000);
  return {
    remainingMinutes: Math.max(0, diffMin),
    overtimeMinutes: diffMin < 0 ? Math.abs(diffMin) : 0,
  };
}

// ── Shared transactional helpers inside Daktara tools ─────────────────────────────────────────

async function resolveKidsTicket(args: Record<string, unknown>) {
  const ticketId = typeof args.ticketId === "string" ? args.ticketId.trim() : "";
  const ticketNumber = Number(args.ticketNumber);
  const query = typeof args.query === "string" ? args.query.trim() : "";

  if (ticketId && UUID_RE.test(ticketId)) {
    return first<Record<string, any>>("SELECT * FROM public.kids_tickets WHERE id = ? LIMIT 1", [ticketId]);
  }
  if (Number.isInteger(ticketNumber) && ticketNumber > 0) {
    return first<Record<string, any>>(
      `SELECT * FROM public.kids_tickets
        WHERE daily_number = ? OR code = ?
        ORDER BY started_at DESC LIMIT 1`,
      [ticketNumber, ticketNumber],
    );
  }
  if (query) {
    const like = `%${query.replace(/[%_]/g, "\\$&")}%`;
    return first<Record<string, any>>(
      `SELECT * FROM public.kids_tickets
        WHERE child_name ILIKE ? ESCAPE '\\' OR parent_name ILIKE ? ESCAPE '\\' OR parent_phone ILIKE ? ESCAPE '\\' OR invoice_number ILIKE ? ESCAPE '\\'
        ORDER BY CASE WHEN status='active' THEN 0 ELSE 1 END, started_at DESC LIMIT 1`,
      [like, like, like, like],
    );
  }
  return null;
}

async function resolveCafeOrder(tx: TxConnection | null, args: Record<string, unknown>, activeOnly = false) {
  const queryFn = tx ? tx.first.bind(tx) : first;
  const statusClause = activeOnly
    ? "AND status IN ('open','sent','preparing','ready','served')"
    : "";

  const orderId = typeof args.orderId === "string" ? args.orderId.trim() : "";
  if (orderId && UUID_RE.test(orderId)) {
    return queryFn<Record<string, any>>(
      `SELECT * FROM public.cafe_orders WHERE id = ? ${statusClause} LIMIT 1`,
      [orderId],
    );
  }

  const invoiceNumber = typeof args.invoiceNumber === "string" ? args.invoiceNumber.trim() : "";
  if (invoiceNumber) {
    const norm = invoiceNumber.startsWith("#") ? invoiceNumber : `#${invoiceNumber}`;
    return queryFn<Record<string, any>>(
      `SELECT * FROM public.cafe_orders WHERE (invoice_number = ? OR invoice_number = ? OR order_number = ?) ${statusClause} ORDER BY created_at DESC LIMIT 1`,
      [invoiceNumber, norm, invoiceNumber],
    );
  }

  const tableNumber = Number(args.tableNumber);
  if (Number.isInteger(tableNumber) && tableNumber > 0) {
    const tableRow = await queryFn<{ id: number }>(
      `SELECT id FROM public.cafe_tables
        WHERE active = TRUE AND (table_number = ? OR label = ? OR label = ?)
        ORDER BY id ASC LIMIT 1`,
      [tableNumber, String(tableNumber), `Table ${tableNumber}`],
    );
    if (!tableRow) return null;
    return queryFn<Record<string, any>>(
      `SELECT * FROM public.cafe_orders WHERE table_id = ? ${statusClause} ORDER BY created_at DESC LIMIT 1`,
      [tableRow.id],
    );
  }
  return null;
}

function decodeCafeOptions(value: unknown): Array<{ name: string; priceMinor: number }> {
  const list = fromJson<any[]>(value, []);
  if (!Array.isArray(list)) return [];
  return list
    .filter(
      (x) =>
        x &&
        typeof x.name === "string" &&
        Number.isSafeInteger(Number(x.priceMinor)) &&
        Number(x.priceMinor) >= 0,
    )
    .map((x) => ({ name: String(x.name), priceMinor: Number(x.priceMinor) }));
}

function unitScaleInfo(raw: string) {
  const unit = raw.trim().toLocaleLowerCase().replace(/[\s._-]+/g, "");
  if (["g", "gram", "grams", "gm", "جرام", "جم", "غرام"].includes(unit)) return { family: "mass", base: 1 };
  if (["kg", "kgs", "kilogram", "kilograms", "كجم", "كيلوجرام", "كغ"].includes(unit)) return { family: "mass", base: 1000 };
  if (["ml", "milliliter", "milliliters", "مل", "ملل"].includes(unit)) return { family: "volume", base: 1 };
  if (["l", "lt", "liter", "litre", "liters", "litres", "لتر"].includes(unit)) return { family: "volume", base: 1000 };
  if (["piece", "pieces", "pc", "pcs", "unit", "units", "قطعة", "قطع"].includes(unit)) return { family: "count", base: 1 };
  if (["pack", "packs", "package", "packages", "عبوة", "عبوات"].includes(unit)) return { family: "pack", base: 1 };
  return { family: `custom:${unit}`, base: 1 };
}

async function snapshotCafeRecipeTx(tx: TxConnection, menuItemId: string) {
  const recipe = await tx.first<Record<string, any>>(
    "SELECT id, version, waste_percent FROM public.inventory_recipes WHERE menu_item_id=? AND active=TRUE ORDER BY version DESC LIMIT 1 FOR UPDATE",
    [menuItemId],
  );
  if (!recipe) return null;
  const lines = await tx.rows<Record<string, any>>(
    `SELECT rl.inventory_item_id, rl.amount, rl.unit, rl.waste_percent, i.name AS item_name, i.unit AS item_unit, i.active
       FROM public.inventory_recipe_lines rl
       JOIN public.inventory_items i ON i.id = rl.inventory_item_id
      WHERE rl.recipe_id = ?
      ORDER BY rl.inventory_item_id, rl.id`,
    [recipe.id],
  );
  if (!lines.length) {
    throw new Error("وصفة الصنف المفعلة لا تحتوي على مكونات مخزنية.");
  }
  const ingredients = lines.map((row) => {
    if (!row.active) {
      throw new Error(`المكون المخزني "${row.item_name}" غير مفعل حالياً.`);
    }
    const from = unitScaleInfo(String(row.unit));
    const to = unitScaleInfo(String(row.item_unit));
    if (from.family !== to.family) {
      throw new Error(`وحدة وصفة "${row.item_name}" غير متوافقة مع وحدة المخزون.`);
    }
    const converted = (Number(row.amount) * from.base) / to.base;
    const amountMilli = Math.round(converted * 1000);
    if (!Number.isSafeInteger(amountMilli) || amountMilli <= 0) {
      throw new Error(`كمية مكون "${row.item_name}" في الوصفة غير صالحة.`);
    }
    return {
      inventoryItemId: String(row.inventory_item_id),
      name: String(row.item_name),
      stockUnit: String(row.item_unit),
      amountMilli,
      recipeUnit: String(row.unit),
      wastePercent: Math.min(100, Number(recipe.waste_percent) + Number(row.waste_percent)),
    };
  });
  return {
    id: String(recipe.id),
    version: Number(recipe.version),
    wastePercent: Number(recipe.waste_percent),
    ingredients,
  };
}

async function consumeCafeOrderRecipesTx(tx: TxConnection, orderId: string, actorId: string) {
  const orderLines = await tx.rows<Record<string, any>>(
    "SELECT id, quantity, recipe_snapshot_json, recipe_deducted_at FROM public.cafe_order_items WHERE order_id=? ORDER BY id FOR UPDATE",
    [orderId],
  );
  const totals = new Map<string, { inventoryItemId: string; name: string; stockUnit: string; amountMilli: number }>();
  const lineIdsToMark: string[] = [];

  for (const row of orderLines) {
    if (row.recipe_deducted_at || row.recipe_snapshot_json == null) continue;
    const snap = fromJson<any>(row.recipe_snapshot_json, null);
    if (!snap || !Array.isArray(snap.ingredients)) continue;
    const qty = Number(row.quantity || 0);
    for (const ing of snap.ingredients) {
      const perServing = Number(ing.amountMilli);
      const waste = Number(ing.wastePercent || 0);
      if (!ing.inventoryItemId || !Number.isSafeInteger(perServing) || perServing <= 0) continue;
      const amountMilli = Math.round((perServing * qty * (100 + waste)) / 100);
      const key = String(ing.inventoryItemId);
      const agg = totals.get(key) || {
        inventoryItemId: key,
        name: String(ing.name),
        stockUnit: String(ing.stockUnit),
        amountMilli: 0,
      };
      agg.amountMilli += amountMilli;
      totals.set(key, agg);
    }
    lineIdsToMark.push(String(row.id));
  }

  if (totals.size > 0) {
    const itemIds = [...totals.keys()].sort();
    const invRows = await tx.rows<Record<string, any>>(
      `SELECT id, name, unit, quantity, version, active FROM public.inventory_items WHERE id IN (${itemIds.map(() => "?").join(",")}) ORDER BY id FOR UPDATE`,
      itemIds,
    );
    const invMap = new Map(invRows.map((r) => [String(r.id), r]));
    for (const itemId of itemIds) {
      const item = invMap.get(itemId);
      const need = totals.get(itemId)!;
      if (!item || !item.active) {
        throw new Error(`المكون المخزني "${need.name}" غير مفعل حالياً.`);
      }
      const before = Math.round(Number(item.quantity) * 1000);
      const after = before - need.amountMilli;
      if (!Number.isSafeInteger(after) || after < 0) {
        throw new Error(`الرصيد غير كافٍ للصنف المخزني "${item.name}".`);
      }
      const movementKey = createHash("sha256").update(`cafe-order:${orderId}:inventory:${itemId}`).digest("hex");
      await tx.execute(
        `INSERT INTO public.inventory_movements (id, item_id, delta_milli, before_milli, after_milli, reason, idempotency_key, created_by, movement_type, order_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sale', ?)`,
        [
          randomUUID(),
          itemId,
          -need.amountMilli,
          before,
          after,
          `Recipe consumption for Café order ${orderId}`,
          movementKey,
          actorId,
          orderId,
        ],
      );
      await tx.execute(
        "UPDATE public.inventory_items SET quantity=?, version=version+1, updated_by=? WHERE id=? AND version=?",
        [(after / 1000).toFixed(3), actorId, itemId, Number(item.version)],
      );
    }
  }
  for (const lineId of lineIdsToMark) {
    await tx.execute(
      "UPDATE public.cafe_order_items SET recipe_deducted_at=CURRENT_TIMESTAMP(3) WHERE id=? AND recipe_deducted_at IS NULL",
      [lineId],
    );
  }
}

async function resolveMenuItemTx(
  tx: TxConnection,
  spec: { menuItemId?: unknown; itemName?: unknown },
): Promise<Record<string, any>> {
  const menuItemId = typeof spec.menuItemId === "string" ? spec.menuItemId.trim() : "";
  if (menuItemId && UUID_RE.test(menuItemId)) {
    const item = await tx.first<Record<string, any>>(
      `SELECT i.*, c.name AS category_name
         FROM public.menu_items i JOIN public.menu_categories c ON c.id = i.category_id
        WHERE i.id = ? LIMIT 1 FOR UPDATE`,
      [menuItemId],
    );
    if (!item || !item.active) throw new Error("الصنف المطلوب غير متاح في المنيو.");
    return item;
  }
  const itemName = typeof spec.itemName === "string" ? spec.itemName.trim() : "";
  if (!itemName) throw new Error("لازم تحدد اسم الصنف من المنيو.");
  const exact = await tx.first<Record<string, any>>(
    `SELECT i.*, c.name AS category_name
       FROM public.menu_items i JOIN public.menu_categories c ON c.id = i.category_id
      WHERE i.active = TRUE AND (LOWER(i.name) = LOWER(?) OR LOWER(COALESCE(i.name_ar,'')) = LOWER(?))
      LIMIT 1 FOR UPDATE`,
    [itemName, itemName],
  );
  if (exact) return exact;
  const like = `%${itemName.replace(/[%_]/g, "\\$&")}%`;
  const fuzzy = await tx.rows<Record<string, any>>(
    `SELECT i.*, c.name AS category_name
       FROM public.menu_items i JOIN public.menu_categories c ON c.id = i.category_id
      WHERE i.active = TRUE AND (i.name ILIKE ? ESCAPE '\\' OR COALESCE(i.name_ar,'') ILIKE ? ESCAPE '\\')
      ORDER BY LENGTH(i.name) ASC LIMIT 3 FOR UPDATE`,
    [like, like],
  );
  if (!fuzzy.length) {
    throw new Error(`ملقيتش صنف اسمه "${itemName}" في منيو الكافيه.`);
  }
  return fuzzy[0]!;
}

async function getCafeChargeConfigTx(tx: TxConnection): Promise<CafeChargeConfig> {
  const row = await tx.first<Record<string, any>>(
    "SELECT cafe_service_enabled, cafe_service_percent, cafe_vat_enabled, cafe_vat_percent FROM public.pricing_config WHERE id = 1",
  );
  return {
    serviceEnabled: Boolean(row?.cafe_service_enabled ?? false),
    servicePercent: Number(row?.cafe_service_percent ?? 12),
    vatEnabled: Boolean(row?.cafe_vat_enabled ?? false),
    vatPercent: Number(row?.cafe_vat_percent ?? 14),
  };
}

async function allocateCafeInvoiceNumberTx(tx: TxConnection): Promise<string> {
  const dateStr = todayCairo();
  const seqTbl = await tx.first<{ seq_tbl: string | null }>(
    "SELECT to_regclass('public.cafe_daily_sequences') AS seq_tbl",
  );
  if (seqTbl?.seq_tbl) {
    await tx.execute(
      "INSERT INTO public.cafe_daily_sequences (business_date, last_number) VALUES (?, 0) ON CONFLICT (business_date) DO NOTHING",
      [dateStr],
    );
    const seq = await tx.first<{ last_number: number }>(
      "SELECT last_number FROM public.cafe_daily_sequences WHERE business_date=? FOR UPDATE",
      [dateStr],
    );
    const next = Number(seq?.last_number || 0) + 1;
    await tx.execute("UPDATE public.cafe_daily_sequences SET last_number=? WHERE business_date=?", [
      next,
      dateStr,
    ]);
    return `#${String(next).padStart(3, "0")}`;
  }
  const cnt = await tx.first<{ cnt: number }>(
    "SELECT COUNT(*)::int AS cnt FROM public.cafe_orders WHERE to_char(created_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') = ?",
    [dateStr],
  );
  return `#${String(Number(cnt?.cnt || 0) + 1).padStart(3, "0")}`;
}

async function auditAiAction(
  actor: AppUser,
  action: string,
  entity: string,
  entityId: string,
  after: unknown,
  result: "success" | "failure" | "cancelled" = "success",
) {
  try {
    await withTransaction(async (tx) => {
      await tx.execute(
        `INSERT INTO public.audit_log
          (id, actor_id, action, entity, entity_id, after_json, department, category, actor_username, actor_role, result)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'ai', ?, ?, ?)`,
        [
          randomUUID(),
          actor.id,
          action,
          entity,
          entityId,
          JSON.stringify({
            agent: "playpause_ai_daktara",
            ...(after && typeof after === "object" ? after : { value: after }),
          }),
          actor.role === "kids_cashier" ? "kids" : actor.role === "cafe_cashier" ? "cafe" : "management",
          `${actor.username || actor.display_name} (via daktara)`,
          actor.role,
          result,
        ],
      );
    });
  } catch (err) {
    console.warn("[playpause-ai] audit write failed:", err);
  }
}

export async function executeAiTool(
  actor: AppUser,
  toolName: string,
  rawArgs: Record<string, unknown>,
  confirmed = false,
): Promise<{
  result: AiToolExecutionResult;
  pendingConfirmation?: PendingConfirmationAction;
  clientAction?: AiClientAction;
}> {
  const mgmt = isManagement(actor);

  // Sensitive actions ALWAYS gate behind explicit user confirmation
  if ((toolName === "update_product_price" || toolName === "close_shift") && !confirmed) {
    if (!mgmt) {
      return {
        result: {
          name: toolName,
          status: "denied",
          summary: "العملية دي متاحة فقط للإدارة أو المالك.",
        },
      };
    }
    const token = signConfirmationToken({
      userId: actor.id,
      toolName,
      args: rawArgs,
      exp: Date.now() + 5 * 60_000,
    });
    const descAr =
      toolName === "update_product_price"
        ? `تعديل سعر الصنف "${String(rawArgs.itemName || "")}" إلى ${Number(rawArgs.newPriceEgp || 0).toFixed(2)} ج.م`
        : `إغلاق الوردية ${String(rawArgs.shiftId || "").slice(0, 8)} بعهدة فعلية ${Number(rawArgs.actualCashEgp || 0).toFixed(2)} ج.م`;
    const descEn =
      toolName === "update_product_price"
        ? `Update price of "${String(rawArgs.itemName || "")}" to ${Number(rawArgs.newPriceEgp || 0).toFixed(2)} EGP`
        : `Close shift ${String(rawArgs.shiftId || "").slice(0, 8)} with actual cash ${Number(rawArgs.actualCashEgp || 0).toFixed(2)} EGP`;

    await auditAiAction(actor, `ai.proposed.${toolName}`, "ai_action", toolName, rawArgs);

    return {
      result: {
        name: toolName,
        status: "awaiting_confirmation",
        summary: `في انتظار موافقتك قبل التنفيذ: ${descAr}`,
        data: rawArgs,
      },
      pendingConfirmation: {
        token,
        toolName,
        titleAr: toolName === "update_product_price" ? "تأكيد تعديل السعر" : "تأكيد إغلاق الوردية",
        titleEn: toolName === "update_product_price" ? "Confirm Price Change" : "Confirm Shift Close",
        descriptionAr: descAr,
        descriptionEn: descEn,
        args: rawArgs,
        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      },
    };
  }

  try {
    switch (toolName) {
      case "get_daily_sales": {
        const targetDate =
          typeof rawArgs.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawArgs.date)
            ? rawArgs.date
            : todayCairo();
        const deptFilter = mgmt
          ? ""
          : actor.role === "kids_cashier"
            ? "AND business_type='kids_ticket'"
            : "AND business_type='cafe_order'";
        const data = await rows<Record<string, any>>(
          `SELECT business_type, kind, method, SUM(amount_minor) AS total_minor, COUNT(*) AS count
             FROM public.payments
            WHERE to_char(created_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') = ? ${deptFilter}
            GROUP BY business_type, kind, method`,
          [targetDate],
        );
        const totalPaidMinor = data
          .filter((r) => r.kind === "payment")
          .reduce((sum, r) => sum + Number(r.total_minor || 0), 0);
        const totalRefundMinor = data
          .filter((r) => r.kind === "refund")
          .reduce((sum, r) => sum + Number(r.total_minor || 0), 0);
        return {
          result: {
            name: toolName,
            status: "success",
            summary: `مبيعات ${targetDate}: صافي ${moneyEgp(totalPaidMinor - totalRefundMinor)} (تحصيل ${moneyEgp(totalPaidMinor)}، مرتجع ${moneyEgp(totalRefundMinor)})`,
            data: {
              date: targetDate,
              netSalesMinor: totalPaidMinor - totalRefundMinor,
              grossSalesMinor: totalPaidMinor,
              refundsMinor: totalRefundMinor,
              breakdown: data.map((r) => ({
                division: r.business_type,
                kind: r.kind,
                method: r.method,
                amountEgp: Number(r.total_minor || 0) / 100,
                count: Number(r.count || 0),
              })),
            },
          },
        };
      }

      case "get_sales_by_department": {
        if (!mgmt) {
          return {
            result: {
              name: toolName,
              status: "denied",
              summary: "مقارنة الأقسام متاحة للإدارة فقط.",
            },
          };
        }
        const from =
          typeof rawArgs.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawArgs.from)
            ? rawArgs.from
            : todayCairo();
        const to =
          typeof rawArgs.to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawArgs.to)
            ? rawArgs.to
            : from;
        const data = await rows<Record<string, any>>(
          `SELECT business_type,
                  COALESCE(SUM(CASE WHEN kind='payment' THEN amount_minor ELSE -amount_minor END),0) AS net_minor,
                  COUNT(*) AS tx_count
             FROM public.payments
            WHERE to_char(created_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') BETWEEN ? AND ?
            GROUP BY business_type`,
          [from, to],
        );
        return {
          result: {
            name: toolName,
            status: "success",
            summary: `مقارنة الأقسام من ${from} إلى ${to}`,
            data: data.map((r) => ({
              department: r.business_type === "kids_ticket" ? "Kids Area" : "Café",
              netSalesEgp: Number(r.net_minor || 0) / 100,
              transactions: Number(r.tx_count || 0),
            })),
          },
        };
      }

      case "get_shift_summary": {
        const requestedArea = typeof rawArgs.area === "string" ? rawArgs.area : "all";
        const area = mgmt
          ? requestedArea === "all"
            ? null
            : requestedArea
          : actor.role === "kids_cashier"
            ? "kids"
            : "cafe";
        const list = await rows<Record<string, any>>(
          `SELECT id, area, status, opening_float_minor, expected_minor, actual_minor, variance_minor, opened_at, closed_at
             FROM public.shifts
             ${area ? "WHERE area = ?" : ""}
            ORDER BY opened_at DESC LIMIT 8`,
          area ? [area] : [],
        );
        return {
          result: {
            name: toolName,
            status: "success",
            summary: `تم جلب ${list.length} ورديات.`,
            data: list.map((s) => ({
              id: s.id,
              area: s.area,
              status: s.status,
              openingFloatEgp: Number(s.opening_float_minor || 0) / 100,
              expectedEgp: Number(s.expected_minor || 0) / 100,
              actualEgp: s.actual_minor == null ? null : Number(s.actual_minor) / 100,
              openedAt: s.opened_at,
              closedAt: s.closed_at,
            })),
          },
        };
      }

      case "search_customer": {
        if (!hasKidsAccess(actor)) {
          return {
            result: {
              name: toolName,
              status: "denied",
              summary: "البحث في سجل عملاء منطقة الأطفال متاح للإدارة وكاشير الأطفال فقط.",
            },
          };
        }
        const q = String(rawArgs.query || "").trim();
        const like = `%${q.replace(/[%_]/g, "\\$&")}%`;
        const tickets = await rows<Record<string, any>>(
          `SELECT id, code, daily_number, invoice_number, child_name, parent_name, parent_phone, status, total_minor, paid_minor, business_date, expected_end_at
             FROM public.kids_tickets
            WHERE child_name ILIKE ? ESCAPE '\\' OR parent_name ILIKE ? ESCAPE '\\' OR parent_phone ILIKE ? ESCAPE '\\' OR code::text = ? OR daily_number::text = ?
            ORDER BY started_at DESC LIMIT 10`,
          [like, like, like, q, q],
        );
        return {
          result: {
            name: toolName,
            status: "success",
            summary: `تم العثور على ${tickets.length} تذاكر مطابقة لـ "${q}".`,
            data: tickets.map((t) => ({
              id: t.id,
              ticketNo: t.daily_number ?? t.code,
              invoiceNumber: t.invoice_number,
              childName: t.child_name,
              parentName: t.parent_name,
              parentPhone: t.parent_phone,
              status: t.status,
              date: t.business_date,
              totalEgp: Number(t.total_minor || 0) / 100,
              paidEgp: Number(t.paid_minor || 0) / 100,
              ...computeTicketMinutesLeft(t.expected_end_at),
            })),
          },
        };
      }

      case "list_kids_tickets": {
        if (!hasKidsAccess(actor)) {
          return {
            result: {
              name: toolName,
              status: "denied",
              summary: "متابعة تذاكر منطقة الأطفال متاحة للإدارة وكاشير الأطفال فقط.",
            },
          };
        }
        const statusFilter = typeof rawArgs.status === "string" ? rawArgs.status : "active";
        const search = typeof rawArgs.search === "string" ? rawArgs.search.trim() : "";
        const limit = Math.min(30, Math.max(1, Number(rawArgs.limit || 15)));
        const where: string[] = [];
        const params: unknown[] = [];

        if (statusFilter === "overtime") {
          where.push("status = 'active' AND expected_end_at < now()");
        } else if (statusFilter !== "all") {
          where.push("status = ?");
          params.push(statusFilter);
        }
        if (search) {
          const like = `%${search.replace(/[%_]/g, "\\$&")}%`;
          where.push("(child_name ILIKE ? ESCAPE '\\' OR parent_name ILIKE ? ESCAPE '\\' OR parent_phone ILIKE ? ESCAPE '\\' OR daily_number::text = ?)");
          params.push(like, like, like, search);
        }
        params.push(limit);

        const list = await rows<Record<string, any>>(
          `SELECT id, code, daily_number, invoice_number, child_name, parent_name, parent_phone, siblings, companion_count, duration_minutes, started_at, expected_end_at, status, total_minor, paid_minor, currency
             FROM public.kids_tickets
            ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
            ORDER BY started_at DESC LIMIT ?`,
          params,
        );
        const nowMs = Date.now();
        return {
          result: {
            name: toolName,
            status: "success",
            summary: list.length ? `يوجد ${list.length} تذاكر في منطقة الأطفال.` : "مفيش تذاكر مطابقة حالياً.",
            data: list.map((t) => ({
              id: t.id,
              ticketNo: t.daily_number ?? t.code,
              invoiceNumber: t.invoice_number,
              childName: t.child_name,
              parentName: t.parent_name,
              parentPhone: t.parent_phone,
              siblings: Number(t.siblings || 0),
              status: t.status,
              durationMinutes: Number(t.duration_minutes || 0),
              totalEgp: Number(t.total_minor || 0) / 100,
              paidEgp: Number(t.paid_minor || 0) / 100,
              dueEgp: Math.max(0, Number(t.total_minor || 0) - Number(t.paid_minor || 0)) / 100,
              expectedEndAt: t.expected_end_at,
              ...computeTicketMinutesLeft(t.expected_end_at, nowMs),
            })),
          },
        };
      }

      case "get_ticket_details": {
        if (!hasKidsAccess(actor)) {
          return {
            result: { name: toolName, status: "denied", summary: "عرض تفاصيل التذاكر متاح للإدارة وكاشير الأطفال فقط." },
          };
        }
        const ticket = await resolveKidsTicket(rawArgs);
        if (!ticket) {
          return { result: { name: toolName, status: "failed", summary: "ملقيتش تذكرة مطابقة بالبيانات دي." } };
        }
        const timing = computeTicketMinutesLeft(ticket.expected_end_at);
        return {
          result: {
            name: toolName,
            status: "success",
            summary: `تذكرة #${ticket.daily_number ?? ticket.code} للطفل ${ticket.child_name}: الإجمالي ${moneyEgp(ticket.total_minor)}، المدفوع ${moneyEgp(ticket.paid_minor)}${ticket.status === "active" ? (timing.overtimeMinutes > 0 ? `، متأخر ${timing.overtimeMinutes} دقيقة` : `، باقي ${timing.remainingMinutes} دقيقة`) : ""}.`,
            data: {
              id: ticket.id,
              ticketNo: ticket.daily_number ?? ticket.code,
              invoiceNumber: ticket.invoice_number,
              childName: ticket.child_name,
              parentName: ticket.parent_name,
              parentPhone: ticket.parent_phone,
              siblings: Number(ticket.siblings || 0),
              companionCount: Number(ticket.companion_count ?? ticket.supervisors ?? 1),
              durationMinutes: Number(ticket.duration_minutes || 0),
              status: ticket.status,
              totalEgp: Number(ticket.total_minor || 0) / 100,
              paidEgp: Number(ticket.paid_minor || 0) / 100,
              dueEgp: Math.max(0, Number(ticket.total_minor || 0) - Number(ticket.paid_minor || 0)) / 100,
              startedAt: ticket.started_at,
              expectedEndAt: ticket.expected_end_at,
              notes: ticket.notes || null,
              ...timing,
            },
          },
        };
      }

      case "create_kids_ticket": {
        if (!hasKidsAccess(actor)) {
          return {
            result: { name: toolName, status: "denied", summary: "إصدار تذاكر الأطفال متاح للإدارة وكاشير الأطفال فقط." },
          };
        }
        const childName = String(rawArgs.childName || "").trim().slice(0, 191);
        if (!childName) {
          return { result: { name: toolName, status: "failed", summary: "لازم تقولي اسم الطفل عشان أطلع التذكرة." } };
        }
        const durationMinutes = Number.isInteger(Number(rawArgs.durationMinutes))
          ? Math.max(30, Math.min(480, Number(rawArgs.durationMinutes)))
          : 60;
        const siblings = Math.max(0, Math.min(20, Math.round(Number(rawArgs.siblings || 0))));
        const companionCount = Math.max(0, Math.min(20, Math.round(Number(rawArgs.companionCount ?? 1))));
        const advanceMinor = Math.max(0, Math.round(Number(rawArgs.advanceEgp || 0) * 100));
        const payMethod = ["cash", "instapay", "card", "other"].includes(String(rawArgs.paymentMethod))
          ? String(rawArgs.paymentMethod)
          : "cash";
        const parentName = typeof rawArgs.parentName === "string" ? rawArgs.parentName.trim().slice(0, 191) || null : null;
        const parentPhone = typeof rawArgs.parentPhone === "string" ? rawArgs.parentPhone.trim().slice(0, 40) || null : null;
        const notes = typeof rawArgs.notes === "string" ? rawArgs.notes.trim().slice(0, 500) || null : null;

        const created = await withTransaction(async (tx) => {
          await lockAppState(tx);
          const shift = await tx.first<{ id: string; currency: string }>(
            "SELECT id, currency FROM public.shifts WHERE area='kids' AND status='open' ORDER BY opened_at DESC LIMIT 1 FOR UPDATE",
          );
          if (!shift) {
            throw new Error("لازم تفتح وردية منطقة الأطفال الأول قبل ما نطلع تذكرة.");
          }
          const cfg = await tx.first<Record<string, any>>(
            "SELECT currency, timezone, interval_minutes, interval_rates, sibling_discount_percent, companion_free_count, companion_fee_minor, kids_vat_enabled, kids_vat_percent, version FROM public.pricing_config WHERE id = 1",
          );
          if (!cfg) throw new Error("تسعيرة منطقة الأطفال مش متظبطة في الإعدادات.");
          if (String(cfg.currency) !== String(shift.currency)) {
            throw new Error("عملة الوردية المفتوحة مش متطابقة مع عملة التسعيرة.");
          }
          const intervalMinutes = Number(cfg.interval_minutes || 60);
          const intervalRates = (fromJson<Array<{ interval: number; priceMinor: number; enabled?: boolean }>>(cfg.interval_rates, []) || [])
            .filter((r) => r && r.enabled !== false)
            .sort((a, b) => a.interval - b.interval);
          if (!intervalRates.length) throw new Error("لا توجد شرائح أسعار مفعلة لمنطقة الأطفال.");

          const intervalCount = Math.ceil(durationMinutes / intervalMinutes);
          const hasHalfHourSteps = durationMinutes % 30 === 0;
          let singleChildMinor = 0;
          for (let i = 1; i <= intervalCount; i++) {
            const rate = intervalRates.find((r) => r.interval === i) || intervalRates.filter((r) => r.interval <= i).at(-1);
            if (!rate) throw new Error(`لا توجد تسعيرة للفترة رقم ${i}.`);
            const elapsed = durationMinutes - (i - 1) * intervalMinutes;
            const portion = Math.min(intervalMinutes, elapsed);
            const isHalfStepPartial = i === intervalCount && portion < intervalMinutes && hasHalfHourSteps;
            singleChildMinor += isHalfStepPartial
              ? Math.round((Number(rate.priceMinor) * portion) / intervalMinutes)
              : Number(rate.priceMinor);
          }

          const siblingPct = Number(cfg.sibling_discount_percent ?? 10);
          const childrenGrossMinor = singleChildMinor * (1 + siblings);
          const siblingDiscountMinor = siblings > 0 ? Math.round((singleChildMinor * siblings * siblingPct) / 100) : 0;
          const compFree = Number(cfg.companion_free_count ?? 1);
          const compFee = Number(cfg.companion_fee_minor ?? 5000);
          const compChargeMinor = Math.max(0, companionCount - compFree) * compFee;
          const baseMinor = childrenGrossMinor + compChargeMinor;
          const subtotalMinor = Math.max(0, childrenGrossMinor - siblingDiscountMinor + compChargeMinor);
          const vatEnabled = Boolean(cfg.kids_vat_enabled ?? false);
          const vatPercent = Number(cfg.kids_vat_percent ?? 14);
          const vatMinor = vatEnabled ? Math.round((subtotalMinor * vatPercent) / 100) : 0;
          const totalMinor = subtotalMinor + vatMinor;

          if (advanceMinor > totalMinor) {
            throw new Error(`المبلغ المدفوع مقدماً (${moneyEgp(advanceMinor)}) أكبر من إجمالي التذكرة (${moneyEgp(totalMinor)}).`);
          }

          const now = new Date();
          const businessDate = todayCairo();
          await tx.execute(
            "INSERT INTO public.kids_daily_sequences (business_date, last_number) VALUES (?, 0) ON CONFLICT (business_date) DO NOTHING",
            [businessDate],
          );
          const seq = await tx.first<{ last_number: number }>(
            "SELECT last_number FROM public.kids_daily_sequences WHERE business_date=? FOR UPDATE",
            [businessDate],
          );
          const dailyNumber = Number(seq?.last_number || 0) + 1;
          await tx.execute("UPDATE public.kids_daily_sequences SET last_number=? WHERE business_date=?", [
            dailyNumber,
            businessDate,
          ]);
          const invoiceNumber = `K-${businessDate.replace(/-/g, "")}-${String(dailyNumber).padStart(4, "0")}`;
          const expectedEnd = new Date(now.getTime() + durationMinutes * 60_000);
          const ticketId = randomUUID();
          const receiptSnapshot = {
            schemaVersion: 1,
            kind: "kids_ticket",
            invoiceNumber,
            businessDate,
            ticketNumber: dailyNumber,
            childName,
            parentName,
            parentPhone,
            companionCount,
            durationMinutes,
            startedAt: now.toISOString(),
            expectedEndAt: expectedEnd.toISOString(),
            currency: String(cfg.currency),
            baseMinor,
            discountMinor: siblingDiscountMinor,
            subtotalMinor,
            vatEnabled,
            vatPercent,
            vatMinor,
            totalMinor,
            paidMinor: advanceMinor,
            amountDueMinor: totalMinor - advanceMinor,
            paymentMethod: advanceMinor > 0 ? payMethod : null,
            notes,
          };

          await tx.execute(
            `INSERT INTO public.kids_tickets
              (id, child_name, parent_name, parent_phone, siblings, sibling_names_json, supervisors, companion_count, business_date, daily_number, invoice_number, duration_minutes, started_at, expected_end_at, status, base_minor, discount_minor, vat_enabled, vat_percent, vat_minor, total_minor, paid_minor, currency, notes, pricing_snapshot, receipt_snapshot_json, shift_id, created_by, updated_by)
             VALUES (?, ?, ?, ?, ?, '[]'::jsonb, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              ticketId,
              childName,
              parentName,
              parentPhone,
              siblings,
              companionCount,
              companionCount,
              businessDate,
              dailyNumber,
              invoiceNumber,
              durationMinutes,
              now,
              expectedEnd,
              baseMinor,
              siblingDiscountMinor,
              vatEnabled,
              vatPercent,
              vatMinor,
              totalMinor,
              advanceMinor,
              String(cfg.currency),
              notes,
              JSON.stringify({ pricingVersion: Number(cfg.version), businessDate, dailyNumber, durationMinutes }),
              JSON.stringify(receiptSnapshot),
              shift.id,
              actor.id,
              actor.id,
            ],
          );

          if (advanceMinor > 0) {
            await tx.execute(
              `INSERT INTO public.payments (id, business_type, business_id, shift_id, kind, amount_minor, currency, method, idempotency_key, created_by)
               VALUES (?, 'kids_ticket', ?, ?, 'payment', ?, ?, ?, ?, ?)`,
              [
                randomUUID(),
                ticketId,
                shift.id,
                advanceMinor,
                String(cfg.currency),
                payMethod,
                createHash("sha256").update(`ai-ticket:${ticketId}`).digest("hex"),
                actor.id,
              ],
            );
          }

          await writeEvent(tx, actor.id, "ticket", ticketId, "created", {
            id: ticketId,
            ticketNumber: dailyNumber,
            businessDate,
            status: "active",
            totalMinor,
            currency: String(cfg.currency),
          });
          await writeAudit(tx, actor.id, "ticket.created_via_ai", "ticket", ticketId, null, {
            ticketNumber: dailyNumber,
            childName,
            durationMinutes,
            totalMinor,
            paidMinor: advanceMinor,
            agent: "playpause_ai_daktara",
          });

          return {
            id: ticketId,
            ticketNo: dailyNumber,
            invoiceNumber,
            childName,
            durationMinutes,
            totalEgp: totalMinor / 100,
            paidEgp: advanceMinor / 100,
            dueEgp: (totalMinor - advanceMinor) / 100,
            expectedEndAt: expectedEnd.toISOString(),
          };
        });

        return {
          result: {
            name: toolName,
            status: "success",
            summary: `اتسجلت تذكرة #${created.ticketNo} باسم ${created.childName} (${created.durationMinutes} دقيقة) — الإجمالي ${created.totalEgp.toFixed(2)} ج.م، المدفوع ${created.paidEgp.toFixed(2)} ج.م.`,
            data: created,
          },
        };
      }

      case "trigger_print_ticket": {
        if (!hasKidsAccess(actor)) {
          return {
            result: { name: toolName, status: "denied", summary: "طباعة تذاكر الأطفال متاحة للإدارة وكاشير الأطفال فقط." },
          };
        }
        const ticket = await resolveKidsTicket(rawArgs);
        if (!ticket) {
          return { result: { name: toolName, status: "failed", summary: "ملقيتش التذكرة المطلوبة للطباعة." } };
        }
        return {
          result: {
            name: toolName,
            status: "success",
            summary: `فتحتلك شاشة طباعة تذكرة #${ticket.daily_number ?? ticket.code} (${ticket.child_name}).`,
            data: { ticketId: ticket.id, ticketNo: ticket.daily_number ?? ticket.code, childName: ticket.child_name },
          },
          clientAction: { type: "print_ticket", ticketId: String(ticket.id) },
        };
      }

      case "search_cafe_menu": {
        if (!hasCafeAccess(actor)) {
          return {
            result: { name: toolName, status: "denied", summary: "منيو الكافيه متاح للإدارة وكاشير الكافيه فقط." },
          };
        }
        const q = typeof rawArgs.query === "string" ? rawArgs.query.trim() : "";
        const category = typeof rawArgs.category === "string" ? rawArgs.category.trim() : "";
        const includeUnavailable = rawArgs.includeUnavailable === true;
        const where: string[] = [];
        const params: unknown[] = [];
        if (!includeUnavailable) where.push("i.active = TRUE");
        if (q) {
          const like = `%${q.replace(/[%_]/g, "\\$&")}%`;
          where.push("(i.name ILIKE ? ESCAPE '\\' OR COALESCE(i.name_ar,'') ILIKE ? ESCAPE '\\' OR c.name ILIKE ? ESCAPE '\\')");
          params.push(like, like, like);
        }
        if (category) {
          const catLike = `%${category.replace(/[%_]/g, "\\$&")}%`;
          where.push("c.name ILIKE ? ESCAPE '\\'");
          params.push(catLike);
        }
        const list = await rows<Record<string, any>>(
          `SELECT i.id, i.name, i.name_ar, i.price_minor, i.currency, i.active, i.variants_json, i.addons_json, c.name AS category_name
             FROM public.menu_items i
             JOIN public.menu_categories c ON c.id = i.category_id
            ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
            ORDER BY c.sort_order ASC, i.name ASC LIMIT 25`,
          params,
        );
        return {
          result: {
            name: toolName,
            status: "success",
            summary: list.length ? `لقيت ${list.length} أصناف في منيو الكافيه.` : "ملقيتش أصناف مطابقة في المنيو.",
            data: list.map((it) => ({
              id: it.id,
              name: it.name,
              nameAr: it.name_ar || null,
              category: it.category_name,
              priceEgp: Number(it.price_minor || 0) / 100,
              active: Boolean(it.active),
              variants: decodeCafeOptions(it.variants_json).map((v) => ({ name: v.name, extraEgp: v.priceMinor / 100 })),
              addons: decodeCafeOptions(it.addons_json).map((a) => ({ name: a.name, extraEgp: a.priceMinor / 100 })),
            })),
          },
        };
      }

      case "create_cafe_order": {
        if (!hasCafeAccess(actor)) {
          return {
            result: { name: toolName, status: "denied", summary: "إنشاء طلبات الكافيه متاح للإدارة وكاشير الكافيه فقط." },
          };
        }
        const itemsInput = Array.isArray(rawArgs.items) ? rawArgs.items : [];
        if (!itemsInput.length) {
          return { result: { name: toolName, status: "failed", summary: "لازم تحدد صنف واحد على الأقل عشان أفتح الطلب." } };
        }

        const created = await withTransaction(async (tx) => {
          await lockAppState(tx);
          const shift = await tx.first<{ id: string; currency: string }>(
            "SELECT id, currency FROM public.shifts WHERE area='cafe' AND status='open' ORDER BY opened_at DESC LIMIT 1 FOR UPDATE",
          );
          if (!shift) {
            throw new Error("لازم تفتح وردية الكافيه الأول قبل ما نسجل أي طلب.");
          }

          let tableId: number | null = null;
          let stationLabel: string | null = null;
          const reqTableNum = rawArgs.tableNumber != null ? Number(rawArgs.tableNumber) : null;
          const reqTableLabel = typeof rawArgs.tableLabel === "string" ? rawArgs.tableLabel.trim() : "";

          if ((reqTableNum && Number.isInteger(reqTableNum)) || reqTableLabel) {
            const tableRow = await tx.first<Record<string, any>>(
              `SELECT id, label, active, status_override FROM public.cafe_tables
                WHERE active = TRUE AND (table_number = ? OR label = ? OR label = ?)
                ORDER BY id ASC LIMIT 1 FOR UPDATE`,
              [reqTableNum ?? -1, reqTableLabel || String(reqTableNum), reqTableNum ? `Table ${reqTableNum}` : reqTableLabel],
            );
            if (!tableRow || !tableRow.active || tableRow.status_override === "unavailable") {
              throw new Error("الترابيزة المختارة مش موجودة أو غير متاحة حالياً.");
            }
            const occupied = await tx.first<{ id: string }>(
              "SELECT id FROM public.cafe_orders WHERE table_id = ? AND status IN ('open','sent','preparing','ready','served') LIMIT 1 FOR UPDATE",
              [tableRow.id],
            );
            if (occupied) {
              throw new Error(`ترابيزة ${tableRow.label} عليها طلب مفتوح بالفعل، ممكن نعدل الطلب الحالي بدل ما نفتح جديد.`);
            }
            await tx.execute(
              "UPDATE public.cafe_tables SET reserved=FALSE, status_override=NULL, reservation_json=NULL, updated_by=? WHERE id=?",
              [actor.id, tableRow.id],
            );
            tableId = Number(tableRow.id);
            stationLabel = `Table ${String(tableRow.label)}`;
          }

          const orderType: CafeOrderType =
            rawArgs.orderType === "takeaway" || tableId === null ? "takeaway" : "dine_in";

          const builtLines: Array<{
            id: string;
            menuItemId: string;
            name: string;
            category: string;
            quantity: number;
            unitMinor: number;
            lineMinor: number;
            currency: string;
            modifiers: unknown[];
            notes: string | null;
            recipeSnapshot: unknown | null;
          }> = [];

          for (const rawLine of itemsInput as Array<Record<string, unknown>>) {
            const qty = Math.round(Number(rawLine?.quantity || 0));
            if (!Number.isInteger(qty) || qty < 1 || qty > 50) {
              throw new Error("كمية كل صنف لازم تكون رقم صحيح من 1 إلى 50.");
            }
            const item = await resolveMenuItemTx(tx, {
              menuItemId: rawLine?.menuItemId,
              itemName: rawLine?.itemName,
            });
            const variants = decodeCafeOptions(item.variants_json);
            const addons = decodeCafeOptions(item.addons_json);
            let unitMinor = Number(item.price_minor);
            const modifiers: unknown[] = [];

            const reqVariant = typeof rawLine?.variant === "string" ? rawLine.variant.trim() : "";
            if (reqVariant) {
              const choice = variants.find((v) => v.name.toLowerCase() === reqVariant.toLowerCase());
              if (!choice) throw new Error(`الحجم "${reqVariant}" غير متاح للصنف ${item.name}.`);
              unitMinor += choice.priceMinor;
              modifiers.push({ type: "variant", name: choice.name, priceMinor: choice.priceMinor });
            } else if (variants.length > 0) {
              const firstVar = variants[0]!;
              unitMinor += firstVar.priceMinor;
              modifiers.push({ type: "variant", name: firstVar.name, priceMinor: firstVar.priceMinor });
            }

            if (Array.isArray(rawLine?.addons)) {
              for (const addonName of rawLine.addons) {
                const choice = addons.find((a) => a.name.toLowerCase() === String(addonName).trim().toLowerCase());
                if (choice) {
                  unitMinor += choice.priceMinor;
                  modifiers.push({ type: "addon", name: choice.name, priceMinor: choice.priceMinor });
                }
              }
            }

            const recipeSnapshot = await snapshotCafeRecipeTx(tx, String(item.id));
            builtLines.push({
              id: randomUUID(),
              menuItemId: String(item.id),
              name: String(item.name),
              category: String(item.category_name),
              quantity: qty,
              unitMinor,
              lineMinor: unitMinor * qty,
              currency: String(item.currency),
              modifiers,
              notes: typeof rawLine?.notes === "string" ? rawLine.notes.trim().slice(0, 300) || null : null,
              recipeSnapshot,
            });
          }

          const currency = builtLines[0]!.currency;
          if (currency !== shift.currency) {
            throw new Error("عملة المنيو غير متطابقة مع عملة وردية الكافيه المفتوحة.");
          }

          const subtotalMinor = builtLines.reduce((sum, l) => sum + l.lineMinor, 0);
          const baseChargeCfg = await getCafeChargeConfigTx(tx);
          const effCfg = resolveEffectiveCafeChargeConfig(baseChargeCfg, orderType);
          const charges = calculateCafeCharges(subtotalMinor, 0, effCfg, orderType);
          const orderId = randomUUID();
          const invoiceNumber = await allocateCafeInvoiceNumberTx(tx);
          const takeawayNumber =
            orderType === "takeaway"
              ? `TA-${String(invoiceNumber).replace(/\D/g, "").slice(-3) || "001"}`
              : null;
          if (orderType === "takeaway" && !stationLabel) {
            stationLabel = takeawayNumber || "Takeaway";
          }
          const customerName = typeof rawArgs.customerName === "string" ? rawArgs.customerName.trim().slice(0, 120) || null : null;
          const customerPhone = typeof rawArgs.customerPhone === "string" ? rawArgs.customerPhone.trim().slice(0, 40) || null : null;
          const orderNotes = typeof rawArgs.notes === "string" ? rawArgs.notes.trim().slice(0, 500) || null : null;

          await tx.execute(
            `INSERT INTO public.cafe_orders
              (id, station_label, status, subtotal_minor, discount_minor, total_minor, paid_minor, currency, shift_id, version, created_by, updated_by, idempotency_key, table_id, invoice_number, notes, order_type, customer_name, customer_phone, takeaway_number, service_charge_enabled, service_charge_percent, service_charge_minor, vat_enabled, vat_percent, vat_minor)
             VALUES (?, ?, 'open', ?, 0, ?, 0, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              orderId,
              stationLabel,
              subtotalMinor,
              charges.totalMinor,
              currency,
              shift.id,
              actor.id,
              actor.id,
              createHash("sha256").update(`ai-order:${orderId}`).digest("hex"),
              tableId,
              invoiceNumber,
              orderNotes,
              orderType,
              customerName,
              customerPhone,
              takeawayNumber,
              effCfg.serviceEnabled,
              effCfg.servicePercent,
              charges.serviceMinor,
              effCfg.vatEnabled,
              effCfg.vatPercent,
              charges.vatMinor,
            ],
          );

          for (const line of builtLines) {
            await tx.execute(
              "INSERT INTO public.cafe_order_items (id, order_id, menu_item_id, name_snapshot, category_snapshot, quantity, unit_minor, line_minor, modifiers_snapshot, notes, recipe_snapshot_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
              [
                line.id,
                orderId,
                line.menuItemId,
                line.name,
                line.category,
                line.quantity,
                line.unitMinor,
                line.lineMinor,
                JSON.stringify(line.modifiers),
                line.notes,
                line.recipeSnapshot ? JSON.stringify(line.recipeSnapshot) : null,
              ],
            );
          }

          await writeEvent(tx, actor.id, "order", orderId, "created", {
            id: orderId,
            tableId,
            stationLabel,
            invoiceNumber,
            status: "open",
            totalMinor: charges.totalMinor,
          });
          await writeAudit(tx, actor.id, "order.created_via_ai", "order", orderId, null, {
            invoiceNumber,
            stationLabel,
            totalMinor: charges.totalMinor,
            agent: "playpause_ai_daktara",
          });

          return {
            orderId,
            invoiceNumber,
            stationLabel,
            orderType,
            totalEgp: charges.totalMinor / 100,
            items: builtLines.map((l) => ({ name: l.name, quantity: l.quantity, lineEgp: l.lineMinor / 100 })),
          };
        });

        return {
          result: {
            name: toolName,
            status: "success",
            summary: `اتفتح أوردر ${created.invoiceNumber} (${created.stationLabel}) بإجمالي ${created.totalEgp.toFixed(2)} ج.م.`,
            data: created,
          },
        };
      }

      case "modify_cafe_order": {
        if (!hasCafeAccess(actor)) {
          return {
            result: { name: toolName, status: "denied", summary: "تعديل طلبات الكافيه متاح للإدارة وكاشير الكافيه فقط." },
          };
        }
        const action = String(rawArgs.action || "");
        const modified = await withTransaction(async (tx) => {
          await lockAppState(tx);
          const order = await resolveCafeOrder(tx, rawArgs, true);
          if (!order) {
            throw new Error("ملقيتش طلب مفتوح/نشط بالبيانات دي لتعديله.");
          }
          const orderType: CafeOrderType =
            order.order_type === "takeaway" || order.table_id == null ? "takeaway" : "dine_in";
          const chargeCfg: CafeChargeConfig = {
            serviceEnabled: Boolean(order.service_charge_enabled),
            servicePercent: Number(order.service_charge_percent),
            vatEnabled: Boolean(order.vat_enabled),
            vatPercent: Number(order.vat_percent),
          };

          if (action === "update_notes") {
            const notes = typeof rawArgs.notes === "string" ? rawArgs.notes.trim().slice(0, 500) || null : null;
            await tx.execute(
              "UPDATE public.cafe_orders SET notes=?, version=version+1, updated_by=? WHERE id=?",
              [notes, actor.id, order.id],
            );
            await writeAudit(tx, actor.id, "order.notes_updated_via_ai", "order", String(order.id), { notes: order.notes }, { notes });
            return { orderId: order.id, invoiceNumber: order.invoice_number, summary: `حدثت ملاحظات الأوردر ${order.invoice_number}.` };
          }

          if (action === "set_status") {
            const nextStatus = String(rawArgs.status || "");
            if (!["sent", "preparing", "ready", "served", "cancelled"].includes(nextStatus)) {
              throw new Error("الحالة المطلوبة غير صحيحة.");
            }
            if (nextStatus === "cancelled" && !mgmt && (order.status !== "open" || Number(order.paid_minor) > 0)) {
              throw new Error("إلغاء أوردر مبعوت أو مدفوع بيحتاج صلاحية مدير.");
            }
            if (nextStatus === "cancelled" && Number(order.paid_minor) > 0) {
              throw new Error("مينفعش نلغي أوردر مدفوع قبل عمل مرتجع.");
            }
            await tx.execute(
              "UPDATE public.cafe_orders SET status=?, version=version+1, updated_by=? WHERE id=?",
              [nextStatus, actor.id, order.id],
            );
            await writeEvent(tx, actor.id, "order", String(order.id), "status_changed", { id: order.id, status: nextStatus });
            return { orderId: order.id, invoiceNumber: order.invoice_number, summary: `حالة الأوردر ${order.invoice_number} اتغيرت لـ ${nextStatus}.` };
          }

          if (action === "add_items") {
            const itemsInput = Array.isArray(rawArgs.items) ? rawArgs.items : [];
            if (!itemsInput.length) throw new Error("حدد الأصناف اللي عاوز تضيفها للطلب.");
            let addedMinor = 0;
            for (const rawLine of itemsInput as Array<Record<string, unknown>>) {
              const qty = Math.round(Number(rawLine?.quantity || 1));
              if (!Number.isInteger(qty) || qty < 1 || qty > 50) throw new Error("كمية الصنف غير صالحة.");
              const item = await resolveMenuItemTx(tx, { menuItemId: rawLine?.menuItemId, itemName: rawLine?.itemName });
              if (String(item.currency) !== String(order.currency)) throw new Error("العملة مختلفة عن عملة الطلب.");
              const variants = decodeCafeOptions(item.variants_json);
              let unitMinor = Number(item.price_minor);
              const modifiers: unknown[] = [];
              const reqVariant = typeof rawLine?.variant === "string" ? rawLine.variant.trim() : "";
              if (reqVariant) {
                const v = variants.find((x) => x.name.toLowerCase() === reqVariant.toLowerCase());
                if (!v) throw new Error(`الحجم "${reqVariant}" غير متاح.`);
                unitMinor += v.priceMinor;
                modifiers.push({ type: "variant", name: v.name, priceMinor: v.priceMinor });
              } else if (variants.length > 0) {
                unitMinor += variants[0]!.priceMinor;
                modifiers.push({ type: "variant", name: variants[0]!.name, priceMinor: variants[0]!.priceMinor });
              }
              const lineMinor = unitMinor * qty;
              addedMinor += lineMinor;
              const recipeSnapshot = await snapshotCafeRecipeTx(tx, String(item.id));
              await tx.execute(
                "INSERT INTO public.cafe_order_items (id, order_id, menu_item_id, name_snapshot, category_snapshot, quantity, unit_minor, line_minor, modifiers_snapshot, notes, recipe_snapshot_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                  randomUUID(),
                  order.id,
                  item.id,
                  item.name,
                  item.category_name,
                  qty,
                  unitMinor,
                  lineMinor,
                  JSON.stringify(modifiers),
                  typeof rawLine?.notes === "string" ? rawLine.notes.trim() || null : null,
                  recipeSnapshot ? JSON.stringify(recipeSnapshot) : null,
                ],
              );
            }
            const nextSubtotal = Number(order.subtotal_minor) + addedMinor;
            const charges = calculateCafeCharges(nextSubtotal, Number(order.discount_minor), chargeCfg, orderType);
            await tx.execute(
              "UPDATE public.cafe_orders SET subtotal_minor=?, service_charge_minor=?, vat_minor=?, total_minor=?, version=version+1, updated_by=? WHERE id=?",
              [nextSubtotal, charges.serviceMinor, charges.vatMinor, charges.totalMinor, actor.id, order.id],
            );
            await writeEvent(tx, actor.id, "order", String(order.id), "items_added", { id: order.id, totalMinor: charges.totalMinor });
            return {
              orderId: order.id,
              invoiceNumber: order.invoice_number,
              totalEgp: charges.totalMinor / 100,
              summary: `ضفت الأصناف للأوردر ${order.invoice_number} وبقى الإجمالي ${(charges.totalMinor / 100).toFixed(2)} ج.م.`,
            };
          }

          if (action === "set_item_qty" || action === "remove_item") {
            const itemName = typeof rawArgs.itemName === "string" ? rawArgs.itemName.trim() : "";
            if (!itemName) throw new Error("حدد اسم الصنف جوه الأوردر.");
            const like = `%${itemName.replace(/[%_]/g, "\\$&")}%`;
            const line = await tx.first<Record<string, any>>(
              "SELECT * FROM public.cafe_order_items WHERE order_id=? AND name_snapshot ILIKE ? ESCAPE '\\' ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
              [order.id, like],
            );
            if (!line) throw new Error(`الصنف "${itemName}" مش موجود في الأوردر ده.`);

            if (action === "remove_item") {
              const nextSubtotal = Math.max(0, Number(order.subtotal_minor) - Number(line.line_minor));
              const charges = calculateCafeCharges(
                nextSubtotal,
                Math.min(Number(order.discount_minor), nextSubtotal),
                chargeCfg,
                orderType,
              );
              if (charges.totalMinor < Number(order.paid_minor)) {
                throw new Error("مينفعش نحذف الصنف لأن الإجمالي هيقل عن المدفوع بالفعل.");
              }
              await tx.execute("DELETE FROM public.cafe_order_items WHERE id=?", [line.id]);
              await tx.execute(
                "UPDATE public.cafe_orders SET subtotal_minor=?, service_charge_minor=?, vat_minor=?, total_minor=?, version=version+1, updated_by=? WHERE id=?",
                [nextSubtotal, charges.serviceMinor, charges.vatMinor, charges.totalMinor, actor.id, order.id],
              );
              await writeEvent(tx, actor.id, "order", String(order.id), "item_removed", { id: order.id, totalMinor: charges.totalMinor });
              return {
                orderId: order.id,
                invoiceNumber: order.invoice_number,
                totalEgp: charges.totalMinor / 100,
                summary: `شلت "${line.name_snapshot}" من الأوردر ${order.invoice_number}، والإجمالي الجديد ${(charges.totalMinor / 100).toFixed(2)} ج.م.`,
              };
            }

            const qty = Math.round(Number(rawArgs.quantity || 0));
            if (!Number.isInteger(qty) || qty < 1 || qty > 50) throw new Error("الكمية الجديدة لازم تكون بين 1 و 50.");
            const nextLineMinor = Number(line.unit_minor) * qty;
            const nextSubtotal = Math.max(0, Number(order.subtotal_minor) + (nextLineMinor - Number(line.line_minor)));
            const charges = calculateCafeCharges(
              nextSubtotal,
              Math.min(Number(order.discount_minor), nextSubtotal),
              chargeCfg,
              orderType,
            );
            if (charges.totalMinor < Number(order.paid_minor)) {
              throw new Error("مينفعش نقلل الكمية لأن الإجمالي هيقل عن المدفوع.");
            }
            await tx.execute("UPDATE public.cafe_order_items SET quantity=?, line_minor=? WHERE id=?", [qty, nextLineMinor, line.id]);
            await tx.execute(
              "UPDATE public.cafe_orders SET subtotal_minor=?, service_charge_minor=?, vat_minor=?, total_minor=?, version=version+1, updated_by=? WHERE id=?",
              [nextSubtotal, charges.serviceMinor, charges.vatMinor, charges.totalMinor, actor.id, order.id],
            );
            await writeEvent(tx, actor.id, "order", String(order.id), "item_updated", { id: order.id, totalMinor: charges.totalMinor });
            return {
              orderId: order.id,
              invoiceNumber: order.invoice_number,
              totalEgp: charges.totalMinor / 100,
              summary: `عدّلت كمية "${line.name_snapshot}" لـ ${qty} في أوردر ${order.invoice_number}، الإجمالي الآن ${(charges.totalMinor / 100).toFixed(2)} ج.م.`,
            };
          }

          throw new Error("نوع التعديل المطلوب غير مدعوم.");
        });

        return {
          result: {
            name: toolName,
            status: "success",
            summary: modified.summary,
            data: modified,
          },
        };
      }

      case "close_cafe_table": {
        if (!hasCafeAccess(actor)) {
          return {
            result: { name: toolName, status: "denied", summary: "تقفيـل وتحصيل طلبات الكافيه متاح للإدارة وكاشير الكافيه فقط." },
          };
        }
        const method = ["cash", "instapay", "card", "other"].includes(String(rawArgs.paymentMethod))
          ? String(rawArgs.paymentMethod)
          : "cash";

        const settled = await withTransaction(async (tx) => {
          await lockAppState(tx);
          const order = await resolveCafeOrder(tx, rawArgs, true);
          if (!order) {
            throw new Error("ملقيتش فاتورة مفتوحة للترابيزة أو الأوردر ده.");
          }
          const shift = await tx.first<{ id: string; currency: string }>(
            "SELECT id, currency FROM public.shifts WHERE area='cafe' AND status='open' ORDER BY opened_at DESC LIMIT 1 FOR UPDATE",
          );
          if (!shift) {
            throw new Error("لازم تفتح وردية الكافيه الأول قبل التحصيل.");
          }
          if (String(shift.currency) !== String(order.currency)) {
            throw new Error("عملة الوردية غير متطابقة مع عملة الفاتورة.");
          }
          const dueMinor = Number(order.total_minor) - Number(order.paid_minor);
          if (dueMinor <= 0) {
            throw new Error("الفاتورة دي مدفوعة بالكامل بالفعل.");
          }
          const requestedMinor =
            rawArgs.amountEgp != null ? Math.round(Number(rawArgs.amountEgp) * 100) : dueMinor;
          if (!Number.isSafeInteger(requestedMinor) || requestedMinor <= 0 || requestedMinor > dueMinor) {
            throw new Error(`قيمة الدفع غير صحيحة (المتبقي على الفاتورة ${moneyEgp(dueMinor)}).`);
          }

          await tx.execute(
            `INSERT INTO public.payments (id, business_type, business_id, shift_id, kind, amount_minor, currency, method, idempotency_key, created_by)
             VALUES (?, 'cafe_order', ?, ?, 'payment', ?, ?, ?, ?, ?)`,
            [
              randomUUID(),
              order.id,
              shift.id,
              requestedMinor,
              order.currency,
              method,
              createHash("sha256").update(`ai-settle:${order.id}:${Date.now()}`).digest("hex"),
              actor.id,
            ],
          );

          const newPaid = Number(order.paid_minor) + requestedMinor;
          const nextStatus = newPaid === Number(order.total_minor) ? "paid" : String(order.status);
          const invoiceNumber = order.invoice_number || `#${String(order.id).slice(0, 6).toUpperCase()}`;

          if (nextStatus === "paid") {
            await consumeCafeOrderRecipesTx(tx, String(order.id), actor.id);
            const items = await tx.rows<Record<string, any>>(
              "SELECT name_snapshot, quantity, unit_minor, line_minor, modifiers_snapshot, notes FROM public.cafe_order_items WHERE order_id=? ORDER BY created_at, id",
              [order.id],
            );
            const receiptSnapshot = {
              schemaVersion: 1,
              brand: "PLAYPAUSE",
              invoiceNumber,
              orderId: order.id,
              issuedAt: new Date().toISOString(),
              stationLabel: order.station_label,
              tableLabel: order.station_label,
              orderType: order.order_type || (order.table_id == null ? "takeaway" : "dine_in"),
              cashierName: actor.display_name,
              shiftId: shift.id,
              paymentMethod: method,
              currency: order.currency,
              subtotalMinor: Number(order.subtotal_minor),
              discountMinor: Number(order.discount_minor),
              serviceEnabled: Boolean(order.service_charge_enabled),
              serviceRatePercent: Number(order.service_charge_percent),
              serviceMinor: Number(order.service_charge_minor),
              vatEnabled: Boolean(order.vat_enabled),
              vatRatePercent: Number(order.vat_percent),
              taxMinor: Number(order.vat_minor),
              totalMinor: Number(order.total_minor),
              paidMinor: newPaid,
              dueMinor: 0,
              items: items.map((x) => ({
                name: x.name_snapshot,
                quantity: Number(x.quantity),
                unitMinor: Number(x.unit_minor),
                lineMinor: Number(x.line_minor),
                modifiers: fromJson(x.modifiers_snapshot, []),
                notes: x.notes,
              })),
            };
            await tx.execute(
              "UPDATE public.cafe_orders SET paid_minor=?, status='paid', payment_method=?, settled_at=CURRENT_TIMESTAMP(3), invoice_number=?, receipt_snapshot_json=?, version=version+1, updated_by=? WHERE id=?",
              [newPaid, method, invoiceNumber, JSON.stringify(receiptSnapshot), actor.id, order.id],
            );
          } else {
            await tx.execute(
              "UPDATE public.cafe_orders SET paid_minor=?, payment_method=?, version=version+1, updated_by=? WHERE id=?",
              [newPaid, method, actor.id, order.id],
            );
          }

          await writeEvent(tx, actor.id, "order", String(order.id), "payment_received", {
            id: order.id,
            paidMinor: newPaid,
            dueMinor: Number(order.total_minor) - newPaid,
            status: nextStatus,
          });
          await writeAudit(tx, actor.id, "order.settled_via_ai", "order", String(order.id), {
            paidMinor: Number(order.paid_minor),
          }, {
            paidMinor: newPaid,
            method,
            status: nextStatus,
            agent: "playpause_ai_daktara",
          });

          return {
            orderId: order.id,
            invoiceNumber,
            stationLabel: order.station_label,
            paidEgp: requestedMinor / 100,
            dueEgp: Math.max(0, Number(order.total_minor) - newPaid) / 100,
            status: nextStatus,
            method,
          };
        });

        return {
          result: {
            name: toolName,
            status: "success",
            summary:
              settled.status === "paid"
                ? `اتقفلت فاتورة ${settled.invoiceNumber} (${settled.stationLabel}) وتحصّل ${settled.paidEgp.toFixed(2)} ج.م (${settled.method}).`
                : `اتسجل دفع جزئي ${settled.paidEgp.toFixed(2)} ج.م على ${settled.invoiceNumber}، والمتبقي ${settled.dueEgp.toFixed(2)} ج.م.`,
            data: settled,
          },
        };
      }

      case "get_order_invoice": {
        if (!hasCafeAccess(actor)) {
          return {
            result: { name: toolName, status: "denied", summary: "عرض فواتير الكافيه متاح للإدارة وكاشير الكافيه فقط." },
          };
        }
        const order = await resolveCafeOrder(null, rawArgs, false);
        if (!order) {
          return { result: { name: toolName, status: "failed", summary: "ملقيتش فاتورة مطابقة بالبيانات دي." } };
        }
        const items = await rows<Record<string, any>>(
          "SELECT name_snapshot, quantity, unit_minor, line_minor, notes FROM public.cafe_order_items WHERE order_id=? ORDER BY created_at, id",
          [order.id],
        );
        return {
          result: {
            name: toolName,
            status: "success",
            summary: `فاتورة ${order.invoice_number || order.id.slice(0, 6)} (${order.station_label || "Takeaway"}): الإجمالي ${moneyEgp(order.total_minor)}، المدفوع ${moneyEgp(order.paid_minor)}، الحالة: ${order.status}.`,
            data: {
              orderId: order.id,
              invoiceNumber: order.invoice_number,
              stationLabel: order.station_label,
              status: order.status,
              subtotalEgp: Number(order.subtotal_minor) / 100,
              serviceEgp: Number(order.service_charge_minor || 0) / 100,
              vatEgp: Number(order.vat_minor || 0) / 100,
              totalEgp: Number(order.total_minor) / 100,
              paidEgp: Number(order.paid_minor) / 100,
              dueEgp: Math.max(0, Number(order.total_minor) - Number(order.paid_minor)) / 100,
              items: items.map((i) => ({
                name: i.name_snapshot,
                quantity: Number(i.quantity),
                unitEgp: Number(i.unit_minor) / 100,
                lineEgp: Number(i.line_minor) / 100,
                notes: i.notes || null,
              })),
            },
          },
        };
      }

      case "trigger_print_invoice": {
        if (!hasCafeAccess(actor)) {
          return {
            result: { name: toolName, status: "denied", summary: "طباعة فواتير الكافيه متاحة للإدارة وكاشير الكافيه فقط." },
          };
        }
        const order = await resolveCafeOrder(null, rawArgs, false);
        if (!order) {
          return { result: { name: toolName, status: "failed", summary: "ملقيتش الفاتورة المطلوبة للطباعة." } };
        }
        return {
          result: {
            name: toolName,
            status: "success",
            summary: `فتحتلك معاينة وطباعة فاتورة ${order.invoice_number || order.station_label}.`,
            data: { orderId: order.id, invoiceNumber: order.invoice_number, stationLabel: order.station_label },
          },
          clientAction: { type: "print_invoice", orderId: String(order.id) },
        };
      }

      case "get_open_invoices": {
        const resultData: Record<string, unknown> = {};
        const [openCafe, activeKids] = await Promise.all([
          hasCafeAccess(actor)
            ? rows<Record<string, any>>(
                `SELECT id, code, daily_number, invoice_number, order_number, station_label, table_id, status, total_minor, paid_minor
                   FROM public.cafe_orders
                  WHERE status IN ('open','sent','preparing','ready','served')
                  ORDER BY created_at DESC LIMIT 15`,
              )
            : Promise.resolve(null),
          hasKidsAccess(actor)
            ? rows<Record<string, any>>(
                `SELECT id, code, daily_number, child_name, parent_name, total_minor, paid_minor, expected_end_at
                   FROM public.kids_tickets
                  WHERE status = 'active'
                  ORDER BY started_at DESC LIMIT 15`,
              )
            : Promise.resolve(null),
        ]);
        if (openCafe) {
          resultData.cafeOpenOrders = openCafe.map((o) => ({
            id: o.id,
            orderNumber: o.invoice_number || o.order_number || o.daily_number || o.code,
            stationLabel: o.station_label,
            tableId: o.table_id,
            status: o.status,
            totalEgp: Number(o.total_minor || 0) / 100,
            paidEgp: Number(o.paid_minor || 0) / 100,
          }));
        }
        if (activeKids) {
          resultData.kidsActiveTickets = activeKids.map((t) => ({
            id: t.id,
            ticketNo: t.daily_number ?? t.code,
            childName: t.child_name,
            parentName: t.parent_name,
            totalEgp: Number(t.total_minor || 0) / 100,
            dueEgp: Math.max(0, Number(t.total_minor || 0) - Number(t.paid_minor || 0)) / 100,
            expectedEndAt: t.expected_end_at,
            ...computeTicketMinutesLeft(t.expected_end_at),
          }));
        }
        return {
          result: {
            name: toolName,
            status: "success",
            summary: "تم جلب الفواتير والتذاكر المفتوحة حالياً.",
            data: resultData,
          },
        };
      }

      case "get_low_stock_items": {
        if (!hasCafeAccess(actor)) {
          return {
            result: { name: toolName, status: "denied", summary: "عرض المخزون متاح للإدارة والكافيه فقط." },
          };
        }
        const low = await rows<Record<string, any>>(
          `SELECT name, unit, quantity, reorder_level
             FROM public.inventory_items
            WHERE active = true AND (quantity <= 0 OR (reorder_level IS NOT NULL AND quantity <= reorder_level))
            ORDER BY quantity ASC LIMIT 20`,
        );
        return {
          result: {
            name: toolName,
            status: "success",
            summary: low.length ? `يوجد ${low.length} أصناف منخفضة أو نافدة بالمخزون.` : "المخزون تمام، مفيش نواقص حالياً.",
            data: low,
          },
        };
      }

      case "get_audit_history": {
        if (!mgmt) {
          return { result: { name: toolName, status: "denied", summary: "سجل التدقيق متاح للإدارة فقط." } };
        }
        const limit = Math.min(30, Math.max(1, Number(rawArgs.limit || 10)));
        const entries = await rows<Record<string, any>>(
          `SELECT action, entity, entity_id, department, actor_username, result, created_at
             FROM public.audit_log
            ORDER BY created_at DESC LIMIT ?`,
          [limit],
        );
        return {
          result: {
            name: toolName,
            status: "success",
            summary: `آخر ${entries.length} حركات في سجل التدقيق.`,
            data: entries,
          },
        };
      }

      case "get_system_health": {
        if (!mgmt) {
          return { result: { name: toolName, status: "denied", summary: "حالة النظام متاحة للإدارة فقط." } };
        }
        const health = await checkDatabaseHealth(true);
        return {
          result: {
            name: toolName,
            status: health.ok ? "success" : "failed",
            summary: health.ok
              ? `قاعدة البيانات شغالة تمام (${health.sizeMB} MB من أصل ${health.limitMB} MB، زمن الاستجابة ${health.latencyMs}ms).`
              : `تحذير: قاعدة البيانات غير متاحة (${health.error}).`,
            data: health,
          },
        };
      }

      case "get_cafe_tables_status": {
        if (!hasCafeAccess(actor)) {
          return {
            result: { name: toolName, status: "denied", summary: "متابعة ترابيزات الكافيه متاحة للإدارة وكاشير الكافيه فقط." },
          };
        }
        const [tables, activeOrders] = await Promise.all([
          rows<Record<string, any>>(
            `SELECT id, label, table_number, capacity, reserved, status_override
               FROM public.cafe_tables
              WHERE active = TRUE
              ORDER BY sort_order ASC, id ASC
              LIMIT 200`,
          ),
          rows<Record<string, any>>(
            `SELECT id, table_id, order_number, invoice_number, daily_number, code, status, total_minor, paid_minor
               FROM public.cafe_orders
              WHERE table_id IS NOT NULL
                AND status NOT IN ('paid', 'cancelled', 'refunded')
              ORDER BY created_at DESC`,
          ),
        ]);
        const activeByTable = new Map<number, Record<string, any>>();
        for (const o of activeOrders) {
          const tid = Number(o.table_id);
          if (Number.isFinite(tid) && !activeByTable.has(tid)) {
            activeByTable.set(tid, o);
          }
        }
        let occupied = 0;
        let reservedCount = 0;
        let available = 0;
        const mapped = tables.map((t) => {
          const activeOrder = activeByTable.get(Number(t.id)) || null;
          const isReserved = Boolean(t.reserved) && !activeOrder;
          const status = activeOrder ? "occupied" : isReserved ? "reserved" : "available";
          if (activeOrder) occupied += 1;
          else if (isReserved) reservedCount += 1;
          else available += 1;
          return {
            id: Number(t.id),
            label: String(t.label),
            tableNumber: t.table_number ?? null,
            capacity: Number(t.capacity || 4),
            status,
            orderNumber: activeOrder
              ? activeOrder.invoice_number || activeOrder.order_number || activeOrder.daily_number || activeOrder.code || null
              : null,
            orderTotalEgp: activeOrder?.total_minor != null ? Number(activeOrder.total_minor) / 100 : null,
          };
        });
        return {
          result: {
            name: toolName,
            status: "success",
            summary: `ترابيزات الكافيه: ${occupied} مشغولة، ${reservedCount} محجوزة، و ${available} فاضية من أصل ${tables.length}.`,
            data: mapped,
          },
        };
      }

      case "get_top_selling_items": {
        if (!hasCafeAccess(actor)) {
          return {
            result: { name: toolName, status: "denied", summary: "تقرير الأصناف الأكثر مبيعاً متاح للإدارة والكافيه فقط." },
          };
        }
        const targetDate =
          typeof rawArgs.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawArgs.date)
            ? rawArgs.date
            : todayCairo();
        const topItems = await rows<Record<string, any>>(
          `SELECT i.name_snapshot AS item_name, SUM(i.quantity)::int AS qty, SUM(i.line_minor)::bigint AS total_minor
             FROM public.cafe_order_items i
             INNER JOIN public.cafe_orders o ON o.id = i.order_id
            WHERE COALESCE(i.voided, FALSE) = FALSE
              AND o.status IN ('paid','open','sent','preparing','ready','served')
              AND to_char(o.created_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') = ?
            GROUP BY i.name_snapshot
            ORDER BY qty DESC, total_minor DESC
            LIMIT 8`,
          [targetDate],
        );
        return {
          result: {
            name: toolName,
            status: "success",
            summary: topItems.length
              ? `أكثر ${topItems.length} أصناف مبيعاً يوم ${targetDate}: أولهم ${topItems[0]!.item_name}.`
              : `مفيش مبيعات كافيه مسجلة يوم ${targetDate} لسه.`,
            data: topItems.map((it) => ({
              itemName: it.item_name,
              quantity: Number(it.qty || 0),
              revenueEgp: Number(it.total_minor || 0) / 100,
            })),
          },
        };
      }

      case "get_kids_overtime_alerts": {
        if (!hasKidsAccess(actor)) {
          return {
            result: { name: toolName, status: "denied", summary: "تنبيهات وقت الأطفال متاحة للإدارة وكاشير الأطفال فقط." },
          };
        }
        const alerts = await rows<Record<string, any>>(
          `SELECT id, code, daily_number, child_name, parent_name, parent_phone, expected_end_at,
                  EXTRACT(EPOCH FROM (now() - expected_end_at)) / 60.0 AS overtime_minutes
             FROM public.kids_tickets
            WHERE status = 'active'
              AND expected_end_at <= now() + INTERVAL '10 minutes'
            ORDER BY expected_end_at ASC LIMIT 15`,
        );
        const overdueCount = alerts.filter((a) => Number(a.overtime_minutes || 0) > 0).length;
        return {
          result: {
            name: toolName,
            status: "success",
            summary: alerts.length
              ? `يوجد ${overdueCount} أطفال عدّوا الوقت و ${alerts.length - overdueCount} قربوا يخلصوا.`
              : "كل تذاكر منطقة الأطفال في وقتها ومفيش أي تأخير دلوقتي.",
            data: alerts.map((a) => ({
              id: a.id,
              ticketNo: a.daily_number ?? a.code,
              childName: a.child_name,
              parentName: a.parent_name,
              parentPhone: a.parent_phone,
              overtimeMinutes: Math.round(Number(a.overtime_minutes || 0)),
              expectedEndAt: a.expected_end_at,
            })),
          },
        };
      }

      case "navigate_ui": {
        const page = typeof rawArgs.page === "string" ? rawArgs.page.trim() : "";
        const validPages = new Set([
          "dashboard",
          "kids",
          "cafe",
          "menu",
          "pricing",
          "memberships",
          "shifts",
          "inventory",
          "reports",
          "audit",
          "team",
          "messages",
          "settings",
        ]);
        if (!validPages.has(page)) {
          return { result: { name: toolName, status: "failed", summary: "الشاشة المطلوبة مش موجودة في النظام." } };
        }
        if (!canAccessPage(actor, page)) {
          return {
            result: { name: toolName, status: "denied", summary: "حسابك الحالي معندوش صلاحية فتح الشاشة دي." },
          };
        }
        const reportFrom = typeof rawArgs.reportFrom === "string" ? rawArgs.reportFrom : undefined;
        const reportTo = typeof rawArgs.reportTo === "string" ? rawArgs.reportTo : undefined;
        const reportDivision = typeof rawArgs.reportDivision === "string" ? rawArgs.reportDivision : undefined;
        return {
          result: {
            name: toolName,
            status: "success",
            summary: `نقلتك دلوقتي لشاشة ${page}.`,
            data: { page, reportFrom, reportTo, reportDivision },
          },
          clientAction: { type: "navigate", page, reportFrom, reportTo, reportDivision },
        };
      }

      case "update_product_price": {
        const itemName = String(rawArgs.itemName || "").trim();
        const newPriceMinor = Math.round(Number(rawArgs.newPriceEgp || 0) * 100);
        if (!itemName || !Number.isSafeInteger(newPriceMinor) || newPriceMinor <= 0) {
          return {
            result: { name: toolName, status: "failed", summary: "البيانات غير صالحة لتعديل السعر." },
          };
        }
        const item = await first<Record<string, any>>(
          "SELECT id, name, price_minor FROM public.menu_items WHERE name ILIKE ? OR COALESCE(name_ar,'') ILIKE ? LIMIT 1",
          [`%${itemName}%`, `%${itemName}%`],
        );
        if (!item) {
          return {
            result: { name: toolName, status: "failed", summary: `لم يتم العثور على الصنف "${itemName}".` },
          };
        }
        await withTransaction(async (tx) => {
          await tx.execute("UPDATE public.menu_items SET price_minor=?, updated_at=now() WHERE id=?", [
            newPriceMinor,
            item.id,
          ]);
          await writeAudit(
            tx,
            actor.id,
            "menu.price_updated_via_ai",
            "menu_item",
            String(item.id),
            { name: item.name, priceMinor: Number(item.price_minor) },
            { name: item.name, priceMinor: newPriceMinor, agent: "playpause_ai_daktara" },
          );
        });
        await auditAiAction(actor, "ai.executed.update_product_price", "menu_item", String(item.id), {
          name: item.name,
          oldPriceEgp: Number(item.price_minor) / 100,
          newPriceEgp: newPriceMinor / 100,
        });
        return {
          result: {
            name: toolName,
            status: "success",
            summary: `تم تعديل سعر "${item.name}" من ${moneyEgp(item.price_minor)} إلى ${moneyEgp(newPriceMinor)} بنجاح.`,
            data: { id: item.id, name: item.name, newPriceEgp: newPriceMinor / 100 },
          },
        };
      }

      case "close_shift": {
        const shiftId = String(rawArgs.shiftId || "").trim();
        const actualMinor = Math.round(Number(rawArgs.actualCashEgp || 0) * 100);
        if (!/^[0-9a-f-]{36}$/i.test(shiftId) || actualMinor < 0) {
          return {
            result: { name: toolName, status: "failed", summary: "رقم الوردية أو قيمة الكاش غير صحيحة." },
          };
        }
        const shift = await first<Record<string, any>>("SELECT * FROM public.shifts WHERE id=? LIMIT 1", [shiftId]);
        if (!shift || shift.status !== "open") {
          return {
            result: { name: toolName, status: "failed", summary: "الوردية دي مش مفتوحة أو مش موجودة." },
          };
        }
        const expected = Number(shift.expected_minor || shift.opening_float_minor || 0);
        const variance = actualMinor - expected;
        await withTransaction(async (tx) => {
          await tx.execute(
            "UPDATE public.shifts SET status='closed', closed_by=?, actual_minor=?, variance_minor=?, closed_at=now() WHERE id=?",
            [actor.id, actualMinor, variance, shiftId],
          );
          await writeAudit(
            tx,
            actor.id,
            "shift.closed_via_ai",
            "shift",
            shiftId,
            { status: "open" },
            { status: "closed", actualMinor, expectedMinor: expected, varianceMinor: variance, agent: "playpause_ai_daktara" },
          );
        });
        return {
          result: {
            name: toolName,
            status: "success",
            summary: `تم إغلاق الوردية بنجاح. الفعلي: ${moneyEgp(actualMinor)}، الفرق: ${moneyEgp(variance)}.`,
            data: { shiftId, actualEgp: actualMinor / 100, expectedEgp: expected / 100, varianceEgp: variance / 100 },
          },
        };
      }

      default:
        return {
          result: { name: toolName, status: "failed", summary: `الأداة غير مدعومة: ${toolName}` },
        };
    }
  } catch (err) {
    console.error("[playpause-ai] tool error:", toolName, err);
    return {
      result: {
        name: toolName,
        status: "failed",
        summary: err instanceof Error ? err.message : "فشل تنفيذ الاستعلام على قاعدة البيانات.",
      },
    };
  }
}

export async function transcribeEgyptianAudio(
  base64Audio: string,
  mimeType: string,
): Promise<string> {
  const audioAi = getAudioAiClient();
  const safeMime = mimeType.split(";")[0]?.trim() || "audio/webm";
  const interaction = await audioAi.interactions.create({
    model: "gemini-3.5-transcribe",
    input: [
      {
        type: "audio",
        data: base64Audio,
        mime_type: safeMime,
      },
      {
        type: "text",
        text: "Transcribe this Egyptian Arabic (ar-EG) or English voice command accurately. Return only the spoken words.",
      },
    ],
    store: false,
  });
  return (interaction.output_text || "").trim();
}

function wrapPcmAsWav(pcm: Buffer, sampleRate = 24000, channels = 1, bitDepth = 16): Buffer {
  const byteRate = (sampleRate * channels * bitDepth) / 8;
  const blockAlign = (channels * bitDepth) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitDepth, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function normalizeTtsAudioOutput(data: string, mimeType?: string): { data: string; mimeType: string } {
  const raw = Buffer.from(data, "base64");
  const hasRiffHeader = raw.length >= 12 && raw.subarray(0, 4).toString("ascii") === "RIFF";
  if (hasRiffHeader) {
    return { data, mimeType: "audio/wav" };
  }
  const lowerMime = (mimeType || "").toLowerCase();
  if (!lowerMime || lowerMime.includes("l16") || lowerMime.includes("pcm") || lowerMime === "audio/wav") {
    const rateMatch = /rate=(\d+)/i.exec(lowerMime);
    const sampleRate = rateMatch?.[1] ? Number(rateMatch[1]) : 24000;
    return {
      data: wrapPcmAsWav(raw, Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 24000).toString("base64"),
      mimeType: "audio/wav",
    };
  }
  return { data, mimeType: mimeType || "audio/wav" };
}

async function synthesizeViaSupabaseEdge(
  clean: string,
  voiceProfile: VoiceProfile = "male",
): Promise<{ data: string; mimeType: string } | null> {
  const { getSupabasePublishableKey, getSupabaseUrl } = await import("@/server/supabase.server");
  const url = getSupabaseUrl();
  const key = getSupabasePublishableKey();
  if (!url || !key) return null;
  try {
    const res = await fetch(`${url}/functions/v1/dr-solly`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key },
      body: JSON.stringify({ action: "tts", text: clean, voiceProfile }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const payload = (await res.json().catch(() => null)) as
      | { audioBase64?: string; audioMimeType?: string }
      | null;
    if (!payload?.audioBase64) return null;
    return normalizeTtsAudioOutput(payload.audioBase64, payload.audioMimeType);
  } catch {
    return null;
  }
}

export async function synthesizeEgyptianSpeech(
  text: string,
  voiceProfile: VoiceProfile = "male",
): Promise<{ data: string; mimeType: string }> {
  const profile = VOICE_PROFILES[resolveVoiceProfile(voiceProfile)];
  const clean = text
    .replace(/[*_`#]+/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1200);
  if (!clean) throw new Error("Empty text for speech synthesis.");

  if (!isGeminiConfigured()) {
    const edgeTts = await synthesizeViaSupabaseEdge(clean, profile.id);
    if (edgeTts) return edgeTts;
    throw Object.assign(
      new Error("مفتاح خدمة دكترة (GEMINI_API_KEY) غير مضبوط بمفتاح صالح في إعدادات الخادم (Settings > Secrets)."),
      { status: 503, code: "gemini_not_configured" },
    );
  }

  const audioAi = getAudioAiClient();
  const ttsModels = ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"] as const;
  let lastError: unknown = null;

  for (const model of ttsModels) {
    try {
      const interaction = await audioAi.interactions.create({
        model,
        input: [
          {
            type: "text",
            text: clean,
            annotations: [
              {
                type: "speech_metadata",
                style: profile.style,
              },
            ],
          },
        ],
        response_format: { type: "audio" },
        generation_config: {
          speech_config: [
            {
              language: "ar-EG",
              voice: profile.voice,
            },
          ],
        },
        store: false,
      });

      const audio = interaction.output_audio;
      if (audio?.data) {
        return normalizeTtsAudioOutput(audio.data, audio.mime_type);
      }
    } catch (err) {
      lastError = err;
    }
  }

  if (lastError) throw lastError;
  throw new Error("لم يتم استلام ملف الصوت من خدمة النطق.");
}

async function collectLiveOsContextForEdge(actor: AppUser): Promise<{
  snapshot: Record<string, unknown>;
  toolResults: AiToolExecutionResult[];
}> {
  const toolNames = ["get_daily_sales", "get_shift_summary", "get_open_invoices"];
  if (hasCafeAccess(actor)) {
    toolNames.push("get_low_stock_items", "get_cafe_tables_status", "get_top_selling_items");
  }
  if (hasKidsAccess(actor)) {
    toolNames.push("get_kids_overtime_alerts");
  }
  if (isManagement(actor)) {
    toolNames.push("get_system_health");
  }
  const executed = await Promise.all(
    toolNames.map((name) => executeAiTool(actor, name, {}, false).catch(() => null)),
  );
  const snapshot: Record<string, unknown> = {
    cairoDate: todayCairo(),
    userName: actor.display_name,
    userRole: actor.role,
    currency: "EGP",
  };
  const toolResults: AiToolExecutionResult[] = [];
  for (const entry of executed) {
    if (!entry) continue;
    toolResults.push(entry.result);
    if (entry.result.status === "success") {
      snapshot[`${entry.result.name}_summary`] = entry.result.summary;
      if (entry.result.data !== undefined) {
        snapshot[entry.result.name] = entry.result.data;
      }
    }
  }
  return { snapshot, toolResults };
}

async function runViaSupabaseEdgeBridge(params: {
  actor: AppUser;
  message: string;
  voiceProfile: VoiceProfile;
  speak: boolean;
  history: Array<{ role: "user" | "assistant"; content: string }>;
}): Promise<AiChatResponse> {
  const { getSupabasePublishableKey, getSupabaseUrl } = await import("@/server/supabase.server");
  const url = getSupabaseUrl();
  const key = getSupabasePublishableKey();
  if (!url || !key) {
    getApiKey();
  }
  const { snapshot, toolResults } = await collectLiveOsContextForEdge(params.actor);
  const res = await fetch(`${url}/functions/v1/dr-solly`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key! },
    body: JSON.stringify({
      prompt: params.message,
      history: params.history,
      speak: params.speak,
      voiceProfile: params.voiceProfile,
      context: { ...snapshot, assistantName: DAKTARA_NAME, assistantNameAr: DAKTARA_NAME_AR },
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
    if (res.status === 404) {
      throw Object.assign(
        new Error("مفتاح خدمة دكترة (GEMINI_API_KEY) غير مضبوط في إعدادات الخادم."),
        { status: 503, code: "gemini_not_configured" },
      );
    }
    throw Object.assign(
      new Error(errBody?.message || "دكترة غير متاح لحظياً، بس باقي النظام شغال تمام."),
      { status: res.status >= 500 ? 502 : res.status, code: errBody?.error || "ai_unavailable" },
    );
  }
  const payload = (await res.json()) as {
    reply?: string;
    audioBase64?: string | null;
    audioMimeType?: string | null;
  };
  const reply = String(payload?.reply || "").trim();
  if (!reply) {
    throw new Error("معلش يا ريس، الرد مرجعش كامل. جرّب تسألني تاني.");
  }
  const normalizedAudio = payload.audioBase64
    ? normalizeTtsAudioOutput(payload.audioBase64, payload.audioMimeType || undefined)
    : null;
  return {
    reply,
    voiceProfile: params.voiceProfile,
    toolResults,
    clientActions: [],
    pendingConfirmation: null,
    audioBase64: normalizedAudio?.data || null,
    audioMimeType: normalizedAudio?.mimeType || null,
    status: "completed",
  };
}

export async function runPlayPauseAiChat(params: {
  actor: AppUser;
  message: string;
  voiceProfile?: VoiceProfile;
  speak: boolean;
  currentPage?: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
}): Promise<AiChatResponse> {
  const { actor, message, speak, currentPage, history = [] } = params;
  const voiceProfile = resolveVoiceProfile(params.voiceProfile);

  if (!isGeminiConfigured()) {
    return runViaSupabaseEdgeBridge({ actor, message, voiceProfile, speak, history });
  }

  const ai = getAiClient();

  const personaLine =
    voiceProfile === "female"
      ? "إنتي دكترة (Daktara) — المساعدة الصوتية الذكية ومديرة العمليات الودودة في PLAYPAUSE OS. شخصيتك: بنت مصرية قاهرية ذكية، دمها خفيف، متحمسة للشغل، شاطرة وبتلقطها وهي طايرة."
      : "إنت دكترة (Daktara — اسم دلع مصري من دكاترة/أطباء) — المساعد الصوتي الذكي ومدير العمليات الودود في PLAYPAUSE OS. شخصيتك: شاب مصري قاهري دمه خفيف، ذكي، متحمس للشغل، جدع وبيلقطها وهي طايرة.";

  const systemInstruction = [
    personaLine,
    "اتكلم دائماً بالعامية المصرية الطبيعية السلسة وبلهجة قاهرية حيوية (زي: أهلاً يا ريس، من عيوني الاتنين، ثواني أظبطهالك، مية مية، الدنيا زي الفل). ممنوع الفصحى الرسمية أو لهجات غير مصرية أو الأسلوب الآلي البطيء.",
    "لو المستخدم كتب بالإنجليزية، رد عليه بود وحماس واختصار بالإنجليزية برضه.",
    "استخدم الأدوات (tools) المتاحة عشان تقرأ وتنفذ كل العمليات الحقيقية في الكيدز أريا والكافيه والمخزون والتقارير والطباعة والتنقل بين الشاشات. ممنوع تألف أي أرقام أو حالة مش من قاعدة البيانات.",
    `التاريخ اليوم بتوقيت القاهرة (Africa/Cairo): ${todayCairo()}. العملة: EGP.`,
    `المستخدم الحالي: ${actor.display_name} — الصلاحية: ${actor.role}. التزم تماماً بصلاحيات القسم المصرح له.${currentPage ? ` الشاشة المفتوحة حالياً: ${currentPage}.` : ""}`,
    "لو العملية حساسة (تعديل سعر أو إغلاق وردية)، اطلب تأكيده الصريح قبل التنفيذ.",
    "خلي ردودك مختصرة، رشيقة، حية، ومناسبة جداً تتسمع كصوت مصري طبيعي ومتحمس.",
  ].join("\n");

  const contextHistory = history
    .slice(-6)
    .map((h) => `${h.role === "user" ? "المستخدم" : "دكترة"}: ${h.content}`)
    .join("\n");

  const initialPrompt = contextHistory
    ? `سياق المحادثة السابقة:\n${contextHistory}\n\nرسالة المستخدم الجديدة:\n${message}`
    : message;

  const toolResults: AiToolExecutionResult[] = [];
  const clientActions: AiClientAction[] = [];
  let pendingConfirmation: PendingConfirmationAction | null = null;
  let finalReply = "";

  let conversationInput: any = initialPrompt;
  const accumulatedSteps: any[] = [];

  for (let round = 0; round < 4; round++) {
    const turn = await ai.interactions.create({
      model: "gemini-helium",
      input: conversationInput,
      system_instruction: systemInstruction,
      tools: AI_TOOLS,
      store: false,
    });

    const stepList = Array.isArray(turn.steps) ? turn.steps : [];
    const functionCalls = stepList.filter(
      (step: any) => step?.type === "function_call",
    ) as Array<{ id: string; name: string; arguments?: Record<string, unknown> }>;

    if (functionCalls.length === 0) {
      finalReply = (turn.output_text || "").trim();
      break;
    }

    const executedCalls = await Promise.all(
      functionCalls.map(async (call) => ({
        call,
        execOut: await executeAiTool(actor, call.name, call.arguments || {}, false),
      })),
    );

    const resultSteps: Array<{
      type: "function_result";
      call_id: string;
      name: string;
      result: string;
    }> = [];

    for (const { call, execOut } of executedCalls) {
      toolResults.push(execOut.result);
      if (execOut.pendingConfirmation) {
        pendingConfirmation = execOut.pendingConfirmation;
      }
      if (execOut.clientAction) {
        clientActions.push(execOut.clientAction);
      }
      resultSteps.push({
        type: "function_result",
        call_id: call.id,
        name: call.name,
        result: JSON.stringify(execOut.result),
      });
    }

    accumulatedSteps.push(...stepList, ...resultSteps);
    conversationInput = [
      { type: "user_input", content: [{ type: "text", text: initialPrompt }] },
      ...accumulatedSteps,
    ];

    if (round === 3) {
      const wrapTurn = await ai.interactions.create({
        model: "gemini-helium",
        input: conversationInput,
        system_instruction: systemInstruction,
        store: false,
      });
      finalReply = (wrapTurn.output_text || "").trim();
    }
  }

  if (!finalReply) {
    finalReply = pendingConfirmation
      ? `من عيوني! جهزتلك الطلب ده ومحتاج بس تأكيدك قبل التنفيذ: ${pendingConfirmation.descriptionAr}`
      : toolResults.length > 0
        ? toolResults.map((t) => t.summary).join(" · ")
        : "تحت أمرك يا ريس، قولي محتاج نعمل إيه وأنا معاك حالاً.";
  }

  const persistPromise = withTransaction(async (tx) => {
    await tx.execute(
      "INSERT INTO public.pp_ai_conversations (id, user_id, role, content, status) VALUES (?, ?, 'user', ?, 'completed')",
      [randomUUID(), actor.id, message],
    );
    await tx.execute(
      "INSERT INTO public.pp_ai_conversations (id, user_id, role, content, tool_calls_json, status) VALUES (?, ?, 'assistant', ?, ?, ?)",
      [
        randomUUID(),
        actor.id,
        finalReply,
        toolResults.length ? JSON.stringify(toolResults) : null,
        pendingConfirmation ? "awaiting_confirmation" : "completed",
      ],
    );
  }).catch((err) => {
    console.warn("[playpause-ai] conversation persistence skipped:", err);
  });

  const ttsPromise = speak
    ? synthesizeEgyptianSpeech(finalReply, voiceProfile).catch((err) => {
        console.warn("[playpause-ai] TTS failed gracefully:", err);
        return null;
      })
    : Promise.resolve(null);

  const [, tts] = await Promise.all([persistPromise, ttsPromise]);

  return {
    reply: finalReply,
    voiceProfile,
    toolResults,
    clientActions,
    pendingConfirmation,
    audioBase64: tts?.data ?? null,
    audioMimeType: tts?.mimeType ?? null,
    status: pendingConfirmation ? "awaiting_confirmation" : "completed",
  };
}

export async function getUserAiPreferences(userId: string): Promise<{
  voiceProfile: VoiceProfile;
  autoSpeak: boolean;
}> {
  try {
    const row = await first<{ voice_profile: string; auto_speak: boolean }>(
      "SELECT voice_profile, auto_speak FROM public.pp_ai_preferences WHERE user_id = ? LIMIT 1",
      [userId],
    );
    return {
      voiceProfile: resolveVoiceProfile(row?.voice_profile),
      autoSpeak: row?.auto_speak !== false,
    };
  } catch {
    return { voiceProfile: "male", autoSpeak: true };
  }
}

export async function saveUserAiPreferences(
  userId: string,
  prefs: { voiceProfile?: VoiceProfile; autoSpeak: boolean },
) {
  const voiceProfile = resolveVoiceProfile(prefs.voiceProfile);
  await withTransaction(async (tx) => {
    await tx.execute(
      `INSERT INTO public.pp_ai_preferences (user_id, voice_profile, auto_speak, updated_at)
       VALUES (?, ?, ?, now())
       ON CONFLICT (user_id) DO UPDATE SET voice_profile=EXCLUDED.voice_profile, auto_speak=EXCLUDED.auto_speak, updated_at=now()`,
      [userId, voiceProfile, prefs.autoSpeak],
    );
  });
}

export async function getUserAiHistory(userId: string, limit = 30) {
  try {
    const list = await rows<Record<string, any>>(
      `SELECT id, role, content, tool_calls_json, status, created_at
         FROM public.pp_ai_conversations
        WHERE user_id = ?
        ORDER BY created_at DESC LIMIT ?`,
      [userId, limit],
    );
    return list.reverse().map((r) => ({
      id: r.id,
      role: r.role as "user" | "assistant",
      content: r.content,
      toolResults: fromJson(r.tool_calls_json, []),
      status: r.status,
      createdAt: r.created_at,
    }));
  } catch {
    return [];
  }
}
