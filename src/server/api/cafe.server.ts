import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  rows,
  first,
  execute,
  fromJson,
  withTransaction as hostedTransaction,
  type TxConnection,
} from "@/server/db.server";
import {
  calculateCafeCharges,
  resolveEffectiveCafeChargeConfig,
  type CafeChargeConfig,
  type CafeOrderType,
} from "@/server/domain/cafeCharges";
import {
  CafeAiInsightsError,
  generateCafeAiInsights,
  type CafeAiInsightsSnapshot,
} from "@/server/domain/cafeAiInsights.server";
import {
  calculateInventoryWasteSummary,
  calculateMenuStockAvailability,
  type CafeStockStatusResponse,
  type InventoryMovementRecord,
  type InventoryStockItem,
  type MenuItemStockSeed,
  type MenuRecipeRecord,
  type RecipeLineInput,
  type ReservedOrderLineInput,
} from "@/shared/recipeStock";
import {
  HttpError,
  json,
  readJson,
  requireUser as authenticate,
  requiredIdempotencyKey as requestKey,
  lockAppState as hostedLock,
  findIdempotent as hostedFind,
  saveIdempotent as hostedSave,
  writeAudit as hostedAudit,
  writeEvent as hostedEvent,
  type AppUser,
  type Role,
} from "@/server/http.server";
import type { ApiRoute } from "./router.server";

export const routes: ApiRoute[] = [];

// A module-local compatibility boundary keeps the legacy route control flow,
// error bodies, lock sequence and response status codes intact. No Express or
// MySQL runtime is used: every operation below runs on the hosted connection.
type RowDataPacket = Record<string, any>;
interface PoolConnection {
  native: TxConnection;
  execute<T = any>(statement: string, values?: unknown[]): Promise<[T]>;
  query<T = any>(statement: string, values?: unknown[]): Promise<[T]>;
}
function adapt(native: TxConnection): PoolConnection {
  const query = async <T = any>(statement: string, values: unknown[] = []): Promise<[T]> => {
    // PostgreSQL cannot lock an aggregate. Lock the source rows first, in a
    // deterministic order. The caller already holds the global app-state lock.
    if (
      statement === "SELECT COALESCE(MAX(sort_order),0)+1 AS next_order FROM cafe_tables FOR UPDATE"
    ) {
      await native.rows("SELECT id FROM cafe_tables ORDER BY id FOR UPDATE");
      statement = "SELECT COALESCE(MAX(sort_order),0)+1 AS next_order FROM cafe_tables";
    }
    const result = await native.rows(
      statement.replace(/CURRENT_TIMESTAMP\(3\)/g, "CURRENT_TIMESTAMP"),
      values,
    );
    if (statement.startsWith("INSERT INTO cafe_tables ")) {
      return [{ insertId: result[0]?.id } as T];
    }
    return [result as unknown as T];
  };
  return {
    native,
    query,
    execute: <T = any>(statement: string, values?: unknown[]) =>
      query<T>(
        statement.startsWith("INSERT INTO cafe_tables ") ? `${statement} RETURNING id` : statement,
        values,
      ),
  };
}
const pool = adapt({ rows, first, execute });
const withTransaction = <T>(work: (connection: PoolConnection) => Promise<T>) =>
  hostedTransaction((tx) => work(adapt(tx)));
const lockAppState = (connection: PoolConnection) => hostedLock(connection.native);
const findIdempotent = <T>(
  connection: PoolConnection,
  key: string,
  actor: string,
  operation: string,
) => hostedFind<T>(connection.native, key, actor, operation);
const saveIdempotent = (
  connection: PoolConnection,
  key: string,
  actor: string,
  operation: string,
  response: unknown,
) => hostedSave(connection.native, key, actor, operation, response);
const writeAudit = (
  connection: PoolConnection,
  actor: string,
  action: string,
  entity: string,
  id: string,
  before: unknown = null,
  after: unknown = null,
) => hostedAudit(connection.native, actor, action, entity, id, before, after);
async function writeEvent(
  connection: PoolConnection,
  actor: string,
  entity: string,
  id: string,
  action: string,
  payload: unknown,
  audience?: Role[],
) {
  await hostedEvent(connection.native, actor, entity, id, action, payload, audience);
  // The original uses a committed event's presence to distinguish 201 from an
  // idempotent 200. Realtime delivery itself belongs to database publications.
  return { recorded: true };
}
function publishCommittedEvent(_event: unknown): void {
  /* Recorded transactionally by writeEvent. */
}
interface LegacyRequest {
  params: Record<string, string>;
  query: Record<string, string>;
  body: any;
  actor: AppUser;
  request: Request;
}
interface LegacyResponse {
  status(code: number): LegacyResponse;
  json(body: unknown): Response;
}
const requireUser = (roles: Role[]) => roles;
const userOf = (request: LegacyRequest) => request.actor;
const requiredIdempotencyKey = (request: LegacyRequest) => requestKey(request.request);
function nextError(error: any): never {
  if (error instanceof HttpError) throw error;
  if (error?.status)
    throw new HttpError(error.status, error.code || "internal_error", error.message);
  throw error;
}
function register(
  method: string,
  pattern: string,
  roles: Role[],
  handler: (req: LegacyRequest, res: LegacyResponse, next: typeof nextError) => Promise<unknown>,
) {
  routes.push({
    method,
    pattern,
    handler: async ({ request, params }) => {
      const actor = await authenticate(request, roles);
      const rawBody = request.method === "GET" || request.body === null ? "" : await request.text();
      let parsedBody: any = {};
      if (rawBody.trim()) {
        try {
          parsedBody = JSON.parse(rawBody);
        } catch {
          throw new HttpError(400, "invalid_json", "Request body must be valid JSON.");
        }
      }
      const req: LegacyRequest = {
        params,
        query: Object.fromEntries(new URL(request.url).searchParams),
        body: parsedBody,
        actor,
        request,
      };
      let status = 200;
      let response: Response | undefined;
      const res: LegacyResponse = {
        status(code) {
          status = code;
          return res;
        },
        json(body) {
          response = json(body, status);
          return response;
        },
      };
      await handler(req, res, nextError);
      if (!response) throw new Error("Café route completed without a response.");
      return response;
    },
  });
}
const cafeRouter = {
  get: (pattern: string, roles: Role[], handler: Parameters<typeof register>[3]) =>
    register("GET", pattern, roles, handler),
  post: (pattern: string, roles: Role[], handler: Parameters<typeof register>[3]) =>
    register("POST", pattern, roles, handler),
  patch: (pattern: string, roles: Role[], handler: Parameters<typeof register>[3]) =>
    register("PATCH", pattern, roles, handler),
  delete: (pattern: string, roles: Role[], handler: Parameters<typeof register>[3]) =>
    register("DELETE", pattern, roles, handler),
};

