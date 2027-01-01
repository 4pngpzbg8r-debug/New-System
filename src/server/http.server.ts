// Authentication, authorization, idempotency, audit and event helpers shared
// by every PLAYPAUSE API route. This is a direct port of the desktop build's
// http.ts middleware stack, adapted to bearer-token sessions issued by the
// platform auth service instead of the old signed session cookie.
import { randomUUID, createHash } from "node:crypto";
import { rows, first, fromJson, type TxConnection } from "./db.server";
import { getSupabaseAdmin } from "./supabase.server";
import {
  parseCustomPermissions,
  resolveUserPermissions,
  type CustomPermissionsMap,
  type PermissionKey,
} from "@/shared/permissions";

export type Role = "management" | "kids_cashier" | "cafe_cashier";

export interface AppUser {
  id: string;
  email: string | null;
  username: string | null;
  display_name: string;
  role: Role;
  active: boolean;
  is_owner: boolean;
  permissions_json: unknown;
  custom_permissions: CustomPermissionsMap | null;
  permissions: PermissionKey[];
}

export class HttpError extends Error {
  status: number;
  code: string;
  details?: string[];
  constructor(status: number, code: string, message?: string, details?: string[]) {
    super(message || code);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body as any, { status });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) {
    return Response.json(
      {
        error: error.code,
        ...(error.message ? { message: error.message } : {}),
        ...(error.details ? { details: error.details } : {}),
      },
      { status: error.status },
    );
  }
  const errObj = error as { status?: number; code?: string; message?: string } | null;
  if (
    errObj?.status === 503 &&
    (errObj?.code === "database_unavailable" ||
      errObj?.code === "auth_not_configured" ||
      errObj?.code === "auth_unavailable")
  ) {
    console.warn(`[playpause-api] ${errObj.code}:`, errObj.message || "Upstream unavailable");
    return Response.json(
      {
        error: errObj.code,
        message: errObj.message || "Authentication or database service is temporarily unavailable. Please retry.",
      },
      { status: 503 },
    );
  }
  if (errObj && typeof errObj.message === "string" && /<!doctype|<html/i.test(errObj.message)) {
    console.warn("[playpause-api] upstream HTML error suppressed");
    return Response.json(
      {
        error: "upstream_unavailable",
        message: "Upstream service is temporarily unavailable. Please retry.",
      },
      { status: 503 },
    );
  }
  const errCode = String(errObj?.code || "").toUpperCase();
  const errMsg = typeof errObj?.message === "string" ? errObj.message : "";
  if (
    ["ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "EPIPE", "UND_ERR_SOCKET"].includes(
      errCode,
    ) ||
    /fetch failed|network error|timeout|timed out|abort/i.test(errMsg)
  ) {
    console.warn("[playpause-api] upstream transient error:", errCode || errMsg);
    return Response.json(
      {
        error: "upstream_unavailable",
        message: "Service is temporarily unavailable due to a network error. Please retry.",
      },
      { status: 503 },
    );
  }
  console.error("[playpause-api]", error);
  return Response.json(
    { error: "internal_error", message: "Unexpected server error." },
    { status: 500 },
  );
}

type AuthorizedAppUserRow = {
  id: string;
  email: string | null;
  username: string | null;
  display_name: string;
  active: boolean | null;
  is_owner: boolean | null;
  permissions_json: unknown;
  user_role: string | null;
  created_at?: string | null;
};

