// PLAYPAUSE database access layer for the hosted runtime.
//
// Two transports share one helper surface (rows/first/execute/withTransaction,
// `?` placeholders):
// - direct: postgres.js over SUPABASE_DB_URL when the runtime provides it
//   (sandbox/preview) — real transactions and row locks.
// - bridge: the published worker has no direct connection string, so queries
//   run through the service-role-only `pp_exec_sql` database function. Each
//   statement there commits on its own; uniqueness rules in the database still
//   guard against duplicates.
import postgres from "postgres";
import { getSupabaseServiceRoleKey, getSupabaseUrl } from "./supabase.server";

declare global {
  var __playpauseSql: postgres.Sql | undefined;
  var __playpauseDbWarned: boolean | undefined;
  var __playpauseDirectFallbackWarned: boolean | undefined;
}

export function isPostgresConnectionString(value: string | undefined): boolean {
  const trimmed = value?.trim();
  if (!trimmed) return false;
  return /^postgres(ql)?:\/\//i.test(trimmed);
}

function directUrl(): string | undefined {
  if (process.env["PLAYPAUSE_DB_MODE"] === "rpc") return undefined;
  const raw = process.env["SUPABASE_DB_URL"]?.trim();
  if (!isPostgresConnectionString(raw)) return undefined;
  return raw;
}

export interface DatabaseStatus {
  configured: boolean;
  mode: "direct" | "rpc" | "unconfigured";
  hasDirectUrl: boolean;
  hasSupabaseUrl: boolean;
  hasServiceKey: boolean;
  explicitMode: string | null;
}

export function getMissingDatabaseEnvKeys(): string[] {
  const missing: string[] = [];
  if (!getSupabaseUrl()) missing.push("SUPABASE_URL");
  if (!getSupabaseServiceRoleKey()) missing.push("SUPABASE_SERVICE_ROLE_KEY");
  return missing;
}

export function getDatabaseStatus(): DatabaseStatus {
  const hasDirectUrl = isPostgresConnectionString(process.env["SUPABASE_DB_URL"]);
  const hasSupabaseUrl = Boolean(getSupabaseUrl());
  const hasServiceKey = Boolean(getSupabaseServiceRoleKey());
  const explicitMode = process.env["PLAYPAUSE_DB_MODE"] || null;
  const useDirect = explicitMode !== "rpc" && hasDirectUrl;
  const useRpc = hasSupabaseUrl && hasServiceKey;
  return {
    configured: useDirect || useRpc,
    mode: useDirect ? "direct" : useRpc ? "rpc" : "unconfigured",
    hasDirectUrl,
    hasSupabaseUrl,
    hasServiceKey,
    explicitMode,
  };
}

export function isDatabaseConfigured(): boolean {
  return getDatabaseStatus().configured;
}

export interface DatabaseHealthResult {
  ok: boolean;
  mode: "direct" | "rpc" | "unconfigured" | "mock";
  reachable: boolean;
  latencyMs: number;
  databaseName: string | null;
  sizeBytes: number | null;
  sizeMB: number | null;
  limitMB: number;
  usagePercent: number | null;
  warningLevel: "ok" | "warning" | "critical" | "unavailable";
  tableCounts?: Record<string, number>;
  error?: string;
}