const orderLineSchema = z
  .object({
    menuItemId: z.string().uuid(),
    quantity: z.number().int().min(1).max(30),
    variant: z.string().trim().min(1).max(191).nullable().optional(),
    addons: z.array(z.string().trim().min(1).max(191)).max(20).default([]),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

const orderSchema = z
  .object({
    items: z.array(orderLineSchema).min(1).max(40),
    stationLabel: z.string().trim().max(64).nullable().optional(),
    tableId: z.number().int().min(1).max(65535).nullable().optional(),
    orderType: z.enum(["dine_in", "takeaway"]).optional(),
    customerName: z.string().trim().max(120).nullable().optional(),
    customerPhone: z.string().trim().max(40).nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
    version: z.number().int().min(1).optional(),
  })
  .strict();

const orderItemsUpdateSchema = z
  .object({
    items: z.array(orderLineSchema).min(1).max(40),
    version: z.number().int().min(1),
  })
  .strict();

const orderNotesUpdateSchema = z
  .object({
    notes: z.string().trim().max(500).nullable(),
    version: z.number().int().min(1),
  })
  .strict();

const orderTypeUpdateSchema = z
  .object({
    orderType: z.enum(["dine_in", "takeaway"]),
    customerName: z.string().trim().max(120).nullable().optional(),
    customerPhone: z.string().trim().max(40).nullable().optional(),
    version: z.number().int().min(1),
  })
  .strict();

const scale = 1000;
const decimal = (milli: number) => (milli / scale).toFixed(3);

function normalizedUnit(raw: string) {
  const unit = raw
    .trim()
    .toLocaleLowerCase()
    .replace(/[\s._-]+/g, "");
  if (["g", "gram", "grams", "gm", "جرام", "جم", "غرام"].includes(unit))
    return { family: "mass", base: 1 };
  if (["kg", "kgs", "kilogram", "kilograms", "كجم", "كيلوجرام", "كغ"].includes(unit))
    return { family: "mass", base: scale };
  if (["ml", "milliliter", "milliliters", "مل", "ملل"].includes(unit))
    return { family: "volume", base: 1 };
  if (["l", "lt", "liter", "litre", "liters", "litres", "لتر"].includes(unit))
    return { family: "volume", base: scale };
  if (["piece", "pieces", "pc", "pcs", "unit", "units", "قطعة", "قطع"].includes(unit))
    return { family: "count", base: 1 };
  if (["pack", "packs", "package", "packages", "عبوة", "عبوات"].includes(unit))
    return { family: "pack", base: 1 };
  return { family: `custom:${unit}`, base: 1 };
}

function convertAmount(amount: number, fromUnit: string, toUnit: string) {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const from = normalizedUnit(fromUnit);
  const to = normalizedUnit(toUnit);
  if (from.family !== to.family) return null;
  return (amount * from.base) / to.base;
}

function safeMilli(amount: number) {
  const value = Math.round(amount * scale);
  if (!Number.isSafeInteger(value) || value <= 0) return null;
  return value;
}

async function snapshotRecipe(connection: PoolConnection, menuItemId: string) {
  const [recipes] = await connection.execute<RowDataPacket[]>(
    "SELECT id,version,waste_percent FROM inventory_recipes WHERE menu_item_id=? AND active=TRUE ORDER BY version DESC LIMIT 1 FOR UPDATE",
    [menuItemId],
  );
  const recipe = recipes[0];
  if (!recipe) return null;
  const [lines] = await connection.execute<RowDataPacket[]>(
    `SELECT rl.inventory_item_id,rl.amount,rl.unit,rl.waste_percent,i.name AS item_name,i.unit AS item_unit,i.active
     FROM inventory_recipe_lines rl JOIN inventory_items i ON i.id=rl.inventory_item_id
     WHERE rl.recipe_id=? ORDER BY rl.inventory_item_id,rl.id`,
    [recipe.id],
  );
  if (!lines.length)
    throw Object.assign(new Error("The active menu recipe has no ingredients."), {
      status: 409,
      code: "empty_recipe",
    });
  const ingredients = lines.map((row) => {
    if (!row.active)
      throw Object.assign(new Error(`Inventory ingredient "${row.item_name}" is inactive.`), {
        status: 409,
        code: "recipe_ingredient_inactive",
      });
    const amount = Number(row.amount);
    const converted = convertAmount(amount, String(row.unit), String(row.item_unit));
    const amountMilli = converted === null ? null : safeMilli(converted);
    if (amountMilli === null)
      throw Object.assign(
        new Error(
          `Recipe unit "${row.unit}" is not compatible with the inventory unit "${row.item_unit}" for "${row.item_name}".`,
        ),
        { status: 409, code: "recipe_unit_mismatch" },
      );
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

async function consumeOrderRecipes(connection: PoolConnection, orderId: string, actorId: string) {
  const [rows] = await connection.execute<RowDataPacket[]>(
    "SELECT id,quantity,recipe_snapshot_json,recipe_deducted_at FROM cafe_order_items WHERE order_id=? ORDER BY id FOR UPDATE",
    [orderId],
  );
  const perLine = new Map<
    string,
    Array<{
      inventoryItemId: string;
      name: string;
      stockUnit: string;
      amountMilli: number;
      orderLineId: string;
    }>
  >();
  const totals = new Map<
    string,
    {
      inventoryItemId: string;
      name: string;
      stockUnit: string;
      amountMilli: number;
      orderLineIds: string[];
    }
  >();
  for (const row of rows) {
    if (row.recipe_deducted_at || row.recipe_snapshot_json == null) continue;
    let snapshot: any;
    try {
      snapshot =
        typeof row.recipe_snapshot_json === "string"
          ? JSON.parse(row.recipe_snapshot_json)
          : row.recipe_snapshot_json;
    } catch {
      throw Object.assign(
        new Error("Saved recipe snapshot is unreadable; settlement was not completed."),
        { status: 409, code: "recipe_snapshot_invalid" },
      );
    }
    if (!snapshot || !Array.isArray(snapshot.ingredients))
      throw Object.assign(
        new Error("Saved recipe snapshot is incomplete; settlement was not completed."),
        { status: 409, code: "recipe_snapshot_invalid" },
      );
    const quantity = Number(row.quantity);
    for (const ingredient of snapshot.ingredients) {
      const perServing = Number(ingredient.amountMilli);
      const waste = Number(ingredient.wastePercent || 0);
      if (
        !ingredient.inventoryItemId ||
        !Number.isSafeInteger(perServing) ||
        perServing <= 0 ||
        !Number.isFinite(waste) ||
        waste < 0 ||
        waste > 100
      )
        throw Object.assign(
          new Error("Saved recipe quantity is invalid; settlement was not completed."),
          { status: 409, code: "recipe_snapshot_invalid" },
        );
      const amountMilli = Math.round((perServing * quantity * (100 + waste)) / 100);
      if (!Number.isSafeInteger(amountMilli) || amountMilli <= 0)
        throw Object.assign(new Error("Recipe consumption exceeds the supported quantity range."), {
          status: 409,
          code: "recipe_quantity_invalid",
        });
      const itemId = String(ingredient.inventoryItemId);
      const aggregate = totals.get(itemId) || {
        inventoryItemId: itemId,
        name: String(ingredient.name),
        stockUnit: String(ingredient.stockUnit),
        amountMilli: 0,
        orderLineIds: [],
      };
      if (aggregate.stockUnit !== String(ingredient.stockUnit))
        throw Object.assign(
          new Error("The order contains incompatible historical units for one ingredient."),
          { status: 409, code: "recipe_unit_mismatch" },
        );
      aggregate.amountMilli += amountMilli;
      aggregate.orderLineIds.push(String(row.id));
      totals.set(itemId, aggregate);
      const list = perLine.get(String(row.id)) || [];
      list.push({
        inventoryItemId: itemId,
        name: String(ingredient.name),
        stockUnit: String(ingredient.stockUnit),
        amountMilli,
        orderLineId: String(row.id),
      });
      perLine.set(String(row.id), list);
    }
  }

  if (!totals.size) return [];
  const itemIds = [...totals.keys()].sort();
  const [items] = await connection.execute<RowDataPacket[]>(
    `SELECT id,name,unit,quantity,version,active FROM inventory_items WHERE id IN (${itemIds.map(() => "?").join(",")}) ORDER BY id FOR UPDATE`,
    itemIds,
  );
  const itemMap = new Map((items as any[]).map((item) => [String(item.id), item]));
  const events = [];
  for (const itemId of itemIds) {
    const item = itemMap.get(itemId);
    const consumption = totals.get(itemId)!;
    if (!item || !item.active)
      throw Object.assign(
        new Error(`Recipe ingredient "${consumption.name}" is no longer active.`),
        { status: 409, code: "recipe_ingredient_inactive" },
      );
    if (
      normalizedUnit(String(item.unit)).family !== normalizedUnit(consumption.stockUnit).family ||
      normalizedUnit(String(item.unit)).base !== normalizedUnit(consumption.stockUnit).base ||
      (normalizedUnit(String(item.unit)).family.startsWith("custom:") &&
        String(item.unit).trim().toLocaleLowerCase() !==
          consumption.stockUnit.trim().toLocaleLowerCase())
    ) {
      throw Object.assign(
        new Error(`The stock unit for "${item.name}" changed after the order recipe was recorded.`),
        { status: 409, code: "recipe_unit_changed" },
      );
    }
    const before = Math.round(Number(item.quantity) * scale);
    const after = before - consumption.amountMilli;
    if (!Number.isSafeInteger(after) || after < 0)
      throw Object.assign(
        new Error(
          `Insufficient stock for "${item.name}". Required ${decimal(consumption.amountMilli)} ${item.unit}; available ${decimal(before)} ${item.unit}.`,
        ),
        { status: 409, code: "insufficient_inventory_stock" },
      );
    const movementKey = createHash("sha256")
      .update(`cafe-order:${orderId}:inventory:${itemId}`)
      .digest("hex");
    await connection.execute(
      `INSERT INTO inventory_movements (id,item_id,delta_milli,before_milli,after_milli,reason,idempotency_key,created_by,movement_type,order_id)
       VALUES (?,?,?,?,?,?,?,?, 'sale', ?)`,
      [
        randomUUID(),
        itemId,
        -consumption.amountMilli,
        before,
        after,
        `Recipe consumption for Café order ${orderId}`,
        movementKey,
        actorId,
        orderId,
      ],
    );
    await connection.execute(
      "UPDATE inventory_items SET quantity=?,version=version+1,updated_by=? WHERE id=? AND version=?",
      [decimal(after), actorId, itemId, Number(item.version)],
    );
    events.push(
      await writeEvent(
        connection,
        actorId,
        "inventory",
        itemId,
        "order_consumption",
        {
          itemId,
          orderId,
          before: decimal(before),
          after: decimal(after),
          delta: decimal(-consumption.amountMilli),
          unit: item.unit,
        },
        ["management"],
      ),
    );
    await writeAudit(
      connection,
      actorId,
      "inventory.order_consumption",
      "inventory_item",
      itemId,
      { quantity: decimal(before) },
      { quantity: decimal(after), orderId, movementType: "sale" },
    );
  }
  for (const lineId of perLine.keys())
    await connection.execute(
      "UPDATE cafe_order_items SET recipe_deducted_at=CURRENT_TIMESTAMP(3) WHERE id=? AND recipe_deducted_at IS NULL",
      [lineId],
    );
  return events;
}

const cafeUser = requireUser(["management", "cafe_cashier"]);
const manager = requireUser(["management"]);
const UUID = zodUuid();
function zodUuid() {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
}
function idempotencyForPayment(key: string, action: string) {
  return createHash("sha256").update(`${key}:${action}`).digest("hex");
}
const transitions: Record<string, string[]> = {
  open: ["sent", "cancelled"],
  sent: ["preparing", "cancelled"],
  preparing: ["ready"],
  ready: ["served"],
  served: ["cancelled"],
};

const cafeChargeSettingsSchema = z
  .object({
    expectedVersion: z.number().int().safe().min(1).optional(),
    serviceEnabled: z.boolean(),
    servicePercent: z.number().min(0).max(100),
    vatEnabled: z.boolean(),
    vatPercent: z.number().min(0).max(100),
    kidsVatEnabled: z.boolean().optional(),
    kidsVatPercent: z.number().min(0).max(100).optional(),
  })
  .strict();

let pricingChargeColumnsEnsured = false;
async function ensurePricingChargeColumns() {
  if (pricingChargeColumnsEnsured) return;
  try {
    await pool.execute(
      "ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS cafe_service_enabled BOOLEAN NOT NULL DEFAULT FALSE",
    );
    await pool.execute(
      "ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS cafe_service_percent NUMERIC(5,2) NOT NULL DEFAULT 12.00",
    );
    await pool.execute(
      "ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS cafe_vat_enabled BOOLEAN NOT NULL DEFAULT FALSE",
    );
    await pool.execute(
      "ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS cafe_vat_percent NUMERIC(5,2) NOT NULL DEFAULT 14.00",
    );
    await pool.execute(
      "ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS kids_vat_enabled BOOLEAN NOT NULL DEFAULT FALSE",
    );
    await pool.execute(
      "ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS kids_vat_percent NUMERIC(5,2) NOT NULL DEFAULT 14.00",
    );
    await pool.execute(
      "ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS cafe_charges_version INTEGER NOT NULL DEFAULT 1",
    );
  } catch {
    // Restricted roles still work when columns already exist.
  }
  pricingChargeColumnsEnsured = true;
}

function chargeSettingsView(row: RowDataPacket) {
  return {
    serviceEnabled: Boolean(row.cafe_service_enabled),
    servicePercent: Number(row.cafe_service_percent ?? 0),
    vatEnabled: Boolean(row.cafe_vat_enabled),
    vatPercent: Number(row.cafe_vat_percent ?? 14),
    kidsVatEnabled: Boolean(row.kids_vat_enabled ?? false),
    kidsVatPercent: Number(row.kids_vat_percent ?? 14),
    version: Number(row.cafe_charges_version ?? 1),
  };
}

async function getCafeChargeSettings(
  connection: PoolConnection,
): Promise<
  CafeChargeConfig & { version: number; kidsVatEnabled: boolean; kidsVatPercent: number }
> {
  await ensurePricingChargeColumns();
  const [settings] = await connection.execute<RowDataPacket[]>(
    "SELECT cafe_service_enabled,cafe_service_percent,cafe_vat_enabled,cafe_vat_percent,kids_vat_enabled,kids_vat_percent,cafe_charges_version FROM pricing_config WHERE id=1",
  );
  if (!settings[0])
    throw new Error("Café charge configuration is missing; apply the latest database migration.");
  return chargeSettingsView(settings[0]);
}

async function handleGetCharges(_req: LegacyRequest, res: LegacyResponse, next: typeof nextError) {
  try {
    return res.json({ charges: await getCafeChargeSettings(pool) });
  } catch (error) {
    return next(error);
  }
}

async function handlePatchCharges(req: LegacyRequest, res: LegacyResponse, next: typeof nextError) {
  const parsed = cafeChargeSettingsSchema.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({
      error: "invalid_cafe_charge_settings",
      details: parsed.error.issues.map((issue) => issue.message),
    });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    await ensurePricingChargeColumns();
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "cafe.charges.update");
      if (duplicate) return { response: duplicate, event: null };
      const [settings] = await connection.execute<RowDataPacket[]>(
        "SELECT cafe_service_enabled,cafe_service_percent,cafe_vat_enabled,cafe_vat_percent,kids_vat_enabled,kids_vat_percent,cafe_charges_version FROM pricing_config WHERE id=1 FOR UPDATE",
      );
      if (!settings[0])
        throw new Error(
          "Café charge configuration is missing; apply the latest database migration.",
        );
      const before = chargeSettingsView(settings[0]);
      if (
        parsed.data.expectedVersion !== undefined &&
        before.version !== parsed.data.expectedVersion
      )
        throw Object.assign(
          new Error("Café charge settings changed on another device; reload before saving."),
          { status: 409, code: "cafe_charge_version_conflict" },
        );
      const nextServicePercent = Math.round(parsed.data.servicePercent * 100) / 100;
      const nextVatPercent = Math.round(parsed.data.vatPercent * 100) / 100;
      const nextKidsVatEnabled = parsed.data.kidsVatEnabled ?? before.kidsVatEnabled;
      const nextKidsVatPercent =
        Math.round((parsed.data.kidsVatPercent ?? before.kidsVatPercent) * 100) / 100;
      await connection.execute(
        "UPDATE pricing_config SET cafe_service_enabled=?,cafe_service_percent=?,cafe_vat_enabled=?,cafe_vat_percent=?,kids_vat_enabled=?,kids_vat_percent=?,cafe_charges_version=cafe_charges_version+1 WHERE id=1",
        [
          parsed.data.serviceEnabled,
          nextServicePercent,
          parsed.data.vatEnabled,
          nextVatPercent,
          nextKidsVatEnabled,
          nextKidsVatPercent,
        ],
      );
      const charges = {
        serviceEnabled: parsed.data.serviceEnabled,
        servicePercent: nextServicePercent,
        vatEnabled: parsed.data.vatEnabled,
        vatPercent: nextVatPercent,
        kidsVatEnabled: nextKidsVatEnabled,
        kidsVatPercent: nextKidsVatPercent,
        version: before.version + 1,
      };
      const response = { charges };
      const event = await writeEvent(
        connection,
        actor.id,
        "cafe_settings",
        "charges",
        "updated",
        charges,
        ["management", "cafe_cashier", "kids_cashier"],
      );
      await writeAudit(
        connection,
        actor.id,
        "cafe.charges_updated",
        "pricing_config",
        "1",
        before,
        charges,
      );
      await saveIdempotent(connection, key, actor.id, "cafe.charges.update", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "cafe_charge_settings_failed", message: error.message });
    return next(error);
  }
}

cafeRouter.get("/api/cafe/charges", manager, handleGetCharges);
cafeRouter.patch("/api/cafe/charges", manager, handlePatchCharges);
cafeRouter.get("/api/settings/charges", manager, handleGetCharges);
cafeRouter.patch("/api/settings/charges", manager, handlePatchCharges);

async function openCafeShift(connection: PoolConnection) {
  const [rows] = await connection.execute<RowDataPacket[]>(
    "SELECT id,currency FROM shifts WHERE area='cafe' AND status='open' ORDER BY opened_at DESC LIMIT 1 FOR UPDATE",
  );
  return rows[0] ? { id: String(rows[0].id), currency: String(rows[0].currency) } : undefined;
}
function decodeOptions(value: unknown): Array<{ name: string; priceMinor: number }> {
  const rows = fromJson<any[]>(value, []);
  if (!Array.isArray(rows)) return [];
  return rows
    .filter(
      (x) =>
        x &&
        typeof x.name === "string" &&
        Number.isSafeInteger(Number(x.priceMinor)) &&
        Number(x.priceMinor) >= 0,
    )
    .map((x) => ({ name: String(x.name), priceMinor: Number(x.priceMinor) }));
}
async function buildLines(
  connection: PoolConnection,
  items: Array<{
    menuItemId: string;
    quantity: number;
    variant?: string | null;
    addons: string[];
    notes?: string | null;
  }>,
) {
  const output: Array<{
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
  for (const input of items) {
    const [rows] = await connection.execute<RowDataPacket[]>(
      "SELECT i.id,i.category_id,i.name,i.price_minor,i.currency,i.variants_json,i.addons_json,i.active,c.name AS category_name FROM menu_items i JOIN menu_categories c ON c.id=i.category_id WHERE i.id=? LIMIT 1 FOR UPDATE",
      [input.menuItemId],
    );
    const item = rows[0];
    if (!item || !item.active)
      throw Object.assign(
        new Error("Menu item is unavailable; refresh the menu before submitting this order."),
        { status: 409, code: "menu_item_unavailable" },
      );
    const variants = decodeOptions(item.variants_json);
    const addons = decodeOptions(item.addons_json);
    let total = Number(item.price_minor);
    const selections: unknown[] = [];
    if (input.variant) {
      const choice = variants.find((x) => x.name === input.variant);
      if (!choice)
        throw Object.assign(new Error("Selected size or variant is not available."), {
          status: 400,
          code: "invalid_variant",
        });
      total += choice.priceMinor;
      selections.push({ type: "variant", name: choice.name, priceMinor: choice.priceMinor });
    } else if (variants.length)
      throw Object.assign(new Error("Select a required menu size or variant."), {
        status: 400,
        code: "variant_required",
      });
    const uniqueAddons = [...new Set(input.addons)];
    if (uniqueAddons.length !== input.addons.length)
      throw Object.assign(new Error("An add-on was selected more than once."), {
        status: 400,
        code: "duplicate_addon",
      });
    for (const requested of uniqueAddons) {
      const choice = addons.find((x) => x.name === requested);
      if (!choice)
        throw Object.assign(new Error("Selected add-on is not available."), {
          status: 400,
          code: "invalid_addon",
        });
      total += choice.priceMinor;
      selections.push({ type: "addon", name: choice.name, priceMinor: choice.priceMinor });
    }
    const lineMinor = total * input.quantity;
    if (!Number.isSafeInteger(total) || !Number.isSafeInteger(lineMinor))
      throw Object.assign(new Error("Order amount exceeds the supported money range."), {
        status: 400,
        code: "money_range",
      });
    const recipeSnapshot = await snapshotRecipe(connection, String(item.id));
    output.push({
      id: randomUUID(),
      menuItemId: item.id,
      name: item.name,
      category: item.category_name,
      quantity: input.quantity,
      unitMinor: total,
      lineMinor,
      currency: String(item.currency),
      modifiers: selections,
      notes: input.notes?.trim() || null,
      recipeSnapshot,
    });
  }
  return output;
}
async function orderView(connection: PoolConnection, orderId: string) {
  const [orders] = await connection.execute<RowDataPacket[]>(
    "SELECT * FROM cafe_orders WHERE id=?",
    [orderId],
  );
  const order = orders[0];
  if (!order) return null;
  const [items] = await connection.execute<RowDataPacket[]>(
    "SELECT * FROM cafe_order_items WHERE order_id=? ORDER BY created_at,id",
    [orderId],
  );
  const resolvedOrderType: CafeOrderType =
    order.order_type === "takeaway" || order.table_id == null ? "takeaway" : "dine_in";
  return {
    id: order.id,
    tableId: order.table_id == null ? null : Number(order.table_id),
    orderType: resolvedOrderType,
    customerName: order.customer_name ?? null,
    customerPhone: order.customer_phone ?? null,
    takeawayNumber: order.takeaway_number ?? null,
    stationLabel: order.station_label,
    status: order.status,
    subtotalMinor: Number(order.subtotal_minor),
    discountMinor: Number(order.discount_minor),
    serviceChargeEnabled: Boolean(order.service_charge_enabled),
    serviceChargePercent: Number(order.service_charge_percent),
    serviceChargeMinor: Number(order.service_charge_minor),
    vatEnabled: Boolean(order.vat_enabled),
    vatPercent: Number(order.vat_percent),
    vatMinor: Number(order.vat_minor),
    totalMinor: Number(order.total_minor),
    paidMinor: Number(order.paid_minor),
    dueMinor: Number(order.total_minor) - Number(order.paid_minor),
    currency: order.currency,
    paymentMethod: order.payment_method,
    shiftId: order.shift_id,
    version: Number(order.version),
    createdAt: order.created_at,
    invoiceNumber: order.invoice_number ?? null,
    notes: order.notes ?? null,
    settledAt: order.settled_at ?? null,
    receiptSnapshot: fromJson(order.receipt_snapshot_json, null),
    items: items.map((x: any) => ({
      id: x.id,
      menuItemId: x.menu_item_id,
      name: x.name_snapshot,
      category: x.category_snapshot,
      quantity: Number(x.quantity),
      unitMinor: Number(x.unit_minor),
      lineMinor: Number(x.line_minor),
      modifiers: fromJson(x.modifiers_snapshot, []),
      notes: x.notes,
    })),
  };
}

async function buildReceiptSnapshot(
  connection: PoolConnection,
  orderId: string,
  invoiceNumber: string,
) {
  const order = await orderView(connection, orderId);
  if (!order) throw new Error("Settled Café order was not found while creating its receipt.");
  const [payments] = await connection.execute<RowDataPacket[]>(
    "SELECT kind,amount_minor,currency,method,shift_id,created_at,created_by FROM payments WHERE business_type='cafe_order' AND business_id=? ORDER BY created_at,id",
    [orderId],
  );
  const lastPayment = (payments as any[]).at(-1);
  let cashierName = "—";
  if (lastPayment?.created_by) {
    const [cashierRows] = await connection.execute<RowDataPacket[]>(
      "SELECT display_name FROM app_users WHERE id=?",
      [lastPayment.created_by],
    );
    cashierName = String(cashierRows[0]?.display_name || "—");
  }
  return {
    schemaVersion: 1,
    brand: "PLAYPAUSE",
    invoiceNumber,
    orderId,
    issuedAt: order.settledAt,
    stationLabel: order.stationLabel,
    tableLabel: order.stationLabel,
    orderType: order.orderType,
    takeawayNumber: order.takeawayNumber,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    cashierName,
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
    dueMinor: order.dueMinor,
    items: order.items,
    payments: (payments as any[]).map((payment) => ({
      kind: String(payment.kind),
      amountMinor: Number(payment.amount_minor),
      currency: String(payment.currency),
      method: String(payment.method),
      shiftId: payment.shift_id ?? null,
      createdAt: payment.created_at,
      createdBy: String(payment.created_by),
    })),
  };
}

let cafeTableColumnsEnsured = false;
async function ensureCafeTableColumns() {
  if (cafeTableColumnsEnsured) return;
  try {
    await pool.execute("ALTER TABLE cafe_tables ADD COLUMN IF NOT EXISTS table_number INTEGER");
    await pool.execute(
      "ALTER TABLE cafe_tables ADD COLUMN IF NOT EXISTS capacity INTEGER NOT NULL DEFAULT 4",
    );
    await pool.execute(
      "ALTER TABLE cafe_tables ADD COLUMN IF NOT EXISTS reserved BOOLEAN NOT NULL DEFAULT FALSE",
    );
    await pool.execute("ALTER TABLE cafe_tables ADD COLUMN IF NOT EXISTS pos_x DOUBLE PRECISION");
    await pool.execute("ALTER TABLE cafe_tables ADD COLUMN IF NOT EXISTS pos_y DOUBLE PRECISION");
    await pool.execute(
      "ALTER TABLE cafe_tables ADD COLUMN IF NOT EXISTS rotation DOUBLE PRECISION NOT NULL DEFAULT 0",
    );
    await pool.execute(
      "ALTER TABLE cafe_tables ADD COLUMN IF NOT EXISTS table_type TEXT NOT NULL DEFAULT 'round'",
    );
    await pool.execute("ALTER TABLE cafe_tables ADD COLUMN IF NOT EXISTS status_override TEXT");
    await pool.execute(
      "ALTER TABLE cafe_tables ADD COLUMN IF NOT EXISTS locked BOOLEAN NOT NULL DEFAULT FALSE",
    );
    await pool.execute("ALTER TABLE cafe_tables ADD COLUMN IF NOT EXISTS reservation_json JSONB");
    await pool.execute(
      "CREATE TABLE IF NOT EXISTS cafe_floor_layout_meta (id INTEGER PRIMARY KEY, layout_locked BOOLEAN NOT NULL DEFAULT FALSE, layout_version INTEGER NOT NULL DEFAULT 1, history_json JSONB NOT NULL DEFAULT '[]'::jsonb, updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_by UUID)",
    );
    await pool.execute(
      "INSERT INTO cafe_floor_layout_meta (id, layout_locked, layout_version) VALUES (1, FALSE, 1) ON CONFLICT (id) DO NOTHING",
    );
  } catch {
    // Columns may already exist under restricted roles; select still reads available fields.
  }
  cafeTableColumnsEnsured = true;
}

const VALID_TABLE_TYPES = new Set(["round", "rectangular", "booth"]);
const VALID_STATUS_OVERRIDES = new Set(["available", "reserved", "cleaning", "unavailable"]);

function normalizeTableType(raw: unknown, fallback = "round"): string {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return VALID_TABLE_TYPES.has(s) ? s : fallback;
}

function sanitizeReservation(raw: unknown): {
  guestName: string;
  phone: string;
  time: string;
  partySize: number;
  notes: string;
} | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const guestName = typeof obj.guestName === "string" ? obj.guestName.trim().slice(0, 80) : "";
  const phone = typeof obj.phone === "string" ? obj.phone.trim().slice(0, 32) : "";
  const time = typeof obj.time === "string" ? obj.time.trim().slice(0, 40) : "";
  const notes = typeof obj.notes === "string" ? obj.notes.trim().slice(0, 240) : "";
  const partySizeNum = Number(obj.partySize);
  const partySize =
    Number.isFinite(partySizeNum) && partySizeNum >= 1 && partySizeNum <= 40
      ? Math.round(partySizeNum)
      : 4;
  if (!guestName && !phone && !time && !notes) return null;
  return { guestName, phone, time, partySize, notes };
}

async function getLayoutMeta(connection: PoolConnection) {
  try {
    const [metaRows] = await connection.execute<RowDataPacket[]>(
      "SELECT layout_locked, layout_version FROM cafe_floor_layout_meta WHERE id=1",
    );
    if (metaRows[0]) {
      return {
        locked: Boolean(metaRows[0].layout_locked),
        version: Number(metaRows[0].layout_version || 1),
      };
    }
  } catch {
    // Fallback when meta table is unavailable under restricted role.
  }
  return { locked: false, version: 1 };
}

function computeTableStatus(
  table: RowDataPacket,
  order: RowDataPacket | undefined,
): "free" | "occupied" | "unpaid" | "reserved" | "cleaning" | "unavailable" {
  if (order) {
    const due = Number(order.total_minor || 0) - Number(order.paid_minor || 0);
    if (order.status === "served" && due > 0) return "unpaid";
    return "occupied";
  }
  const override = typeof table.status_override === "string" ? table.status_override : null;
  if (override === "cleaning") return "cleaning";
  if (override === "unavailable") return "unavailable";
  if (override === "reserved" || Boolean(table.reserved ?? false)) return "reserved";
  return "free";
}

let cafeOrderColumnsEnsured = false;
async function ensureCafeOrderColumns() {
  if (cafeOrderColumnsEnsured) return;
  try {
    await pool.execute("ALTER TABLE cafe_orders ADD COLUMN IF NOT EXISTS notes TEXT");
    await pool.execute(
      "ALTER TABLE cafe_orders ADD COLUMN IF NOT EXISTS order_type VARCHAR(16) NOT NULL DEFAULT 'dine_in'",
    );
    await pool.execute("ALTER TABLE cafe_orders ADD COLUMN IF NOT EXISTS customer_name VARCHAR(120)");
    await pool.execute("ALTER TABLE cafe_orders ADD COLUMN IF NOT EXISTS customer_phone VARCHAR(40)");
    await pool.execute("ALTER TABLE cafe_orders ADD COLUMN IF NOT EXISTS takeaway_number VARCHAR(32)");
    await pool.execute(
      "CREATE TABLE IF NOT EXISTS cafe_daily_sequences (business_date DATE PRIMARY KEY, last_number INTEGER NOT NULL DEFAULT 0)",
    );
  } catch {
    // Restricted roles still work cleanly with fallback read checks below.
  }
  cafeOrderColumnsEnsured = true;
}

function cafeBusinessDate(at = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const val = (k: string) => parts.find((p) => p.type === k)?.value || "";
  return `${val("year")}-${val("month")}-${val("day")}`;
}

async function hasCafeOrderNotesColumn(connection: PoolConnection): Promise<boolean> {
  const [cols] = await connection.query<RowDataPacket[]>(
    "SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='cafe_orders' AND column_name='notes' LIMIT 1",
  );
  return cols.length > 0;
}

async function hasCafeOrderTypeColumns(connection: PoolConnection): Promise<boolean> {
  const [cols] = await connection.query<RowDataPacket[]>(
    "SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='cafe_orders' AND column_name='order_type' LIMIT 1",
  );
  return cols.length > 0;
}

async function allocateCafeInvoiceNumber(connection: PoolConnection): Promise<string> {
  const [seqCheck] = await connection.query<RowDataPacket[]>(
    "SELECT to_regclass('public.cafe_daily_sequences') AS seq_tbl",
  );
  const dateStr = cafeBusinessDate();
  if (seqCheck[0]?.seq_tbl) {
    await connection.execute(
      "INSERT INTO cafe_daily_sequences (business_date,last_number) VALUES (?,0) ON CONFLICT (business_date) DO NOTHING",
      [dateStr],
    );
    const [seqRows] = await connection.execute<RowDataPacket[]>(
      "SELECT last_number FROM cafe_daily_sequences WHERE business_date=? FOR UPDATE",
      [dateStr],
    );
    const next = Number(seqRows[0]?.last_number || 0) + 1;
    await connection.execute(
      "UPDATE cafe_daily_sequences SET last_number=? WHERE business_date=?",
      [next, dateStr],
    );
    return `#${String(next).padStart(3, "0")}`;
  }
  const [cntRows] = await connection.query<RowDataPacket[]>(
    "SELECT COUNT(*)::int AS cnt FROM cafe_orders WHERE to_char(created_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') = ?",
    [dateStr],
  );
  const next = Number(cntRows[0]?.cnt || 0) + 1;
  return `#${String(next).padStart(3, "0")}`;
}

const occupiedTableStates = ["open", "sent", "preparing", "ready", "served"];
cafeRouter.get("/api/cafe/tables", cafeUser, async (req, res, next) => {
  try {
    await ensureCafeTableColumns();
    const user = userOf(req);
    const [tables] = await pool.execute<RowDataPacket[]>(
      `SELECT * FROM cafe_tables ${user.role === "management" ? "" : "WHERE active=TRUE"} ORDER BY sort_order,id LIMIT 500`,
    );
    const activeStatesSql = occupiedTableStates.map(() => "?").join(",");
    const ids = (tables as any[]).map((table) => Number(table.id));
    const [orders] = ids.length
      ? await pool.execute<RowDataPacket[]>(
          `SELECT o.id,o.table_id,o.status,o.total_minor,o.paid_minor,o.currency,o.created_at,o.invoice_number,u.display_name AS cashier_name
           FROM cafe_orders o
           LEFT JOIN app_users u ON u.id = o.created_by
           WHERE o.table_id IN (${ids.map(() => "?").join(",")}) AND o.status IN (${activeStatesSql})
           ORDER BY o.created_at DESC,o.id DESC`,
          [...ids, ...occupiedTableStates],
        )
      : [[] as RowDataPacket[]];
    const orderByTable = new Map<number, any>();
    for (const order of orders as any[])
      if (!orderByTable.has(Number(order.table_id)))
        orderByTable.set(Number(order.table_id), order);
    const layoutMeta = await getLayoutMeta(pool);
    return res.json({
      layoutMeta,
      tables: (tables as any[]).map((table) => {
        const order = orderByTable.get(Number(table.id));
        const reserved = Boolean(table.reserved ?? false);
        const statusOverride =
          typeof table.status_override === "string" ? table.status_override : null;
        const reservation = fromJson<any>(table.reservation_json, null);
        const num =
          table.table_number != null ? Number(table.table_number) : Number(table.sort_order);
        const defaultType = num === 11 || num === 16 ? "rectangular" : "round";
        return {
          id: Number(table.id),
          label: String(table.label),
          sortOrder: Number(table.sort_order),
          tableNumber: num,
          capacity: table.capacity != null ? Number(table.capacity) : 4,
          reserved: reserved || statusOverride === "reserved",
          posX: table.pos_x == null ? null : Number(table.pos_x),
          posY: table.pos_y == null ? null : Number(table.pos_y),
          rotation: table.rotation == null ? 0 : Number(table.rotation),
          tableType: normalizeTableType(table.table_type, defaultType),
          statusOverride,
          locked: Boolean(table.locked ?? false),
          reservation,
          active: Boolean(table.active),
          version: Number(table.version),
          status: computeTableStatus(table, order),
          activeOrderId: order ? String(order.id) : null,
          orderStatus: order?.status ?? null,
          orderInvoiceNumber: order?.invoice_number ?? null,
          orderTotalMinor: order ? Number(order.total_minor) : null,
          orderPaidMinor: order ? Number(order.paid_minor) : null,
          orderDueMinor: order ? Number(order.total_minor) - Number(order.paid_minor) : null,
          orderCreatedAt: order?.created_at ?? null,
          orderCashierName: order?.cashier_name ?? null,
          currency: order?.currency ?? null,
          createdAt: table.created_at,
          updatedAt: table.updated_at,
        };
      }),
    });
  } catch (error) {
    next(error);
  }
});

const hasControlChars = (value: string) =>
  [...value].some((ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127;
  });

cafeRouter.post("/api/cafe/tables", manager, async (req, res, next) => {
  const label = typeof req.body?.label === "string" ? req.body.label.trim() : "";
  const tableNumberRaw = req.body?.tableNumber;
  const capacityRaw = req.body?.capacity;
  const reservedRaw = req.body?.reserved;
  const posXRaw = req.body?.posX;
  const posYRaw = req.body?.posY;
  const rotationRaw = req.body?.rotation;
  const tableTypeRaw = req.body?.tableType;
  const lockedRaw = req.body?.locked;
  if (!label || label.length > 48 || hasControlChars(label))
    return res.status(400).json({ error: "invalid_table_label" });
  if (
    tableNumberRaw !== undefined &&
    (!Number.isSafeInteger(Number(tableNumberRaw)) ||
      Number(tableNumberRaw) < 1 ||
      Number(tableNumberRaw) > 9999)
  )
    return res.status(400).json({ error: "invalid_table_number" });
  if (
    capacityRaw !== undefined &&
    (!Number.isSafeInteger(Number(capacityRaw)) ||
      Number(capacityRaw) < 1 ||
      Number(capacityRaw) > 40)
  )
    return res.status(400).json({ error: "invalid_table_capacity" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    await ensureCafeTableColumns();
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "cafe.table.create");
      if (duplicate) return { response: duplicate, event: null };
      const [orderRows] = await connection.query<RowDataPacket[]>(
        "SELECT COALESCE(MAX(sort_order),0)+1 AS next_order FROM cafe_tables FOR UPDATE",
      );
      const nextOrder = Number((orderRows as any[])[0].next_order);
      const tableNumber = tableNumberRaw !== undefined ? Number(tableNumberRaw) : nextOrder;
      const [dupNums] = await connection.execute<RowDataPacket[]>(
        "SELECT id FROM cafe_tables WHERE active=TRUE AND table_number=? LIMIT 1 FOR UPDATE",
        [tableNumber],
      );
      if ((dupNums as any[]).length) {
        throw Object.assign(new Error(`Table number ${tableNumber} is already in use.`), {
          status: 409,
          code: "duplicate_table_number",
        });
      }
      const capacity = capacityRaw !== undefined ? Number(capacityRaw) : 4;
      const reserved = Boolean(reservedRaw ?? false);
      const posX =
        posXRaw === null || posXRaw === undefined || !Number.isFinite(Number(posXRaw))
          ? null
          : Math.max(4, Math.min(96, Number(posXRaw)));
      const posY =
        posYRaw === null || posYRaw === undefined || !Number.isFinite(Number(posYRaw))
          ? null
          : Math.max(8, Math.min(92, Number(posYRaw)));
      const rotation =
        rotationRaw !== undefined && Number.isFinite(Number(rotationRaw))
          ? Math.max(-180, Math.min(360, Number(rotationRaw)))
          : 0;
      const tableType = normalizeTableType(tableTypeRaw, "round");
      const locked = Boolean(lockedRaw ?? false);
      const [insert] = await connection.execute<any>(
        "INSERT INTO cafe_tables (label,sort_order,table_number,capacity,reserved,pos_x,pos_y,rotation,table_type,locked,active,created_by,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,TRUE,?,?)",
        [
          label,
          nextOrder,
          tableNumber,
          capacity,
          reserved,
          posX,
          posY,
          rotation,
          tableType,
          locked,
          actor.id,
          actor.id,
        ],
      );
      const id = Number(insert.insertId);
      const response = {
        table: {
          id,
          label,
          sortOrder: nextOrder,
          tableNumber,
          capacity,
          reserved,
          posX,
          posY,
          rotation,
          tableType,
          statusOverride: reserved ? "reserved" : null,
          locked,
          reservation: null,
          active: true,
          version: 1,
          status: reserved ? "reserved" : "free",
          activeOrderId: null,
        },
      };
      const event = await writeEvent(
        connection,
        actor.id,
        "cafe_table",
        String(id),
        "created",
        response.table,
        ["management", "cafe_cashier"],
      );
      await writeAudit(
        connection,
        actor.id,
        "cafe.table_created",
        "cafe_table",
        String(id),
        null,
        response.table,
      );
      await saveIdempotent(connection, key, actor.id, "cafe.table.create", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.status(result.event ? 201 : 200).json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "cafe_table_create_failed", message: error.message });
    if (error?.code === "23505") return res.status(409).json({ error: "duplicate_table_label" });
    return next(error);
  }
});

cafeRouter.patch("/api/cafe/tables/:id", manager, async (req, res, next) => {
  const id = Number(req.params.id);
  const label = typeof req.body?.label === "string" ? req.body.label.trim() : "";
  const active = req.body?.active;
  const version = req.body?.expectedVersion;
  const tableNumberRaw = req.body?.tableNumber;
  const capacityRaw = req.body?.capacity;
  const sortOrderRaw = req.body?.sortOrder;
  const reservedRaw = req.body?.reserved;
  const posXRaw = req.body?.posX;
  const posYRaw = req.body?.posY;
  const rotationRaw = req.body?.rotation;
  const tableTypeRaw = req.body?.tableType;
  const statusOverrideRaw = req.body?.statusOverride;
  const lockedRaw = req.body?.locked;
  const reservationRaw = req.body?.reservation;
  if (
    !Number.isSafeInteger(id) ||
    id < 1 ||
    !label ||
    label.length > 48 ||
    hasControlChars(label) ||
    (active !== undefined && typeof active !== "boolean") ||
    !Number.isSafeInteger(version) ||
    version < 1
  )
    return res.status(400).json({ error: "invalid_table_update" });
  if (
    tableNumberRaw !== undefined &&
    (!Number.isSafeInteger(Number(tableNumberRaw)) ||
      Number(tableNumberRaw) < 1 ||
      Number(tableNumberRaw) > 9999)
  )
    return res.status(400).json({ error: "invalid_table_number" });
  if (
    capacityRaw !== undefined &&
    (!Number.isSafeInteger(Number(capacityRaw)) ||
      Number(capacityRaw) < 1 ||
      Number(capacityRaw) > 40)
  )
    return res.status(400).json({ error: "invalid_table_capacity" });
  if (
    sortOrderRaw !== undefined &&
    (!Number.isSafeInteger(Number(sortOrderRaw)) ||
      Number(sortOrderRaw) < 1 ||
      Number(sortOrderRaw) > 9999)
  )
    return res.status(400).json({ error: "invalid_sort_order" });
  if (
    statusOverrideRaw !== undefined &&
    statusOverrideRaw !== null &&
    !VALID_STATUS_OVERRIDES.has(String(statusOverrideRaw))
  )
    return res.status(400).json({ error: "invalid_status_override" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    await ensureCafeTableColumns();
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "cafe.table.update");
      if (duplicate) return { response: duplicate, event: null };
      const [rows] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_tables WHERE id=? FOR UPDATE",
        [id],
      );
      const table = rows[0];
      if (!table)
        throw Object.assign(new Error("Café table not found."), {
          status: 404,
          code: "cafe_table_not_found",
        });
      if (Number(table.version) !== version)
        throw Object.assign(new Error("Table settings changed on another device."), {
          status: 409,
          code: "cafe_table_version_conflict",
        });
      const nextActive = active !== undefined ? active : Boolean(table.active);
      const nextStatusOverride =
        statusOverrideRaw !== undefined
          ? statusOverrideRaw === null || statusOverrideRaw === "available"
            ? null
            : String(statusOverrideRaw)
          : reservedRaw !== undefined
            ? reservedRaw
              ? "reserved"
              : table.status_override === "reserved"
                ? null
                : (table.status_override ?? null)
            : (table.status_override ?? null);
      const nextReserved =
        reservedRaw !== undefined
          ? Boolean(reservedRaw)
          : nextStatusOverride === "reserved"
            ? true
            : statusOverrideRaw !== undefined
              ? false
              : Boolean(table.reserved ?? false);
      const nextTableNumber =
        tableNumberRaw !== undefined
          ? Number(tableNumberRaw)
          : Number(table.table_number ?? table.sort_order);
      if (nextActive) {
        const [dupNums] = await connection.execute<RowDataPacket[]>(
          "SELECT id FROM cafe_tables WHERE active=TRUE AND table_number=? AND id<>? LIMIT 1 FOR UPDATE",
          [nextTableNumber, id],
        );
        if ((dupNums as any[]).length) {
          throw Object.assign(new Error(`Table number ${nextTableNumber} is already in use.`), {
            status: 409,
            code: "duplicate_table_number",
          });
        }
      }
      const nextSortOrder =
        sortOrderRaw !== undefined ? Number(sortOrderRaw) : Number(table.sort_order);
      const nextCapacity =
        capacityRaw !== undefined ? Number(capacityRaw) : Number(table.capacity ?? 4);
      const nextPosX =
        posXRaw !== undefined
          ? posXRaw === null
            ? null
            : Math.max(4, Math.min(96, Number(posXRaw)))
          : table.pos_x == null
            ? null
            : Number(table.pos_x);
      const nextPosY =
        posYRaw !== undefined
          ? posYRaw === null
            ? null
            : Math.max(8, Math.min(92, Number(posYRaw)))
          : table.pos_y == null
            ? null
            : Number(table.pos_y);
      const nextRotation =
        rotationRaw !== undefined && Number.isFinite(Number(rotationRaw))
          ? Math.max(-180, Math.min(360, Number(rotationRaw)))
          : Number(table.rotation ?? 0);
      const nextTableType =
        tableTypeRaw !== undefined
          ? normalizeTableType(tableTypeRaw, String(table.table_type || "round"))
          : normalizeTableType(table.table_type, "round");
      const nextLocked =
        lockedRaw !== undefined ? Boolean(lockedRaw) : Boolean(table.locked ?? false);
      const nextReservation =
        reservationRaw !== undefined
          ? sanitizeReservation(reservationRaw)
          : nextReserved
            ? fromJson<any>(table.reservation_json, null)
            : null;
      if (
        !nextActive ||
        nextReserved ||
        nextStatusOverride === "cleaning" ||
        nextStatusOverride === "unavailable"
      ) {
        const [orders] = await connection.execute<RowDataPacket[]>(
          `SELECT id FROM cafe_orders WHERE table_id=? AND status IN (${occupiedTableStates.map(() => "?").join(",")}) LIMIT 1 FOR UPDATE`,
          [id, ...occupiedTableStates],
        );
        if (orders.length)
          throw Object.assign(
            new Error("Settle or move the active table order before changing this table status."),
            { status: 409, code: "cafe_table_occupied" },
          );
      }
      await connection.execute(
        "UPDATE cafe_tables SET label=?,active=?,sort_order=?,table_number=?,capacity=?,reserved=?,pos_x=?,pos_y=?,rotation=?,table_type=?,status_override=?,locked=?,reservation_json=?,version=version+1,updated_by=? WHERE id=?",
        [
          label,
          nextActive,
          nextSortOrder,
          nextTableNumber,
          nextCapacity,
          nextReserved,
          nextPosX,
          nextPosY,
          nextRotation,
          nextTableType,
          nextStatusOverride,
          nextLocked,
          nextReservation ? JSON.stringify(nextReservation) : null,
          actor.id,
          id,
        ],
      );
      const response = {
        table: {
          id,
          label,
          active: nextActive,
          sortOrder: nextSortOrder,
          tableNumber: nextTableNumber,
          capacity: nextCapacity,
          reserved: nextReserved,
          posX: nextPosX,
          posY: nextPosY,
          rotation: nextRotation,
          tableType: nextTableType,
          statusOverride: nextStatusOverride,
          locked: nextLocked,
          reservation: nextReservation,
          status: nextStatusOverride || (nextReserved ? "reserved" : "free"),
          version: version + 1,
        },
      };
      const event = await writeEvent(
        connection,
        actor.id,
        "cafe_table",
        String(id),
        "updated",
        response.table,
        ["management", "cafe_cashier"],
      );
      await writeAudit(
        connection,
        actor.id,
        "cafe.table_updated",
        "cafe_table",
        String(id),
        {
          label: table.label,
          active: Boolean(table.active),
          tableNumber: table.table_number,
          capacity: table.capacity,
          reserved: Boolean(table.reserved),
          rotation: table.rotation,
          tableType: table.table_type,
          locked: Boolean(table.locked),
        },
        response.table,
      );
      await saveIdempotent(connection, key, actor.id, "cafe.table.update", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "cafe_table_update_failed", message: error.message });
    if (error?.code === "23505") return res.status(409).json({ error: "duplicate_table_label" });
    return next(error);
  }
});

