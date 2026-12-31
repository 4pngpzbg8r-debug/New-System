// Idempotent automatic Supabase schema & pp_exec_sql bootstrapper.
// Runs only on demand when a live Supabase project is missing `pp_exec_sql` or
// core tables and `SUPABASE_DB_URL` (`postgres://...`) is configured.
// All Node built-ins and `process.env` reads stay inside functions for lazy init.
import postgres from "postgres";

const ADVISORY_LOCK_KEY = 746281913;
const INIT_COOLDOWN_MS = 30_000;

declare global {
  var __playpauseSchemaInitInFlight: Promise<boolean> | undefined;
  var __playpauseSchemaInitLastAttemptAt: number | undefined;
}

const FALLBACK_BRIDGE_SQL = `
create extension if not exists "pgcrypto";
create or replace function public.pp_exec_sql(query text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  q text := regexp_replace(btrim(query), ';\\s*$', '');
  lowered text := lower(q);
  result jsonb := '[]'::jsonb;
  rec record;
begin
  if lowered ~ '^\\s*(select|with|values|table)\\M' or lowered ~ '\\mreturning\\M' then
    for rec in execute q loop
      result := result || jsonb_build_array(to_jsonb(rec));
    end loop;
  else
    execute q;
  end if;
  return result;
end;
$fn$;
revoke all on function public.pp_exec_sql(text) from public;
revoke all on function public.pp_exec_sql(text) from anon, authenticated;
grant execute on function public.pp_exec_sql(text) to service_role;
notify pgrst, 'reload schema';
`;

export async function loadConsolidatedMigrationSql(): Promise<string> {
  try {
    const [{ existsSync, readFileSync }, { resolve }] = await Promise.all([
      import("node:fs"),
      import("node:path"),
    ]);
    const candidates = [
      resolve(process.cwd(), "supabase/migrations/20261231000000_playpause_init.sql"),
      resolve(process.cwd(), "drizzle/migrations/0004_pp_exec_sql_server_bridge.sql"),
    ];
    for (const file of candidates) {
      if (existsSync(file)) {
        const sqlText = readFileSync(file, "utf8").trim();
        if (sqlText) return sqlText;
      }
    }
  } catch {
    /* fallback below when bundled without migration directory */
  }
  return FALLBACK_BRIDGE_SQL;
}

export async function ensureSupabaseSchemaInitialized(
  dsn: string,
  options: { force?: boolean } = {},
): Promise<boolean> {
  const trimmed = dsn?.trim();
  if (!trimmed || !/^postgres(ql)?:\/\//i.test(trimmed)) return false;

  if (globalThis.__playpauseSchemaInitInFlight) {
    return globalThis.__playpauseSchemaInitInFlight;
  }

  const now = Date.now();
  if (
    !options.force &&
    globalThis.__playpauseSchemaInitLastAttemptAt &&
    now - globalThis.__playpauseSchemaInitLastAttemptAt < INIT_COOLDOWN_MS
  ) {
    return false;
  }
  globalThis.__playpauseSchemaInitLastAttemptAt = now;

  const task = (async () => {
    const sqlClient = postgres(trimmed, {
      prepare: false,
      max: 1,
      idle_timeout: 5,
      connect_timeout: 8,
      onnotice: () => {},
    });
    try {
      await sqlClient.unsafe(`SELECT pg_advisory_lock(${ADVISORY_LOCK_KEY})`);
      try {
        const migrationSql = await loadConsolidatedMigrationSql();
        await sqlClient.unsafe(migrationSql);
        await sqlClient.unsafe("NOTIFY pgrst, 'reload schema'");
        console.info("[playpause-schema] Supabase database schema and pp_exec_sql initialized.");
        return true;
      } finally {
        await sqlClient.unsafe(`SELECT pg_advisory_unlock(${ADVISORY_LOCK_KEY})`).catch(() => {});
      }
    } catch (error) {
      console.warn(
        "[playpause-schema] Auto-initialization over SUPABASE_DB_URL failed:",
        error instanceof Error ? error.message : String(error),
      );
      return false;
    } finally {
      await sqlClient.end({ timeout: 2 }).catch(() => {});
    }
  })().finally(() => {
    globalThis.__playpauseSchemaInitInFlight = undefined;
  });

  globalThis.__playpauseSchemaInitInFlight = task;
  return task;
}

export function resetSchemaInitStateForTests(): void {
  globalThis.__playpauseSchemaInitInFlight = undefined;
  globalThis.__playpauseSchemaInitLastAttemptAt = undefined;
}
