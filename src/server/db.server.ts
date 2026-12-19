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

declare global {
  var __playpauseSql: postgres.Sql | undefined;
  var __playpauseDbWarned: boolean | undefined;
}

function directUrl(): string | undefined {
  if (process.env["PLAYPAUSE_DB_MODE"] === "rpc") return undefined;
  return process.env["SUPABASE_DB_URL"] || undefined;
}

export function isDatabaseConfigured(): boolean {
  return Boolean(
    directUrl() || (process.env["SUPABASE_URL"] && process.env["SUPABASE_SERVICE_ROLE_KEY"]),
  );
}

/**
 * The in-memory mock backend is for local development and tests only. In any
 * other runtime (production, or an unknown NODE_ENV) it stays off unless
 * PLAYPAUSE_ALLOW_MOCK=1 is set explicitly, so a missing database setting can
 * never silently expose a fake backend with seeded accounts.
 */
export function isMockBackendAllowed(): boolean {
  if (process.env["PLAYPAUSE_ALLOW_MOCK"] === "1") return true;
  const env = process.env["NODE_ENV"];
  return env === "development" || env === "test";
}

function warnMockDb() {
  if (!globalThis.__playpauseDbWarned) {
    globalThis.__playpauseDbWarned = true;
    console.warn("[AI Studio] Database not connected — using in-memory mock");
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

async function bridge<T>(query: string, values: unknown[]): Promise<T[]> {
  if (!process.env["SUPABASE_URL"] || !process.env["SUPABASE_SERVICE_ROLE_KEY"]) {
    warnMockDb();
    return [];
  }
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await (supabaseAdmin as any).rpc("pp_exec_sql", {
    query: inline(query, values),
  });
  if (error) {
    const rawMsg = String(error.message || "Database query failed");
    const isHtmlOrUpstream =
      /<!doctype|<html/i.test(rawMsg) ||
      error.code === "upstream_unavailable" ||
      rawMsg.startsWith("Upstream service temporarily unavailable");
    if (isHtmlOrUpstream) {
      throw Object.assign(
        new Error(
          rawMsg.startsWith("Upstream service")
            ? rawMsg
            : "Database service is temporarily unavailable. Please retry.",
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

async function run<T>(query: string, values: unknown[]): Promise<T[]> {
  if (!isDatabaseConfigured()) {
    warnMockDb();
    return [];
  }
  try {
    if (directUrl())
      return (await connection().unsafe(toPositional(query), values as any[])) as unknown as T[];
    return await bridge<T>(query, values);
  } catch (err) {
    if (
      !directUrl() &&
      (!process.env["SUPABASE_URL"] || !process.env["SUPABASE_SERVICE_ROLE_KEY"])
    ) {
      warnMockDb();
      return [];
    }
    throw err;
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
    const bound: TxConnection = {
      rows: <R extends SqlRow>(q: string, v: unknown[] = []) => bridge<R>(q, v),
      first: async <R extends SqlRow = SqlRow>(
        q: string,
        v: unknown[] = [],
      ): Promise<R | undefined> => (await bridge<R>(q, v))[0],
      execute: async (q: string, v: unknown[] = []) => {
        await bridge(q, v);
      },
    };
    return work(bound);
  }
  return connection().begin(async (tx) => {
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
  }) as Promise<T>;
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