cafeRouter.patch("/api/cafe/tables/:id/status", cafeUser, async (req, res, next) => {
  const id = Number(req.params.id);
  const reservedInput = req.body?.reserved;
  const statusOverrideInput = req.body?.statusOverride;
  const reservationInput = req.body?.reservation;
  const expectedVersion = req.body?.expectedVersion;
  if (!Number.isSafeInteger(id) || id < 1)
    return res.status(400).json({ error: "invalid_table_status" });
  if (reservedInput === undefined && statusOverrideInput === undefined)
    return res.status(400).json({ error: "invalid_table_status" });
  if (reservedInput !== undefined && typeof reservedInput !== "boolean")
    return res.status(400).json({ error: "invalid_table_status" });
  if (
    statusOverrideInput !== undefined &&
    statusOverrideInput !== null &&
    !VALID_STATUS_OVERRIDES.has(String(statusOverrideInput))
  )
    return res.status(400).json({ error: "invalid_table_status" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    await ensureCafeTableColumns();
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "cafe.table.status");
      if (duplicate) return { response: duplicate, event: null };
      const [rows] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_tables WHERE id=? FOR UPDATE",
        [id],
      );
      const table = rows[0];
      if (!table || !table.active)
        throw Object.assign(new Error("Café table not found or inactive."), {
          status: 404,
          code: "cafe_table_not_found",
        });
      if (expectedVersion !== undefined && Number(table.version) !== Number(expectedVersion))
        throw Object.assign(new Error("Table settings changed on another device."), {
          status: 409,
          code: "cafe_table_version_conflict",
        });
      const [orders] = await connection.execute<RowDataPacket[]>(
        `SELECT id FROM cafe_orders WHERE table_id=? AND status IN (${occupiedTableStates.map(() => "?").join(",")}) LIMIT 1 FOR UPDATE`,
        [id, ...occupiedTableStates],
      );
      if (orders.length)
        throw Object.assign(
          new Error("Cannot change table status while the table has an active order."),
          { status: 409, code: "cafe_table_occupied" },
        );
      let nextStatusOverride: string | null = null;
      if (statusOverrideInput !== undefined) {
        nextStatusOverride =
          statusOverrideInput === null || statusOverrideInput === "available"
            ? null
            : String(statusOverrideInput);
      } else if (reservedInput !== undefined) {
        nextStatusOverride = reservedInput ? "reserved" : null;
      }
      const nextReserved = nextStatusOverride === "reserved" || Boolean(reservedInput === true);
      const nextReservation =
        nextReserved && reservationInput !== undefined
          ? sanitizeReservation(reservationInput)
          : nextReserved
            ? fromJson<any>(table.reservation_json, null)
            : null;
      await connection.execute(
        "UPDATE cafe_tables SET reserved=?,status_override=?,reservation_json=?,version=version+1,updated_by=? WHERE id=?",
        [
          nextReserved,
          nextStatusOverride,
          nextReservation ? JSON.stringify(nextReservation) : null,
          actor.id,
          id,
        ],
      );
      const nextVersion = Number(table.version) + 1;
      const response = {
        table: {
          id,
          label: String(table.label),
          reserved: nextReserved,
          statusOverride: nextStatusOverride,
          reservation: nextReservation,
          status: nextStatusOverride || (nextReserved ? "reserved" : "free"),
          version: nextVersion,
        },
      };
      const event = await writeEvent(
        connection,
        actor.id,
        "cafe_table",
        String(id),
        "status_changed",
        response.table,
        ["management", "cafe_cashier"],
      );
      await writeAudit(
        connection,
        actor.id,
        "cafe.table_status",
        "cafe_table",
        String(id),
        { reserved: Boolean(table.reserved), statusOverride: table.status_override ?? null },
        {
          reserved: nextReserved,
          statusOverride: nextStatusOverride,
          reservation: nextReservation,
        },
      );
      await saveIdempotent(connection, key, actor.id, "cafe.table.status", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "cafe_table_status_failed", message: error.message });
    return next(error);
  }
});

