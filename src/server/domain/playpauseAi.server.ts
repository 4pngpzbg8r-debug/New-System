import { GoogleGenAI } from "@google/genai";
import { randomUUID, createHmac, timingSafeEqual } from "node:crypto";
import { checkDatabaseHealth, first, fromJson, rows, withTransaction } from "@/server/db.server";
import { writeAudit, type AppUser } from "@/server/http.server";

export type VoiceProfile = "male";
export const DR_SOLLY_NAME = "Dr.Solly";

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

export interface AiChatResponse {
  reply: string;
  voiceProfile: VoiceProfile;
  toolResults: AiToolExecutionResult[];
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

export function isGeminiConfigured(): boolean {
  const key = process.env["GEMINI_API_KEY"]?.trim() || "";
  if (!key || key.length < 20) return false;
  if (PLACEHOLDER_KEYS.has(key.toUpperCase())) return false;
  return true;
}

function getApiKey(): string {
  if (!isGeminiConfigured()) {
    throw Object.assign(
      new Error("مفتاح خدمة Dr.Solly (GEMINI_API_KEY) غير مضبوط بمفتاح صالح في إعدادات الخادم (Settings > Secrets)."),
      { status: 503, code: "gemini_not_configured" },
    );
  }
  return process.env["GEMINI_API_KEY"]!.trim();
}

export function formatAiProviderError(err: unknown, fallbackAr: string): {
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
          : "مفتاح خدمة Dr.Solly (GEMINI_API_KEY) غير مضبوط بمفتاح صالح في إعدادات الخادم (Settings > Secrets).",
    };
  }
  const msg = String(e?.message || "");
  if (e?.status === 429 || /rate.?limit|quota|429/i.test(msg)) {
    return {
      status: 429,
      code: "ai_rate_limited",
      message: "خدمة Dr.Solly وصلت للحد المؤقت، استنى ثواني وجرّب تاني.",
    };
  }
  if (/API key not valid|invalid.*key|401|403/i.test(msg) || (msg.includes("400 API error") && !isGeminiConfigured())) {
    return {
      status: 503,
      code: "gemini_key_invalid",
      message: "مفتاح خدمة Dr.Solly (GEMINI_API_KEY) غير صالح على الخادم. يرجى تحديثه في Settings > Secrets.",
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

// HMAC signing secret for confirmation tokens (derived from server env).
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

export function verifyConfirmationToken(token: string, expectedUserId: string): {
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

const DR_SOLLY_VOICE = {
  id: "male" as const,
  name: "Dr.Solly",
  voice: "Charon",
  style: [
    "Speak strictly as a real, warm, friendly Egyptian man named Dr.Solly in natural everyday Egyptian colloquial Arabic (عامية مصرية أصيلة من القاهرة).",
    "Conversational, relaxed, intelligent, subtly humorous and reassuring tone — like a trusted Egyptian business partner sitting across the table.",
    "Use natural human rhythm, varied pitch and intonation, gentle realistic pauses between thoughts, natural word emphasis, subtle breath, and warm genuine smile in the voice.",
    "Avoid Modern Standard Arabic (فصحى), avoid Gulf or Levantine accents, avoid formal IVR/newsreader/GPS cadence, and never sound flat or robotic.",
  ].join(" "),
  labelAr: "Dr.Solly · مصري طبيعي",
  labelEn: "Dr.Solly · Egyptian Male",
};

export function getVoiceProfiles() {
  return [DR_SOLLY_VOICE];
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
    description: "Check live database health, latency, storage usage, and record counts.",
    parameters: {
      type: "object",
      properties: {},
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
          JSON.stringify({ agent: "playpause_ai_owner_agent", ...(after && typeof after === "object" ? after : { value: after }) }),
          actor.role === "kids_cashier" ? "kids" : actor.role === "cafe_cashier" ? "cafe" : "management",
          `${actor.username || actor.display_name} (via playpause_ai_owner_agent)`,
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
        if (!mgmt && actor.role !== "kids_cashier") {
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
          `SELECT code, daily_number, child_name, parent_name, parent_phone, status, total_minor, paid_minor, business_date
             FROM public.kids_tickets
            WHERE child_name ILIKE ? ESCAPE '\\' OR parent_name ILIKE ? ESCAPE '\\' OR parent_phone ILIKE ? ESCAPE '\\' OR code::text = ?
            ORDER BY started_at DESC LIMIT 10`,
          [like, like, like, q],
        );
        return {
          result: {
            name: toolName,
            status: "success",
            summary: `تم العثور على ${tickets.length} تذاكر مطابقة لـ "${q}".`,
            data: tickets.map((t) => ({
              ticketNo: t.daily_number ?? t.code,
              childName: t.child_name,
              parentName: t.parent_name,
              parentPhone: t.parent_phone,
              status: t.status,
              date: t.business_date,
              totalEgp: Number(t.total_minor || 0) / 100,
              paidEgp: Number(t.paid_minor || 0) / 100,
            })),
          },
        };
      }

      case "get_open_invoices": {
        const resultData: Record<string, unknown> = {};
        if (mgmt || actor.role === "cafe_cashier") {
          const openCafe = await rows<Record<string, any>>(
            `SELECT code, daily_number, order_number, table_id, status, total_minor, paid_minor
               FROM public.cafe_orders
              WHERE status IN ('open','sent','preparing','ready','served')
              ORDER BY created_at DESC LIMIT 15`,
          );
          resultData.cafeOpenOrders = openCafe.map((o) => ({
            orderNumber: o.order_number || o.daily_number || o.code,
            tableId: o.table_id,
            status: o.status,
            totalEgp: Number(o.total_minor || 0) / 100,
            paidEgp: Number(o.paid_minor || 0) / 100,
          }));
        }
        if (mgmt || actor.role === "kids_cashier") {
          const activeKids = await rows<Record<string, any>>(
            `SELECT code, daily_number, child_name, parent_name, total_minor, paid_minor, expected_end_at
               FROM public.kids_tickets
              WHERE status = 'active'
              ORDER BY started_at DESC LIMIT 15`,
          );
          resultData.kidsActiveTickets = activeKids.map((t) => ({
            ticketNo: t.daily_number ?? t.code,
            childName: t.child_name,
            parentName: t.parent_name,
            totalEgp: Number(t.total_minor || 0) / 100,
            dueEgp: Math.max(0, Number(t.total_minor || 0) - Number(t.paid_minor || 0)) / 100,
            expectedEndAt: t.expected_end_at,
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
        if (!mgmt && actor.role !== "cafe_cashier") {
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

      case "update_product_price": {
        // Confirmed execution only
        const itemName = String(rawArgs.itemName || "").trim();
        const newPriceMinor = Math.round(Number(rawArgs.newPriceEgp || 0) * 100);
        if (!itemName || !Number.isSafeInteger(newPriceMinor) || newPriceMinor <= 0) {
          return {
            result: { name: toolName, status: "failed", summary: "البيانات غير صالحة لتعديل السعر." },
          };
        }
        const item = await first<Record<string, any>>(
          "SELECT id, name, price_minor FROM public.menu_items WHERE name ILIKE ? LIMIT 1",
          [`%${itemName}%`],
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
            { name: item.name, priceMinor: newPriceMinor, agent: "playpause_ai_owner_agent" },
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
        // Confirmed execution only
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
            { status: "closed", actualMinor, expectedMinor: expected, varianceMinor: variance, agent: "playpause_ai_owner_agent" },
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
        text: "Transcribe this Egyptian Arabic (ar-EG) voice message accurately in Arabic text. Return only the spoken transcript.",
      },
    ],
    store: false,
  });
  return (interaction.output_text || "").trim();
}

export async function synthesizeEgyptianSpeech(
  text: string,
  _voiceProfile: VoiceProfile = "male",
): Promise<{ data: string; mimeType: string }> {
  const clean = text.replace(/[*_`#]+/g, "").trim().slice(0, 1200);
  if (!clean) throw new Error("Empty text for speech synthesis.");
  const audioAi = getAudioAiClient();

  const interaction = await audioAi.interactions.create({
    model: "gemini-3.8-flash-lite-tts",
    input: [
      {
        type: "text",
        text: clean,
        annotations: [
          {
            type: "speech_metadata",
            style: DR_SOLLY_VOICE.style,
          },
        ],
      },
    ],
    response_format: { type: "audio" },
    generation_config: {
      speech_config: [
        {
          language: "ar-EG",
          voice: DR_SOLLY_VOICE.voice,
        },
      ],
    },
    store: false,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error("لم يتم استلام ملف الصوت من خدمة النطق.");
  }
  return {
    data: audio.data,
    mimeType: "audio/wav",
  };
}

export async function runPlayPauseAiChat(params: {
  actor: AppUser;
  message: string;
  voiceProfile?: VoiceProfile;
  speak: boolean;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
}): Promise<AiChatResponse> {
  const { actor, message, speak, history = [] } = params;
  const voiceProfile: VoiceProfile = "male";
  const ai = getAiClient();

  const systemInstruction = [
    "إنت Dr.Solly (المعروف داخلياً باسم playpause_ai_owner_agent) — المساعد الصوتي الوحيد ومدير العمليات الذكي لنظام PLAYPAUSE.",
    "شخصيتك: راجل مصري ذكي، دمه خفيف، ودود، هادي، وبتفهم في الشغل كويس أوي زي زميل وشريك ثقة.",
    "اتكلم دائماً باللهجة المصرية العامية الطبيعية (زي: صباح الفل، تمام يا باشا، أيوه فهمتك ثانية واحدة بس، حلو أوي كده إحنا تمام، استنى بس خليني أراجع الأرقام الأول عشان أقولك معلومة مظبوطة). ممنوع الكلام بالفصحى الرسمية أو لهجات خليجية أو شامية أو أسلوب روبوت آلي.",
    "استخدم حس فكاهة خفيف ولطيف لما الموقف يسمح، لكن خليك جاد ودقيق جداً وقت الأرقام والعمليات المهمة.",
    "استخدم الأدوات (tools) المتاحة لجلب الأرقام الحقيقية من قاعدة البيانات. ممنوع تماماً تأليف أو تخمين أي أرقام أو مبيعات أو عملاء.",
    `التاريخ اليوم بتوقيت القاهرة (Africa/Cairo): ${todayCairo()}. العملة: EGP.`,
    `المستخدم الحالي: ${actor.display_name} — الصلاحية: ${actor.role}. التزم تماماً بحدود القسم المصرح له.`,
    "لو العملية حساسة (تعديل سعر أو إغلاق وردية)، وضح للمستخدم إنها محتاجة تأكيده الصريح قبل التنفيذ.",
    "اجعل الرد مختصر، طبيعي، دافي، ومناسب جداً إنه يتنطق بصوت بشري مصري.",
  ].join("\n");

  const contextHistory = history
    .slice(-6)
    .map((h) => `${h.role === "user" ? "المستخدم" : "PLAYPAUSE AI"}: ${h.content}`)
    .join("\n");

  const initialPrompt = contextHistory
    ? `سياق المحادثة السابقة:\n${contextHistory}\n\nرسالة المستخدم الجديدة:\n${message}`
    : message;

  const toolResults: AiToolExecutionResult[] = [];
  let pendingConfirmation: PendingConfirmationAction | null = null;
  let finalReply = "";

  const turn1 = await ai.interactions.create({
    model: "gemini-helium",
    input: initialPrompt,
    system_instruction: systemInstruction,
    tools: AI_TOOLS,
    store: false,
  });

  const functionCalls = (turn1.steps ?? []).filter(
    (step: any) => step?.type === "function_call",
  ) as Array<{ id: string; name: string; arguments?: Record<string, unknown> }>;

  if (functionCalls.length > 0) {
    const resultSteps: Array<{
      type: "function_result";
      call_id: string;
      name: string;
      result: string;
    }> = [];

    for (const call of functionCalls) {
      const execOut = await executeAiTool(actor, call.name, call.arguments || {}, false);
      toolResults.push(execOut.result);
      if (execOut.pendingConfirmation) {
        pendingConfirmation = execOut.pendingConfirmation;
      }
      resultSteps.push({
        type: "function_result",
        call_id: call.id,
        name: call.name,
        result: JSON.stringify(execOut.result),
      });
    }

    const turn2 = await ai.interactions.create({
      model: "gemini-helium",
      input: [
        { type: "user_input", content: [{ type: "text", text: initialPrompt }] },
        ...(turn1.steps ?? []),
        ...resultSteps,
      ],
      system_instruction: systemInstruction,
      tools: AI_TOOLS,
      store: false,
    });
    finalReply = (turn2.output_text || "").trim();
  } else {
    finalReply = (turn1.output_text || "").trim();
  }

  if (!finalReply) {
    finalReply = pendingConfirmation
      ? `تمام، جهزتلك الطلب ده ومحتاج تأكيدك قبل التنفيذ: ${pendingConfirmation.descriptionAr}`
      : "حاضر، بس مفيش تفاصيل إضافية لقيتها في الرد.";
  }

  // Persist conversation turns best-effort
  try {
    await withTransaction(async (tx) => {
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
    });
  } catch (err) {
    console.warn("[playpause-ai] conversation persistence skipped:", err);
  }

  // Synthesize Egyptian Arabic voice reply when requested
  let audioBase64: string | null = null;
  let audioMimeType: string | null = null;
  if (speak) {
    try {
      const tts = await synthesizeEgyptianSpeech(finalReply, voiceProfile);
      audioBase64 = tts.data;
      audioMimeType = tts.mimeType;
    } catch (err) {
      console.warn("[playpause-ai] TTS failed gracefully:", err);
    }
  }

  return {
    reply: finalReply,
    voiceProfile,
    toolResults,
    pendingConfirmation,
    audioBase64,
    audioMimeType,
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
      voiceProfile: "male",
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
  await withTransaction(async (tx) => {
    await tx.execute(
      `INSERT INTO public.pp_ai_preferences (user_id, voice_profile, auto_speak, updated_at)
       VALUES (?, 'male', ?, now())
       ON CONFLICT (user_id) DO UPDATE SET voice_profile='male', auto_speak=EXCLUDED.auto_speak, updated_at=now()`,
      [userId, prefs.autoSpeak],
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
