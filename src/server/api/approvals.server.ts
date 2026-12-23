import { randomUUID } from "node:crypto";
import { z } from "zod";
import { fromJson, rows, withTransaction } from "@/server/db.server";
import {
  HttpError,
  json,
  readJson,
  requireUser,
  writeAudit,
  writeEvent,
} from "@/server/http.server";
import type { ApiRoute } from "./router.server";

export type ApprovalActionType =
  | "kids_refund"
  | "kids_time_reduction"
  | "kids_cancel"
  | "cafe_refund"
  | "cafe_cancel";

export const approvalCreateSchema = z
  .object({
    actionType: z.enum([
      "kids_refund",
      "kids_time_reduction",
      "kids_cancel",
      "cafe_refund",
      "cafe_cancel",
    ]),
    entityType: z.enum(["kids_ticket", "cafe_order"]),
    entityId: z.string().trim().min(1).max(120),
    referenceLabel: z.string().trim().min(1).max(160).optional(),
    originalAmountMinor: z.number().int().min(0).default(0),
    adjustedAmountMinor: z.number().int().min(0).default(0),
    deltaMinutes: z.number().int().min(-1440).max(0).optional(),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export const approvalDecisionSchema = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

const dataResetSchema = z
  .object({
    mode: z.enum(["reporting_period", "operational_counters", "archive_snapshot"]),
    periodLabel: z.string().trim().min(1).max(120).optional(),
    note: z.string().trim().max(400).optional(),
    confirmPhrase: z.string().trim(),
    acknowledged: z.boolean(),
  })
  .strict();

let approvalsTableReady = false;
async function ensureApprovalsTable() {
  if (approvalsTableReady) return;
  await withTransaction(async (connection) => {
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS pp_approval_requests (
        id TEXT PRIMARY KEY,
        action_type TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        reference_label TEXT,
        original_amount_minor INTEGER NOT NULL DEFAULT 0,
        adjusted_amount_minor INTEGER NOT NULL DEFAULT 0,
        delta_minutes INTEGER,
        reason TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        requested_by TEXT NOT NULL,
        requested_by_name TEXT,
        requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        decided_by TEXT,
        decided_by_name TEXT,
        decided_at TIMESTAMPTZ,
        decision_note TEXT
      )
    `);
  });
  approvalsTableReady = true;
}

function mapApprovalRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    actionType: String(r.action_type) as ApprovalActionType,
    entityType: String(r.entity_type),
    entityId: String(r.entity_id),
    referenceLabel: r.reference_label ? String(r.reference_label) : null,
    originalAmountMinor: Number(r.original_amount_minor || 0),
    adjustedAmountMinor: Number(r.adjusted_amount_minor || 0),
    deltaMinutes: r.delta_minutes != null ? Number(r.delta_minutes) : null,
    reason: String(r.reason),
    status: String(r.status) as "pending" | "approved" | "rejected",
    requestedBy: String(r.requested_by),
    requestedByName: r.requested_by_name ? String(r.requested_by_name) : null,
    requestedAt: r.requested_at ? new Date(String(r.requested_at)).toISOString() : null,
    decidedBy: r.decided_by ? String(r.decided_by) : null,
    decidedByName: r.decided_by_name ? String(r.decided_by_name) : null,
    decidedAt: r.decided_at ? new Date(String(r.decided_at)).toISOString() : null,
    decisionNote: r.decision_note ? String(r.decision_note) : null,
  };
}

const SENSITIVE_KEY_PATTERN =
  /(password|passcode|hash|secret|token|apikey|api_key|service_role|private_key)/i;

function stripSecretsDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSecretsDeep);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) continue;
      out[k] = stripSecretsDeep(v);
    }
    return out;
  }
  return value;
}

const ALLOWED_EXPORT_TABLES: Record<string, string> = {
  customers: "SELECT * FROM customers ORDER BY updated_at DESC LIMIT 5000",
  kidsTickets: "SELECT * FROM kids_tickets ORDER BY started_at DESC LIMIT 5000",
  cafeOrders: "SELECT * FROM cafe_orders ORDER BY created_at DESC LIMIT 5000",
  payments: "SELECT * FROM payments ORDER BY created_at DESC LIMIT 10000",
  shifts: "SELECT * FROM shifts ORDER BY opened_at DESC LIMIT 2000",
  menuItems: "SELECT * FROM menu_items ORDER BY name LIMIT 2000",
  inventory: "SELECT * FROM inventory_items ORDER BY name LIMIT 2000",
  pricing: "SELECT * FROM pricing_config LIMIT 5",
  audit: "SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 5000",
  approvals: "SELECT * FROM pp_approval_requests ORDER BY requested_at DESC LIMIT 2000",
};

export const routes: ApiRoute[] = [
  {
    method: "GET",
    pattern: "/api/approvals",
    handler: async ({ request }) => {
      const actor = await requireUser(request);
      await ensureApprovalsTable();
      const url = new URL(request.url);
      const status = url.searchParams.get("status");
      const isManager = actor.role === "management";

      const params: unknown[] = [];
      const clauses: string[] = [];
      if (!isManager) {
        clauses.push("requested_by = ?");
        params.push(actor.id);
      }
      if (status && ["pending", "approved", "rejected"].includes(status)) {
        clauses.push("status = ?");
        params.push(status);
      }
      const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
      const list = await rows<Record<string, unknown>>(
        `SELECT * FROM pp_approval_requests ${where} ORDER BY requested_at DESC LIMIT 200`,
        params,
      );
      const items = list.map(mapApprovalRow);
      return json({
        approvals: items,
        pendingCount: items.filter((a) => a.status === "pending").length,
      });
    },
  },
  {
    method: "POST",
    pattern: "/api/approvals",
    handler: async ({ request }) => {
      const actor = await requireUser(request);
      await ensureApprovalsTable();
      const body = await readJson(request);
      const parsed = approvalCreateSchema.safeParse(body);
      if (!parsed.success) {
        throw new HttpError(
          400,
          "invalid_approval_request",
          "Provide a valid action type, entity reference, and reason.",
          parsed.error.issues.map((i) => i.message),
        );
      }
      const input = parsed.data;
      if (
        actor.role === "cafe_cashier" &&
        input.entityType === "kids_ticket"
      ) {
        throw new HttpError(
          403,
          "forbidden_domain",
          "Café cashiers cannot submit Kids Area approval requests.",
        );
      }
      if (
        actor.role === "kids_cashier" &&
        input.entityType === "cafe_order"
      ) {
        throw new HttpError(
          403,
          "forbidden_domain",
          "Kids Area cashiers cannot submit Café approval requests.",
        );
      }

      const id = randomUUID();
      const record = await withTransaction(async (connection) => {
        await connection.execute(
          `INSERT INTO pp_approval_requests
           (id, action_type, entity_type, entity_id, reference_label, original_amount_minor, adjusted_amount_minor, delta_minutes, reason, status, requested_by, requested_by_name)
           VALUES (?,?,?,?,?,?,?,?,?,'pending',?,?)`,
          [
            id,
            input.actionType,
            input.entityType,
            input.entityId,
            input.referenceLabel ?? null,
            input.originalAmountMinor,
            input.adjustedAmountMinor,
            input.deltaMinutes ?? null,
            input.reason,
            actor.id,
            actor.display_name || actor.username || actor.email || actor.id,
          ],
        );
        await writeAudit(connection, actor.id, "approval.requested", "approval_request", id, null, {
          actionType: input.actionType,
          entityType: input.entityType,
          entityId: input.entityId,
          originalAmountMinor: input.originalAmountMinor,
          adjustedAmountMinor: input.adjustedAmountMinor,
          deltaMinutes: input.deltaMinutes ?? null,
          reason: input.reason,
        });
        await writeEvent(connection, actor.id, "approval", id, "requested", {
          actionType: input.actionType,
          entityId: input.entityId,
          referenceLabel: input.referenceLabel ?? input.entityId,
        });
        const row = await connection.first<Record<string, unknown>>(
          "SELECT * FROM pp_approval_requests WHERE id=?",
          [id],
        );
        return row ? mapApprovalRow(row) : null;
      });
      return json({ approval: record }, 201);
    },
  },
  {
    method: "POST",
    pattern: "/api/approvals/:id/decision",
    handler: async ({ request, params }) => {
      const actor = await requireUser(request, ["management"]);
      await ensureApprovalsTable();
      const body = await readJson(request);
      const parsed = approvalDecisionSchema.safeParse(body);
      if (!parsed.success) {
        throw new HttpError(400, "invalid_decision", "Provide decision 'approved' or 'rejected'.");
      }
      const id = params.id;
      const result = await withTransaction(async (connection) => {
        const existing = await connection.first<Record<string, unknown>>(
          "SELECT * FROM pp_approval_requests WHERE id=? FOR UPDATE",
          [id],
        );
        if (!existing) {
          throw new HttpError(404, "approval_not_found", "Approval request not found.");
        }
        if (String(existing.status) !== "pending") {
          throw new HttpError(
            409,
            "approval_already_decided",
            "This approval request has already been decided.",
          );
        }
        if (String(existing.requested_by) === actor.id) {
          throw new HttpError(
            403,
            "self_approval_forbidden",
            "You cannot approve or reject your own request.",
          );
        }
        const decisionNote = parsed.data.note || null;
        await connection.execute(
          `UPDATE pp_approval_requests
           SET status=?, decided_by=?, decided_by_name=?, decided_at=NOW(), decision_note=?
           WHERE id=?`,
          [
            parsed.data.decision,
            actor.id,
            actor.display_name || actor.username || actor.email || actor.id,
            decisionNote,
            id,
          ],
        );
        await writeAudit(
          connection,
          actor.id,
          `approval.${parsed.data.decision}`,
          "approval_request",
          id,
          { status: existing.status },
          {
            status: parsed.data.decision,
            requestedBy: existing.requested_by,
            approvingManager: actor.id,
            actionType: existing.action_type,
            entityType: existing.entity_type,
            entityId: existing.entity_id,
            originalAmountMinor: Number(existing.original_amount_minor || 0),
            adjustedAmountMinor: Number(existing.adjusted_amount_minor || 0),
            reason: existing.reason,
            decisionNote,
          },
        );
        await writeEvent(connection, actor.id, "approval", id, parsed.data.decision, {
          actionType: existing.action_type,
          entityId: existing.entity_id,
          requestedBy: existing.requested_by,
        });
        const updated = await connection.first<Record<string, unknown>>(
          "SELECT * FROM pp_approval_requests WHERE id=?",
          [id],
        );
        return updated ? mapApprovalRow(updated) : null;
      });
      return json({ approval: result });
    },
  },
  {
    method: "GET",
    pattern: "/api/data/export",
    handler: async ({ request }) => {
      const actor = await requireUser(request, ["management"]);
      await ensureApprovalsTable();
      const url = new URL(request.url);
      const requestedCats = (url.searchParams.get("categories") || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const categories = requestedCats.length
        ? requestedCats.filter((c) => c in ALLOWED_EXPORT_TABLES)
        : Object.keys(ALLOWED_EXPORT_TABLES);

      const data: Record<string, unknown[]> = {};
      for (const cat of categories) {
        const sql = ALLOWED_EXPORT_TABLES[cat];
        if (!sql) continue;
        try {
          const list = await rows<Record<string, unknown>>(sql);
          data[cat] = stripSecretsDeep(list) as unknown[];
        } catch {
          data[cat] = [];
        }
      }

      await withTransaction(async (connection) => {
        await writeAudit(
          connection,
          actor.id,
          "data.exported",
          "data_export",
          randomUUID(),
          null,
          {
            categories,
            exportedAt: new Date().toISOString(),
          },
        );
      });

      return json({
        exportedAt: new Date().toISOString(),
        exportedBy: actor.display_name || actor.username || actor.email,
        categories,
        counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])),
        data,
      });
    },
  },
  {
    method: "POST",
    pattern: "/api/data/reset",
    handler: async ({ request }) => {
      const actor = await requireUser(request, ["management"]);
      const body = await readJson(request);
      const parsed = dataResetSchema.safeParse(body);
      if (!parsed.success) {
        throw new HttpError(400, "invalid_reset_request", "Invalid reset parameters.");
      }
      const { mode, periodLabel, note, confirmPhrase, acknowledged } = parsed.data;
      if (!acknowledged || confirmPhrase !== "RESET") {
        throw new HttpError(
          400,
          "confirmation_required",
          "Type RESET and acknowledge the warning to continue.",
        );
      }
      const refId = randomUUID();
      const summary = {
        id: refId,
        mode,
        periodLabel: periodLabel || new Date().toISOString().slice(0, 10),
        executedBy: actor.display_name || actor.username || actor.email,
        executedAt: new Date().toISOString(),
        historicalFinancialRecordsPreserved: true,
        note: note || null,
      };
      await withTransaction(async (connection) => {
        await writeAudit(
          connection,
          actor.id,
          `system_reset.${mode}`,
          "system_reset",
          refId,
          null,
          {
            ...summary,
            preserved: ["cafe_orders", "payments", "kids_tickets", "audit_log", "shifts"],
          },
        );
        await writeEvent(connection, actor.id, "system", refId, "period_initialized", summary);
      });
      return json({
        ok: true,
        reset: summary,
        message:
          "Operational period recorded safely. All historical invoices, payments, tickets, and audit records remain intact.",
      });
    },
  },
];

export { fromJson };