cafeRouter.post("/api/cafe/tables/layout", manager, async (req, res, next) => {
  const action = req.body?.action;
  if (action !== "save" && action !== "reset" && action !== "lock")
    return res.status(400).json({ error: "invalid_layout_action" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    await ensureCafeTableColumns();
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "cafe.table.layout");
      if (duplicate) return { response: duplicate, event: null };
      const currentMeta = await getLayoutMeta(connection);
      const expectedLayoutVersion = req.body?.expectedLayoutVersion;
      if (
        expectedLayoutVersion !== undefined &&
        Number.isSafeInteger(Number(expectedLayoutVersion)) &&
        Number(expectedLayoutVersion) !== currentMeta.version
      ) {
        throw Object.assign(
          new Error("Floor plan layout was updated on another device; reload before saving."),
          { status: 409, code: "layout_version_conflict" },
        );
      }
      if (action === "lock") {
        const nextLocked = Boolean(req.body?.locked);
        try {
          await connection.execute(
            "UPDATE cafe_floor_layout_meta SET layout_locked=?,layout_version=layout_version+1,updated_at=CURRENT_TIMESTAMP,updated_by=? WHERE id=1",
            [nextLocked, actor.id],
          );
        } catch {
          /* ignore if meta table restricted */
        }
        const layoutMeta = { locked: nextLocked, version: currentMeta.version + 1 };
        const response = { ok: true, action, layoutMeta };
        const event = await writeEvent(
          connection,
          actor.id,
          "cafe_table",
          "layout",
          nextLocked ? "layout_locked" : "layout_unlocked",
          response,
          ["management", "cafe_cashier"],
        );
        await writeAudit(
          connection,
          actor.id,
          nextLocked ? "cafe.table_layout_locked" : "cafe.table_layout_unlocked",
          "cafe_table",
          "layout",
          currentMeta,
          layoutMeta,
        );
        await saveIdempotent(connection, key, actor.id, "cafe.table.layout", response);
        return { response, event };
      }
      if (action === "reset") {
        await connection.execute(
          "UPDATE cafe_tables SET pos_x=NULL,pos_y=NULL,rotation=0,locked=FALSE,sort_order=id,version=version+1,updated_by=?",
          [actor.id],
        );
        try {
          await connection.execute(
            "UPDATE cafe_floor_layout_meta SET layout_locked=FALSE,layout_version=layout_version+1,updated_at=CURRENT_TIMESTAMP,updated_by=? WHERE id=1",
            [actor.id],
          );
        } catch {
          /* ignore */
        }
      } else {
        if (currentMeta.locked && req.body?.layoutLocked !== false) {
          throw Object.assign(new Error("Floor plan layout is locked; unlock it before saving."), {
            status: 409,
            code: "layout_locked",
          });
        }
        const positions = Array.isArray(req.body?.positions) ? req.body.positions : [];
        for (const entry of positions) {
          const id = Number(entry?.id);
          if (!Number.isSafeInteger(id) || id < 1) continue;
          const posX =
            entry.posX === null || entry.posX === undefined
              ? null
              : Math.max(4, Math.min(96, Number(entry.posX)));
          const posY =
            entry.posY === null || entry.posY === undefined
              ? null
              : Math.max(8, Math.min(92, Number(entry.posY)));
          const rotation =
            entry.rotation !== undefined && Number.isFinite(Number(entry.rotation))
              ? Math.max(-180, Math.min(360, Number(entry.rotation)))
              : null;
          const tableType =
            entry.tableType !== undefined && VALID_TABLE_TYPES.has(String(entry.tableType))
              ? String(entry.tableType)
              : null;
          const locked = typeof entry.locked === "boolean" ? entry.locked : null;
          const capacity =
            entry.capacity !== undefined && Number.isFinite(Number(entry.capacity))
              ? Math.max(1, Math.min(40, Math.round(Number(entry.capacity))))
              : null;
          const sortOrder =
            entry.sortOrder !== undefined && Number.isSafeInteger(Number(entry.sortOrder))
              ? Number(entry.sortOrder)
              : null;
          await connection.execute(
            `UPDATE cafe_tables
             SET pos_x=?,
                 pos_y=?,
                 rotation=COALESCE(?, rotation),
                 table_type=COALESCE(?, table_type),
                 locked=COALESCE(?, locked),
                 capacity=COALESCE(?, capacity),
                 sort_order=COALESCE(?, sort_order),
                 version=version+1,
                 updated_by=?
             WHERE id=?`,
            [posX, posY, rotation, tableType, locked, capacity, sortOrder, actor.id, id],
          );
        }
        const nextLayoutLocked =
          typeof req.body?.layoutLocked === "boolean" ? req.body.layoutLocked : currentMeta.locked;
        try {
          const [metaRows] = await connection.execute<RowDataPacket[]>(
            "SELECT history_json FROM cafe_floor_layout_meta WHERE id=1",
          );
          const history = fromJson<any[]>(metaRows[0]?.history_json, []);
          const nextHistory = [
            {
              version: currentMeta.version + 1,
              savedAt: new Date().toISOString(),
              savedBy: actor.id,
              positions,
            },
            ...(Array.isArray(history) ? history : []),
          ].slice(0, 20);
          await connection.execute(
            "UPDATE cafe_floor_layout_meta SET layout_locked=?,layout_version=layout_version+1,history_json=?,updated_at=CURRENT_TIMESTAMP,updated_by=? WHERE id=1",
            [nextLayoutLocked, JSON.stringify(nextHistory), actor.id],
          );
        } catch {
          /* ignore if meta table restricted */
        }
      }
      const nextMeta = await getLayoutMeta(connection);
      const response = { ok: true, action, layoutMeta: nextMeta };
      const event = await writeEvent(
        connection,
        actor.id,
        "cafe_table",
        "layout",
        action === "reset" ? "layout_reset" : "layout_saved",
        response,
        ["management", "cafe_cashier"],
      );
      await writeAudit(
        connection,
        actor.id,
        action === "reset" ? "cafe.table_layout_reset" : "cafe.table_layout_saved",
        "cafe_table",
        "layout",
        currentMeta,
        response,
      );
      await saveIdempotent(connection, key, actor.id, "cafe.table.layout", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "cafe_layout_failed", message: error.message });
    return next(error);
  }
});

cafeRouter.delete("/api/cafe/tables/:id", manager, async (req, res, next) => {
  const id = Number(req.params.id);
  const softDeactivate = req.query.soft === "1" || req.body?.softDeactivate === true;
  if (!Number.isSafeInteger(id) || id < 1)
    return res.status(400).json({ error: "invalid_table_id" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    await ensureCafeTableColumns();
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "cafe.table.delete");
      if (duplicate) return { response: duplicate, event: null };
      const [rows] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_tables WHERE id=? FOR UPDATE",
        [id],
      );
      const table = rows[0];
      if (!table)
        throw Object.assign(new Error("Café table not found."), {
          status: 404,
          code: "cafe_table_not_found",
        });
      const [activeOrders] = await connection.execute<RowDataPacket[]>(
        `SELECT id FROM cafe_orders WHERE table_id=? AND status IN (${occupiedTableStates.map(() => "?").join(",")}) LIMIT 1 FOR UPDATE`,
        [id, ...occupiedTableStates],
      );
      if (activeOrders.length)
        throw Object.assign(
          new Error("Cannot delete a table while it has an active or unpaid order."),
          { status: 409, code: "cafe_table_occupied" },
        );
      const [orders] = await connection.execute<RowDataPacket[]>(
        "SELECT id FROM cafe_orders WHERE table_id=? LIMIT 1 FOR UPDATE",
        [id],
      );
      if (orders.length) {
        if (softDeactivate) {
          await connection.execute(
            "UPDATE cafe_tables SET active=FALSE,version=version+1,updated_by=? WHERE id=?",
            [actor.id, id],
          );
          const response = { deletedId: id, archived: true };
          const event = await writeEvent(
            connection,
            actor.id,
            "cafe_table",
            String(id),
            "deactivated",
            { id, archived: true },
            ["management", "cafe_cashier"],
          );
          await writeAudit(
            connection,
            actor.id,
            "cafe.table_archived",
            "cafe_table",
            String(id),
            { label: table.label, active: true },
            { active: false },
          );
          await saveIdempotent(connection, key, actor.id, "cafe.table.delete", response);
          return { response, event };
        }
        throw Object.assign(
          new Error("This table has order history; deactivate it instead of deleting."),
          { status: 409, code: "table_has_orders" },
        );
      }
      await connection.execute("DELETE FROM cafe_tables WHERE id=?", [id]);
      const response = { deletedId: id };
      const event = await writeEvent(
        connection,
        actor.id,
        "cafe_table",
        String(id),
        "deleted",
        { id },
        ["management", "cafe_cashier"],
      );
      await writeAudit(
        connection,
        actor.id,
        "cafe.table_deleted",
        "cafe_table",
        String(id),
        { label: table.label },
        null,
      );
      await saveIdempotent(connection, key, actor.id, "cafe.table.delete", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "cafe_table_delete_failed", message: error.message });
    return next(error);
  }
});

