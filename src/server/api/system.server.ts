import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  checkDatabaseHealth,
  execute,
  first,
  fromJson,
  rows,
  withTransaction,
} from "@/server/db.server";
import {
  HttpError,
  json,
  readJson,
  requireUser,
  writeAudit,
  type Role,
} from "@/server/http.server";
import { isGeminiConfigured } from "@/server/domain/playpauseAi.server";
import type { ApiRoute } from "./router.server";

// Keys whose values must never be recorded inside audit logs or telemetry payloads.
const SENSITIVE_KEYS = new Set([
  "password",
  "pass",
  "pin",
  "token",
  "accessToken",
  "access_token",
  "refreshToken",
  "refresh_token",
  "secret",
  "apiKey",
  "api_key",
  "authorization",
  "cookie",
  "hash",
  "passwordHash",
  "password_hash",
  "serviceRoleKey",
]);

export function sanitizeAuditPayload(input: unknown, depth = 0): unknown {
  if (depth > 5) return "[truncated]";
  if (input === null || input === undefined) return null;
  if (typeof input === "string") {
    return input.length > 1000 ? `${input.slice(0, 1000)}…` : input;
  }
  if (typeof input === "number" || typeof input === "boolean") return input;
  if (Array.isArray(input)) {
    return input.slice(0, 50).map((item) => sanitizeAuditPayload(item, depth + 1));
  }
  if (typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(key) || /password|secret|token|apikey|authorization/i.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = sanitizeAuditPayload(value, depth + 1);
      }
    }
    return out;
  }
  return String(input);
}

const uiAuditEventSchema = z.object({
  action: z.string().trim().min(2).max(100),
  category: z.enum(["navigation", "action", "print", "export", "search", "ai", "auth", "system"]).default("action"),
  entity: z.string().trim().min(1).max(80).default("ui"),
  entityId: z.string().trim().max(120).optional().nullable(),
  department: z.enum(["management", "kids", "cafe", "shared"]).optional().nullable(),
  deviceId: z.string().trim().max(120).optional().nullable(),
  deviceName: z.string().trim().max(160).optional().nullable(),
  result: z.enum(["success", "failure", "cancelled"]).default("success"),
  failureReason: z.string().trim().max(400).optional().nullable(),
  correlationId: z.string().trim().max(120).optional().nullable(),
  details: z.record(z.unknown()).optional().nullable(),
});

const kitchenReceiptItemSchema = z.object({
  menuItemId: z.string().trim().max(120).optional().nullable(),
  name: z.string().trim().min(1).max(200),
  quantity: z.number().int().min(0).max(999),
  notes: z.string().trim().max(300).optional().nullable(),
  deltaKind: z.enum(["initial", "added", "modified", "cancelled", "reprint"]).optional(),
  previousQuantity: z.number().int().min(0).max(999).optional().nullable(),
});

const kitchenReceiptRequestSchema = z.object({
  notes: z.string().trim().max(500).optional().nullable(),
  forceFullReprint: z.boolean().optional().default(false),
  tableLabel: z.string().trim().max(80).optional().nullable(),
  orderNumber: z.string().trim().max(80).optional().nullable(),
  items: z.array(kitchenReceiptItemSchema).max(200).optional(),
});

export interface KitchenDeltaItem {
  menuItemId: string | null;
  name: string;
  quantity: number;
  previousQuantity: number | null;
  deltaQty: number;
  notes: string | null;
  deltaKind: "initial" | "added" | "modified" | "cancelled" | "reprint";
}

