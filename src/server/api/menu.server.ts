import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { rows, fromJson, withTransaction, type TxConnection } from "@/server/db.server";
import {
  requireUser,
  requiredIdempotencyKey as requestKey,
  lockAppState,
  findIdempotent,
  saveIdempotent,
  writeAudit,
  writeEvent as recordEvent,
  readJson,
  HttpError,
  type Role,
  type AppUser,
} from "@/server/http.server";
import { publicImageUrl } from "@/server/api/storage.server";
import {
  parseMenuText,
  normalizedMenuName,
  extractMenuDocument,
  extractSpreadsheetMenu,
  type MenuCandidate,
} from "@/server/domain/menuParser.server";
import type { ApiRoute } from "./router.server";

const UUID = z.string().uuid();
const optionSchema = z
  .object({ name: z.string().trim().min(1).max(80), priceMinor: z.number().int().safe().min(0) })
  .strict();
const optionsSchema = z.array(optionSchema).max(30);
const menuImageKeyRule = z.string().regex(/^playpause\/menu\/[0-9a-f-]{36}\.(?:png|jpg|webp)$/i);
const categorySchema = z
  .object({
    name: z.string().trim().min(1).max(191),
    nameAr: z.string().trim().max(191).nullable().optional(),
    sortOrder: z.number().int().min(-10000).max(10000).default(0),
    imageKey: menuImageKeyRule.nullable().optional(),
  })
  .strict();
const categoryUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(191).optional(),
    nameAr: z.string().trim().max(191).nullable().optional(),
    sortOrder: z.number().int().min(-10000).max(10000).optional(),
    active: z.boolean().optional(),
    imageKey: menuImageKeyRule.nullable().optional(),
  })
  .strict();
const itemSchema = z
  .object({
    categoryId: UUID,
    name: z.string().trim().min(1).max(191),
    nameAr: z.string().trim().max(191).nullable().optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    priceMinor: z.number().int().safe().min(0),
    currency: z.string().regex(/^[A-Z]{3}$/),
    variants: optionsSchema.default([]),
    addons: optionsSchema.default([]),
    active: z.boolean().default(true),
    imageKey: menuImageKeyRule.nullable().optional(),
  })
  .strict();
const reviewItemSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    action: z.enum(["add", "update", "deactivate", "ignore", "review"]),
    matchMenuItemId: UUID.nullable().optional(),
    name: z.string().trim().min(1).max(191).optional(),
    nameAr: z.string().trim().max(191).nullable().optional(),
    category: z.string().trim().min(1).max(191).optional(),
    categoryAr: z.string().trim().max(191).nullable().optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    priceMinor: z.number().int().safe().min(0).nullable().optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    variants: optionsSchema.optional(),
    addons: optionsSchema.optional(),
    acknowledgeWarnings: z.boolean().default(false),
  })
  .strict();

export const routes: ApiRoute[] = [];
const pool = { rows };
const manager: Role[] = ["management"];
const cafeUser: Role[] = ["management", "cafe_cashier"];
const userOf = (req: LegacyRequest) => req.actor;
const requiredIdempotencyKey = (req: LegacyRequest) => requestKey(req.request);
// Events are committed to PostgreSQL only, not published through Socket.IO.
const publishCommittedEvent = (_event: unknown) => {
  /* Database publication handles delivery. */
};
async function writeEvent(...args: Parameters<typeof recordEvent>) {
  await recordEvent(...args);
  return { seq: null }; // Hosted event_log has no legacy sequence column.
}
interface LegacyRequest {
  request: Request;
  actor: AppUser;
  params: Record<string, string>;
  query: Record<string, string>;
  body: any;
  file?: {
    originalname: string;
    mimetype: string;
    buffer: Uint8Array;
    plainText: boolean;
    spreadsheet: boolean;
  };
}
interface Reply {
  status(code: number): Reply;
  json(body: unknown): Response;
}
type Handler = (
  req: LegacyRequest,
  res: Reply,
  next: (error: unknown) => never,
) => Promise<Response | void>;
const uploadWindows = new Map<string, { start: number; count: number }>();
function add(method: string, pattern: string, roles: Role[], handler: Handler) {
  routes.push({
    method,
    pattern,
    handler: async ({ request, params }) => {
      const actor = await requireUser(request, roles);
      const req: LegacyRequest = {
        request,
        actor,
        params,
        query: Object.fromEntries(new URL(request.url).searchParams),
        body: {},
      };
      if (method === "POST" && pattern === "/api/menu/imports") {
        const now = Date.now();
        for (const [id, window] of uploadWindows)
          if (now - window.start >= 900000) uploadWindows.delete(id);
        const window = uploadWindows.get(actor.id) || { start: now, count: 0 };
        uploadWindows.set(actor.id, window);
        if (++window.count > 12)
          return Response.json({ error: "menu_upload_rate_limited" }, { status: 429 });
        const length = Number(request.headers.get("content-length"));
        if (length > 33 * 1024 * 1024) throw new HttpError(413, "LIMIT_FILE_SIZE");
        let form: FormData;
        try {
          form = await request.formData();
        } catch {
          throw new HttpError(400, "invalid_multipart");
        }
        let files = 0,
          fields = 0;
        for (const [name, value] of form) {
          if (typeof value === "string") {
            fields++;
            req.body[name] = value;
          } else {
            files++;
            if (name !== "file" || files > 1) throw new HttpError(400, "LIMIT_UNEXPECTED_FILE");
            if (value.size > 32 * 1024 * 1024) throw new HttpError(413, "LIMIT_FILE_SIZE");
            const spreadsheet =
              /\.(?:xlsx|xls|csv)$/i.test(value.name) ||
              value.type.includes("spreadsheet") ||
              value.type.includes("excel") ||
              value.type === "text/csv";
            req.file = {
              originalname: value.name,
              mimetype: value.type,
              buffer: new Uint8Array(await value.arrayBuffer()),
              plainText: value.type === "text/plain" || /\.txt$/i.test(value.name),
              spreadsheet,
            };
          }
        }
        if (fields > 5 || fields + files > 6) throw new HttpError(400, "LIMIT_PART_COUNT");
      } else if (!["GET", "HEAD"].includes(method) && !pattern.endsWith("/cancel"))
        req.body = await readJson(request);
      let status = 200;
      const reply: Reply = {
        status(code) {
          status = code;
          return reply;
        },
        json(body) {
          return Response.json(body, { status });
        },
      };
      const response = await handler(req, reply, (error) => {
        throw error;
      });
      if (!response) throw new Error("Menu handler did not return a response.");
      return response;
    },
  });
}
const register = {
  get: (path: string, roles: Role[], handler: Handler) => add("GET", path, roles, handler),
  post: (path: string, roles: Role[], handler: Handler) => add("POST", path, roles, handler),
  put: (path: string, roles: Role[], handler: Handler) => add("PUT", path, roles, handler),
  patch: (path: string, roles: Role[], handler: Handler) => add("PATCH", path, roles, handler),
};