cafeRouter.get("/api/cafe/tables/:id/history", cafeUser, async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1)
    return res.status(400).json({ error: "invalid_table_id" });
  try {
    const [orders] = await pool.execute<RowDataPacket[]>(
      `SELECT o.*, u.display_name AS cashier_name
       FROM cafe_orders o
       LEFT JOIN app_users u ON u.id = o.created_by
       WHERE o.table_id=?
       ORDER BY o.created_at DESC
       LIMIT 30`,
      [id],
    );
    const paidOrders = (orders as any[]).filter((o) => o.status === "paid");
    const totalSalesMinor = paidOrders.reduce((acc, o) => acc + Number(o.total_minor || 0), 0);
    const invoiceCount = paidOrders.length;
    const avgInvoiceMinor = invoiceCount ? Math.round(totalSalesMinor / invoiceCount) : 0;
    const activeOrder = (orders as any[]).find((o) => occupiedTableStates.includes(o.status));
    const activeDurationMinutes = activeOrder?.created_at
      ? Math.max(0, Math.floor((Date.now() - new Date(activeOrder.created_at).getTime()) / 60_000))
      : 0;
    return res.json({
      tableId: id,
      stats: {
        invoiceCount,
        totalSalesMinor,
        avgInvoiceMinor,
        activeDurationMinutes,
      },
      invoices: (orders as any[]).map((o) => ({
        id: String(o.id),
        invoiceNumber: o.invoice_number ?? null,
        status: String(o.status),
        subtotalMinor: Number(o.subtotal_minor || 0),
        serviceChargeMinor: Number(o.service_charge_minor || 0),
        vatMinor: Number(o.vat_minor || 0),
        totalMinor: Number(o.total_minor || 0),
        paidMinor: Number(o.paid_minor || 0),
        dueMinor: Number(o.total_minor || 0) - Number(o.paid_minor || 0),
        currency: String(o.currency || "EGP"),
        paymentMethod: o.payment_method ?? null,
        cashierName: o.cashier_name ?? null,
        createdAt: o.created_at,
        settledAt: o.settled_at ?? null,
        notes: o.notes ?? null,
      })),
    });
  } catch (error) {
    next(error);
  }
});

cafeRouter.get("/api/cafe/orders", cafeUser, async (req, res, next) => {
  try {
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const allowed = [
      "open",
      "sent",
      "preparing",
      "ready",
      "served",
      "paid",
      "cancelled",
      "refunded",
    ];
    if (status && !allowed.includes(status))
      return res.status(400).json({ error: "invalid_order_status" });
    const [orders] = await pool.execute<RowDataPacket[]>(
      `SELECT * FROM cafe_orders ${status ? "WHERE status=?" : ""} ORDER BY created_at DESC LIMIT 200`,
      status ? [status] : [],
    );
    const orderIds = orders.map((x: any) => String(x.id));
    const [items] = orderIds.length
      ? await pool.execute<RowDataPacket[]>(
          `SELECT * FROM cafe_order_items WHERE order_id IN (${orderIds.map(() => "?").join(",")}) ORDER BY created_at,id`,
          orderIds,
        )
      : [[] as RowDataPacket[]];
    const lineMap = new Map<string, any[]>();
    for (const x of items as any[]) {
      const list = lineMap.get(x.order_id) || [];
      list.push({
        id: x.id,
        menuItemId: x.menu_item_id,
        name: x.name_snapshot,
        category: x.category_snapshot,
        quantity: Number(x.quantity),
        unitMinor: Number(x.unit_minor),
        lineMinor: Number(x.line_minor),
        modifiers: fromJson(x.modifiers_snapshot, []),
        notes: x.notes,
      });
      lineMap.set(x.order_id, list);
    }
    const map = new Map<string, any>();
    for (const x of orders as any[]) {
      map.set(x.id, {
        id: x.id,
        tableId: x.table_id == null ? null : Number(x.table_id),
        orderType: x.order_type === "takeaway" || x.table_id == null ? "takeaway" : "dine_in",
        customerName: x.customer_name ?? null,
        customerPhone: x.customer_phone ?? null,
        takeawayNumber: x.takeaway_number ?? null,
        stationLabel: x.station_label,
        status: x.status,
        subtotalMinor: Number(x.subtotal_minor),
        discountMinor: Number(x.discount_minor),
        serviceChargeEnabled: Boolean(x.service_charge_enabled),
        serviceChargePercent: Number(x.service_charge_percent),
        serviceChargeMinor: Number(x.service_charge_minor),
        vatEnabled: Boolean(x.vat_enabled),
        vatPercent: Number(x.vat_percent),
        vatMinor: Number(x.vat_minor),
        totalMinor: Number(x.total_minor),
        paidMinor: Number(x.paid_minor),
        dueMinor: Number(x.total_minor) - Number(x.paid_minor),
        currency: x.currency,
        paymentMethod: x.payment_method,
        shiftId: x.shift_id,
        version: Number(x.version),
        createdAt: x.created_at,
        invoiceNumber: x.invoice_number ?? null,
        notes: x.notes ?? null,
        settledAt: x.settled_at ?? null,
        receiptSnapshot: fromJson(x.receipt_snapshot_json, null),
        items: lineMap.get(x.id) || [],
      });
    }
    return res.json({ orders: [...map.values()] });
  } catch (error) {
    next(error);
  }
});

cafeRouter.get("/api/cafe/orders/:id", cafeUser, async (req, res, next) => {
  const orderId = typeof req.params.id === "string" ? req.params.id : "";
  if (!UUID.test(orderId)) return res.status(400).json({ error: "invalid_order_id" });
  try {
    const order = await orderView(pool as unknown as PoolConnection, orderId);
    if (!order) return res.status(404).json({ error: "order_not_found" });
    return res.json({ order });
  } catch (error) {
    next(error);
  }
});

cafeRouter.post("/api/cafe/orders", cafeUser, async (req, res, next) => {
  const parsed = orderSchema.safeParse(req.body);
  if (!parsed.success)
    return res
      .status(400)
      .json({ error: "invalid_order", details: parsed.error.issues.map((x: any) => x.message) });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    await ensureCafeOrderColumns();
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "cafe.order.create");
      if (duplicate) return { response: duplicate, event: null };
      const shift = await openCafeShift(connection);
      if (!shift)
        throw Object.assign(new Error("Open the Café shift before creating an order."), {
          status: 409,
          code: "cafe_shift_required",
        });
      let stationLabel = parsed.data.stationLabel || null;
      const tableId = parsed.data.tableId ?? null;
      if (tableId !== null) {
        const [tableRows] = await connection.execute<RowDataPacket[]>(
          "SELECT id,label,active,status_override FROM cafe_tables WHERE id=? FOR UPDATE",
          [tableId],
        );
        const table = tableRows[0];
        if (!table || !table.active || table.status_override === "unavailable")
          throw Object.assign(new Error("Selected Café table is unavailable."), {
            status: 409,
            code: "cafe_table_unavailable",
          });
        const [activeOrders] = await connection.execute<RowDataPacket[]>(
          `SELECT id FROM cafe_orders WHERE table_id=? AND status IN (${occupiedTableStates.map(() => "?").join(",")}) LIMIT 1 FOR UPDATE`,
          [tableId, ...occupiedTableStates],
        );
        if (activeOrders.length)
          throw Object.assign(
            new Error("This table already has an active order; reopen that order instead."),
            { status: 409, code: "cafe_table_occupied", activeOrderId: activeOrders[0].id },
          );
        try {
          await connection.execute(
            "UPDATE cafe_tables SET reserved=FALSE,status_override=NULL,reservation_json=NULL,updated_by=? WHERE id=?",
            [actor.id, tableId],
          );
        } catch {
          /* ignore if optional columns missing */
        }
        stationLabel = `Table ${String(table.label)}`;
      }
      const lines = await buildLines(connection, parsed.data.items);
      const subtotal = lines.reduce((sum, line) => sum + line.lineMinor, 0);
      if (!Number.isSafeInteger(subtotal))
        throw Object.assign(new Error("Order total exceeds the supported money range."), {
          status: 400,
          code: "money_range",
        });
      const currency = lines[0].currency;
      if (lines.some((line) => line.currency !== currency))
        throw Object.assign(new Error("An order cannot mix multiple currencies."), {
          status: 409,
          code: "mixed_currency_menu",
        });
      if (currency !== shift.currency)
        throw Object.assign(
          new Error(
            "The menu currency does not match the open Café shift. Close and reopen the shift after resolving currency settings.",
          ),
          { status: 409, code: "shift_currency_mismatch" },
        );
      const rawChargeSettings = await getCafeChargeSettings(connection);
      const orderType: CafeOrderType =
        parsed.data.orderType === "takeaway" || tableId === null ? "takeaway" : "dine_in";
      const chargeSettings = resolveEffectiveCafeChargeConfig(rawChargeSettings, orderType);
      const charges = calculateCafeCharges(subtotal, 0, chargeSettings, orderType);
      const orderId = randomUUID();
      const invoiceNumber = await allocateCafeInvoiceNumber(connection);
      const takeawayNumber =
        orderType === "takeaway" ? `TA-${String(invoiceNumber).replace(/\D/g, "").slice(-3) || "001"}` : null;
      const customerName = parsed.data.customerName?.trim() || null;
      const customerPhone = parsed.data.customerPhone?.trim() || null;
      if (orderType === "takeaway" && !stationLabel) {
        stationLabel = takeawayNumber || "Takeaway";
      }
      const orderNotes = parsed.data.notes?.trim() || null;
      const hasNotes = await hasCafeOrderNotesColumn(connection);
      const hasTypeCols = await hasCafeOrderTypeColumns(connection);
      if (hasNotes && hasTypeCols) {
        await connection.execute(
          "INSERT INTO cafe_orders (id,station_label,status,subtotal_minor,discount_minor,total_minor,paid_minor,currency,shift_id,version,created_by,updated_by,idempotency_key,table_id,invoice_number,notes,order_type,customer_name,customer_phone,takeaway_number,service_charge_enabled,service_charge_percent,service_charge_minor,vat_enabled,vat_percent,vat_minor) VALUES (?,?,'open',?,0,?,0,?,?,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          [
            orderId,
            stationLabel,
            subtotal,
            charges.totalMinor,
            currency,
            shift.id,
            actor.id,
            actor.id,
            key,
            tableId,
            invoiceNumber,
            orderNotes,
            orderType,
            customerName,
            customerPhone,
            takeawayNumber,
            chargeSettings.serviceEnabled,
            chargeSettings.servicePercent,
            charges.serviceMinor,
            chargeSettings.vatEnabled,
            chargeSettings.vatPercent,
            charges.vatMinor,
          ],
        );
      } else if (hasNotes) {
        await connection.execute(
          "INSERT INTO cafe_orders (id,station_label,status,subtotal_minor,discount_minor,total_minor,paid_minor,currency,shift_id,version,created_by,updated_by,idempotency_key,table_id,invoice_number,notes,service_charge_enabled,service_charge_percent,service_charge_minor,vat_enabled,vat_percent,vat_minor) VALUES (?,?,'open',?,0,?,0,?,?,1,?,?,?,?,?,?,?,?,?,?,?,?)",
          [
            orderId,
            stationLabel,
            subtotal,
            charges.totalMinor,
            currency,
            shift.id,
            actor.id,
            actor.id,
            key,
            tableId,
            invoiceNumber,
            orderNotes,
            chargeSettings.serviceEnabled,
            chargeSettings.servicePercent,
            charges.serviceMinor,
            chargeSettings.vatEnabled,
            chargeSettings.vatPercent,
            charges.vatMinor,
          ],
        );
      } else {
        await connection.execute(
          "INSERT INTO cafe_orders (id,station_label,status,subtotal_minor,discount_minor,total_minor,paid_minor,currency,shift_id,version,created_by,updated_by,idempotency_key,table_id,invoice_number,service_charge_enabled,service_charge_percent,service_charge_minor,vat_enabled,vat_percent,vat_minor) VALUES (?,?,'open',?,0,?,0,?,?,1,?,?,?,?,?,?,?,?,?,?,?)",
          [
            orderId,
            stationLabel,
            subtotal,
            charges.totalMinor,
            currency,
            shift.id,
            actor.id,
            actor.id,
            key,
            tableId,
            invoiceNumber,
            chargeSettings.serviceEnabled,
            chargeSettings.servicePercent,
            charges.serviceMinor,
            chargeSettings.vatEnabled,
            chargeSettings.vatPercent,
            charges.vatMinor,
          ],
        );
      }
      for (const line of lines)
        await connection.execute(
          "INSERT INTO cafe_order_items (id,order_id,menu_item_id,name_snapshot,category_snapshot,quantity,unit_minor,line_minor,modifiers_snapshot,notes,recipe_snapshot_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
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
      const order = await orderView(connection, orderId);
      const response = { order };
      const event = await writeEvent(connection, actor.id, "order", orderId, "created", {
        id: orderId,
        tableId,
        stationLabel,
        invoiceNumber,
        status: "open",
        totalMinor: charges.totalMinor,
        itemCount: lines.length,
      });
      await writeAudit(connection, actor.id, "order.created", "order", orderId, null, {
        invoiceNumber,
        subtotalMinor: subtotal,
        totalMinor: charges.totalMinor,
        serviceChargeMinor: charges.serviceMinor,
        vatMinor: charges.vatMinor,
        lineCount: lines.length,
      });
      await saveIdempotent(connection, key, actor.id, "cafe.order.create", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.status(result.event ? 201 : 200).json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res.status(error.status).json({
        error: error.code || "order_create_failed",
        message: error.message,
        ...(error.activeOrderId ? { activeOrderId: error.activeOrderId } : {}),
      });
    return next(error);
  }
});

cafeRouter.patch("/api/cafe/orders/:id/notes", cafeUser, async (req, res, next) => {
  const orderId = typeof req.params.id === "string" ? req.params.id : "";
  if (!UUID.test(orderId)) return res.status(400).json({ error: "invalid_order_id" });
  const parsed = orderNotesUpdateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid_order_notes" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    await ensureCafeOrderColumns();
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "cafe.order.notes");
      if (duplicate) return { response: duplicate, event: null };
      const [orders] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_orders WHERE id=? FOR UPDATE",
        [orderId],
      );
      const order = orders[0];
      if (!order || !["open", "sent", "preparing", "ready", "served"].includes(order.status)) {
        throw Object.assign(new Error("Only an active, unsettled invoice can be updated."), {
          status: 409,
          code: "order_not_editable",
        });
      }
      if (Number(order.version) !== parsed.data.version) {
        throw Object.assign(
          new Error("This order changed on another device; refresh it before editing."),
          { status: 409, code: "order_version_conflict" },
        );
      }
      const nextNotes = parsed.data.notes?.trim() || null;
      const hasNotes = await hasCafeOrderNotesColumn(connection);
      if (hasNotes) {
        await connection.execute(
          "UPDATE cafe_orders SET notes=?,version=version+1,updated_by=? WHERE id=?",
          [nextNotes, actor.id, orderId],
        );
      } else {
        await connection.execute(
          "UPDATE cafe_orders SET version=version+1,updated_by=? WHERE id=?",
          [actor.id, orderId],
        );
      }
      const response = { order: await orderView(connection, orderId) };
      const event = await writeEvent(connection, actor.id, "order", orderId, "notes_updated", {
        id: orderId,
        notes: nextNotes,
        version: Number(order.version) + 1,
      });
      await writeAudit(
        connection,
        actor.id,
        "order.notes_updated",
        "order",
        orderId,
        { notes: order.notes ?? null },
        { notes: nextNotes },
      );
      await saveIdempotent(connection, key, actor.id, "cafe.order.notes", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "order_notes_failed", message: error.message });
    return next(error);
  }
});