export async function resolveAuthorizedAppUser(authUser: {
  id: string;
  email?: string | null;
  email_confirmed_at?: string | null;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
  identities?: Array<{ provider?: string }>;
}): Promise<(AppUser & { created_at?: string | null }) | null> {
  const selectSql =
    "SELECT u.id, u.email, u.username, u.display_name, u.active, u.is_owner, u.permissions_json, u.created_at, r.role::text AS user_role" +
    " FROM app_users u LEFT JOIN user_roles r ON r.user_id = u.id";

  let found = await first<AuthorizedAppUserRow>(`${selectSql} WHERE u.id = ? LIMIT 1`, [
    authUser.id,
  ]);

  const isVerifiedOAuth =
    Boolean(authUser.email) &&
    Boolean(authUser.email_confirmed_at) &&
    (authUser.app_metadata?.["provider"] !== "email" ||
      Boolean(authUser.identities?.some((item) => item?.provider && item.provider !== "email")));

  if (!found && isVerifiedOAuth && authUser.email) {
    const normalizedEmail = authUser.email.trim().toLowerCase();
    found = await first<AuthorizedAppUserRow>(
      `${selectSql} WHERE u.active = TRUE AND (lower(u.email) = ? OR lower(u.display_name) = ?) ORDER BY u.is_owner DESC LIMIT 1`,
      [normalizedEmail, normalizedEmail],
    );
    if (!found) {
      const candidates = await rows<AuthorizedAppUserRow>(
        `${selectSql} WHERE u.active = TRUE ORDER BY u.is_owner DESC LIMIT 50`,
      );
      const admin = getSupabaseAdmin();
      const candidateUsers = await Promise.all(
        candidates.map(async (candidate) => ({
          candidate,
          record: await admin.auth.admin.getUserById(candidate.id).catch(() => null),
        })),
      );
      for (const { candidate, record } of candidateUsers) {
        const userRec = record?.data?.user;
        if (!userRec) continue;
        const emails = [
          userRec.email,
          userRec.user_metadata?.["email"],
          userRec.user_metadata?.["google_email"],
          userRec.user_metadata?.["full_name"],
        ]
          .map((val) => String(val || "").trim().toLowerCase())
          .filter(Boolean);
        if (emails.includes(normalizedEmail)) {
          found = candidate;
          break;
        }
      }
    }
  }

  if (!found || !found.active) return null;
  const authoritativeRole = found.user_role as Role | null;
  if (!authoritativeRole) return null;
  const isOwner = Boolean(found.is_owner);
  const customPermissions = parseCustomPermissions(found.permissions_json);
  const permissions = resolveUserPermissions(authoritativeRole, isOwner, found.permissions_json);
  return {
    id: found.id,
    email: found.email,
    username: found.username,
    display_name: found.display_name,
    role: authoritativeRole,
    active: true,
    is_owner: isOwner,
    permissions_json: found.permissions_json,
    custom_permissions: customPermissions,
    permissions,
    created_at: found.created_at ?? null,
  };
}

type VerifiedJwtCacheEntry = {
  authUser: Parameters<typeof resolveAuthorizedAppUser>[0];
  expiresAt: number;
};
const verifiedJwtCache = new Map<string, VerifiedJwtCacheEntry>();
const VERIFIED_JWT_TTL_MS = 10_000;
const VERIFIED_JWT_CACHE_MAX = 256;

function readJwtExpMs(token: string): number | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) return null;
    const decoded = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as {
      exp?: unknown;
    };
    return typeof decoded.exp === "number" && Number.isFinite(decoded.exp)
      ? decoded.exp * 1000
      : null;
  } catch {
    return null;
  }
}

export async function requireUser(request: Request, roles?: Role[]): Promise<AppUser> {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token || token.length > 4096) throw new HttpError(401, "authentication_required");

  const tokenHash = sha256Hex(token);
  const now = Date.now();
  const cachedEntry = verifiedJwtCache.get(tokenHash);
  let authUser: Parameters<typeof resolveAuthorizedAppUser>[0] | null =
    cachedEntry && cachedEntry.expiresAt > now ? cachedEntry.authUser : null;
  if (cachedEntry && cachedEntry.expiresAt <= now) {
    verifiedJwtCache.delete(tokenHash);
  }

  if (!authUser) {
    const admin = getSupabaseAdmin();
    let error: { status?: number; message?: string } | null = null;
    try {
      const res = await admin.auth.getUser(token);
      authUser = (res.data?.user as Parameters<typeof resolveAuthorizedAppUser>[0] | null) ?? null;
      error = res.error;
    } catch {
      throw new HttpError(
        503,
        "auth_unavailable",
        "Authentication service is temporarily unavailable. Please retry.",
      );
    }
    if (error && Number(error.status || 0) >= 500) {
      throw new HttpError(
        503,
        "auth_unavailable",
        "Authentication service is temporarily unavailable. Please retry.",
      );
    }
    if (error || !authUser) throw new HttpError(401, "authentication_required");

    const expMs = readJwtExpMs(token);
    const cacheUntil = Math.min(
      now + VERIFIED_JWT_TTL_MS,
      expMs ? Math.max(now, expMs - 5_000) : now + VERIFIED_JWT_TTL_MS,
    );
    if (cacheUntil > now + 250) {
      if (verifiedJwtCache.size >= VERIFIED_JWT_CACHE_MAX) {
        const oldestKey = verifiedJwtCache.keys().next().value;
        if (oldestKey) verifiedJwtCache.delete(oldestKey);
      }
      verifiedJwtCache.set(tokenHash, { authUser, expiresAt: cacheUntil });
    }
  }

  const resolved = await resolveAuthorizedAppUser(authUser);
  if (!resolved) throw new HttpError(403, "account_not_authorized");
  if (roles && !roles.includes(resolved.role)) throw new HttpError(403, "permission_denied");
  return resolved;
}