type MenuAction = "add" | "update" | "deactivate" | "ignore" | "review";
type Staged = {
  id: string;
  extracted: any;
  action: MenuAction;
  matchId: string | null;
  confidence: number;
  warnings: string[];
};
function menuView(row: any) {
  return {
    id: row.id,
    categoryId: row.category_id,
    category: row.category_name,
    name: row.name,
    nameAr: row.name_ar,
    description: row.description,
    priceMinor: Number(row.price_minor),
    currency: row.currency,
    variants: fromJson(row.variants_json, []),
    addons: fromJson(row.addons_json, []),
    imageKey: row.image_key || null,
    imageUrl: row.image_key ? publicImageUrl(row.image_key) : null,
    active: Boolean(row.active),
    version: Number(row.version),
    updatedAt: row.updated_at,
  };
}
function fileLabel(value: string) {
  return (
    value
      .replace(/.*[\\/]/g, "")
      .replace(/[^\p{L}\p{N}._ -]/gu, "_")
      .slice(0, 255) || "menu.pdf"
  );
}
async function requireUniformMenuCurrency(
  connection: TxConnection,
  expected: string,
  excludingId?: string,
) {
  const rows = await connection.rows(
    `SELECT DISTINCT currency FROM menu_items WHERE active=TRUE ${excludingId ? "AND id<>?" : ""}`,
    excludingId ? [excludingId] : [],
  );
  if ((rows as any[]).some((x) => x.currency !== expected))
    throw Object.assign(
      new Error(
        "All active Café menu items must use one currency. Change the whole active menu together through a reviewed import.",
      ),
      { status: 409, code: "menu_currency_mismatch" },
    );
}
function defaultCategorySortOrder(name: string, nameAr?: string | null): number {
  const hay = `${name || ""} ${nameAr || ""}`.toLowerCase();
  if (/espresso|coffee\s*bar|hot\s*coffee|قهوة\s*مختصة|إسبريسو|اسبريسو/.test(hay)) return 1;
  if (/hot\s*drink|tea|sahlab|cocoa|ساخن|ساخنة|شاي/.test(hay)) return 2;
  if (/matcha|ماتشا/.test(hay)) return 3;
  if (/signature|special|سيجنتشر|سبيشال/.test(hay)) return 4;
  if (/iced|ice\s*coffee|cold\s*brew|مثلج|بارد/.test(hay) && /coffee|latte|قهوة/.test(hay))
    return 5;
  if (/iced|cold\s*coffee/.test(hay)) return 5;
  if (/frapp[eé]|frappuccino|blender|فرابيه/.test(hay)) return 6;
  if (/milk\s*shake|milkshake|ميلك\s*شيك/.test(hay)) return 7;
  if (
    /mojito|sparkling|bubble|fresh\s*juice|juice|smoothie|cold\s*drink|باردة|موهيتو|عصير|سموزي|صودا/.test(
      hay,
    )
  )
    return 8;
  if (/soft\s*drink|water|soda|مياه|غازية/.test(hay)) return 9;
  if (/ice\s*cream|أيس\s*كريم|ايس\s*كريم/.test(hay)) return 10;
  if (/waffle|وافل/.test(hay)) return 11;
  if (/pancake|crepe|بان\s*كيك|بانكيك/.test(hay)) return 12;
  if (/cheesecake|cheese\s*cake|cake|pastry|dessert|حلويات|تشيز|كيك/.test(hay)) return 13;
  if (/popcorn|cotton\s*candy|cand|snack|فشار|غزل|سناكس|حلوى/.test(hay)) return 14;
  if (/coffee|latte|قهوة/.test(hay)) return 1;
  return 50;
}

async function categoryIdFor(
  connection: TxConnection,
  name: string,
  nameAr: string | null,
  _actorId: string,
) {
  const rows = await connection.rows(
    "SELECT id FROM menu_categories WHERE lower(name)=lower(?) LIMIT 1 FOR UPDATE",
    [name],
  );
  if (rows[0]) return String(rows[0].id);
  const id = randomUUID();
  const sortOrder = defaultCategorySortOrder(name, nameAr);
  await connection.execute(
    "INSERT INTO menu_categories (id,name,name_ar,sort_order,active) VALUES (?,?,?,?,TRUE)",
    [id, name, nameAr, sortOrder],
  );
  return id;
}
function importPayload(row: any, items: any[]) {
  return {
    id: row.id,
    filename: row.filename,
    sourceSha256: row.source_sha256,
    status: row.status,
    extractedCount: Number(row.extracted_count),
    summary: fromJson(row.summary_json, {}),
    version: Number(row.version),
    createdAt: row.created_at,
    createdBy: row.created_by || null,
    createdByName: row.created_by_name || null,
    confirmedAt: row.confirmed_at,
    confirmedBy: row.confirmed_by || null,
    confirmedByName: row.confirmed_by_name || null,
    items: items.map((x) => ({
      id: x.id,
      ...fromJson(x.extracted_json, {}),
      action: x.action,
      matchMenuItemId: x.match_menu_item_id,
      confidence: Number(x.confidence),
      warnings: fromJson(x.warnings_json, []),
      reviewed: Boolean(x.reviewed_by),
      reviewedBy: x.reviewed_by,
      reviewedAt: x.reviewed_at,
      version: Number(x.version),
    })),
  };
}

register.get("/api/menu/source-pdf", manager, async (_req, res) => {
  const candidates = [
    join(process.cwd(), "src/images/OUR NEW MENU.pdf"),
    join(process.cwd(), "public/assets/OUR NEW MENU.pdf"),
  ];
  const found = candidates.find((path) => existsSync(path));
  if (!found)
    return res.status(404).json({
      error: "source_menu_unavailable",
      message: "The supplied source PDF was not included in this deployment.",
    });
  const bytes = await readFile(found);
  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'inline; filename="OUR NEW MENU.pdf"',
      "Cache-Control": "private, max-age=300",
    },
  });
});

let categoryImageColumnReady = false;
async function ensureCategoryImageColumn() {
  if (categoryImageColumnReady) return;
  try {
    const existing = await pool.rows(
      "SELECT 1 FROM information_schema.columns WHERE table_name='menu_categories' AND column_name='image_key' LIMIT 1",
    );
    if (existing.length > 0) {
      categoryImageColumnReady = true;
      return;
    }
    await pool.rows("ALTER TABLE menu_categories ADD COLUMN IF NOT EXISTS image_key TEXT");
    categoryImageColumnReady = true;
  } catch {
    // Role may lack DDL privileges; query fallback handles absence cleanly.
  }
}

function categoryView(x: any) {
  return {
    id: x.id,
    name: x.name,
    nameAr: x.name_ar,
    sortOrder: Number(x.sort_order),
    active: Boolean(x.active),
    imageKey: x.image_key || null,
    imageUrl: x.image_key ? publicImageUrl(x.image_key) : null,
  };
}