cafeRouter.patch("/api/cafe/orders/:id/type", cafeUser, async (req, res, next) => {
  const orderId = typeof req.params.id === "string" ? req.params.id : "";
  if (!UUID.test(orderId)) return res.status(400).json({ error: "invalid_order_id" });
  const parsed = orderTypeUpdateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid_order_type" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    await ensureCafeOrderColumns();
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "cafe.order.type");
      if (duplicate) return { response: duplicate, event: null };
      const [orders] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_orders WHERE id=? FOR UPDATE",
        [orderId],
      );
      const order = orders[0];
      if (!order || !occupiedTableStates.includes(order.status)) {
        throw Object.assign(new Error("Only an active, unsettled invoice can be updated."), {
          status: 409,
          code: "order_not_editable",
        });
      }
      if (Number(order.version) !== parsed.data.version) {
        throw Object.assign(
          new Error("This order changed on another device; refresh it before editing."),
          { status: 409, code: "order_version_conflict" },
        );
      }
      const nextType: CafeOrderType = parsed.data.orderType;
      const baseChargeSettings = await getCafeChargeSettings(connection);
      const effectiveCharges = resolveEffectiveCafeChargeConfig(baseChargeSettings, nextType);
      const charges = calculateCafeCharges(
        Number(order.subtotal_minor),
        Number(order.discount_minor),
        effectiveCharges,
        nextType,
      );
      if (charges.totalMinor < Number(order.paid_minor)) {
        throw Object.assign(new Error("Order total cannot drop below the already paid amount."), {
          status: 409,
          code: "total_below_paid",
        });
      }
      const hasTypeCols = await hasCafeOrderTypeColumns(connection);
      const nextCustomerName =
        parsed.data.customerName !== undefined
          ? parsed.data.customerName?.trim() || null
          : order.customer_name ?? null;
      const nextCustomerPhone =
        parsed.data.customerPhone !== undefined
          ? parsed.data.customerPhone?.trim() || null
          : order.customer_phone ?? null;
      const nextTakeawayNumber =
        nextType === "takeaway"
          ? order.takeaway_number ||
            `TA-${String(order.invoice_number || "").replace(/\D/g, "").slice(-3) || "001"}`
          : order.takeaway_number ?? null;
      if (hasTypeCols) {
        await connection.execute(
          "UPDATE cafe_orders SET order_type=?,customer_name=?,customer_phone=?,takeaway_number=?,service_charge_enabled=?,service_charge_percent=?,service_charge_minor=?,vat_minor=?,total_minor=?,version=version+1,updated_by=? WHERE id=?",
          [
            nextType,
            nextCustomerName,
            nextCustomerPhone,
            nextTakeawayNumber,
            effectiveCharges.serviceEnabled,
            effectiveCharges.servicePercent,
            charges.serviceMinor,
            charges.vatMinor,
            charges.totalMinor,
            actor.id,
            orderId,
          ],
        );
      } else {
        await connection.execute(
          "UPDATE cafe_orders SET service_charge_enabled=?,service_charge_percent=?,service_charge_minor=?,vat_minor=?,total_minor=?,version=version+1,updated_by=? WHERE id=?",
          [
            effectiveCharges.serviceEnabled,
            effectiveCharges.servicePercent,
            charges.serviceMinor,
            charges.vatMinor,
            charges.totalMinor,
            actor.id,
            orderId,
          ],
        );
      }
      const response = { order: await orderView(connection, orderId) };
      const event = await writeEvent(connection, actor.id, "order", orderId, "type_updated", {
        id: orderId,
        orderType: nextType,
        serviceChargeMinor: charges.serviceMinor,
        totalMinor: charges.totalMinor,
        version: Number(order.version) + 1,
      });
      await saveIdempotent(connection, key, actor.id, "cafe.order.type", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "order_type_failed", message: error.message });
    return next(error);
  }
});

cafeRouter.post("/api/cafe/orders/:id/items", cafeUser, async (req, res, next) => {
  const orderId = typeof req.params.id === "string" ? req.params.id : "";
  if (!UUID.test(orderId)) return res.status(400).json({ error: "invalid_order_id" });
  const parsed = orderItemsUpdateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid_order_update" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(
        connection,
        key,
        actor.id,
        "cafe.order.add_items",
      );
      if (duplicate) return { response: duplicate, event: null };
      const [orders] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_orders WHERE id=? FOR UPDATE",
        [orderId],
      );
      const order = orders[0];
      if (!order || !occupiedTableStates.includes(order.status))
        throw Object.assign(new Error("Only an active, unsettled invoice can be changed."), {
          status: 409,
          code: "order_not_editable",
        });
      if (Number(order.version) !== parsed.data.version)
        throw Object.assign(
          new Error("This order changed on another device; refresh it before editing."),
          { status: 409, code: "order_version_conflict" },
        );
      const lines = await buildLines(connection, parsed.data.items);
      if (lines.some((line) => line.currency !== order.currency))
        throw Object.assign(new Error("Added items must use the original order currency."), {
          status: 409,
          code: "mixed_currency_menu",
        });
      const added = lines.reduce((sum, line) => sum + line.lineMinor, 0);
      const nextSubtotal = Number(order.subtotal_minor) + added;
      const charges = calculateCafeCharges(
        nextSubtotal,
        Number(order.discount_minor),
        {
          serviceEnabled: Boolean(order.service_charge_enabled),
          servicePercent: Number(order.service_charge_percent),
          vatEnabled: Boolean(order.vat_enabled),
          vatPercent: Number(order.vat_percent),
        },
        order.order_type === "takeaway" || order.table_id == null ? "takeaway" : "dine_in",
      );
      for (const line of lines)
        await connection.execute(
          "INSERT INTO cafe_order_items (id,order_id,menu_item_id,name_snapshot,category_snapshot,quantity,unit_minor,line_minor,modifiers_snapshot,notes,recipe_snapshot_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
          [
            line.id,
            order.id,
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
      await connection.execute(
        "UPDATE cafe_orders SET subtotal_minor=?,service_charge_minor=?,vat_minor=?,total_minor=?,version=version+1,updated_by=? WHERE id=?",
        [
          nextSubtotal,
          charges.serviceMinor,
          charges.vatMinor,
          charges.totalMinor,
          actor.id,
          order.id,
        ],
      );
      const response = { order: await orderView(connection, order.id) };
      const event = await writeEvent(connection, actor.id, "order", order.id, "items_added", {
        id: order.id,
        totalMinor: charges.totalMinor,
        addedMinor: added,
        version: Number(order.version) + 1,
      });
      await writeAudit(
        connection,
        actor.id,
        "order.items_added",
        "order",
        order.id,
        { totalMinor: Number(order.total_minor) },
        { subtotalMinor: nextSubtotal, totalMinor: charges.totalMinor, lineCount: lines.length },
      );
      await saveIdempotent(connection, key, actor.id, "cafe.order.add_items", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "order_update_failed", message: error.message });
    return next(error);
  }
});

const orderLineEditSchema = z
  .object({
    quantity: z.number().int().min(1).max(30).optional(),
    notes: z.string().trim().max(500).nullable().optional(),
    version: z.number().int().min(1),
  })
  .strict();

cafeRouter.patch("/api/cafe/orders/:id/items/:itemId", cafeUser, async (req, res, next) => {
  const orderId = typeof req.params.id === "string" ? req.params.id : "";
  const itemId = typeof req.params.itemId === "string" ? req.params.itemId : "";
  if (!UUID.test(orderId) || !UUID.test(itemId))
    return res.status(400).json({ error: "invalid_order_or_item_id" });
  const parsed = orderLineEditSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid_order_line_edit" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(
        connection,
        key,
        actor.id,
        "cafe.order.edit_item",
      );
      if (duplicate) return { response: duplicate, event: null };
      const [orders] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_orders WHERE id=? FOR UPDATE",
        [orderId],
      );
      const order = orders[0];
      if (!order || !occupiedTableStates.includes(order.status))
        throw Object.assign(new Error("Only an active, unsettled invoice can be edited."), {
          status: 409,
          code: "order_not_editable",
        });
      if (Number(order.version) !== parsed.data.version)
        throw Object.assign(
          new Error("This order changed on another device; refresh it before editing."),
          { status: 409, code: "order_version_conflict" },
        );
      const [itemRows] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_order_items WHERE id=? AND order_id=? FOR UPDATE",
        [itemId, orderId],
      );
      const line = itemRows[0];
      if (!line)
        throw Object.assign(new Error("Order item not found."), {
          status: 404,
          code: "order_item_not_found",
        });
      const nextQty = parsed.data.quantity ?? Number(line.quantity);
      const nextNotes =
        parsed.data.notes !== undefined ? parsed.data.notes?.trim() || null : line.notes;
      const nextLineMinor = Number(line.unit_minor) * nextQty;
      if (!Number.isSafeInteger(nextLineMinor))
        throw Object.assign(new Error("Line total exceeds supported range."), {
          status: 400,
          code: "money_range",
        });
      const deltaMinor = nextLineMinor - Number(line.line_minor);
      const nextSubtotal = Math.max(0, Number(order.subtotal_minor) + deltaMinor);
      const charges = calculateCafeCharges(
        nextSubtotal,
        Math.min(Number(order.discount_minor), nextSubtotal),
        {
          serviceEnabled: Boolean(order.service_charge_enabled),
          servicePercent: Number(order.service_charge_percent),
          vatEnabled: Boolean(order.vat_enabled),
          vatPercent: Number(order.vat_percent),
        },
        order.order_type === "takeaway" || order.table_id == null ? "takeaway" : "dine_in",
      );
      if (charges.totalMinor < Number(order.paid_minor))
        throw Object.assign(new Error("Order total cannot drop below the already paid amount."), {
          status: 409,
          code: "total_below_paid",
        });
      await connection.execute(
        "UPDATE cafe_order_items SET quantity=?,line_minor=?,notes=? WHERE id=?",
        [nextQty, nextLineMinor, nextNotes, itemId],
      );
      await connection.execute(
        "UPDATE cafe_orders SET subtotal_minor=?,service_charge_minor=?,vat_minor=?,total_minor=?,version=version+1,updated_by=? WHERE id=?",
        [
          nextSubtotal,
          charges.serviceMinor,
          charges.vatMinor,
          charges.totalMinor,
          actor.id,
          orderId,
        ],
      );
      const response = { order: await orderView(connection, orderId) };
      const event = await writeEvent(connection, actor.id, "order", orderId, "item_updated", {
        id: orderId,
        itemId,
        totalMinor: charges.totalMinor,
        version: Number(order.version) + 1,
      });
      await writeAudit(
        connection,
        actor.id,
        "order.item_updated",
        "order",
        orderId,
        { itemId, quantity: Number(line.quantity), lineMinor: Number(line.line_minor) },
        { itemId, quantity: nextQty, lineMinor: nextLineMinor, totalMinor: charges.totalMinor },
      );
      await saveIdempotent(connection, key, actor.id, "cafe.order.edit_item", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "order_line_edit_failed", message: error.message });
    return next(error);
  }
});

cafeRouter.delete("/api/cafe/orders/:id/items/:itemId", cafeUser, async (req, res, next) => {
  const orderId = typeof req.params.id === "string" ? req.params.id : "";
  const itemId = typeof req.params.itemId === "string" ? req.params.itemId : "";
  if (!UUID.test(orderId) || !UUID.test(itemId))
    return res.status(400).json({ error: "invalid_order_or_item_id" });
  const versionParam = Number(req.query.version ?? req.body?.version);
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(
        connection,
        key,
        actor.id,
        "cafe.order.remove_item",
      );
      if (duplicate) return { response: duplicate, event: null };
      const [orders] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_orders WHERE id=? FOR UPDATE",
        [orderId],
      );
      const order = orders[0];
      if (!order || !occupiedTableStates.includes(order.status))
        throw Object.assign(new Error("Only an active, unsettled invoice can be edited."), {
          status: 409,
          code: "order_not_editable",
        });
      if (
        Number.isSafeInteger(versionParam) &&
        versionParam >= 1 &&
        Number(order.version) !== versionParam
      )
        throw Object.assign(
          new Error("This order changed on another device; refresh it before editing."),
          { status: 409, code: "order_version_conflict" },
        );
      const [itemRows] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_order_items WHERE id=? AND order_id=? FOR UPDATE",
        [itemId, orderId],
      );
      const line = itemRows[0];
      if (!line)
        throw Object.assign(new Error("Order item not found."), {
          status: 404,
          code: "order_item_not_found",
        });
      const nextSubtotal = Math.max(0, Number(order.subtotal_minor) - Number(line.line_minor));
      const charges = calculateCafeCharges(
        nextSubtotal,
        Math.min(Number(order.discount_minor), nextSubtotal),
        {
          serviceEnabled: Boolean(order.service_charge_enabled),
          servicePercent: Number(order.service_charge_percent),
          vatEnabled: Boolean(order.vat_enabled),
          vatPercent: Number(order.vat_percent),
        },
        order.order_type === "takeaway" || order.table_id == null ? "takeaway" : "dine_in",
      );
      if (charges.totalMinor < Number(order.paid_minor))
        throw Object.assign(new Error("Cannot remove item below already paid amount."), {
          status: 409,
          code: "total_below_paid",
        });
      await connection.execute("DELETE FROM cafe_order_items WHERE id=?", [itemId]);
      const [remainingRows] = await connection.execute<RowDataPacket[]>(
        "SELECT COUNT(*)::int AS cnt FROM cafe_order_items WHERE order_id=?",
        [orderId],
      );
      const remainingCount = Number(remainingRows[0]?.cnt || 0);
      const shouldClearOrder = remainingCount === 0 && Number(order.paid_minor) === 0;
      if (shouldClearOrder) {
        await connection.execute(
          "UPDATE cafe_orders SET status='cancelled',subtotal_minor=0,discount_minor=0,service_charge_minor=0,vat_minor=0,total_minor=0,version=version+1,updated_by=? WHERE id=?",
          [actor.id, orderId],
        );
      } else {
        await connection.execute(
          "UPDATE cafe_orders SET subtotal_minor=?,service_charge_minor=?,vat_minor=?,total_minor=?,version=version+1,updated_by=? WHERE id=?",
          [
            nextSubtotal,
            charges.serviceMinor,
            charges.vatMinor,
            charges.totalMinor,
            actor.id,
            orderId,
          ],
        );
      }
      const response = { order: await orderView(connection, orderId), cleared: shouldClearOrder };
      const event = await writeEvent(connection, actor.id, "order", orderId, "item_removed", {
        id: orderId,
        itemId,
        totalMinor: shouldClearOrder ? 0 : charges.totalMinor,
        cleared: shouldClearOrder,
        version: Number(order.version) + 1,
      });
      await writeAudit(
        connection,
        actor.id,
        shouldClearOrder ? "order.cleared_empty" : "order.item_removed",
        "order",
        orderId,
        {
          itemId,
          name: line.name_snapshot,
          quantity: Number(line.quantity),
          lineMinor: Number(line.line_minor),
        },
        { totalMinor: shouldClearOrder ? 0 : charges.totalMinor, cleared: shouldClearOrder },
      );
      await saveIdempotent(connection, key, actor.id, "cafe.order.remove_item", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "order_line_remove_failed", message: error.message });
    return next(error);
  }
});

cafeRouter.patch("/api/cafe/orders/:id/status", cafeUser, async (req, res, next) => {
  const orderId = typeof req.params.id === "string" ? req.params.id : "";
  if (!UUID.test(orderId)) return res.status(400).json({ error: "invalid_order_id" });
  const { status, version } = req.body || {};
  if (
    !["sent", "preparing", "ready", "served", "cancelled"].includes(status) ||
    !Number.isSafeInteger(version) ||
    version < 1
  )
    return res.status(400).json({ error: "invalid_status_transition" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "cafe.order.status");
      if (duplicate) return { response: duplicate, event: null };
      const [rows] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_orders WHERE id=? FOR UPDATE",
        [orderId],
      );
      const order = rows[0];
      if (!order || !transitions[order.status]?.includes(status))
        throw Object.assign(
          new Error(`Order cannot move from ${order?.status || "missing"} to ${status}.`),
          { status: 409, code: "invalid_status_transition" },
        );
      if (Number(order.version) !== version)
        throw Object.assign(
          new Error("This order changed on another device; refresh it before updating."),
          { status: 409, code: "order_version_conflict" },
        );
      if (
        status === "cancelled" &&
        actor.role !== "management" &&
        (String(order.status) !== "open" || Number(order.paid_minor) > 0)
      ) {
        throw Object.assign(
          new Error(
            "Manager authorization is required to cancel a committed or paid order. Submit an approval request.",
          ),
          { status: 403, code: "manager_approval_required" },
        );
      }
      if (status === "cancelled" && Number(order.paid_minor) > 0)
        throw Object.assign(new Error("Refund the paid amount before cancelling the order."), {
          status: 409,
          code: "refund_required_before_cancel",
        });
      await connection.execute(
        "UPDATE cafe_orders SET status=?,version=version+1,updated_by=? WHERE id=?",
        [status, actor.id, order.id],
      );
      const response = { order: await orderView(connection, order.id) };
      const event = await writeEvent(connection, actor.id, "order", order.id, "status_changed", {
        id: order.id,
        status,
        version: Number(order.version) + 1,
      });
      await writeAudit(
        connection,
        actor.id,
        "order.status_changed",
        "order",
        order.id,
        { status: order.status },
        { status },
      );
      await saveIdempotent(connection, key, actor.id, "cafe.order.status", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "order_status_failed", message: error.message });
    return next(error);
  }
});