export async function requirePermission(
  request: Request,
  required: PermissionKey | ReadonlyArray<PermissionKey>,
): Promise<AppUser> {
  const actor = await requireUser(request);
  if (actor.is_owner) return actor;
  const needed = Array.isArray(required) ? required : [required];
  const allowed = needed.some((perm) => actor.permissions.includes(perm));
  if (!allowed) {
    throw new HttpError(
      403,
      "permission_denied",
      "You do not have permission to perform this operation.",
    );
  }
  return actor;
}

export function userOf(user: AppUser | undefined | null): AppUser {
  if (!user) throw new HttpError(500, "missing_user_context");
  return user;
}

export function requiredIdempotencyKey(request: Request): string {
  const key = request.headers.get("Idempotency-Key") || "";
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(key))
    throw new HttpError(
      400,
      "idempotency_key_required",
      "A unique Idempotency-Key header is required.",
    );
  return key;
}

export async function readJson<T = any>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new HttpError(400, "invalid_json", "Request body must be valid JSON.");
  }
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export async function lockAppState(
  tx: TxConnection,
): Promise<{ id: number; setup_complete: boolean; pricing_version: number }> {
  const row = await tx.first<{ id: number; setup_complete: boolean; pricing_version: number }>(
    "SELECT id, setup_complete, pricing_version FROM app_state WHERE id = 1 FOR UPDATE",
  );
  if (!row) throw new Error("PLAYPAUSE database migration is incomplete.");
  return row;
}

export async function findIdempotent<T>(
  tx: TxConnection,
  key: string,
  actorId: string,
  operation: string,
): Promise<T | null> {
  const row = await tx.first<{ actor_id: string; operation: string; response_json: unknown }>(
    "SELECT actor_id, operation, response_json FROM idempotency_records WHERE idempotency_key = ? FOR UPDATE",
    [key],
  );
  if (!row) return null;
  if (row.actor_id !== actorId || row.operation !== operation)
    throw new HttpError(
      409,
      "idempotency_key_conflict",
      "Idempotency key was already used for a different operation.",
    );
  return fromJson<T>(row.response_json, null as unknown as T);
}

export async function saveIdempotent(
  tx: TxConnection,
  key: string,
  actorId: string,
  operation: string,
  response: unknown,
): Promise<void> {
  await tx.execute(
    "INSERT INTO idempotency_records (idempotency_key, actor_id, operation, response_json) VALUES (?, ?, ?, ?)",
    [key, actorId, operation, JSON.stringify(response)],
  );
}

export async function writeAudit(
  tx: TxConnection,
  actorId: string,
  action: string,
  entity: string,
  entityId: string,
  before: unknown = null,
  after: unknown = null,
): Promise<void> {
  await tx.execute(
    "INSERT INTO audit_log (id, actor_id, action, entity, entity_id, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [
      randomUUID(),
      actorId,
      action,
      entity,
      entityId,
      before === null ? null : JSON.stringify(before),
      after === null ? null : JSON.stringify(after),
    ],
  );
}

export function eventAudience(entity: string, action: string): Role[] {
  if (entity === "ticket" || entity === "membership" || entity === "customer")
    return ["management", "kids_cashier"];
  if (entity === "order" || entity === "cafe_table" || entity === "menu")
    return ["management", "cafe_cashier"];
  if (entity === "inventory") return ["management"];
  if (entity === "message") return ["management", "kids_cashier", "cafe_cashier"];
  if (entity === "shift") return ["management", "kids_cashier", "cafe_cashier"];
  return ["management"];
}

export async function writeEvent(
  tx: TxConnection,
  actorId: string,
  entity: string,
  entityId: string,
  action: string,
  payload: unknown,
  audience: Role[] = eventAudience(entity, action),
): Promise<void> {
  await tx.execute(
    "INSERT INTO event_log (id, entity, entity_id, action, payload_json, audience_json, actor_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [
      randomUUID(),
      entity,
      entityId,
      action,
      JSON.stringify(payload ?? {}),
      JSON.stringify(audience),
      actorId,
    ],
  );
}