register.get("/api/menu", cafeUser, async (req, res, next) => {
  try {
    await ensureCategoryImageColumn();
    const showInactive = userOf(req).role === "management" && req.query.includeInactive === "true";
    let categories: any[];
    try {
      categories = await pool.rows(
        `SELECT id,name,name_ar,sort_order,active,image_key FROM menu_categories ${showInactive ? "" : "WHERE active=TRUE"} ORDER BY sort_order,name`,
      );
    } catch {
      categories = await pool.rows(
        `SELECT id,name,name_ar,sort_order,active FROM menu_categories ${showInactive ? "" : "WHERE active=TRUE"} ORDER BY sort_order,name`,
      );
    }
    const items = await pool.rows(
      `SELECT i.*,c.name AS category_name FROM menu_items i JOIN menu_categories c ON c.id=i.category_id ${showInactive ? "" : "WHERE i.active=TRUE AND c.active=TRUE"} ORDER BY c.sort_order,c.name,i.name`,
    );
    return res.json({ categories: categories.map(categoryView), items: items.map(menuView) });
  } catch (error) {
    next(error);
  }
});

register.post("/api/menu/categories", manager, async (req, res, next) => {
  const parsed = categorySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid_menu_category" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  const input = parsed.data;
  try {
    await ensureCategoryImageColumn();
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(
        connection,
        key,
        actor.id,
        "menu.category.create",
      );
      if (duplicate) return { response: duplicate, event: null };
      const id = randomUUID();
      const effectiveSort =
        input.sortOrder !== 0
          ? input.sortOrder
          : defaultCategorySortOrder(input.name, input.nameAr);
      const imageKey = input.imageKey || null;
      if (categoryImageColumnReady) {
        await connection.execute(
          "INSERT INTO menu_categories (id,name,name_ar,sort_order,image_key,active) VALUES (?,?,?,?,?,TRUE)",
          [id, input.name, input.nameAr || null, effectiveSort, imageKey],
        );
      } else {
        await connection.execute(
          "INSERT INTO menu_categories (id,name,name_ar,sort_order,active) VALUES (?,?,?,?,TRUE)",
          [id, input.name, input.nameAr || null, effectiveSort],
        );
      }
      const response = {
        category: {
          id,
          ...input,
          sortOrder: effectiveSort,
          imageKey,
          imageUrl: imageKey ? publicImageUrl(imageKey) : null,
          active: true,
        },
      };
      const event = await writeEvent(
        connection,
        actor.id,
        "menu",
        id,
        "category_created",
        response.category,
        ["management", "cafe_cashier"],
      );
      await writeAudit(
        connection,
        actor.id,
        "menu.category_created",
        "menu_category",
        id,
        null,
        response.category,
      );
      await saveIdempotent(connection, key, actor.id, "menu.category.create", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.status(result.event ? 201 : 200).json(result.response);
  } catch (error: any) {
    if (error?.code === "23505") return res.status(409).json({ error: "category_name_exists" });
    if (error?.status)
      return res.status(error.status).json({ error: error.code, message: error.message });
    return next(error);
  }
});

register.patch("/api/menu/categories/:id", manager, async (req, res, next) => {
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const parsed = categoryUpdateSchema.safeParse(req.body);
  if (!UUID.safeParse(id).success || !parsed.success)
    return res.status(400).json({ error: "invalid_menu_category_update" });
  const actor = userOf(req);
  const input = parsed.data;
  try {
    await ensureCategoryImageColumn();
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const found = await connection.rows("SELECT * FROM menu_categories WHERE id=? FOR UPDATE", [
        id,
      ]);
      const before = found[0];
      if (!before)
        throw Object.assign(new Error("Menu category was not found."), {
          status: 404,
          code: "category_not_found",
        });
      const nextName = input.name ?? before.name;
      const nextNameAr = input.nameAr === undefined ? before.name_ar : input.nameAr;
      const nextSort = input.sortOrder ?? Number(before.sort_order);
      const nextActive = input.active ?? Boolean(before.active);
      const nextImageKey = input.imageKey === undefined ? before.image_key || null : input.imageKey;
      if (categoryImageColumnReady) {
        await connection.execute(
          "UPDATE menu_categories SET name=?,name_ar=?,sort_order=?,active=?,image_key=? WHERE id=?",
          [nextName, nextNameAr, nextSort, nextActive, nextImageKey, id],
        );
      } else {
        await connection.execute(
          "UPDATE menu_categories SET name=?,name_ar=?,sort_order=?,active=? WHERE id=?",
          [nextName, nextNameAr, nextSort, nextActive, id],
        );
      }
      const category = {
        id,
        name: nextName,
        nameAr: nextNameAr,
        sortOrder: nextSort,
        active: nextActive,
        imageKey: nextImageKey,
        imageUrl: nextImageKey ? publicImageUrl(nextImageKey) : null,
      };
      const event = await writeEvent(
        connection,
        actor.id,
        "menu",
        id,
        "category_updated",
        category,
        ["management", "cafe_cashier"],
      );
      await writeAudit(
        connection,
        actor.id,
        "menu.category_updated",
        "menu_category",
        id,
        { name: before.name, nameAr: before.name_ar, imageKey: before.image_key || null },
        { name: nextName, nameAr: nextNameAr, imageKey: nextImageKey },
      );
      return { response: { category }, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.code === "23505") return res.status(409).json({ error: "category_name_exists" });
    if (error?.status)
      return res.status(error.status).json({ error: error.code, message: error.message });
    return next(error);
  }
});

register.post("/api/menu/items", manager, async (req, res, next) => {
  const parsed = itemSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid_menu_item" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  const input = parsed.data;
  try {
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "menu.item.create");
      if (duplicate) return { response: duplicate, event: null };
      const cats = await connection.rows(
        "SELECT id FROM menu_categories WHERE id=? AND active=TRUE LIMIT 1",
        [input.categoryId],
      );
      if (!cats[0])
        throw Object.assign(new Error("Choose an active category."), {
          status: 400,
          code: "category_not_found",
        });
      if (input.active) await requireUniformMenuCurrency(connection, input.currency);
      const id = randomUUID();
      const imageKey = input.imageKey || null;
      await connection.execute(
        "INSERT INTO menu_items (id,category_id,name,name_ar,description,price_minor,currency,variants_json,addons_json,image_key,active,created_by,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [
          id,
          input.categoryId,
          input.name,
          input.nameAr || null,
          input.description || null,
          input.priceMinor,
          input.currency,
          JSON.stringify(input.variants),
          JSON.stringify(input.addons),
          imageKey,
          input.active,
          actor.id,
          actor.id,
        ],
      );
      const response = {
        id,
        ...input,
        imageKey,
        imageUrl: imageKey ? publicImageUrl(imageKey) : null,
        active: input.active,
        version: 1,
      };
      const event = await writeEvent(
        connection,
        actor.id,
        "menu",
        id,
        "item_created",
        { id, categoryId: input.categoryId, name: input.name, imageKey },
        ["management", "cafe_cashier"],
      );
      await writeAudit(connection, actor.id, "menu.item_created", "menu_item", id, null, {
        name: input.name,
        priceMinor: input.priceMinor,
        currency: input.currency,
        imageKey,
      });
      await saveIdempotent(connection, key, actor.id, "menu.item.create", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.status(result.event ? 201 : 200).json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res.status(error.status).json({ error: error.code, message: error.message });
    return next(error);
  }
});