cafeRouter.post("/api/cafe/orders/:id/payments", cafeUser, async (req, res, next) => {
  const orderId = typeof req.params.id === "string" ? req.params.id : "";
  if (!UUID.test(orderId)) return res.status(400).json({ error: "invalid_order_id" });
  const amount = Number(req.body?.amountMinor);
  const method = req.body?.method;
  if (
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    !["cash", "instapay", "card", "other"].includes(method)
  )
    return res.status(400).json({ error: "invalid_payment" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "cafe.order.payment");
      if (duplicate) return { response: duplicate, event: null, inventoryEvents: [] as any[] };
      const [rows] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_orders WHERE id=? FOR UPDATE",
        [orderId],
      );
      const order = rows[0];
      if (!order || !["open", "sent", "preparing", "ready", "served"].includes(order.status))
        throw Object.assign(new Error("Only an active, unsettled order can be settled."), {
          status: 409,
          code: "order_not_payable",
        });
      const due = Number(order.total_minor) - Number(order.paid_minor);
      if (amount > due)
        throw Object.assign(new Error("Payment cannot exceed the outstanding amount."), {
          status: 400,
          code: "overpayment_rejected",
        });
      const shift = await openCafeShift(connection);
      if (!shift)
        throw Object.assign(new Error("Open the Café shift before accepting payment."), {
          status: 409,
          code: "cafe_shift_required",
        });
      if (shift.currency !== order.currency)
        throw Object.assign(
          new Error("The open Café shift uses a different currency from this order."),
          { status: 409, code: "shift_currency_mismatch" },
        );
      const newPaid = Number(order.paid_minor) + amount;
      const status = newPaid === Number(order.total_minor) ? "paid" : order.status;
      await connection.execute(
        "INSERT INTO payments (id,business_type,business_id,shift_id,kind,amount_minor,currency,method,idempotency_key,created_by) VALUES (?,'cafe_order',?,?,'payment',?,?,?,?,?)",
        [
          randomUUID(),
          order.id,
          shift.id,
          amount,
          order.currency,
          method,
          idempotencyForPayment(key, "payment"),
          actor.id,
        ],
      );
      let inventoryEvents: any[] = [];
      if (status === "paid") {
        inventoryEvents = await consumeOrderRecipes(connection, String(order.id), actor.id);
        const invoiceNumber = order.invoice_number || `PP-${String(order.id).toUpperCase()}`;
        await connection.execute(
          "UPDATE cafe_orders SET paid_minor=?,status=?,payment_method=?,settled_at=CURRENT_TIMESTAMP(3),invoice_number=?,version=version+1,updated_by=? WHERE id=?",
          [newPaid, status, method, invoiceNumber, actor.id, order.id],
        );
        const receipt = await buildReceiptSnapshot(connection, String(order.id), invoiceNumber);
        await connection.execute("UPDATE cafe_orders SET receipt_snapshot_json=? WHERE id=?", [
          JSON.stringify(receipt),
          order.id,
        ]);
      } else {
        await connection.execute(
          "UPDATE cafe_orders SET paid_minor=?,status=?,payment_method=?,version=version+1,updated_by=? WHERE id=?",
          [newPaid, status, method, actor.id, order.id],
        );
      }
      const response = { order: await orderView(connection, order.id), paidMinor: amount };
      const event = await writeEvent(connection, actor.id, "order", order.id, "payment_received", {
        id: order.id,
        paidMinor: newPaid,
        dueMinor: Number(order.total_minor) - newPaid,
        status,
      });
      await writeAudit(
        connection,
        actor.id,
        "order.payment_received",
        "order",
        order.id,
        { paidMinor: Number(order.paid_minor) },
        { paidMinor: newPaid, method, amountMinor: amount },
      );
      await saveIdempotent(connection, key, actor.id, "cafe.order.payment", response);
      return { response, event, inventoryEvents };
    });
    if (result.event) publishCommittedEvent(result.event);
    result.inventoryEvents.forEach(publishCommittedEvent);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "payment_failed", message: error.message });
    return next(error);
  }
});

cafeRouter.post("/api/cafe/orders/:id/refunds", manager, async (req, res, next) => {
  const orderId = typeof req.params.id === "string" ? req.params.id : "";
  if (!UUID.test(orderId)) return res.status(400).json({ error: "invalid_order_id" });
  const amount = Number(req.body?.amountMinor);
  const method = req.body?.method;
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : "";
  if (
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    !["cash", "instapay", "card", "other"].includes(method) ||
    reason.length < 2
  )
    return res.status(400).json({ error: "invalid_refund" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "cafe.order.refund");
      if (duplicate) return { response: duplicate, event: null };
      const [rows] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_orders WHERE id=? FOR UPDATE",
        [orderId],
      );
      const order = rows[0];
      if (!order || amount > Number(order.paid_minor))
        throw Object.assign(new Error("Refund exceeds the amount paid."), {
          status: 409,
          code: "invalid_refund_amount",
        });
      const shift = await openCafeShift(connection);
      if (method === "cash" && (!shift || shift.currency !== order.currency))
        throw Object.assign(
          new Error("Open a Café shift using the order currency before issuing a cash refund."),
          { status: 409, code: "cafe_shift_required" },
        );
      const shiftId = shift && shift.currency === order.currency ? shift.id : null;
      await connection.execute(
        "INSERT INTO payments (id,business_type,business_id,shift_id,kind,amount_minor,currency,method,idempotency_key,created_by) VALUES (?,'cafe_order',?,?,'refund',?,?,?,?,?)",
        [
          randomUUID(),
          order.id,
          shiftId,
          amount,
          order.currency,
          method,
          idempotencyForPayment(key, "refund"),
          actor.id,
        ],
      );
      const paid = Number(order.paid_minor) - amount;
      const status = paid === 0 ? "refunded" : order.status;
      await connection.execute(
        "UPDATE cafe_orders SET paid_minor=?,status=?,version=version+1,updated_by=? WHERE id=?",
        [paid, status, actor.id, order.id],
      );
      const response = { order: await orderView(connection, order.id), refundedMinor: amount };
      const event = await writeEvent(connection, actor.id, "order", order.id, "refunded", {
        id: order.id,
        refundedMinor: amount,
        status,
      });
      await writeAudit(
        connection,
        actor.id,
        "order.refunded",
        "order",
        order.id,
        { paidMinor: Number(order.paid_minor) },
        { paidMinor: paid, reason, method },
      );
      await saveIdempotent(connection, key, actor.id, "cafe.order.refund", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "refund_failed", message: error.message });
    return next(error);
  }
});

// Advanced Table Operations: Transfer, Merge, Split, Reopen
cafeRouter.post("/api/cafe/orders/:id/transfer", cafeUser, async (req, res, next) => {
  const orderId = typeof req.params.id === "string" ? req.params.id : "";
  const targetTableId = Number(req.body?.targetTableId);
  if (!UUID.test(orderId) || !Number.isSafeInteger(targetTableId) || targetTableId < 1)
    return res.status(400).json({ error: "invalid_transfer_request" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    await ensureCafeTableColumns();
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "cafe.order.transfer");
      if (duplicate) return { response: duplicate, event: null };
      const [orders] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_orders WHERE id=? FOR UPDATE",
        [orderId],
      );
      const order = orders[0];
      if (!order || !occupiedTableStates.includes(order.status))
        throw Object.assign(new Error("Only an active order can be transferred."), {
          status: 409,
          code: "order_not_transferable",
        });
      if (Number(order.table_id) === targetTableId)
        throw Object.assign(new Error("Order is already on the selected table."), {
          status: 400,
          code: "same_table",
        });
      const [targetRows] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_tables WHERE id=? FOR UPDATE",
        [targetTableId],
      );
      const targetTable = targetRows[0];
      if (!targetTable || !targetTable.active || targetTable.status_override === "unavailable")
        throw Object.assign(new Error("Target table is unavailable."), {
          status: 409,
          code: "target_table_unavailable",
        });
      const [existingOnTarget] = await connection.execute<RowDataPacket[]>(
        `SELECT id FROM cafe_orders WHERE table_id=? AND status IN (${occupiedTableStates.map(() => "?").join(",")}) LIMIT 1 FOR UPDATE`,
        [targetTableId, ...occupiedTableStates],
      );
      if (existingOnTarget.length)
        throw Object.assign(
          new Error("Target table already has an active order; use Merge Tables instead."),
          { status: 409, code: "target_table_occupied" },
        );
      const fromTableId = order.table_id == null ? null : Number(order.table_id);
      const nextStationLabel = `Table ${String(targetTable.label)}`;
      await connection.execute(
        "UPDATE cafe_orders SET table_id=?,station_label=?,version=version+1,updated_by=? WHERE id=?",
        [targetTableId, nextStationLabel, actor.id, orderId],
      );
      await connection.execute(
        "UPDATE cafe_tables SET reserved=FALSE,status_override=NULL,reservation_json=NULL,version=version+1,updated_by=? WHERE id=?",
        [actor.id, targetTableId],
      );
      const updated = await orderView(connection, orderId);
      const response = { order: updated, fromTableId, targetTableId };
      const event = await writeEvent(
        connection,
        actor.id,
        "cafe_table",
        String(targetTableId),
        "order_transferred",
        { orderId, fromTableId, targetTableId },
        ["management", "cafe_cashier"],
      );
      await writeAudit(
        connection,
        actor.id,
        "order.transferred",
        "order",
        orderId,
        { tableId: fromTableId },
        { tableId: targetTableId },
      );
      await saveIdempotent(connection, key, actor.id, "cafe.order.transfer", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "transfer_failed", message: error.message });
    return next(error);
  }
});

cafeRouter.post("/api/cafe/tables/merge", cafeUser, async (req, res, next) => {
  const sourceTableId = Number(req.body?.sourceTableId);
  const targetTableId = Number(req.body?.targetTableId);
  if (
    !Number.isSafeInteger(sourceTableId) ||
    !Number.isSafeInteger(targetTableId) ||
    sourceTableId < 1 ||
    targetTableId < 1 ||
    sourceTableId === targetTableId
  )
    return res.status(400).json({ error: "invalid_merge_request" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    await ensureCafeTableColumns();
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "cafe.tables.merge");
      if (duplicate) return { response: duplicate, event: null };
      const statePlaceholders = occupiedTableStates.map(() => "?").join(",");
      const [srcOrders] = await connection.execute<RowDataPacket[]>(
        `SELECT * FROM cafe_orders WHERE table_id=? AND status IN (${statePlaceholders}) ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [sourceTableId, ...occupiedTableStates],
      );
      const [dstOrders] = await connection.execute<RowDataPacket[]>(
        `SELECT * FROM cafe_orders WHERE table_id=? AND status IN (${statePlaceholders}) ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [targetTableId, ...occupiedTableStates],
      );
      const srcOrder = srcOrders[0];
      const dstOrder = dstOrders[0];
      if (!srcOrder)
        throw Object.assign(new Error("Source table does not have an active order to merge."), {
          status: 409,
          code: "source_order_missing",
        });
      if (!dstOrder) {
        const [targetRows] = await connection.execute<RowDataPacket[]>(
          "SELECT * FROM cafe_tables WHERE id=? FOR UPDATE",
          [targetTableId],
        );
        const targetTable = targetRows[0];
        if (!targetTable || !targetTable.active)
          throw Object.assign(new Error("Target table is unavailable."), {
            status: 409,
            code: "target_table_unavailable",
          });
        await connection.execute(
          "UPDATE cafe_orders SET table_id=?,station_label=?,version=version+1,updated_by=? WHERE id=?",
          [targetTableId, `Table ${String(targetTable.label)}`, actor.id, srcOrder.id],
        );
        await connection.execute(
          "UPDATE cafe_tables SET reserved=FALSE,status_override=NULL,reservation_json=NULL,version=version+1,updated_by=? WHERE id=?",
          [actor.id, targetTableId],
        );
        const order = await orderView(connection, String(srcOrder.id));
        const response = { order, mergedFromOrderId: null, sourceTableId, targetTableId };
        const event = await writeEvent(
          connection,
          actor.id,
          "cafe_table",
          String(targetTableId),
          "tables_merged",
          { sourceTableId, targetTableId, targetOrderId: srcOrder.id },
          ["management", "cafe_cashier"],
        );
        await saveIdempotent(connection, key, actor.id, "cafe.tables.merge", response);
        return { response, event };
      }
      if (srcOrder.currency !== dstOrder.currency)
        throw Object.assign(new Error("Cannot merge orders with different currencies."), {
          status: 409,
          code: "currency_mismatch",
        });
      await connection.execute("UPDATE cafe_order_items SET order_id=? WHERE order_id=?", [
        dstOrder.id,
        srcOrder.id,
      ]);
      await connection.execute(
        "UPDATE payments SET business_id=? WHERE business_type='cafe_order' AND business_id=?",
        [dstOrder.id, srcOrder.id],
      );
      const nextSubtotal = Number(dstOrder.subtotal_minor) + Number(srcOrder.subtotal_minor);
      const nextDiscount = Number(dstOrder.discount_minor) + Number(srcOrder.discount_minor);
      const nextPaid = Number(dstOrder.paid_minor) + Number(srcOrder.paid_minor);
      const charges = calculateCafeCharges(nextSubtotal, nextDiscount, {
        serviceEnabled: Boolean(dstOrder.service_charge_enabled),
        servicePercent: Number(dstOrder.service_charge_percent),
        vatEnabled: Boolean(dstOrder.vat_enabled),
        vatPercent: Number(dstOrder.vat_percent),
      });
      await connection.execute(
        "UPDATE cafe_orders SET subtotal_minor=?,discount_minor=?,service_charge_minor=?,vat_minor=?,total_minor=?,paid_minor=?,version=version+1,updated_by=? WHERE id=?",
        [
          nextSubtotal,
          nextDiscount,
          charges.serviceMinor,
          charges.vatMinor,
          charges.totalMinor,
          nextPaid,
          actor.id,
          dstOrder.id,
        ],
      );
      await connection.execute(
        "UPDATE cafe_orders SET status='cancelled',subtotal_minor=0,discount_minor=0,service_charge_minor=0,vat_minor=0,total_minor=0,paid_minor=0,version=version+1,updated_by=? WHERE id=?",
        [actor.id, srcOrder.id],
      );
      const merged = await orderView(connection, String(dstOrder.id));
      const response = {
        order: merged,
        mergedFromOrderId: String(srcOrder.id),
        sourceTableId,
        targetTableId,
      };
      const event = await writeEvent(
        connection,
        actor.id,
        "cafe_table",
        String(targetTableId),
        "tables_merged",
        { sourceTableId, targetTableId, targetOrderId: dstOrder.id, sourceOrderId: srcOrder.id },
        ["management", "cafe_cashier"],
      );
      await writeAudit(
        connection,
        actor.id,
        "cafe.tables_merged",
        "order",
        String(dstOrder.id),
        { sourceOrderId: srcOrder.id, sourceTableId },
        { targetOrderId: dstOrder.id, targetTableId, totalMinor: charges.totalMinor },
      );
      await saveIdempotent(connection, key, actor.id, "cafe.tables.merge", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "merge_failed", message: error.message });
    return next(error);
  }
});

