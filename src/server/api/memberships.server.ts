import { randomUUID, createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { rows, first, fromJson, withTransaction, type TxConnection } from "../db.server";
import {
  findIdempotent,
  lockAppState,
  requiredIdempotencyKey,
  requireUser,
  saveIdempotent,
  writeAudit,
  writeEvent,
  readJson,
  json,
  HttpError,
} from "../http.server";
import { publicImageUrl } from "./storage.server";
import type { ApiRoute } from "./router.server";

export const routes: ApiRoute[] = [];
const UUID = z.string().uuid();
const paymentMethod = z.enum(["cash", "instapay", "card", "other"]);
const photoKeySchema = z
  .string()
  .regex(/^playpause\/membership\/[0-9a-f-]{36}\.(?:png|jpe?g|webp)$/i)
  .nullable()
  .optional();
const planSchema = z
  .object({
    name: z.string().trim().min(1).max(191),
    description: z.string().trim().max(1000).nullable().optional(),
    priceMinor: z.number().int().safe().min(0),
    currency: z.string().regex(/^[A-Z]{3}$/),
    validityDays: z.number().int().min(1).max(3650),
    discountPercent: z.number().min(0).max(100),
    coveredChildren: z.number().int().min(1).max(20).default(1),
    usageLimit: z.number().int().min(1).max(100000).nullable().optional(),
    active: z.boolean().default(true),
  })
  .strict();
const customerSchema = z
  .object({
    name: z.string().trim().min(1).max(191),
    phone: z.string().trim().max(40).nullable().optional(),
    email: z.string().trim().email().max(254).nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();
function paymentKey(key: string, suffix: string) {
  return createHash("sha256").update(`${key}:${suffix}`).digest("hex");
}
async function membershipEnabled(connection: Pick<TxConnection, "first">) {
  const state = await connection.first("SELECT memberships_enabled FROM app_state WHERE id=1");
  return Boolean(state?.memberships_enabled);
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
async function allocateMemberCode(connection: TxConnection): Promise<string> {
  for (let attempt = 0; attempt < 16; attempt++) {
    const bytes = randomBytes(6);
    let suffix = "";
    for (let i = 0; i < 6; i++) suffix += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
    const code = `PP-${suffix}`;
    const existing = await connection.rows(
      "SELECT id FROM memberships WHERE lower(member_code)=lower(?) LIMIT 1",
      [code],
    );
    if (!existing.length) return code;
  }
  return `PP-${randomUUID().slice(0, 8).toUpperCase()}`;
}

function membershipView(x: any) {
  const snapshot = fromJson<any>(x.plan_snapshot, {});
  return {
    id: x.id,
    customerId: x.customer_id,
    customerName: x.customer_name,
    parentName: x.customer_name,
    parentPhone: x.customer_phone ?? null,
    childName: x.child_name ?? snapshot.childName ?? x.customer_name,
    childAge: x.child_age == null ? (snapshot.childAge ?? null) : Number(x.child_age),
    memberCode: x.member_code ?? null,
    photoKey: x.photo_key ?? null,
    photoUrl: x.photo_key ? publicImageUrl(String(x.photo_key)) : null,
    planId: x.plan_id,
    planName: snapshot.name || x.plan_name,
    previousMembershipId: x.previous_membership_id,
    startsAt: x.starts_at,
    expiresAt: x.expires_at,
    status: x.status,
    usesCount: Number(x.uses_count),
    usageLimit:
      snapshot.usageLimit === null || snapshot.usageLimit === undefined
        ? null
        : Number(snapshot.usageLimit),
    version: Number(x.version),
    planSnapshot: snapshot,
  };
}

routes.push({
  method: "GET",
  pattern: "/api/customers",
  handler: async ({ request }) => {
    await requireUser(request, ["management", "kids_cashier"]);
    try {
      const term = (new URL(request.url).searchParams.get("q") || "").trim().slice(0, 100);
      const like = `%${term.replace(/[\\%_]/g, "\\$&")}%`;
      const customers = await rows(
        term
          ? "SELECT id,name,phone,email,created_at,updated_at FROM customers WHERE name ILIKE ? OR phone ILIKE ? OR email ILIKE ? ORDER BY updated_at DESC LIMIT 100"
          : "SELECT id,name,phone,email,created_at,updated_at FROM customers ORDER BY updated_at DESC LIMIT 100",
        term ? [like, like, like] : [],
      );
      return json({ customers });
    } catch (error) {
      throw error;
    }
  },
});

routes.push({
  method: "POST",
  pattern: "/api/customers",
  handler: async ({ request }) => {
    const actor = await requireUser(request, ["management", "kids_cashier"]);
    const body = await readJson(request);
    const parsed = customerSchema.safeParse(body);
    if (!parsed.success)
      return json(
        { error: "invalid_customer", details: parsed.error.issues.map((x) => x.message) },
        400,
      );
    let key: string;
    try {
      key = requiredIdempotencyKey(request);
    } catch (error: any) {
      return json({ error: error.code || "idempotency_key_required" }, error.status || 400);
    }
    try {
      const result = await withTransaction(async (connection) => {
        await lockAppState(connection);
        const duplicate = await findIdempotent<any>(connection, key, actor.id, "customer.create");
        if (duplicate) return { response: duplicate, event: null };
        const id = randomUUID();
        const input = parsed.data;
        await connection.execute(
          "INSERT INTO customers (id,name,phone,email,notes,created_by) VALUES (?,?,?,?,?,?)",
          [
            id,
            input.name,
            input.phone || null,
            input.email?.toLowerCase() || null,
            input.notes || null,
            actor.id,
          ],
        );
        const response = { customer: { id, ...input } };
        await writeEvent(
          connection,
          actor.id,
          "customer",
          id,
          "created",
          { id, name: input.name },
          ["management", "kids_cashier", "cafe_cashier"],
        );
        const event = true;
        await writeAudit(connection, actor.id, "customer.created", "customer", id, null, {
          name: input.name,
        });
        await saveIdempotent(connection, key, actor.id, "customer.create", response);
        return { response, event };
      });

      return json(result.response, result.event ? 201 : 200);
    } catch (error: any) {
      if (error?.status)
        return json(
          { error: error.code || "customer_create_failed", message: error.message },
          error.status,
        );
      throw error;
    }
  },
});

routes.push({
  method: "GET",
  pattern: "/api/memberships",
  handler: async ({ request }) => {
    await requireUser(request, ["management", "kids_cashier"]);
    try {
      const term = (new URL(request.url).searchParams.get("q") || "").trim().slice(0, 100);
      const like = `%${term.replace(/[\\%_]/g, "\\$&")}%`;
      const enabled = await membershipEnabled({ first });
      const plans = await rows(
        "SELECT id,name,description,price_minor,currency,validity_days,discount_percent,covered_children,usage_limit,active,version FROM membership_plans ORDER BY active DESC,name LIMIT 100",
      );
      const memberships = await rows(
        `SELECT m.id,m.customer_id,c.name AS customer_name,c.phone AS customer_phone,m.child_name,m.child_age,m.member_code,m.photo_key,m.plan_id,p.name AS plan_name,m.previous_membership_id,m.starts_at,m.expires_at,m.status,m.uses_count,p.usage_limit,m.plan_snapshot,COALESCE(mv.version,1) AS version
       FROM memberships m
       JOIN customers c ON c.id=m.customer_id
       JOIN membership_plans p ON p.id=m.plan_id
       LEFT JOIN membership_versions mv ON mv.membership_id=m.id
       ${term ? "WHERE (m.member_code ILIKE ? OR m.child_name ILIKE ? OR c.name ILIKE ? OR c.phone ILIKE ?)" : ""}
       ORDER BY m.created_at DESC LIMIT 250`,
        term ? [like, like, like, like] : [],
      );
      return json({
        enabled,
        plans: plans.map((x: any) => ({
          id: x.id,
          name: x.name,
          description: x.description,
          priceMinor: Number(x.price_minor),
          currency: x.currency,
          validityDays: Number(x.validity_days),
          discountPercent: Number(x.discount_percent),
          coveredChildren: Number(x.covered_children),
          usageLimit: x.usage_limit === null ? null : Number(x.usage_limit),
          active: Boolean(x.active),
          version: Number(x.version),
        })),
        memberships: memberships.map(membershipView),
      });
    } catch (error) {
      throw error;
    }
  },
});

routes.push({
  method: "POST",
  pattern: "/api/membership-plans",
  handler: async ({ request }) => {
    const actor = await requireUser(request, ["management"]);
    const body = await readJson(request);
    const parsed = planSchema.safeParse(body);
    if (!parsed.success)
      return json(
        { error: "invalid_plan", details: parsed.error.issues.map((x) => x.message) },
        400,
      );
    let key: string;
    try {
      key = requiredIdempotencyKey(request);
    } catch (error: any) {
      return json({ error: error.code || "idempotency_key_required" }, error.status || 400);
    }
    const input = parsed.data;
    try {
      const result = await withTransaction(async (connection) => {
        await lockAppState(connection);
        const duplicate = await findIdempotent<any>(
          connection,
          key,
          actor.id,
          "membership_plan.create",
        );
        if (duplicate) return { response: duplicate, event: null };
        if (!(await membershipEnabled(connection)))
          throw new HttpError(
            409,
            "memberships_disabled",
            "Enable memberships in Pricing & Offers before adding plans.",
          );
        const id = randomUUID();
        await connection.execute(
          "INSERT INTO membership_plans (id,name,description,price_minor,currency,validity_days,discount_percent,covered_children,usage_limit,active,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
          [
            id,
            input.name,
            input.description || null,
            input.priceMinor,
            input.currency,
            input.validityDays,
            input.discountPercent,
            input.coveredChildren,
            input.usageLimit ?? null,
            input.active,
            actor.id,
          ],
        );
        const response = {
          plan: {
            id,
            ...input,
            description: input.description || null,
            usageLimit: input.usageLimit ?? null,
            version: 1,
          },
        };
        await writeEvent(
          connection,
          actor.id,
          "membership",
          id,
          "plan_created",
          { id, name: input.name },
          ["management", "kids_cashier"],
        );
        const event = true;
        await writeAudit(
          connection,
          actor.id,
          "membership.plan_created",
          "membership_plan",
          id,
          null,
          {
            name: input.name,
            validityDays: input.validityDays,
            discountPercent: input.discountPercent,
          },
        );
        await saveIdempotent(connection, key, actor.id, "membership_plan.create", response);
        return { response, event };
      });
      return json(result.response, result.event ? 201 : 200);
    } catch (error: any) {
      if (error?.status)
        return json(
          { error: error.code || "plan_create_failed", message: error.message },
          error.status,
        );
      throw error;
    }
  },
});

routes.push({
  method: "PUT",
  pattern: "/api/membership-plans/:id",
  handler: async ({ request, params }) => {
    const actor = await requireUser(request, ["management"]);
    const body = await readJson(request);
    const planId = typeof params.id === "string" ? params.id : "";
    const version = body?.expectedVersion;
    const parsed = planSchema.safeParse(body?.plan);
    if (!UUID.safeParse(planId).success || !Number.isSafeInteger(version) || !parsed.success)
      return json({ error: "invalid_plan_update" }, 400);
    let key: string;
    try {
      key = requiredIdempotencyKey(request);
    } catch (error: any) {
      return json({ error: error.code || "idempotency_key_required" }, error.status || 400);
    }
    const input = parsed.data;
    try {
      const result = await withTransaction(async (connection) => {
        await lockAppState(connection);
        const duplicate = await findIdempotent<any>(
          connection,
          key,
          actor.id,
          "membership_plan.update",
        );
        if (duplicate) return { response: duplicate, event: null };
        if (!(await membershipEnabled(connection)))
          throw new HttpError(409, "memberships_disabled", "Membership management is disabled.");
        const rows = await connection.rows("SELECT * FROM membership_plans WHERE id=? FOR UPDATE", [
          planId,
        ]);
        const before = rows[0];
        if (!before) throw new HttpError(404, "plan_not_found", "Plan was not found.");
        if (Number(before.version) !== version)
          throw new HttpError(
            409,
            "plan_version_conflict",
            "Plan changed on another device; refresh before editing.",
          );
        await connection.execute(
          "UPDATE membership_plans SET name=?,description=?,price_minor=?,currency=?,validity_days=?,discount_percent=?,covered_children=?,usage_limit=?,active=?,version=version+1 WHERE id=?",
          [
            input.name,
            input.description || null,
            input.priceMinor,
            input.currency,
            input.validityDays,
            input.discountPercent,
            input.coveredChildren,
            input.usageLimit ?? null,
            input.active,
            planId,
          ],
        );
        const response = { plan: { id: planId, ...input, version: Number(version) + 1 } };
        await writeEvent(
          connection,
          actor.id,
          "membership",
          planId,
          "plan_updated",
          { id: planId, name: input.name },
          ["management", "kids_cashier"],
        );
        const event = true;
        await writeAudit(
          connection,
          actor.id,
          "membership.plan_updated",
          "membership_plan",
          planId,
          { version: Number(version), active: Boolean(before.active) },
          { version: Number(version) + 1, active: input.active },
        );
        await saveIdempotent(connection, key, actor.id, "membership_plan.update", response);
        return { response, event };
      });
      return json(result.response);
    } catch (error: any) {
      if (error?.status)
        return json(
          { error: error.code || "plan_update_failed", message: error.message },
          error.status,
        );
      throw error;
    }
  },
});

routes.push({
  method: "POST",
  pattern: "/api/memberships",
  handler: async ({ request }) => {
    const actor = await requireUser(request, ["management", "kids_cashier"]);
    const body = await readJson(request);
    const customerIdParsed = body?.customerId ? UUID.safeParse(body.customerId) : null;
    const planId = UUID.safeParse(body?.planId);
    const previousId =
      body?.previousMembershipId == null ? null : UUID.safeParse(body.previousMembershipId);
    const method = paymentMethod.safeParse(body?.paymentMethod || "cash");
    const childName = z
      .string()
      .trim()
      .min(1)
      .max(191)
      .optional()
      .nullable()
      .safeParse(body?.childName ?? null);
    const childAge = z
      .number()
      .int()
      .min(0)
      .max(120)
      .optional()
      .nullable()
      .safeParse(body?.childAge ?? null);
    const parentName = z
      .string()
      .trim()
      .min(1)
      .max(191)
      .optional()
      .nullable()
      .safeParse(body?.parentName ?? null);
    const parentPhone = z
      .string()
      .trim()
      .max(40)
      .optional()
      .nullable()
      .safeParse(body?.parentPhone ?? null);
    const memberCodeInput = z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_-]{4,24}$/)
      .optional()
      .nullable()
      .safeParse(body?.memberCode ? String(body.memberCode) : null);
    const photoKeyParsed = photoKeySchema.safeParse(body?.photoKey ?? null);

    if (
      !planId.success ||
      (customerIdParsed && !customerIdParsed.success) ||
      (!customerIdParsed && !parentName.data) ||
      (previousId && !previousId.success) ||
      !method.success ||
      !childName.success ||
      !childAge.success ||
      !parentName.success ||
      !parentPhone.success ||
      !memberCodeInput.success ||
      !photoKeyParsed.success
    ) {
      return json(
        {
          error: "invalid_membership_purchase",
          message: "Enter valid child, parent, and membership plan details.",
        },
        400,
      );
    }
    let key: string;
    try {
      key = requiredIdempotencyKey(request);
    } catch (error: any) {
      return json({ error: error.code || "idempotency_key_required" }, error.status || 400);
    }
    try {
      const result = await withTransaction(async (connection) => {
        await lockAppState(connection);
        const duplicate = await findIdempotent<any>(connection, key, actor.id, "membership.create");
        if (duplicate) return { response: duplicate, event: null };
        if (!(await membershipEnabled(connection)))
          throw new HttpError(409, "memberships_disabled", "Memberships are currently disabled.");

        let resolvedCustomerId = customerIdParsed?.data || "";
        let resolvedParentName = parentName.data || "";
        let resolvedParentPhone = parentPhone.data || null;
        if (resolvedCustomerId) {
          const customers = await connection.rows(
            "SELECT id,name,phone FROM customers WHERE id=? LIMIT 1",
            [resolvedCustomerId],
          );
          if (!customers[0])
            throw new HttpError(404, "customer_not_found", "Parent/customer was not found.");
          resolvedParentName = String(customers[0].name);
          resolvedParentPhone = customers[0].phone
            ? String(customers[0].phone)
            : resolvedParentPhone;
        } else {
          resolvedCustomerId = randomUUID();
          await connection.execute(
            "INSERT INTO customers (id,name,phone,email,notes,created_by) VALUES (?,?,?,NULL,NULL,?)",
            [resolvedCustomerId, resolvedParentName, resolvedParentPhone, actor.id],
          );
        }

        const plans = await connection.rows(
          "SELECT * FROM membership_plans WHERE id=? AND active=TRUE FOR UPDATE",
          [planId.data],
        );
        const plan = plans[0];
        if (!plan)
          throw new HttpError(404, "plan_not_found", "Active membership plan was not found.");
        let previous: any = null;
        if (previousId?.success && previousId.data) {
          const oldRows = await connection.rows(
            "SELECT * FROM memberships WHERE id=? AND customer_id=? FOR UPDATE",
            [previousId.data, resolvedCustomerId],
          );
          previous = oldRows[0];
          if (!previous)
            throw new HttpError(
              400,
              "invalid_renewal_link",
              "Renewal must link to the same parent/customer’s previous membership.",
            );
        }

        let memberCode = memberCodeInput.data || null;
        if (memberCode) {
          const taken = await connection.rows(
            "SELECT id FROM memberships WHERE lower(member_code)=lower(?) LIMIT 1",
            [memberCode],
          );
          if (taken.length)
            throw new HttpError(
              409,
              "duplicate_member_code",
              "That membership reference code is already assigned.",
            );
        } else {
          memberCode = await allocateMemberCode(connection);
        }

        const start =
          previous && new Date(previous.expires_at).getTime() > Date.now()
            ? new Date(previous.expires_at)
            : new Date();
        const end = new Date(start.getTime() + Number(plan.validity_days) * 86400000);
        const shiftRows = await connection.rows(
          "SELECT id,currency FROM shifts WHERE area='kids' AND status='open' ORDER BY opened_at DESC LIMIT 1 FOR UPDATE",
        );
        const shiftId = shiftRows[0]?.id;
        if (Number(plan.price_minor) > 0 && !shiftId)
          throw new HttpError(
            409,
            "kids_shift_required",
            "Open the Kids Area shift before accepting membership payment.",
          );
        if (Number(plan.price_minor) > 0 && shiftRows[0]?.currency !== plan.currency)
          throw new HttpError(
            409,
            "shift_currency_mismatch",
            "The Kids Area shift uses a different currency. Close it and open a new shift before selling this plan.",
          );

        const id = randomUUID();
        const finalChildName = childName.data || resolvedParentName;
        const finalChildAge = childAge.data ?? null;
        const finalPhotoKey = photoKeyParsed.data || null;
        const snapshot = {
          id: plan.id,
          name: plan.name,
          description: plan.description,
          priceMinor: Number(plan.price_minor),
          currency: plan.currency,
          validityDays: Number(plan.validity_days),
          discountPercent: Number(plan.discount_percent),
          coveredChildren: Number(plan.covered_children),
          usageLimit: plan.usage_limit === null ? null : Number(plan.usage_limit),
          childName: finalChildName,
          childAge: finalChildAge,
        };
        await connection.execute(
          "INSERT INTO memberships (id,customer_id,plan_id,previous_membership_id,starts_at,expires_at,status,uses_count,plan_snapshot,child_name,child_age,member_code,photo_key,created_by) VALUES (?,?,?,?,?,?,'active',0,?,?,?,?,?,?)",
          [
            id,
            resolvedCustomerId,
            planId.data,
            previous?.id || null,
            start,
            end,
            JSON.stringify(snapshot),
            finalChildName,
            finalChildAge,
            memberCode,
            finalPhotoKey,
            actor.id,
          ],
        );
        await connection.execute(
          "INSERT INTO membership_versions (membership_id,version) VALUES (?,1)",
          [id],
        );
        if (Number(plan.price_minor) > 0)
          await connection.execute(
            "INSERT INTO payments (id,business_type,business_id,shift_id,kind,amount_minor,currency,method,idempotency_key,created_by) VALUES (?,'membership',?,?,'payment',?,?,?,?,?)",
            [
              randomUUID(),
              id,
              shiftId,
              plan.price_minor,
              plan.currency,
              method.data,
              paymentKey(key, "purchase"),
              actor.id,
            ],
          );
        const response = {
          membership: {
            id,
            customerId: resolvedCustomerId,
            customerName: resolvedParentName,
            parentName: resolvedParentName,
            parentPhone: resolvedParentPhone,
            childName: finalChildName,
            childAge: finalChildAge,
            memberCode,
            photoKey: finalPhotoKey,
            photoUrl: finalPhotoKey ? publicImageUrl(finalPhotoKey) : null,
            planId: planId.data,
            planName: plan.name,
            previousMembershipId: previous?.id || null,
            startsAt: start,
            expiresAt: end,
            status: "active",
            usesCount: 0,
            usageLimit: snapshot.usageLimit,
            version: 1,
            planSnapshot: snapshot,
          },
        };
        await writeEvent(
          connection,
          actor.id,
          "membership",
          id,
          previous ? "renewed" : "created",
          { id, customerId: resolvedCustomerId, planId: planId.data, memberCode, expiresAt: end },
          ["management", "kids_cashier"],
        );
        const event = true;
        await writeAudit(
          connection,
          actor.id,
          previous ? "membership.renewed" : "membership.created",
          "membership",
          id,
          null,
          {
            customerId: resolvedCustomerId,
            planId: planId.data,
            childName: finalChildName,
            memberCode,
            priceMinor: Number(plan.price_minor),
          },
        );
        await saveIdempotent(connection, key, actor.id, "membership.create", response);
        return { response, event };
      });
      return json(result.response, result.event ? 201 : 200);
    } catch (error: any) {
      if (error?.code === "23505")
        return json(
          { error: "duplicate_member_code", message: "That membership code is already in use." },
          409,
        );
      if (error?.status)
        return json(
          { error: error.code || "membership_create_failed", message: error.message },
          error.status,
        );
      throw error;
    }
  },
});

routes.push({
  method: "PATCH",
  pattern: "/api/memberships/:id",
  handler: async ({ request, params }) => {
    const actor = await requireUser(request, ["management", "kids_cashier"]);
    const membershipId = typeof params.id === "string" ? params.id : "";
    const body = await readJson(request);
    const parsed = z
      .object({
        expectedVersion: z.number().int().min(1),
        childName: z.string().trim().min(1).max(191),
        childAge: z.number().int().min(0).max(120).nullable().optional(),
        parentName: z.string().trim().min(1).max(191).optional(),
        parentPhone: z.string().trim().max(40).nullable().optional(),
        photoKey: photoKeySchema,
      })
      .strict()
      .safeParse(body);
    if (!UUID.safeParse(membershipId).success || !parsed.success)
      return json({ error: "invalid_membership_update" }, 400);
    let key: string;
    try {
      key = requiredIdempotencyKey(request);
    } catch (error: any) {
      return json({ error: error.code || "idempotency_key_required" }, error.status || 400);
    }
    const input = parsed.data;
    try {
      const result = await withTransaction(async (connection) => {
        await lockAppState(connection);
        const duplicate = await findIdempotent<any>(connection, key, actor.id, "membership.update");
        if (duplicate) return { response: duplicate, event: null };
        const rows = await connection.rows(
          "SELECT m.*,c.name AS customer_name,c.phone AS customer_phone,p.name AS plan_name,COALESCE(mv.version,1) AS version FROM memberships m JOIN customers c ON c.id=m.customer_id JOIN membership_plans p ON p.id=m.plan_id LEFT JOIN membership_versions mv ON mv.membership_id=m.id WHERE m.id=? FOR UPDATE OF m",
          [membershipId],
        );
        const before = rows[0];
        if (!before) throw new HttpError(404, "membership_not_found", "Membership not found.");
        if (Number(before.version) !== input.expectedVersion)
          throw new HttpError(
            409,
            "membership_version_conflict",
            "Membership changed on another device; refresh before editing.",
          );
        const nextPhoto = input.photoKey === undefined ? before.photo_key : input.photoKey;
        const memberCode = before.member_code || (await allocateMemberCode(connection));
        await connection.execute(
          "UPDATE memberships SET child_name=?,child_age=?,photo_key=?,member_code=? WHERE id=?",
          [input.childName, input.childAge ?? null, nextPhoto, memberCode, membershipId],
        );
        if (input.parentName !== undefined || input.parentPhone !== undefined) {
          await connection.execute("UPDATE customers SET name=?,phone=? WHERE id=?", [
            input.parentName ?? before.customer_name,
            input.parentPhone === undefined ? before.customer_phone : input.parentPhone,
            before.customer_id,
          ]);
        }
        await connection.execute(
          "INSERT INTO membership_versions (membership_id,version) VALUES (?,?) ON CONFLICT (membership_id) DO UPDATE SET version=membership_versions.version+1",
          [membershipId, Number(before.version) + 1],
        );
        const refreshed = await connection.rows(
          "SELECT m.*,c.name AS customer_name,c.phone AS customer_phone,p.name AS plan_name,COALESCE(mv.version,1) AS version FROM memberships m JOIN customers c ON c.id=m.customer_id JOIN membership_plans p ON p.id=m.plan_id LEFT JOIN membership_versions mv ON mv.membership_id=m.id WHERE m.id=? LIMIT 1",
          [membershipId],
        );
        const response = { membership: membershipView(refreshed[0]) };
        await writeEvent(
          connection,
          actor.id,
          "membership",
          membershipId,
          "updated",
          { id: membershipId, memberCode },
          ["management", "kids_cashier"],
        );
        await writeAudit(
          connection,
          actor.id,
          "membership.updated",
          "membership",
          membershipId,
          { childName: before.child_name },
          { childName: input.childName, childAge: input.childAge ?? null, memberCode },
        );
        await saveIdempotent(connection, key, actor.id, "membership.update", response);
        return { response, event: true };
      });
      return json(result.response);
    } catch (error: any) {
      if (error?.status)
        return json(
          { error: error.code || "membership_update_failed", message: error.message },
          error.status,
        );
      throw error;
    }
  },
});

routes.push({
  method: "PATCH",
  pattern: "/api/memberships/:id/status",
  handler: async ({ request, params }) => {
    const actor = await requireUser(request, ["management"]);
    const body = await readJson(request);
    const membershipId = typeof params.id === "string" ? params.id : "";
    const status = body?.status;
    const expectedVersion = body?.expectedVersion;
    if (
      !UUID.safeParse(membershipId).success ||
      !["active", "suspended", "cancelled"].includes(status) ||
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 1
    )
      return json({ error: "invalid_membership_status" }, 400);
    let key: string;
    try {
      key = requiredIdempotencyKey(request);
    } catch (error: any) {
      return json({ error: error.code || "idempotency_key_required" }, error.status || 400);
    }
    try {
      const result = await withTransaction(async (connection) => {
        await lockAppState(connection);
        const duplicate = await findIdempotent<any>(connection, key, actor.id, "membership.status");
        if (duplicate) return { response: duplicate, event: null };
        const rows = await connection.rows(
          "SELECT m.*,COALESCE(mv.version,1) AS version FROM memberships m LEFT JOIN membership_versions mv ON mv.membership_id=m.id WHERE m.id=? FOR UPDATE OF m",
          [membershipId],
        );
        if (!rows[0]) throw new HttpError(404, "membership_not_found", "Membership not found.");
        const before = rows[0];
        if (Number(before.version) !== expectedVersion)
          throw new HttpError(
            409,
            "membership_version_conflict",
            "Membership changed on another device; refresh before editing.",
          );
        if (before.status === status) {
          const response = { id: membershipId, status, version: Number(before.version) };
          await saveIdempotent(connection, key, actor.id, "membership.status", response);
          return { response, event: null };
        }
        await connection.execute("UPDATE memberships SET status=? WHERE id=?", [
          status,
          membershipId,
        ]);
        await connection.execute(
          "INSERT INTO membership_versions (membership_id,version) VALUES (?,?) ON CONFLICT (membership_id) DO UPDATE SET version=membership_versions.version+1",
          [membershipId, Number(before.version) + 1],
        );
        const response = { id: membershipId, status, version: Number(before.version) + 1 };
        await writeEvent(
          connection,
          actor.id,
          "membership",
          membershipId,
          "status_changed",
          { id: membershipId, status },
          ["management", "kids_cashier"],
        );
        const event = true;
        await writeAudit(
          connection,
          actor.id,
          "membership.status_changed",
          "membership",
          membershipId,
          { status: before.status, version: Number(before.version) },
          { status, version: response.version },
        );
        await saveIdempotent(connection, key, actor.id, "membership.status", response);
        return { response, event };
      });
      return json(result.response);
    } catch (error: any) {
      if (error?.status)
        return json(
          { error: error.code || "membership_status_failed", message: error.message },
          error.status,
        );
      throw error;
    }
  },
});