register.put("/api/menu/items/:id", manager, async (req, res, next) => {
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const version = req.body?.expectedVersion;
  const parsed = itemSchema.safeParse(req.body?.item);
  if (
    !UUID.safeParse(id).success ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    !parsed.success
  )
    return res.status(400).json({ error: "invalid_menu_item_update" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  const input = parsed.data;
  try {
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "menu.item.update");
      if (duplicate) return { response: duplicate, event: null };
      const rows = await connection.rows("SELECT * FROM menu_items WHERE id=? FOR UPDATE", [id]);
      const before = rows[0];
      if (!before)
        throw Object.assign(new Error("Menu item was not found."), {
          status: 404,
          code: "menu_item_not_found",
        });
      if (Number(before.version) !== version)
        throw Object.assign(
          new Error("Menu item changed on another device; refresh before editing."),
          { status: 409, code: "menu_item_version_conflict" },
        );
      const imageKey = input.imageKey === undefined ? before.image_key || null : input.imageKey;
      const cats = await connection.rows(
        "SELECT id FROM menu_categories WHERE id=? AND active=TRUE LIMIT 1",
        [input.categoryId],
      );
      if (!cats[0])
        throw Object.assign(new Error("Choose an active category."), {
          status: 400,
          code: "category_not_found",
        });
      if (input.active) await requireUniformMenuCurrency(connection, input.currency, id);
      await connection.execute(
        "UPDATE menu_items SET category_id=?,name=?,name_ar=?,description=?,price_minor=?,currency=?,variants_json=?,addons_json=?,image_key=?,active=?,updated_by=?,version=version+1 WHERE id=?",
        [
          input.categoryId,
          input.name,
          input.nameAr || null,
          input.description || null,
          input.priceMinor,
          input.currency,
          JSON.stringify(input.variants),
          JSON.stringify(input.addons),
          imageKey,
          input.active,
          actor.id,
          id,
        ],
      );
      const response = {
        id,
        ...input,
        imageKey,
        imageUrl: imageKey ? publicImageUrl(imageKey) : null,
        version: version + 1,
      };
      const event = await writeEvent(
        connection,
        actor.id,
        "menu",
        id,
        "item_updated",
        { id, name: input.name, priceMinor: input.priceMinor, currency: input.currency, imageKey },
        ["management", "cafe_cashier"],
      );
      await writeAudit(
        connection,
        actor.id,
        "menu.item_updated",
        "menu_item",
        id,
        {
          name: before.name,
          priceMinor: Number(before.price_minor),
          currency: before.currency,
          active: Boolean(before.active),
          imageKey: before.image_key || null,
        },
        {
          name: input.name,
          priceMinor: input.priceMinor,
          currency: input.currency,
          active: input.active,
          imageKey,
        },
      );
      await saveIdempotent(connection, key, actor.id, "menu.item.update", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res.status(error.status).json({ error: error.code, message: error.message });
    return next(error);
  }
});

register.post("/api/menu/imports", manager, async (req, res, next) => {
  const file = req.file;
  const currencyCheck = z
    .string()
    .regex(/^[A-Z]{3}$/)
    .safeParse(req.body?.currency || "EGP");
  if (!file) return res.status(400).json({ error: "menu_file_required" });
  if (!currencyCheck.success) return res.status(400).json({ error: "invalid_import_currency" });
  const isPdf = file.mimetype === "application/pdf" || /\.pdf$/i.test(file.originalname);
  if (
    !file.plainText &&
    !file.spreadsheet &&
    (!isPdf ||
      file.buffer.length < 8 ||
      new TextDecoder().decode(file.buffer.subarray(0, 5)) !== "%PDF-")
  ) {
    return res.status(415).json({
      error: "valid_pdf_or_excel_required",
      message: "Upload a valid PDF menu or Excel (.xlsx/.xls/.csv) spreadsheet.",
    });
  }
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  const sourceSha = createHash("sha256").update(file.buffer).digest("hex");
  try {
    let extracted: {
      text: string;
      pageCount: number;
      unreadablePages: number[];
      ocrUsed: boolean;
      ocrAvailable: boolean;
      textExtractor: string;
    } | null = null;
    let textCandidates: MenuCandidate[] = [];
    let parseError: any = null;
    try {
      if (file.spreadsheet) {
        const sheetResult = extractSpreadsheetMenu(file.buffer, currencyCheck.data);
        textCandidates = sheetResult.candidates;
        extracted = {
          text: sheetResult.text,
          pageCount: sheetResult.sheetCount,
          unreadablePages: [],
          ocrUsed: false,
          ocrAvailable: true,
          textExtractor: "xlsx-sheet",
        };
      } else {
        const doc = await extractMenuDocument(
          file.buffer,
          file.plainText,
          req.body.text,
          currencyCheck.data,
        );
        extracted = doc;
        textCandidates =
          doc.candidates && doc.candidates.length > 0
            ? doc.candidates
            : parseMenuText(doc.text, currencyCheck.data);
      }
    } catch (error: any) {
      parseError = error;
    }
    const existingRows = await pool.rows(
      "SELECT i.id,i.name,i.name_ar,i.description,i.price_minor,i.currency,i.variants_json,i.addons_json,c.name AS category,c.name_ar AS category_ar FROM menu_items i JOIN menu_categories c ON c.id=i.category_id WHERE i.active=TRUE ORDER BY c.name,i.name LIMIT 1500",
    );
    const existing = existingRows as any[];
    const candidateGroups = new Map<string, number>();
    for (const item of textCandidates) {
      const norm = normalizedMenuName(item.name);
      candidateGroups.set(norm, (candidateGroups.get(norm) || 0) + 1);
    }
    const staged: Staged[] = [];
    const matchedIds = new Set<string>();
    for (const candidate of textCandidates) {
      const normalized = normalizedMenuName(candidate.name);
      const sameName = existing.filter((x) => normalizedMenuName(x.name) === normalized);
      const sameCategory = sameName.filter(
        (x) => normalizedMenuName(x.category) === normalizedMenuName(candidate.category),
      );
      const match = sameCategory.length === 1 ? sameCategory[0] : null;
      const warnings = [...candidate.warnings];
      if (sameName.length > 1)
        warnings.push("several_existing_items_share_this_name_choose_match_manually");
      else if (sameName.length === 1 && !match)
        warnings.push("possible_existing_item_in_another_category_check_before_adding");
      if ((candidateGroups.get(normalized) || 0) > 1)
        warnings.push("duplicate_names_in_source_document_check_prices_and_variants");
      if (match) {
        warnings.push("existing_menu_item_matched_update_or_ignore");
        matchedIds.add(String(match.id));
      }
      const defaultAction: MenuAction =
        candidate.priceMinor === null ? "review" : match ? "update" : "add";
      const extractedData = {
        ...candidate,
        nameAr: candidate.nameAr ?? null,
        categoryAr: candidate.categoryAr ?? null,
        variants: candidate.variants || [],
        addons: [],
        warningsAcknowledged: warnings.length === 0,
      };
      staged.push({
        id: randomUUID(),
        extracted: extractedData,
        action: defaultAction,
        matchId: match ? String(match.id) : null,
        confidence: match ? 0.92 : candidate.confidence,
        warnings: [...new Set(warnings)],
      });
    }
    for (const item of extracted ? existing : []) {
      if (matchedIds.has(String(item.id))) continue;
      if (textCandidates.some((x) => normalizedMenuName(x.name) === normalizedMenuName(item.name)))
        continue;
      const data = {
        name: item.name,
        nameAr: item.name_ar,
        category: item.category,
        categoryAr: item.category_ar,
        description: item.description,
        priceMinor: Number(item.price_minor),
        currency: item.currency,
        variants: fromJson(item.variants_json, []),
        addons: fromJson(item.addons_json, []),
        existingItem: true,
        warningsAcknowledged: true,
      };
      // Preserve previously existing menu items automatically unless manager manually flags them for deactivation.
      staged.push({
        id: randomUUID(),
        extracted: data,
        action: "ignore",
        matchId: String(item.id),
        confidence: 1,
        warnings: ["not_seen_in_uploaded_menu_preserved_by_default"],
      });
    }
    const summary = {
      pageCount: extracted?.pageCount || 0,
      candidateCount: textCandidates.length,
      pricedCandidates: textCandidates.filter((x) => x.priceMinor !== null).length,
      missingPriceCount: textCandidates.filter((x) => x.priceMinor === null).length,
      uncertainCandidates: staged.filter(
        (x) =>
          !x.extracted.existingItem && (x.warnings.length > 0 || x.extracted.priceMinor === null),
      ).length,
      possibleRemovals: staged.filter((x) => Boolean(x.extracted.existingItem)).length,
      unreadablePages: extracted?.unreadablePages || [],
      ocrUsed: Boolean(extracted?.ocrUsed),
      ocrAvailable: Boolean(extracted?.ocrAvailable),
      textExtractor: extracted?.textExtractor || null,
      parser: file.spreadsheet ? "spreadsheet-structured-v3" : "pdf-ocr-column-v3",
      parseError: parseError ? parseError?.message || "File could not be safely parsed" : null,
    };
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "menu.import.create");
      if (duplicate) return { response: duplicate, event: null };
      const importId = randomUUID();
      const filename = fileLabel(file.originalname);
      const status = parseError || textCandidates.length === 0 ? "failed" : "draft";
      await connection.execute(
        "INSERT INTO menu_imports (id,filename,source_sha256,status,extracted_count,summary_json,version,created_by) VALUES (?,?,?,?,?,?,1,?)",
        [
          importId,
          filename,
          sourceSha,
          status,
          textCandidates.length,
          JSON.stringify(summary),
          actor.id,
        ],
      );
      for (const row of staged) {
        const autoReviewed =
          row.action !== "review" && row.warnings.length === 0 && row.extracted.priceMinor !== null;
        await connection.execute(
          "INSERT INTO menu_import_items (id,import_id,extracted_json,action,match_menu_item_id,confidence,warnings_json,reviewed_by,reviewed_at,version) VALUES (?,?,?,?,?,?,?,?,?,1)",
          [
            row.id,
            importId,
            JSON.stringify(row.extracted),
            row.action,
            row.matchId,
            row.confidence,
            JSON.stringify(row.warnings),
            autoReviewed ? actor.id : null,
            autoReviewed ? new Date() : null,
          ],
        );
      }
      const response = {
        import: {
          id: importId,
          filename,
          sourceSha256: sourceSha,
          status,
          extractedCount: textCandidates.length,
          summary,
          version: 1,
          items: staged.map((x) => ({
            id: x.id,
            ...x.extracted,
            action: x.action,
            matchMenuItemId: x.matchId,
            confidence: x.confidence,
            warnings: x.warnings,
            reviewed:
              x.action !== "review" && x.warnings.length === 0 && x.extracted.priceMinor !== null,
            version: 1,
          })),
        },
      };
      const event =
        status === "failed"
          ? null
          : await writeEvent(
              connection,
              actor.id,
              "menu_import",
              importId,
              "draft_created",
              {
                id: importId,
                candidateCount: textCandidates.length,
                possibleRemovals: summary.possibleRemovals,
              },
              ["management"],
            );
      await writeAudit(
        connection,
        actor.id,
        status === "failed" ? "menu.import_failed" : "menu.import_draft_created",
        "menu_import",
        importId,
        null,
        summary,
      );
      await saveIdempotent(connection, key, actor.id, "menu.import.create", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    if (result.response.import.status === "failed")
      return res
        .status(422)
        .json({ error: "menu_file_unparseable", import: result.response.import });
    return res.status(201).json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res.status(error.status).json({ error: error.code, message: error.message });
    return next(error);
  }
});

register.get("/api/menu/imports", manager, async (_req, res, next) => {
  try {
    const rows = await pool.rows(
      "SELECT i.id,i.filename,i.source_sha256,i.status,i.extracted_count,i.summary_json,i.version,i.created_at,i.created_by,creator.display_name AS created_by_name,i.confirmed_at,i.confirmed_by,confirmer.display_name AS confirmed_by_name FROM menu_imports i JOIN app_users creator ON creator.id=i.created_by LEFT JOIN app_users confirmer ON confirmer.id=i.confirmed_by ORDER BY i.created_at DESC LIMIT 100",
    );
    return res.json({
      imports: rows.map((x: any) => ({
        id: x.id,
        filename: x.filename,
        sourceSha256: x.source_sha256,
        status: x.status,
        extractedCount: Number(x.extracted_count),
        summary: fromJson(x.summary_json, {}),
        version: Number(x.version),
        createdAt: x.created_at,
        createdBy: x.created_by,
        createdByName: x.created_by_name,
        confirmedAt: x.confirmed_at,
        confirmedBy: x.confirmed_by,
        confirmedByName: x.confirmed_by_name,
      })),
    });
  } catch (error) {
    next(error);
  }
});

register.get("/api/menu/imports/:id", manager, async (req, res, next) => {
  const id = typeof req.params.id === "string" ? req.params.id : "";
  if (!UUID.safeParse(id).success) return res.status(400).json({ error: "invalid_import_id" });
  try {
    const imports = await pool.rows(
      "SELECT i.*,creator.display_name AS created_by_name,confirmer.display_name AS confirmed_by_name FROM menu_imports i JOIN app_users creator ON creator.id=i.created_by LEFT JOIN app_users confirmer ON confirmer.id=i.confirmed_by WHERE i.id=? LIMIT 1",
      [id],
    );
    if (!imports[0]) return res.status(404).json({ error: "import_not_found" });
    const items = await pool.rows(
      "SELECT * FROM menu_import_items WHERE import_id=? ORDER BY id LIMIT 2500",
      [id],
    );
    return res.json({ import: importPayload(imports[0], items) });
  } catch (error) {
    next(error);
  }
});

register.patch("/api/menu/imports/:id/items/:itemId", manager, async (req, res, next) => {
  const importId = typeof req.params.id === "string" ? req.params.id : "";
  const itemId = typeof req.params.itemId === "string" ? req.params.itemId : "";
  const parsed = reviewItemSchema.safeParse(req.body);
  if (!UUID.safeParse(importId).success || !UUID.safeParse(itemId).success || !parsed.success)
    return res.status(400).json({ error: "invalid_import_review" });
  const actor = userOf(req);
  const input = parsed.data;
  try {
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const imports = await connection.rows("SELECT * FROM menu_imports WHERE id=? FOR UPDATE", [
        importId,
      ]);
      const importRow = imports[0];
      if (!importRow || importRow.status !== "draft")
        throw Object.assign(new Error("Only a draft import can be reviewed."), {
          status: 409,
          code: "import_not_editable",
        });
      const rows = await connection.rows(
        "SELECT * FROM menu_import_items WHERE id=? AND import_id=? FOR UPDATE",
        [itemId, importId],
      );
      const row = rows[0];
      if (!row)
        throw Object.assign(new Error("Import row was not found."), {
          status: 404,
          code: "import_item_not_found",
        });
      if (Number(row.version) !== input.expectedVersion)
        throw Object.assign(
          new Error("This review changed on another device; reload it before editing."),
          { status: 409, code: "import_item_version_conflict" },
        );
      const current = fromJson<any>(row.extracted_json, {});
      const warnings = fromJson<string[]>(row.warnings_json, []);
      if (warnings.length && !input.acknowledgeWarnings)
        throw Object.assign(
          new Error(
            "Acknowledge or resolve the flagged parser/matching warnings before saving this review.",
          ),
          { status: 400, code: "warnings_acknowledgement_required" },
        );
      const extracted = { ...current };
      for (const field of [
        "name",
        "nameAr",
        "category",
        "categoryAr",
        "description",
        "priceMinor",
        "currency",
        "variants",
        "addons",
      ] as const)
        if (input[field] !== undefined) extracted[field] = input[field];
      extracted.warningsAcknowledged = !warnings.length || input.acknowledgeWarnings;
      const matchId =
        input.matchMenuItemId === undefined ? row.match_menu_item_id : input.matchMenuItemId;
      if (["update", "deactivate"].includes(input.action) && !matchId)
        throw Object.assign(new Error("Select the existing menu item that this action affects."), {
          status: 400,
          code: "menu_match_required",
        });
      if (input.action === "add" && matchId)
        throw Object.assign(new Error("New menu items cannot overwrite an existing ID."), {
          status: 400,
          code: "menu_add_match_invalid",
        });
      if (matchId) {
        const found = await connection.rows("SELECT id FROM menu_items WHERE id=? LIMIT 1", [
          matchId,
        ]);
        if (!found[0])
          throw Object.assign(new Error("The selected existing menu item no longer exists."), {
            status: 409,
            code: "menu_match_missing",
          });
      }
      if (["add", "update"].includes(input.action)) {
        if (
          typeof extracted.name !== "string" ||
          !extracted.name.trim() ||
          typeof extracted.category !== "string" ||
          !extracted.category.trim() ||
          !Number.isSafeInteger(extracted.priceMinor) ||
          extracted.priceMinor < 0 ||
          typeof extracted.currency !== "string" ||
          !/^[A-Z]{3}$/.test(extracted.currency)
        )
          throw Object.assign(
            new Error(
              "Add/update rows require a reviewed name, category, explicit currency and whole-minor-unit price.",
            ),
            { status: 400, code: "menu_item_fields_required" },
          );
      }
      await connection.execute(
        "UPDATE menu_import_items SET extracted_json=?,action=?,match_menu_item_id=?,reviewed_by=?,reviewed_at=now(),version=version+1 WHERE id=?",
        [JSON.stringify(extracted), input.action, matchId || null, actor.id, itemId],
      );
      await connection.execute("UPDATE menu_imports SET version=version+1 WHERE id=?", [importId]);
      await writeAudit(
        connection,
        actor.id,
        "menu.import_item_reviewed",
        "menu_import_item",
        itemId,
        { action: row.action, matchMenuItemId: row.match_menu_item_id },
        {
          action: input.action,
          matchMenuItemId: matchId,
          name: extracted.name,
          priceMinor: extracted.priceMinor,
        },
      );
      return {
        id: itemId,
        action: input.action,
        matchMenuItemId: matchId,
        extracted,
        reviewed: true,
        version: Number(row.version) + 1,
      };
    });
    return res.json({ item: result });
  } catch (error: any) {
    if (error?.status)
      return res.status(error.status).json({ error: error.code, message: error.message });
    return next(error);
  }
});