export function computeKitchenDeltaItems(
  currentItems: Array<{ menuItemId?: string | null; name: string; quantity: number; notes?: string | null }>,
  lastPrintedItems: Array<{ menuItemId?: string | null; name: string; quantity: number; notes?: string | null }> | null,
  forceFullReprint = false,
): { printKind: "initial" | "update" | "reprint"; deltaItems: KitchenDeltaItem[] } {
  if (!lastPrintedItems || lastPrintedItems.length === 0) {
    return {
      printKind: "initial",
      deltaItems: currentItems
        .filter((i) => i.quantity > 0)
        .map((i) => ({
          menuItemId: i.menuItemId ?? null,
          name: i.name,
          quantity: i.quantity,
          previousQuantity: null,
          deltaQty: i.quantity,
          notes: i.notes ?? null,
          deltaKind: "initial",
        })),
    };
  }
  if (forceFullReprint) {
    return {
      printKind: "reprint",
      deltaItems: currentItems
        .filter((i) => i.quantity > 0)
        .map((i) => ({
          menuItemId: i.menuItemId ?? null,
          name: i.name,
          quantity: i.quantity,
          previousQuantity: null,
          deltaQty: i.quantity,
          notes: i.notes ?? null,
          deltaKind: "reprint",
        })),
    };
  }
  const keyOf = (i: { menuItemId?: string | null; name: string; notes?: string | null }) =>
    `${i.menuItemId || i.name.toLowerCase()}::${(i.notes || "").trim().toLowerCase()}`;
  const prevMap = new Map<string, { menuItemId?: string | null; name: string; quantity: number; notes?: string | null }>();
  for (const prev of lastPrintedItems) {
    const k = keyOf(prev);
    const existing = prevMap.get(k);
    prevMap.set(k, {
      ...prev,
      quantity: (existing?.quantity || 0) + Number(prev.quantity || 0),
    });
  }
  const currMap = new Map<string, { menuItemId?: string | null; name: string; quantity: number; notes?: string | null }>();
  for (const curr of currentItems) {
    const k = keyOf(curr);
    const existing = currMap.get(k);
    currMap.set(k, {
      ...curr,
      quantity: (existing?.quantity || 0) + Number(curr.quantity || 0),
    });
  }

  const deltaItems: KitchenDeltaItem[] = [];
  for (const [k, curr] of currMap.entries()) {
    const prev = prevMap.get(k);
    if (!prev) {
      if (curr.quantity > 0) {
        deltaItems.push({
          menuItemId: curr.menuItemId ?? null,
          name: curr.name,
          quantity: curr.quantity,
          previousQuantity: 0,
          deltaQty: curr.quantity,
          notes: curr.notes ?? null,
          deltaKind: "added",
        });
      }
    } else if (curr.quantity !== prev.quantity) {
      deltaItems.push({
        menuItemId: curr.menuItemId ?? null,
        name: curr.name,
        quantity: curr.quantity,
        previousQuantity: prev.quantity,
        deltaQty: curr.quantity - prev.quantity,
        notes: curr.notes ?? null,
        deltaKind: curr.quantity === 0 ? "cancelled" : "modified",
      });
    }
  }
  for (const [k, prev] of prevMap.entries()) {
    if (!currMap.has(k) && prev.quantity > 0) {
      deltaItems.push({
        menuItemId: prev.menuItemId ?? null,
        name: prev.name,
        quantity: 0,
        previousQuantity: prev.quantity,
        deltaQty: -prev.quantity,
        notes: prev.notes ?? null,
        deltaKind: "cancelled",
      });
    }
  }
  return { printKind: "update", deltaItems };
}

function userDepartment(role: Role): "management" | "kids" | "cafe" {
  if (role === "kids_cashier") return "kids";
  if (role === "cafe_cashier") return "cafe";
  return "management";
}