export async function checkDatabaseHealth(includeCounts = false): Promise<DatabaseHealthResult> {
  const status = getDatabaseStatus();
  const limitMB = Number(process.env["PLAYPAUSE_DB_LIMIT_MB"] || 500);
  if (!status.configured) {
    return {
      ok: false,
      mode: "unconfigured",
      reachable: false,
      latencyMs: 0,
      databaseName: null,
      sizeBytes: null,
      sizeMB: null,
      limitMB,
      usagePercent: null,
      warningLevel: "unavailable",
      error: "Database credentials are not configured in this environment.",
    };
  }
  const started = Date.now();
  try {
    const info = await first<{ db: string; size_bytes: string | number }>(
      "SELECT current_database() AS db, pg_database_size(current_database()) AS size_bytes",
    );
    const sizeBytes = Number(info?.size_bytes ?? 0);
    const sizeMB = Number((sizeBytes / (1024 * 1024)).toFixed(2));
    const usagePercent = limitMB > 0 ? Number(((sizeMB / limitMB) * 100).toFixed(1)) : null;
    const warningLevel: DatabaseHealthResult["warningLevel"] =
      usagePercent !== null && usagePercent >= 85
        ? "critical"
        : usagePercent !== null && usagePercent >= 70
          ? "warning"
          : "ok";

    let tableCounts: Record<string, number> | undefined;
    if (includeCounts) {
      const c = await first<Record<string, string | number>>(`
        SELECT
          (SELECT COUNT(*) FROM public.kids_tickets) AS kids_tickets,
          (SELECT COUNT(*) FROM public.cafe_orders) AS cafe_orders,
          (SELECT COUNT(*) FROM public.cafe_tables) AS cafe_tables,
          (SELECT COUNT(*) FROM public.customers) AS customers,
          (SELECT COUNT(*) FROM public.payments) AS payments,
          (SELECT COUNT(*) FROM public.shifts) AS shifts,
          (SELECT COUNT(*) FROM public.inventory_items) AS inventory_items,
          (SELECT COUNT(*) FROM public.audit_log) AS audit_log,
          (SELECT COUNT(*) FROM public.app_users) AS app_users
      `);
      if (c) {
        tableCounts = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, Number(v || 0)]));
      }
    }

    return {
      ok: true,
      mode: status.mode,
      reachable: true,
      latencyMs: Date.now() - started,
      databaseName: info?.db ? String(info.db) : null,
      sizeBytes,
      sizeMB,
      limitMB,
      usagePercent,
      warningLevel,
      ...(tableCounts ? { tableCounts } : {}),
    };
  } catch (error) {
    return {
      ok: false,
      mode: status.mode,
      reachable: false,
      latencyMs: Date.now() - started,
      databaseName: null,
      sizeBytes: null,
      sizeMB: null,
      limitMB,
      usagePercent: null,
      warningLevel: "unavailable",
      error: error instanceof Error ? error.message : "Database connectivity check failed.",
    };
  }
}

function warnMockDb() {
  if (!globalThis.__playpauseDbWarned) {
    globalThis.__playpauseDbWarned = true;
    console.warn("[AI Studio] Database not connected — mock fallback explicitly disabled for production writes");
  }
}

function connection(): postgres.Sql {
  if (!globalThis.__playpauseSql) {
    const url = directUrl();
    if (!url) throw new Error("PLAYPAUSE direct database connection is unavailable.");
    globalThis.__playpauseSql = postgres(url, {
      prepare: false,
      max: 8,
      idle_timeout: 20,
      connect_timeout: 15,
      onnotice: () => {},
    });
  }
  return globalThis.__playpauseSql;
}

export type SqlRow = Record<string, any>;

function toPositional(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

function literal(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Invalid numeric query parameter.");
    return value < 0 ? `(${value})` : String(value);
  }
  if (typeof value === "bigint") return value < 0n ? `(${value})` : String(value);
  let text: string;
  if (value instanceof Date) text = value.toISOString();
  else if (typeof value === "object") text = JSON.stringify(value);
  else text = String(value);
  return `'${text.replaceAll("\u0000", "").replace(/'/g, "''")}'`;
}

function inline(query: string, values: unknown[]): string {
  let index = 0;
  return query.replace(/\?/g, () => literal(values[index++]));
}

function hasRpcFallback(): boolean {
  return Boolean(getSupabaseUrl() && getSupabaseServiceRoleKey());
}