cafeRouter.post("/api/cafe/orders/:id/split", cafeUser, async (req, res, next) => {
  const orderId = typeof req.params.id === "string" ? req.params.id : "";
  if (!UUID.test(orderId)) return res.status(400).json({ error: "invalid_order_id" });
  const rawItemIds = Array.isArray(req.body?.itemIds)
    ? req.body.itemIds.filter((x: unknown) => typeof x === "string" && UUID.test(x))
    : [];
  const targetTableIdRaw = req.body?.targetTableId;
  const targetTableId =
    targetTableIdRaw === null || targetTableIdRaw === undefined ? null : Number(targetTableIdRaw);
  if (!rawItemIds.length) return res.status(400).json({ error: "split_items_required" });
  if (targetTableId !== null && (!Number.isSafeInteger(targetTableId) || targetTableId < 1))
    return res.status(400).json({ error: "invalid_target_table" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    await ensureCafeOrderColumns();
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "cafe.order.split");
      if (duplicate) return { response: duplicate, event: null };
      const [orders] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_orders WHERE id=? FOR UPDATE",
        [orderId],
      );
      const order = orders[0];
      if (!order || !occupiedTableStates.includes(order.status))
        throw Object.assign(new Error("Only an active order can be split."), {
          status: 409,
          code: "order_not_splittable",
        });
      const [lines] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_order_items WHERE order_id=? FOR UPDATE",
        [orderId],
      );
      const itemIdSet = new Set<string>(rawItemIds);
      const movingLines = (lines as any[]).filter((l) => itemIdSet.has(String(l.id)));
      const stayingLines = (lines as any[]).filter((l) => !itemIdSet.has(String(l.id)));
      if (!movingLines.length || !stayingLines.length)
        throw Object.assign(
          new Error(
            "Select at least one item to split while leaving at least one item on the original invoice.",
          ),
          { status: 400, code: "invalid_split_selection" },
        );
      let nextStationLabel = `${order.station_label || "Table"} (Split)`;
      if (targetTableId !== null) {
        const [tRows] = await connection.execute<RowDataPacket[]>(
          "SELECT * FROM cafe_tables WHERE id=? FOR UPDATE",
          [targetTableId],
        );
        const t = tRows[0];
        if (!t || !t.active)
          throw Object.assign(new Error("Target table is unavailable."), {
            status: 409,
            code: "target_table_unavailable",
          });
        const [busy] = await connection.execute<RowDataPacket[]>(
          `SELECT id FROM cafe_orders WHERE table_id=? AND status IN (${occupiedTableStates.map(() => "?").join(",")}) LIMIT 1 FOR UPDATE`,
          [targetTableId, ...occupiedTableStates],
        );
        if (busy.length)
          throw Object.assign(new Error("Target table already has an active order."), {
            status: 409,
            code: "target_table_occupied",
          });
        nextStationLabel = `Table ${String(t.label)}`;
      }
      const cfg: CafeChargeConfig = {
        serviceEnabled: Boolean(order.service_charge_enabled),
        servicePercent: Number(order.service_charge_percent),
        vatEnabled: Boolean(order.vat_enabled),
        vatPercent: Number(order.vat_percent),
      };
      const stayingSubtotal = stayingLines.reduce((s, l) => s + Number(l.line_minor || 0), 0);
      const movingSubtotal = movingLines.reduce((s, l) => s + Number(l.line_minor || 0), 0);
      const stayingCharges = calculateCafeCharges(
        stayingSubtotal,
        Math.min(Number(order.discount_minor || 0), stayingSubtotal),
        cfg,
      );
      if (stayingCharges.totalMinor < Number(order.paid_minor || 0))
        throw Object.assign(
          new Error("Remaining invoice total cannot be less than the amount already paid."),
          { status: 409, code: "total_below_paid" },
        );
      const movingCharges = calculateCafeCharges(movingSubtotal, 0, cfg);
      const newOrderId = randomUUID();
      const newInvoiceNumber = await allocateCafeInvoiceNumber(connection);
      await connection.execute(
        "INSERT INTO cafe_orders (id,station_label,status,subtotal_minor,discount_minor,total_minor,paid_minor,currency,shift_id,version,created_by,updated_by,idempotency_key,table_id,invoice_number,service_charge_enabled,service_charge_percent,service_charge_minor,vat_enabled,vat_percent,vat_minor) VALUES (?,?,'open',?,0,?,0,?,?,1,?,?,?,?,?,?,?,?,?,?,?)",
        [
          newOrderId,
          nextStationLabel,
          movingSubtotal,
          movingCharges.totalMinor,
          order.currency,
          order.shift_id,
          actor.id,
          actor.id,
          idempotencyForPayment(key, "split"),
          targetTableId,
          newInvoiceNumber,
          cfg.serviceEnabled,
          cfg.servicePercent,
          movingCharges.serviceMinor,
          cfg.vatEnabled,
          cfg.vatPercent,
          movingCharges.vatMinor,
        ],
      );
      for (const line of movingLines) {
        await connection.execute("UPDATE cafe_order_items SET order_id=? WHERE id=?", [
          newOrderId,
          line.id,
        ]);
      }
      await connection.execute(
        "UPDATE cafe_orders SET subtotal_minor=?,service_charge_minor=?,vat_minor=?,total_minor=?,version=version+1,updated_by=? WHERE id=?",
        [
          stayingSubtotal,
          stayingCharges.serviceMinor,
          stayingCharges.vatMinor,
          stayingCharges.totalMinor,
          actor.id,
          orderId,
        ],
      );
      if (targetTableId !== null) {
        await connection.execute(
          "UPDATE cafe_tables SET reserved=FALSE,status_override=NULL,reservation_json=NULL,version=version+1,updated_by=? WHERE id=?",
          [actor.id, targetTableId],
        );
      }
      const response = {
        originalOrder: await orderView(connection, orderId),
        splitOrder: await orderView(connection, newOrderId),
      };
      const event = await writeEvent(
        connection,
        actor.id,
        "order",
        orderId,
        "split",
        { originalOrderId: orderId, splitOrderId: newOrderId, targetTableId },
        ["management", "cafe_cashier"],
      );
      await writeAudit(
        connection,
        actor.id,
        "order.split",
        "order",
        orderId,
        { lineCount: lines.length },
        { splitOrderId: newOrderId, movedCount: movingLines.length, targetTableId },
      );
      await saveIdempotent(connection, key, actor.id, "cafe.order.split", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.status(201).json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "split_failed", message: error.message });
    return next(error);
  }
});

cafeRouter.post("/api/cafe/orders/:id/reopen", manager, async (req, res, next) => {
  const orderId = typeof req.params.id === "string" ? req.params.id : "";
  if (!UUID.test(orderId)) return res.status(400).json({ error: "invalid_order_id" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  try {
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "cafe.order.reopen");
      if (duplicate) return { response: duplicate, event: null };
      const [orders] = await connection.execute<RowDataPacket[]>(
        "SELECT * FROM cafe_orders WHERE id=? FOR UPDATE",
        [orderId],
      );
      const order = orders[0];
      if (!order || !["paid", "cancelled"].includes(order.status))
        throw Object.assign(new Error("Only a closed or cancelled invoice can be reopened."), {
          status: 409,
          code: "order_not_reopenable",
        });
      if (order.table_id != null) {
        const [busy] = await connection.execute<RowDataPacket[]>(
          `SELECT id FROM cafe_orders WHERE table_id=? AND status IN (${occupiedTableStates.map(() => "?").join(",")}) LIMIT 1 FOR UPDATE`,
          [order.table_id, ...occupiedTableStates],
        );
        if (busy.length)
          throw Object.assign(
            new Error("Cannot reopen invoice because its table already has an active order."),
            { status: 409, code: "cafe_table_occupied" },
          );
      }
      await connection.execute(
        "UPDATE cafe_orders SET status='open',settled_at=NULL,version=version+1,updated_by=? WHERE id=?",
        [actor.id, orderId],
      );
      const response = { order: await orderView(connection, orderId) };
      const event = await writeEvent(
        connection,
        actor.id,
        "order",
        orderId,
        "reopened",
        { id: orderId, tableId: order.table_id },
        ["management", "cafe_cashier"],
      );
      await writeAudit(
        connection,
        actor.id,
        "order.reopened",
        "order",
        orderId,
        { status: order.status },
        { status: "open" },
      );
      await saveIdempotent(connection, key, actor.id, "cafe.order.reopen", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res
        .status(error.status)
        .json({ error: error.code || "reopen_failed", message: error.message });
    return next(error);
  }
});

async function buildCafeStockStatusPayload(
  connection: PoolConnection,
): Promise<CafeStockStatusResponse> {
  const [menuRows] = await connection.execute<RowDataPacket[]>(
    "SELECT id,name,name_ar,active FROM menu_items WHERE active=TRUE",
  );
  const menuItems: MenuItemStockSeed[] = (menuRows as any[]).map((row) => ({
    id: String(row.id),
    name: String(row.name),
    nameAr: row.name_ar ?? null,
    active: Boolean(row.active),
  }));

  const [invRows] = await connection.execute<RowDataPacket[]>(
    "SELECT id,name,unit,quantity,reorder_level,cost_minor,active FROM inventory_items WHERE active=TRUE",
  );
  const inventoryItems: InventoryStockItem[] = (invRows as any[]).map((row) => ({
    id: String(row.id),
    name: String(row.name),
    unit: String(row.unit),
    onHand: Number(row.quantity || 0),
    lowStockThreshold: row.reorder_level != null ? Number(row.reorder_level) : 0,
    costPerUnitMinor: row.cost_minor != null ? Number(row.cost_minor) : 0,
    active: Boolean(row.active),
  }));

  const [recipeRows] = await connection.execute<RowDataPacket[]>(
    "SELECT id,menu_item_id,waste_percent,active FROM inventory_recipes WHERE active=TRUE ORDER BY version DESC",
  );
  const recipeIds = (recipeRows as any[]).map((r) => String(r.id));
  const [lineRows] = recipeIds.length
    ? await connection.execute<RowDataPacket[]>(
        `SELECT rl.recipe_id,rl.inventory_item_id,rl.amount,rl.unit,rl.waste_percent,i.name AS ingredient_name
         FROM inventory_recipe_lines rl
         LEFT JOIN inventory_items i ON i.id = rl.inventory_item_id
         WHERE rl.recipe_id IN (${recipeIds.map(() => "?").join(",")})`,
        recipeIds,
      )
    : ([[]] as [RowDataPacket[]]);

  const linesByRecipeId = new Map<string, RecipeLineInput[]>();
  for (const row of lineRows as any[]) {
    const rid = String(row.recipe_id);
    const list = linesByRecipeId.get(rid) || [];
    list.push({
      inventoryItemId: String(row.inventory_item_id),
      quantityPerServing: Number(row.amount || 0),
      unit: String(row.unit || "unit"),
      wastePercent: Number(row.waste_percent || 0),
      ingredientName: row.ingredient_name ? String(row.ingredient_name) : undefined,
    });
    linesByRecipeId.set(rid, list);
  }

  const seenMenuIds = new Set<string>();
  const recipes: MenuRecipeRecord[] = [];
  for (const r of recipeRows as any[]) {
    const menuItemId = String(r.menu_item_id);
    if (seenMenuIds.has(menuItemId)) continue;
    seenMenuIds.add(menuItemId);
    recipes.push({
      id: String(r.id),
      menuItemId,
      yieldQuantity: 1,
      wastePercent: Number(r.waste_percent || 0),
      active: Boolean(r.active),
      lines: linesByRecipeId.get(String(r.id)) || [],
    });
  }

  const [openLineRows] = await connection.execute<RowDataPacket[]>(
    `SELECT oi.menu_item_id, oi.quantity, oi.recipe_deducted_at, oi.recipe_snapshot_json
     FROM cafe_order_items oi
     JOIN cafe_orders o ON o.id = oi.order_id
     WHERE o.status IN (${occupiedTableStates.map(() => "?").join(",")})
       AND oi.recipe_deducted_at IS NULL`,
    occupiedTableStates,
  );
  const reservedOrderLines: ReservedOrderLineInput[] = (openLineRows as any[]).map((row) => {
    const snapshot = fromJson<any>(row.recipe_snapshot_json, null);
    let snapshotLines: RecipeLineInput[] | null = null;
    if (snapshot && Array.isArray(snapshot.ingredients)) {
      snapshotLines = snapshot.ingredients.map((ing: any) => ({
        inventoryItemId: String(ing.inventoryItemId),
        quantityPerServing: Number(ing.amountMilli || 0) / 1000,
        unit: String(ing.stockUnit || ing.recipeUnit || "unit"),
        wastePercent: Number(ing.wastePercent || 0),
        ingredientName: ing.name ? String(ing.name) : undefined,
      }));
    }
    return {
      menuItemId: String(row.menu_item_id),
      quantity: Number(row.quantity || 0),
      recipeDeductedAt: row.recipe_deducted_at ?? null,
      recipeSnapshotLines: snapshotLines,
      recipeYield: 1,
      recipeWastePercent: snapshotLines ? 0 : undefined,
    };
  });

  const stockCalc = calculateMenuStockAvailability({
    menuItems,
    inventoryItems,
    recipes,
    reservedOrderLines,
  });

  const [movementRows] = await connection.execute<RowDataPacket[]>(
    "SELECT id,item_id,movement_type,delta_milli,created_at,reason FROM inventory_movements WHERE movement_type IN ('waste','damage') ORDER BY created_at DESC LIMIT 500",
  );
  const movements: InventoryMovementRecord[] = (movementRows as any[]).map((m) => ({
    id: String(m.id),
    inventoryItemId: String(m.item_id),
    movementType: String(m.movement_type),
    quantityDelta: Number(m.delta_milli || 0) / 1000,
    createdAt: m.created_at,
    note: m.reason ?? null,
  }));

  const [soldRows] = await connection.execute<RowDataPacket[]>(
    `SELECT oi.menu_item_id, SUM(oi.quantity)::int AS qty
     FROM cafe_order_items oi
     JOIN cafe_orders o ON o.id = oi.order_id
     WHERE o.status = 'paid' AND COALESCE(o.settled_at, o.created_at) >= CURRENT_DATE - INTERVAL '7 days'
     GROUP BY oi.menu_item_id`,
  );
  const soldLines = (soldRows as any[]).map((r) => ({
    menuItemId: String(r.menu_item_id),
    quantity: Number(r.qty || 0),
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
}

cafeRouter.get("/api/cafe/stock-status", cafeUser, async (_req, res, next) => {
  try {
    const payload = await buildCafeStockStatusPayload(pool as unknown as PoolConnection);
    return res.json(payload);
  } catch (error) {
    return next(error);
  }
});

cafeRouter.post("/api/cafe/ai-insights", cafeUser, async (req, res, next) => {
  try {
    await ensureCafeTableColumns();
    const lang = req.body?.lang === "ar" ? "ar" : "en";
    const [pricingRows] = await pool.execute<RowDataPacket[]>(
      "SELECT currency FROM pricing_config WHERE id=1",
    );
    const currency = String((pricingRows as any[])[0]?.currency || "EGP");
    const [tableRows] = await pool.execute<RowDataPacket[]>(
      `SELECT t.id,t.reserved,t.status_override,
       (SELECT o.status FROM cafe_orders o WHERE o.table_id=t.id AND o.status IN (${occupiedTableStates.map(() => "?").join(",")}) LIMIT 1) AS active_status
       FROM cafe_tables t WHERE t.active=TRUE`,
      occupiedTableStates,
    );
    let occupied = 0;
    let free = 0;
    let reserved = 0;
    let cleaning = 0;
    let unavailable = 0;
    for (const row of tableRows as any[]) {
      if (row.active_status) occupied += 1;
      else if (row.status_override === "unavailable") unavailable += 1;
      else if (row.status_override === "cleaning") cleaning += 1;
      else if (row.status_override === "reserved" || row.reserved) reserved += 1;
      else free += 1;
    }

    const [shiftRows] = await pool.execute<RowDataPacket[]>(
      "SELECT * FROM shifts WHERE area='cafe' AND status='open' ORDER BY opened_at DESC LIMIT 1",
    );
    const openShift = (shiftRows as any[])[0] || null;
    const [todayOrderRows] = await pool.execute<RowDataPacket[]>(
      `SELECT o.id,o.status,o.total_minor,o.paid_minor
       FROM cafe_orders o
       WHERE o.created_at >= CURRENT_DATE OR o.status IN (${occupiedTableStates.map(() => "?").join(",")})`,
      occupiedTableStates,
    );
    const activeCount = (todayOrderRows as any[]).filter((o) =>
      occupiedTableStates.includes(String(o.status)),
    ).length;
    const paidToday = (todayOrderRows as any[]).filter((o) => o.status === "paid");
    const paidTodayRevenueMinor = paidToday.reduce(
      (sum, o) => sum + Number(o.total_minor || 0),
      0,
    );
    const [topItemRows] = await pool.execute<RowDataPacket[]>(
      `SELECT oi.name_snapshot AS name, SUM(oi.quantity)::int AS qty, SUM(oi.line_minor)::bigint AS rev
       FROM cafe_order_items oi
       JOIN cafe_orders o ON o.id=oi.order_id
       WHERE o.status IN ('paid','open','sent','preparing','ready','served')
         AND o.created_at >= CURRENT_DATE - INTERVAL '1 day'
       GROUP BY oi.name_snapshot
       ORDER BY qty DESC
       LIMIT 5`,
    );

    const stockStatus = await buildCafeStockStatusPayload(pool as unknown as PoolConnection);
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
      currency,
      shift: openShift
        ? {
            status: String(openShift.status),
            openedAt: openShift.opened_at ?? null,
            invoiceCount: paidToday.length,
            openOrderCount: activeCount,
            grossSalesMinor: paidTodayRevenueMinor,
            netSalesMinor: paidTodayRevenueMinor,
            totalRefundsMinor: 0,
          }
        : null,
      tables: {
        total: (tableRows as any[]).length,
        occupied,
        free,
        reserved,
        cleaning,
        unavailable,
      },
      orders: {
        activeCount,
        paidTodayCount: paidToday.length,
        paidTodayRevenueMinor,
        averageTicketMinor: paidToday.length ? Math.round(paidTodayRevenueMinor / paidToday.length) : 0,
        topItems: (topItemRows as any[]).map((r) => ({
          name: String(r.name),
          quantity: Number(r.qty || 0),
          revenueMinor: Number(r.rev || 0),
        })),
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

    const insights = await generateCafeAiInsights(snapshot);
    return res.json({ insights, snapshot });
  } catch (error: any) {
    if (error instanceof CafeAiInsightsError) {
      return res.status(error.status).json({ error: error.code, message: error.message });
    }
    return next(error);
  }
});