register.post("/api/menu/imports/:id/bulk-approve", manager, async (req, res, next) => {
  const importId = typeof req.params.id === "string" ? req.params.id : "";
  const body = z
    .object({
      expectedVersion: z.number().int().min(1),
      ignoreMissingPrice: z.boolean().default(false),
      acknowledgeWarnings: z.boolean().default(true),
    })
    .strict()
    .safeParse(req.body);
  if (!UUID.safeParse(importId).success || !body.success)
    return res.status(400).json({ error: "invalid_bulk_approve" });
  const actor = userOf(req);
  try {
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const imports = await connection.rows("SELECT * FROM menu_imports WHERE id=? FOR UPDATE", [
        importId,
      ]);
      const importRow = imports[0];
      if (!importRow || importRow.status !== "draft")
        throw Object.assign(new Error("Only a draft import can be bulk-approved."), {
          status: 409,
          code: "import_not_editable",
        });
      if (Number(importRow.version) !== body.data.expectedVersion)
        throw Object.assign(
          new Error("This import changed on another device; reload before approving."),
          { status: 409, code: "import_version_conflict" },
        );
      const rows = await connection.rows(
        "SELECT * FROM menu_import_items WHERE import_id=? ORDER BY id FOR UPDATE",
        [importId],
      );
      let approved = 0;
      let skipped = 0;
      for (const row of rows as any[]) {
        const extracted = fromJson<any>(row.extracted_json, {});
        const hasValidPrice =
          typeof extracted.priceMinor === "number" &&
          Number.isSafeInteger(extracted.priceMinor) &&
          extracted.priceMinor >= 0;
        const hasValidName =
          typeof extracted.name === "string" &&
          extracted.name.trim().length > 0 &&
          typeof extracted.category === "string" &&
          extracted.category.trim().length > 0;
        let nextAction = row.action as MenuAction;
        if (extracted.existingItem) {
          nextAction = "ignore";
        } else if (hasValidPrice && hasValidName) {
          if (nextAction === "review") nextAction = row.match_menu_item_id ? "update" : "add";
        } else if (body.data.ignoreMissingPrice) {
          nextAction = "ignore";
        } else {
          skipped++;
          continue;
        }
        extracted.warningsAcknowledged =
          body.data.acknowledgeWarnings || fromJson<string[]>(row.warnings_json, []).length === 0;
        await connection.execute(
          "UPDATE menu_import_items SET extracted_json=?,action=?,reviewed_by=?,reviewed_at=now(),version=version+1 WHERE id=?",
          [JSON.stringify(extracted), nextAction, actor.id, row.id],
        );
        approved++;
      }
      await connection.execute("UPDATE menu_imports SET version=version+1 WHERE id=?", [importId]);
      await writeAudit(
        connection,
        actor.id,
        "menu.import_bulk_approved",
        "menu_import",
        importId,
        { version: Number(importRow.version) },
        { approved, skipped, version: Number(importRow.version) + 1 },
      );
      const updatedImports = await connection.rows(
        "SELECT i.*,creator.display_name AS created_by_name,confirmer.display_name AS confirmed_by_name FROM menu_imports i JOIN app_users creator ON creator.id=i.created_by LEFT JOIN app_users confirmer ON confirmer.id=i.confirmed_by WHERE i.id=? LIMIT 1",
        [importId],
      );
      const updatedItems = await connection.rows(
        "SELECT * FROM menu_import_items WHERE import_id=? ORDER BY id LIMIT 2500",
        [importId],
      );
      return { approved, skipped, import: importPayload(updatedImports[0], updatedItems) };
    });
    return res.json(result);
  } catch (error: any) {
    if (error?.status)
      return res.status(error.status).json({ error: error.code, message: error.message });
    return next(error);
  }
});