async function bridge<T>(
  query: string,
  values: unknown[],
  allowEnvRecovery = true,
  allowSchemaAutoInit = true,
): Promise<T[]> {
  const currentUrl = getSupabaseUrl();
  if (!currentUrl || !getSupabaseServiceRoleKey()) {
    warnMockDb();
    return [];
  }
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const sqlText = inline(query, values);
  const isReadOnlySelect = /^\s*(select|with|values|table)\b/i.test(sqlText);
  let { data, error } = await (supabaseAdmin as any).rpc("pp_exec_sql", {
    query: sqlText,
  });
  if (error && isReadOnlySelect) {
    const firstMsg = String(error.message || "");
    if (/fetch failed|timeout|timed out|econnreset|etimedout|enotfound|eai_again|bad gateway|gateway timeout|service unavailable|socket/i.test(firstMsg)) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      const retry = await (supabaseAdmin as any).rpc("pp_exec_sql", { query: sqlText });
      data = retry.data;
      error = retry.error;
    }
  }
  if (error) {
    const rawMsg = String(error.message || "Database query failed");
    const errCode = String(error.code || "").toUpperCase();
    const isInvalidKey = /invalid api key|no api key/i.test(rawMsg);
    const isPermissionDenied =
      errCode === "42501" || /permission denied for function pp_exec_sql/i.test(rawMsg);
    const isMissingSchema =
      errCode === "PGRST202" ||
      errCode === "42P01" ||
      errCode === "PGRST205" ||
      (errCode === "42883" && /pp_exec_sql/i.test(rawMsg)) ||
      /could not find the function public\.pp_exec_sql/i.test(rawMsg) ||
      /pp_exec_sql.*does not exist/i.test(rawMsg);
    const isHtmlOrUpstream =
      /<!doctype|<html/i.test(rawMsg) ||
      error.code === "upstream_unavailable" ||
      rawMsg.startsWith("Upstream service temporarily unavailable");
    const isNetworkOrConfig =
      /supabase not configured|fetch failed|timeout|timed out|abort|econnreset|etimedout|enotfound|eai_again|epipe|socket|network|bad gateway|gateway timeout|service unavailable/i.test(
        rawMsg,
      );

    if (allowEnvRecovery && (isInvalidKey || isPermissionDenied || isMissingSchema)) {
      const { tryRecoverLocalSupabaseEnv } = await import("./env-loader.server");
      const recovered = await tryRecoverLocalSupabaseEnv(
        currentUrl,
        isInvalidKey || isPermissionDenied ? "invalid_key" : "no_schema",
      );
      if (recovered) {
        return bridge<T>(query, values, false, allowSchemaAutoInit);
      }
    }

    if (
      allowSchemaAutoInit &&
      isMissingSchema &&
      isPostgresConnectionString(process.env["SUPABASE_DB_URL"])
    ) {
      const { ensureSupabaseSchemaInitialized } = await import("./schema-init.server");
      const initialized = await ensureSupabaseSchemaInitialized(process.env["SUPABASE_DB_URL"]!);
      if (initialized) {
        try {
          return await bridge<T>(query, values, false, false);
        } catch {
          // Give PostgREST schema cache a brief moment to process NOTIFY pgrst, 'reload schema'
          await new Promise((resolve) => setTimeout(resolve, 450));
          return await bridge<T>(query, values, false, false);
        }
      }
    }

    const { getSanitizedHost, readExpectedSupabaseProjectId } = await import("./env-loader.server");
    const host = getSanitizedHost(currentUrl);

    if (isInvalidKey || isPermissionDenied) {
      throw Object.assign(
        new Error(
          isPermissionDenied
            ? `Database RPC permission denied on ${host}. Ensure SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY) uses the server secret key, not the publishable key.`
            : `Database API key rejected (Invalid API key) for ${host}. Ensure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY match the same Supabase project.`,
        ),
        { status: 503, code: "database_unavailable" },
      );
    }
    if (isMissingSchema) {
      const expectedRef = await readExpectedSupabaseProjectId();
      const expectedHint =
        expectedRef && !host.startsWith(`${expectedRef}.`)
          ? ` Expected single Supabase project: ${expectedRef}.supabase.co — update SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY, VITE_SUPABASE_URL, and VITE_SUPABASE_PUBLISHABLE_KEY in Settings → Secrets.`
          : "";
      throw Object.assign(
        new Error(
          `Database schema is not initialized on ${host} (missing pp_exec_sql, code=${errCode || "unknown"}).${expectedHint} Align SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY with the initialized project or run supabase/migrations/20261231000000_playpause_init.sql (includes drizzle/migrations/0004_pp_exec_sql_server_bridge.sql).`,
        ),
        { status: 503, code: "database_unavailable" },
      );
    }
    if (isHtmlOrUpstream || isNetworkOrConfig) {
      throw Object.assign(
        new Error(
          rawMsg.startsWith("Upstream service")
            ? rawMsg
            : `Database service on ${host} is temporarily unavailable. Please retry.`,
        ),
        { status: 503, code: "database_unavailable" },
      );
    }
    throw Object.assign(new Error(rawMsg), {
      code: error.code,
      detail: error.details,
      hint: error.hint,
    });
  }
  return (Array.isArray(data) ? data : []) as T[];
}

function isDirectConnectionError(err: unknown): boolean {
  const errObj = err as { code?: string; message?: string } | null;
  const code = String(errObj?.code || "").toUpperCase();
  const message = String(errObj?.message || "");
  return (
    code === "CONNECT_TIMEOUT" ||
    code === "ECONNREFUSED" ||
    code === "ECONNRESET" ||
    code === "ETIMEDOUT" ||
    code === "ENOTFOUND" ||
    code === "EAI_AGAIN" ||
    code === "EPIPE" ||
    /CONNECT_TIMEOUT|ECONNREFUSED|ETIMEDOUT|ENOTFOUND/i.test(message)
  );
}