export const routes: ApiRoute[] = [
  {
    method: "GET",
    pattern: "/api/system/health",
    handler: async ({ request }) => {
      const header = request.headers.get("Authorization") || "";
      let isManagement = false;
      if (header.startsWith("Bearer ")) {
        try {
          const actor = await requireUser(request);
          isManagement = actor.role === "management" || actor.is_owner;
        } catch {
          isManagement = false;
        }
      }
      const health = await checkDatabaseHealth(isManagement);
      const aiConfigured = isGeminiConfigured();
      return json(
        {
          ...health,
          ...(isManagement ? { aiConfigured } : {}),
          checkedAt: new Date().toISOString(),
        },
        health.ok ? 200 : 503,
      );
    },
  },
  {
    method: "POST",
    pattern: "/api/audit/event",
    handler: async ({ request }) => {
      const actor = await requireUser(request);
      const raw = await readJson(request);
      const parsed = uiAuditEventSchema.safeParse(raw);
      if (!parsed.success) {
        return json({ error: "invalid_audit_event", details: parsed.error.issues.map((i) => i.message) }, 400);
      }
      const evt = parsed.data;
      const department = evt.department || userDepartment(actor.role);
      const sanitized = evt.details ? sanitizeAuditPayload(evt.details) : null;
      const id = randomUUID();
      await execute(
        `INSERT INTO public.audit_log
          (id, actor_id, action, entity, entity_id, after_json, department, category, device_id, device_name, actor_username, actor_role, result, failure_reason, correlation_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          actor.id,
          evt.action,
          evt.entity,
          evt.entityId || actor.id,
          sanitized ? JSON.stringify(sanitized) : null,
          department,
          evt.category,
          evt.deviceId || null,
          evt.deviceName || null,
          actor.username || actor.display_name,
          actor.role,
          evt.result,
          evt.failureReason || null,
          evt.correlationId || null,
        ],
      );
      return json({ id, recorded: true }, 201);
    },
  },
  {
    method: "GET",
    pattern: "/api/customers/crm",
    handler: async ({ request }) => {
      const actor = await requireUser(request, ["management", "kids_cashier"]);
      const params = new URL(request.url).searchParams;
      const q = (params.get("q") || "").trim();
      const date = (params.get("date") || "").trim();
      const rawLimit = Number(params.get("limit") || 40);
      const limit = Number.isSafeInteger(rawLimit) && rawLimit >= 1 && rawLimit <= 100 ? rawLimit : 40;
      const like = `%${q.replace(/[%_]/g, "\\$&")}%`;

      const customerRows = await rows<Record<string, any>>(
        q
          ? `SELECT c.id, c.name, c.phone, c.email, c.notes, c.child_names_json, c.visit_count, c.last_visit_at, c.created_at,
                    (SELECT COUNT(*) FROM public.kids_tickets t WHERE t.customer_id = c.id OR (c.phone IS NOT NULL AND c.phone <> '' AND t.parent_phone = c.phone)) AS total_tickets,
                    (SELECT COALESCE(jsonb_agg(DISTINCT t.child_name), '[]'::jsonb) FROM public.kids_tickets t WHERE t.customer_id = c.id OR (c.phone IS NOT NULL AND c.phone <> '' AND t.parent_phone = c.phone)) AS known_children
               FROM public.customers c
              WHERE c.name ILIKE ? ESCAPE '\\'
                 OR COALESCE(c.phone,'') ILIKE ? ESCAPE '\\'
                 OR c.id::text ILIKE ? ESCAPE '\\'
                 OR EXISTS (
                   SELECT 1 FROM public.kids_tickets t
                    WHERE (t.customer_id = c.id OR (c.phone IS NOT NULL AND c.phone <> '' AND t.parent_phone = c.phone))
                      AND (
                        t.child_name ILIKE ? ESCAPE '\\'
                        OR t.code::text = ?
                        OR COALESCE(t.daily_number::text,'') = ?
                        OR COALESCE(t.invoice_number,'') ILIKE ? ESCAPE '\\'
                      )
                 )
              ORDER BY COALESCE(c.last_visit_at, c.created_at) DESC
              LIMIT ?`
          : `SELECT c.id, c.name, c.phone, c.email, c.notes, c.child_names_json, c.visit_count, c.last_visit_at, c.created_at,
                    (SELECT COUNT(*) FROM public.kids_tickets t WHERE t.customer_id = c.id OR (c.phone IS NOT NULL AND c.phone <> '' AND t.parent_phone = c.phone)) AS total_tickets,
                    (SELECT COALESCE(jsonb_agg(DISTINCT t.child_name), '[]'::jsonb) FROM public.kids_tickets t WHERE t.customer_id = c.id OR (c.phone IS NOT NULL AND c.phone <> '' AND t.parent_phone = c.phone)) AS known_children
               FROM public.customers c
              ORDER BY COALESCE(c.last_visit_at, c.created_at) DESC
              LIMIT ?`,
        q ? [like, like, like, like, q, q, like, limit] : [limit],
      );

      // Detect duplicate phone numbers across returned CRM records
      const phoneCounts = new Map<string, number>();
      for (const c of customerRows) {
        const p = String(c.phone || "").replace(/\D/g, "");
        if (p.length >= 6) phoneCounts.set(p, (phoneCounts.get(p) || 0) + 1);
      }

      // Optional date-filtered recent tickets matching query for instant lookup
      const recentTickets =
        q || /^\d{4}-\d{2}-\d{2}$/.test(date)
          ? await rows<Record<string, any>>(
              `SELECT id, code, daily_number, invoice_number, business_date, child_name, parent_name, parent_phone,
                      customer_id, status, started_at, checked_out_at, duration_minutes, total_minor, paid_minor, currency
                 FROM public.kids_tickets
                WHERE (? = '' OR child_name ILIKE ? ESCAPE '\\' OR parent_name ILIKE ? ESCAPE '\\' OR parent_phone ILIKE ? ESCAPE '\\' OR code::text = ? OR COALESCE(daily_number::text,'') = ? OR COALESCE(invoice_number,'') ILIKE ? ESCAPE '\\')
                  AND (? = '' OR business_date = ?)
                ORDER BY started_at DESC
                LIMIT 30`,
              [q, like, like, like, q, q, like, date, date],
            )
          : [];

      const customers = customerRows.map((c) => {
        const digits = String(c.phone || "").replace(/\D/g, "");
        const storedChildren = fromJson<string[]>(c.child_names_json, []);
        const ticketChildren = fromJson<string[]>(c.known_children, []);
        const children = Array.from(
          new Set([...storedChildren, ...ticketChildren].filter((x) => typeof x === "string" && x.trim())),
        );
        return {
          id: c.id,
          name: c.name,
          phone: c.phone,
          email: actor.role === "management" ? c.email : null,
          notes: c.notes,
          childNames: children,
          visitCount: Math.max(Number(c.visit_count || 1), Number(c.total_tickets || 0)),
          totalTickets: Number(c.total_tickets || 0),
          duplicatePhone: digits.length >= 6 && (phoneCounts.get(digits) || 0) > 1,
          lastVisitAt: c.last_visit_at || c.created_at,
          createdAt: c.created_at,
        };
      });

      return json({
        customers,
        tickets: recentTickets.map((t) => ({
          id: t.id,
          code: Number(t.code),
          dailyNumber: t.daily_number == null ? null : Number(t.daily_number),
          invoiceNumber: t.invoice_number || null,
          businessDate: t.business_date,
          childName: t.child_name,
          parentName: t.parent_name,
          parentPhone: t.parent_phone,
          customerId: t.customer_id,
          status: t.status,
          startedAt: t.started_at,
          checkedOutAt: t.checked_out_at,
          durationMinutes: Number(t.duration_minutes || 0),
          totalMinor: Number(t.total_minor || 0),
          paidMinor: Number(t.paid_minor || 0),
          currency: t.currency,
        })),
      });
    },
  },
  {
    method: "GET",
    pattern: "/api/cafe/orders/:id/kitchen-receipts",
    handler: async ({ request, params }) => {
      await requireUser(request, ["management", "cafe_cashier"]);
      const orderId = params.id || "";
      if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: "invalid_order_id" }, 400);
      const events = await rows<Record<string, any>>(
        `SELECT id, order_id, print_kind, items_json, notes, table_label, order_number, printed_by, printed_by_name, printed_at
           FROM public.pp_kitchen_print_events
          WHERE order_id = ?
          ORDER BY printed_at DESC
          LIMIT 50`,
        [orderId],
      );
      return json({
        events: events.map((e) => ({
          id: e.id,
          orderId: e.order_id,
          printKind: e.print_kind,
          items: fromJson(e.items_json, []),
          notes: e.notes,
          tableLabel: e.table_label,
          orderNumber: e.order_number,
          printedBy: e.printed_by,
          printedByName: e.printed_by_name,
          printedAt: e.printed_at,
        })),
      });
    },
  },
  {
    method: "POST",
    pattern: "/api/cafe/orders/:id/kitchen-receipt",
    handler: async ({ request, params }) => {
      const actor = await requireUser(request, ["management", "cafe_cashier"]);
      const orderId = params.id || "";
      if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: "invalid_order_id" }, 400);
      const raw = await readJson(request).catch(() => ({}));
      const parsed = kitchenReceiptRequestSchema.safeParse(raw || {});
      if (!parsed.success) {
        return json({ error: "invalid_kitchen_receipt_payload", details: parsed.error.issues.map((i) => i.message) }, 400);
      }

      const order = await first<Record<string, any>>(
        `SELECT o.id, o.table_id, o.order_number, o.daily_number, o.code, o.notes, t.label AS table_label
           FROM public.cafe_orders o
           LEFT JOIN public.cafe_tables t ON t.id = o.table_id
          WHERE o.id = ? LIMIT 1`,
        [orderId],
      );
      if (!order) throw new HttpError(404, "order_not_found", "Café order not found.");

      const dbItems = await rows<Record<string, any>>(
        `SELECT menu_item_id, name_snapshot, quantity, notes
           FROM public.cafe_order_items
          WHERE order_id = ? AND COALESCE(voided, false) = false
          ORDER BY created_at ASC`,
        [orderId],
      );

      const currentItems = dbItems.length
        ? dbItems.map((i) => ({
            menuItemId: i.menu_item_id ? String(i.menu_item_id) : null,
            name: String(i.name_snapshot || "Item"),
            quantity: Number(i.quantity || 0),
            notes: i.notes ? String(i.notes) : null,
          }))
        : (parsed.data.items || []).map((i) => ({
            menuItemId: i.menuItemId ?? null,
            name: i.name,
            quantity: i.quantity,
            notes: i.notes ?? null,
          }));

      const lastPrint = await first<Record<string, any>>(
        `SELECT items_json FROM public.pp_kitchen_print_events
          WHERE order_id = ?
          ORDER BY printed_at DESC LIMIT 1`,
        [orderId],
      );
      const lastSnapshot = lastPrint
        ? fromJson<Array<{ menuItemId?: string | null; name: string; quantity: number; notes?: string | null }>>(
            lastPrint.items_json,
            [],
          )
        : null;

      // Always store the full snapshot of current order items for future delta comparisons,
      // while returning only deltaItems to print on the kitchen/bar slip.
      const { printKind, deltaItems } = computeKitchenDeltaItems(
        currentItems,
        lastSnapshot,
        parsed.data.forceFullReprint,
      );

      const tableLabel = parsed.data.tableLabel || order.table_label || (order.table_id ? `Table ${order.table_id}` : "Takeaway");
      const orderNumber =
        parsed.data.orderNumber ||
        order.order_number ||
        String(order.daily_number ?? order.code ?? orderId.slice(0, 8));
      const notes = parsed.data.notes ?? order.notes ?? null;

      const eventId = randomUUID();
      if (deltaItems.length > 0 || !lastPrint || parsed.data.forceFullReprint) {
        await withTransaction(async (tx) => {
          await tx.execute(
            `INSERT INTO public.pp_kitchen_print_events
              (id, order_id, print_kind, items_json, notes, table_label, order_number, printed_by, printed_by_name)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              eventId,
              orderId,
              printKind,
              JSON.stringify(currentItems),
              notes,
              tableLabel,
              orderNumber,
              actor.id,
              actor.display_name,
            ],
          );
          await writeAudit(tx, actor.id, `cafe.kitchen_receipt.${printKind}`, "order", orderId, null, {
            printEventId: eventId,
            tableLabel,
            orderNumber,
            deltaCount: deltaItems.length,
          });
        });
      }

      return json(
        {
          eventId,
          orderId,
          printKind,
          tableLabel,
          orderNumber,
          notes,
          deltaItems,
          allItems: currentItems,
          noChanges: printKind === "update" && deltaItems.length === 0,
          printedByName: actor.display_name,
          printedAt: new Date().toISOString(),
        },
        201,
      );
    },
  },
];