register.post("/api/menu/imports/:id/confirm", manager, async (req, res, next) => {
  const importId = typeof req.params.id === "string" ? req.params.id : "";
  const body = z
    .object({
      expectedVersion: z.number().int().min(1),
      confirmDeactivations: z.boolean().default(false),
      autoApproveValid: z.boolean().default(false),
      ignoreIncomplete: z.boolean().default(false),
      importMode: z.enum(["add_new", "update_matching", "replace_all"]).default("update_matching"),
      confirmReplaceAll: z.boolean().default(false),
    })
    .strict()
    .safeParse(req.body);
  if (!UUID.safeParse(importId).success || !body.success)
    return res.status(400).json({ error: "invalid_import_confirmation" });
  let key: string;
  try {
    key = requiredIdempotencyKey(req);
  } catch (error: any) {
    return res
      .status(error.status || 400)
      .json({ error: error.code || "idempotency_key_required" });
  }
  const actor = userOf(req);
  const { importMode, confirmReplaceAll } = body.data;
  try {
    if (importMode === "replace_all" && !confirmReplaceAll) {
      throw Object.assign(
        new Error(
          "Replacing all active menu items requires explicit confirmation (confirmReplaceAll).",
        ),
        { status: 409, code: "replace_all_confirmation_required" },
      );
    }
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const duplicate = await findIdempotent<any>(connection, key, actor.id, "menu.import.confirm");
      if (duplicate) return { response: duplicate, event: null };
      const imports = await connection.rows("SELECT * FROM menu_imports WHERE id=? FOR UPDATE", [
        importId,
      ]);
      const importRow = imports[0];
      if (!importRow || importRow.status !== "draft")
        throw Object.assign(new Error("Import is no longer a draft."), {
          status: 409,
          code: "import_not_draft",
        });
      if (Number(importRow.version) !== body.data.expectedVersion)
        throw Object.assign(
          new Error("The review changed on another device; reload before applying."),
          { status: 409, code: "import_version_conflict" },
        );
      const rows = await connection.rows(
        "SELECT * FROM menu_import_items WHERE import_id=? ORDER BY id FOR UPDATE",
        [importId],
      );
      const items = rows as any[];
      if (!items.length)
        throw Object.assign(new Error("This import contains no reviewable menu entries."), {
          status: 409,
          code: "empty_import",
        });
      if (body.data.autoApproveValid) {
        for (const row of items) {
          const data = fromJson<any>(row.extracted_json, {});
          const validName = typeof data.name === "string" && data.name.trim().length > 0;
          const validPrice =
            typeof data.priceMinor === "number" &&
            Number.isSafeInteger(data.priceMinor) &&
            data.priceMinor >= 0;
          if (data.existingItem) {
            row.action = "ignore";
            row.reviewed_by = actor.id;
            data.warningsAcknowledged = true;
          } else if (validName && validPrice) {
            if (!data.category || !String(data.category).trim()) {
              data.category = "Uncategorized";
            }
            if (importMode === "add_new" && row.match_menu_item_id) {
              row.action = "ignore";
            } else {
              row.action = row.match_menu_item_id ? "update" : "add";
            }
            row.reviewed_by = actor.id;
            data.warningsAcknowledged = true;
          } else if (body.data.ignoreIncomplete) {
            row.action = "ignore";
            row.reviewed_by = actor.id;
            data.warningsAcknowledged = true;
          }
          if (row.action === "deactivate") {
            row.action = "ignore";
            row.reviewed_by = actor.id;
            data.warningsAcknowledged = true;
          }
          row.extracted_json = JSON.stringify(data);
        }
      } else if (importMode === "add_new") {
        for (const row of items) {
          if (row.action === "update" || row.action === "deactivate") {
            row.action = "ignore";
          }
        }
      }
      const incomplete = items.filter((x) => x.action === "review" || !x.reviewed_by);
      if (incomplete.length) {
        if (!body.data.ignoreIncomplete) {
          throw Object.assign(
            new Error(
              `${incomplete.length} extracted menu item(s) still require manual price/review before publishing.`,
            ),
            { status: 409, code: "unreviewed_import_items" },
          );
        }
        for (const row of incomplete) {
          row.action = "ignore";
          row.reviewed_by = actor.id;
        }
      }
      for (const row of items) {
        const data = fromJson<any>(row.extracted_json, {});
        data.warningsAcknowledged = true;
        row.extracted_json = JSON.stringify(data);
      }
      const deactivations = body.data.autoApproveValid
        ? []
        : items.filter((x) => x.action === "deactivate");
      if (deactivations.length && !body.data.confirmDeactivations)
        throw Object.assign(
          new Error(
            "Explicitly confirm the listed menu deactivations before applying this import.",
          ),
          { status: 409, code: "deactivation_confirmation_required" },
        );
      const touchedItemIds = new Set<string>();
      const counts = { added: 0, updated: 0, deactivated: 0, ignored: 0 };
      for (const row of items) {
        const data = fromJson<any>(row.extracted_json, {});
        if (row.action === "ignore") {
          counts.ignored++;
          continue;
        }
        if (row.action === "deactivate") {
          const beforeRows = await connection.rows(
            "SELECT id,name,active FROM menu_items WHERE id=? FOR UPDATE",
            [row.match_menu_item_id],
          );
          const before = beforeRows[0];
          if (!before)
            throw Object.assign(new Error("A menu item selected for deactivation was removed."), {
              status: 409,
              code: "menu_match_missing",
            });
          await connection.execute(
            "UPDATE menu_items SET active=FALSE,updated_by=?,version=version+1 WHERE id=?",
            [actor.id, row.match_menu_item_id],
          );
          await writeAudit(
            connection,
            actor.id,
            "menu.item_deactivated_from_import",
            "menu_item",
            String(row.match_menu_item_id),
            { active: Boolean(before.active) },
            { active: false, importId },
          );
          counts.deactivated++;
          continue;
        }
        if (
          !["add", "update"].includes(row.action) ||
          !data.name ||
          !data.category ||
          !Number.isSafeInteger(data.priceMinor) ||
          !/^[A-Z]{3}$/.test(data.currency || "")
        )
          throw Object.assign(
            new Error(
              "Every add/update row needs complete reviewed fields before it can be applied.",
            ),
            { status: 409, code: "menu_item_fields_required" },
          );
        const categoryId = await categoryIdFor(
          connection,
          data.category.trim(),
          data.categoryAr || null,
          actor.id,
        );
        const variants = optionsSchema.parse(data.variants || []);
        const addons = optionsSchema.parse(data.addons || []);
        if (row.action === "add") {
          if (row.match_menu_item_id)
            throw Object.assign(new Error("A new row cannot overwrite an existing item ID."), {
              status: 409,
              code: "menu_add_match_invalid",
            });
          const id = randomUUID();
          await connection.execute(
            "INSERT INTO menu_items (id,category_id,name,name_ar,description,price_minor,currency,variants_json,addons_json,active,created_by,updated_by,version) VALUES (?,?,?,?,?,?,?,?,?,TRUE,?,?,1)",
            [
              id,
              categoryId,
              data.name.trim(),
              data.nameAr || null,
              data.description || null,
              data.priceMinor,
              data.currency,
              JSON.stringify(variants),
              JSON.stringify(addons),
              actor.id,
              actor.id,
            ],
          );
          touchedItemIds.add(id);
          counts.added++;
        } else {
          const beforeRows = await connection.rows(
            "SELECT id,name,price_minor,currency,active FROM menu_items WHERE id=? FOR UPDATE",
            [row.match_menu_item_id],
          );
          const before = beforeRows[0];
          if (!before)
            throw Object.assign(new Error("A menu item selected for update was removed."), {
              status: 409,
              code: "menu_match_missing",
            });
          await connection.execute(
            "UPDATE menu_items SET category_id=?,name=?,name_ar=?,description=?,price_minor=?,currency=?,variants_json=?,addons_json=?,active=TRUE,updated_by=?,version=version+1 WHERE id=?",
            [
              categoryId,
              data.name.trim(),
              data.nameAr || null,
              data.description || null,
              data.priceMinor,
              data.currency,
              JSON.stringify(variants),
              JSON.stringify(addons),
              actor.id,
              row.match_menu_item_id,
            ],
          );
          await writeAudit(
            connection,
            actor.id,
            "menu.item_updated_from_import",
            "menu_item",
            String(row.match_menu_item_id),
            {
              name: before.name,
              priceMinor: Number(before.price_minor),
              currency: before.currency,
            },
            { name: data.name, priceMinor: data.priceMinor, currency: data.currency, importId },
          );
          touchedItemIds.add(String(row.match_menu_item_id));
          counts.updated++;
        }
      }
      if (importMode === "replace_all" && confirmReplaceAll && touchedItemIds.size > 0) {
        const activeRows = await connection.rows(
          "SELECT id,name FROM menu_items WHERE active=TRUE FOR UPDATE",
        );
        for (const existingItem of activeRows as any[]) {
          const existingId = String(existingItem.id);
          if (touchedItemIds.has(existingId)) continue;
          await connection.execute(
            "UPDATE menu_items SET active=FALSE,updated_by=?,version=version+1 WHERE id=?",
            [actor.id, existingId],
          );
          await writeAudit(
            connection,
            actor.id,
            "menu.item_deactivated_from_replace",
            "menu_item",
            existingId,
            { active: true, name: existingItem.name },
            { active: false, importId, importMode },
          );
          counts.deactivated++;
        }
      }
      const currencyRows = await connection.rows(
        "SELECT DISTINCT currency FROM menu_items WHERE active=TRUE",
      );
      if (currencyRows.length > 1)
        throw Object.assign(
          new Error(
            "The reviewed import would leave active Café menu items in multiple currencies. Resolve every currency mismatch before applying.",
          ),
          { status: 409, code: "menu_currency_mismatch" },
        );
      const summary = {
        ...fromJson<any>(importRow.summary_json, {}),
        ...counts,
        importMode,
        appliedAt: new Date().toISOString(),
        appliedBy: actor.id,
      };
      await connection.execute(
        "UPDATE menu_imports SET status='applied',confirmed_by=?,confirmed_at=now(),summary_json=?,version=version+1 WHERE id=?",
        [actor.id, JSON.stringify(summary), importId],
      );
      const event = await writeEvent(
        connection,
        actor.id,
        "menu",
        importId,
        "import_applied",
        { importId, ...counts },
        ["management", "cafe_cashier"],
      );
      await writeAudit(
        connection,
        actor.id,
        "menu.import_applied",
        "menu_import",
        importId,
        { status: "draft" },
        { status: "applied", ...counts },
      );
      const response = { importId, status: "applied", summary, eventSeq: event?.seq };
      await saveIdempotent(connection, key, actor.id, "menu.import.confirm", response);
      return { response, event };
    });
    if (result.event) publishCommittedEvent(result.event);
    return res.json(result.response);
  } catch (error: any) {
    if (error?.status)
      return res.status(error.status).json({ error: error.code, message: error.message });
    return next(error);
  }
});