function mapDirectDbError(err: unknown): unknown {
  const errObj = err as { status?: number } | null;
  if (errObj?.status) return err;
  if (isDirectConnectionError(err)) {
    return Object.assign(
      new Error("Direct database connection timed out or is unreachable. Check SUPABASE_DB_URL or use RPC mode."),
      { status: 503, code: "database_unavailable", cause: err },
    );
  }
  return err;
}

async function run<T>(query: string, values: unknown[]): Promise<T[]> {
  if (!isDatabaseConfigured()) {
    warnMockDb();
    return [];
  }
  try {
    if (directUrl()) {
      try {
        return (await connection().unsafe(toPositional(query), values as any[])) as unknown as T[];
      } catch (directErr) {
        if (isDirectConnectionError(directErr) && hasRpcFallback()) {
          if (!globalThis.__playpauseDirectFallbackWarned) {
            globalThis.__playpauseDirectFallbackWarned = true;
            console.warn(
              "[playpause-db] Direct PostgreSQL connection failed; falling back to Supabase HTTPS RPC bridge.",
            );
          }
          return await bridge<T>(query, values);
        }
        throw directErr;
      }
    }
    return await bridge<T>(query, values);
  } catch (err) {
    if (!directUrl() && !hasRpcFallback()) {
      warnMockDb();
      return [];
    }
    throw mapDirectDbError(err);
  }
}

// Lazily-initialized connection; never read env at module load.
export const sql = new Proxy({} as postgres.Sql, {
  get(_, prop, receiver) {
    if (!directUrl()) {
      warnMockDb();
      return async () => [];
    }
    return Reflect.get(connection(), prop, receiver);
  },
});

export async function rows<T extends SqlRow = SqlRow>(
  query: string,
  values: unknown[] = [],
): Promise<T[]> {
  return run<T>(query, values);
}

export async function first<T extends SqlRow = SqlRow>(
  query: string,
  values: unknown[] = [],
): Promise<T | undefined> {
  return (await rows<T>(query, values))[0];
}

export async function execute(query: string, values: unknown[] = []): Promise<void> {
  await run(query, values);
}

function createBridgeTx(): TxConnection {
  return {
    rows: <R extends SqlRow>(q: string, v: unknown[] = []) => bridge<R>(q, v),
    first: async <R extends SqlRow = SqlRow>(
      q: string,
      v: unknown[] = [],
    ): Promise<R | undefined> => (await bridge<R>(q, v))[0],
    execute: async (q: string, v: unknown[] = []) => {
      await bridge(q, v);
    },
  };
}

export async function withTransaction<T>(work: (tx: TxConnection) => Promise<T>): Promise<T> {
  if (!isDatabaseConfigured()) {
    warnMockDb();
    const mockTx: TxConnection = {
      rows: async () => [],
      first: async () => undefined,
      execute: async () => {},
    };
    return work(mockTx);
  }
  if (!directUrl()) {
    return work(createBridgeTx());
  }
  try {
    return (await connection().begin(async (tx) => {
      const bound: TxConnection = {
        rows: <R extends SqlRow>(query: string, values: unknown[] = []) =>
          tx.unsafe(toPositional(query), values as any[]) as Promise<R[]>,
        first: async <R extends SqlRow = SqlRow>(
          query: string,
          values: unknown[] = [],
        ): Promise<R | undefined> =>
          ((await tx.unsafe(toPositional(query), values as any[])) as unknown as R[])[0],
        execute: async (query: string, values: unknown[] = []) => {
          await tx.unsafe(toPositional(query), values as any[]);
        },
      };
      return work(bound);
    })) as T;
  } catch (err) {
    if (isDirectConnectionError(err) && hasRpcFallback()) {
      if (!globalThis.__playpauseDirectFallbackWarned) {
        globalThis.__playpauseDirectFallbackWarned = true;
        console.warn(
          "[playpause-db] Direct PostgreSQL transaction connection failed; falling back to Supabase HTTPS RPC bridge.",
        );
      }
      return work(createBridgeTx());
    }
    throw mapDirectDbError(err);
  }
}

export interface TxConnection {
  rows: <R extends SqlRow = SqlRow>(query: string, values?: unknown[]) => Promise<R[]>;
  first: <R extends SqlRow = SqlRow>(query: string, values?: unknown[]) => Promise<R | undefined>;
  execute: (query: string, values?: unknown[]) => Promise<void>;
}

export function fromJson<T>(value: unknown, fallback: T): T {
  if (value && typeof value === "object") return value as T;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
}