register.post("/api/menu/imports/:id/cancel", manager, async (req, res, next) => {
  const importId = typeof req.params.id === "string" ? req.params.id : "";
  if (!UUID.safeParse(importId).success)
    return res.status(400).json({ error: "invalid_import_id" });
  const actor = userOf(req);
  try {
    const result = await withTransaction(async (connection) => {
      await lockAppState(connection);
      const rows = await connection.rows("SELECT status FROM menu_imports WHERE id=? FOR UPDATE", [
        importId,
      ]);
      if (!rows[0])
        throw Object.assign(new Error("Import was not found."), {
          status: 404,
          code: "import_not_found",
        });
      if (rows[0].status !== "draft")
        throw Object.assign(new Error("Only a draft import can be cancelled."), {
          status: 409,
          code: "import_not_draft",
        });
      await connection.execute(
        "UPDATE menu_imports SET status='cancelled',version=version+1 WHERE id=?",
        [importId],
      );
      await writeAudit(
        connection,
        actor.id,
        "menu.import_cancelled",
        "menu_import",
        importId,
        { status: "draft" },
        { status: "cancelled" },
      );
      return { id: importId, status: "cancelled" };
    });
    return res.json(result);
  } catch (error: any) {
    if (error?.status)
      return res.status(error.status).json({ error: error.code, message: error.message });
    return next(error);
  }
});
