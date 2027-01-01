// Runtime `.env` loading and Supabase RPC recovery helpers shared by the
// server entry (`src/server.ts`) and database bridge (`src/server/db.server.ts`).
// All Node built-ins and `process.env` reads stay inside functions so module
// initialization never crashes worker/edge runtimes.

const SUPABASE_BUNDLE_KEYS = new Set([
  "SUPABASE_URL",
  "SUPABASE_PROJECT_ID",
  "SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_SECRET_KEY",
  "SUPABASE_JWKS_URL",
  "SUPABASE_DB_URL",
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_PROJECT_ID",
  "VITE_SUPABASE_PUBLISHABLE_KEY",
  "VITE_SUPABASE_ANON_KEY",
]);

const PROBE_TIMEOUT_MS = 6000;
const TRANSIENT_RETRY_COOLDOWN_MS = 10_000;
const RECOVERY_COOLDOWN_MS = 15_000;

export type SupabaseRpcProbeResult = "ok" | "invalid_key" | "no_schema" | "unreachable";

let localEnvLoaded = false;
let localEnvRetryAfter = 0;
let localEnvInFlight: Promise<void> | null = null;
let lastRecoveryAttemptAt = 0;
let lastRecoveryFailedUrl = "";

export function isPostgresDsn(value: string | undefined): boolean {
  const trimmed = value?.trim();
  return Boolean(trimmed && /^postgres(ql)?:\/\//i.test(trimmed));
}

export function getSanitizedHost(url: string | undefined): string {
  const trimmed = url?.trim();
  if (!trimmed) return "unknown-host";
  try {
    return new URL(trimmed).hostname || "unknown-host";
  } catch {
    return "invalid-url";
  }
}

export async function probeSupabaseRpc(
  url: string,
  serviceKey: string,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<SupabaseRpcProbeResult> {
  try {
    const headers = new Headers({
      "content-type": "application/json",
      apikey: serviceKey,
    });
    if (!serviceKey.startsWith("sb_secret_") && !serviceKey.startsWith("sb_publishable_")) {
      headers.set("Authorization", `Bearer ${serviceKey}`);
    }
    const response = await fetch(`${url.replace(/\/+$/, "")}/rest/v1/rpc/pp_exec_sql`, {
      method: "POST",
      headers,
      body: JSON.stringify({ query: "SELECT 1 AS ok" }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.ok) return "ok";
    if (response.status === 401 || response.status === 403) return "invalid_key";

    const bodyText = await response.text().catch(() => "");
    if (/invalid api key/i.test(bodyText)) return "invalid_key";
    if (
      response.status === 404 ||
      /PGRST202/i.test(bodyText) ||
      /42883/i.test(bodyText) ||
      /could not find the function public\.pp_exec_sql/i.test(bodyText) ||
      /pp_exec_sql.*does not exist/i.test(bodyText)
    ) {
      return "no_schema";
    }
    return "unreachable";
  } catch {
    return "unreachable";
  }
}

export async function probeSupabaseAuthKey(
  url: string,
  publishableKey: string,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<"ok" | "invalid_key" | "unreachable"> {
  try {
    const headers = new Headers({
      apikey: publishableKey,
    });
    if (!publishableKey.startsWith("sb_secret_") && !publishableKey.startsWith("sb_publishable_")) {
      headers.set("Authorization", `Bearer ${publishableKey}`);
    }
    const response = await fetch(`${url.replace(/\/+$/, "")}/auth/v1/settings`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.ok) return "ok";
    if (response.status === 401 || response.status === 403) return "invalid_key";
    const bodyText = await response.text().catch(() => "");
    if (/invalid api key|no api key/i.test(bodyText)) return "invalid_key";
    return "unreachable";
  } catch {
    return "unreachable";
  }
}

async function resetCachedSupabaseClients(): Promise<void> {
  const [{ resetSupabaseAdminCache }, { resetSupabaseServerClientCache }] = await Promise.all([
    import("./supabase.server"),
    import("../integrations/supabase/client.server"),
  ]);
  resetSupabaseAdminCache();
  resetSupabaseServerClientCache();
}

async function candidateBaseDirs(): Promise<string[]> {
  const [{ dirname, resolve }, { fileURLToPath }] = await Promise.all([
    import("node:path"),
    import("node:url"),
  ]);
  const dirs = new Set<string>([process.cwd()]);
  try {
    let current = dirname(fileURLToPath(import.meta.url));
    for (let i = 0; i < 4; i++) {
      dirs.add(current);
      const parent = resolve(current, "..");
      if (parent === current) break;
      current = parent;
    }
  } catch {
    /* ignore in runtimes without file URLs */
  }
  return [...dirs];
}

export async function readExpectedSupabaseProjectId(): Promise<string | null> {
  try {
    const [{ existsSync, readFileSync }, { resolve }] = await Promise.all([
      import("node:fs"),
      import("node:path"),
    ]);
    for (const dir of await candidateBaseDirs()) {
      const cfgPath = resolve(dir, "supabase", "config.toml");
      if (!existsSync(cfgPath)) continue;
      const content = readFileSync(cfgPath, "utf8");
      const match = content.match(/^\s*project_id\s*=\s*"([a-z0-9-]+)"/im);
      if (match?.[1]) return match[1].trim();
    }
  } catch {
    /* ignore missing config */
  }
  return null;
}

async function readLocalEnvFile(): Promise<Record<string, string | undefined> | null> {
  try {
    const [{ existsSync, readFileSync }, { resolve }, { parseEnv }] = await Promise.all([
      import("node:fs"),
      import("node:path"),
      import("node:util"),
    ]);
    for (const dir of await candidateBaseDirs()) {
      const envFile = resolve(dir, ".env");
      if (!existsSync(envFile)) continue;
      return parseEnv(readFileSync(envFile, "utf8"));
    }
    return null;
  } catch {
    return null;
  }
}

async function applyParsedEnv(
  parsed: Record<string, string | undefined>,
  useFileSupabaseBundle: boolean,
): Promise<boolean> {
  let updated = false;
  for (const [key, value] of Object.entries(parsed)) {
    if (value === undefined) continue;
    if (SUPABASE_BUNDLE_KEYS.has(key)) {
      if (useFileSupabaseBundle || !process.env[key]?.trim()) {
        if (process.env[key] !== value) {
          process.env[key] = value;
          updated = true;
        }
      }
    } else if (!process.env[key]?.trim()) {
      process.env[key] = value;
      updated = true;
    }
  }

  if (useFileSupabaseBundle) {
    if (!isPostgresDsn(parsed["SUPABASE_DB_URL"]) && process.env["SUPABASE_DB_URL"]) {
      delete process.env["SUPABASE_DB_URL"];
      updated = true;
    }
    if (parsed["PLAYPAUSE_DB_MODE"]?.trim()) {
      const nextMode = parsed["PLAYPAUSE_DB_MODE"].trim();
      if (process.env["PLAYPAUSE_DB_MODE"] !== nextMode) {
        process.env["PLAYPAUSE_DB_MODE"] = nextMode;
        updated = true;
      }
    }
  } else if (process.env["SUPABASE_DB_URL"] && !isPostgresDsn(process.env["SUPABASE_DB_URL"])) {
    // Ignore https:// URLs placed into SUPABASE_DB_URL so postgres.js never dials port 5432 on an HTTP host.
    console.warn(
      "[playpause-env] Ignoring non-PostgreSQL SUPABASE_DB_URL (expected postgres://...); using Supabase RPC mode.",
    );
    delete process.env["SUPABASE_DB_URL"];
    updated = true;
  }

  if (updated) {
    await resetCachedSupabaseClients();
  }
  return updated;
}

async function runEnsureLocalEnvLoaded(): Promise<void> {
  const parsed = await readLocalEnvFile();
  if (!parsed) {
    if (process.env["SUPABASE_DB_URL"] && !isPostgresDsn(process.env["SUPABASE_DB_URL"])) {
      console.warn(
        "[playpause-env] Ignoring non-PostgreSQL SUPABASE_DB_URL (expected postgres://...); using Supabase RPC mode.",
      );
      delete process.env["SUPABASE_DB_URL"];
    }
    localEnvLoaded = true;
    return;
  }

  const runtimeUrl = process.env["SUPABASE_URL"]?.trim();
  const runtimeServiceKey =
    process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim() || process.env["SUPABASE_SECRET_KEY"]?.trim();
  const runtimeHasCompleteSupabase = Boolean(runtimeUrl && runtimeServiceKey);
  const fileUrl = parsed["SUPABASE_URL"]?.trim();
  const fileServiceKey =
    parsed["SUPABASE_SERVICE_ROLE_KEY"]?.trim() || parsed["SUPABASE_SECRET_KEY"]?.trim();
  const fileHasCompleteSupabase = Boolean(fileUrl && fileServiceKey);

  const runtimePublishableKey =
    process.env["SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
    process.env["SUPABASE_ANON_KEY"]?.trim() ||
    process.env["VITE_SUPABASE_ANON_KEY"]?.trim();
  const filePublishableKey =
    parsed["SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
    parsed["VITE_SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
    parsed["SUPABASE_ANON_KEY"]?.trim() ||
    parsed["VITE_SUPABASE_ANON_KEY"]?.trim();

  let useFileSupabaseBundle = !runtimeHasCompleteSupabase && fileHasCompleteSupabase;
  let shouldRetryLater = false;

  if (
    runtimeHasCompleteSupabase &&
    fileHasCompleteSupabase &&
    (runtimeUrl !== fileUrl || runtimeServiceKey !== fileServiceKey)
  ) {
    const expectedRef = await readExpectedSupabaseProjectId();
    const runtimeHost = getSanitizedHost(runtimeUrl);
    const fileHost = getSanitizedHost(fileUrl);
    const runtimeMismatchesCanonical = Boolean(
      expectedRef && fileHost.startsWith(`${expectedRef}.`) && !runtimeHost.startsWith(`${expectedRef}.`),
    );

    if (runtimeMismatchesCanonical) {
      const fileHealth = await probeSupabaseRpc(fileUrl!, fileServiceKey!);
      if (fileHealth === "ok") {
        useFileSupabaseBundle = true;
        console.warn(
          `[playpause-env] Runtime Supabase target (${runtimeHost}) does not match configured project (${expectedRef}); using local .env target (${fileHost}).`,
        );
      } else if (fileHealth === "unreachable") {
        shouldRetryLater = true;
      }
    } else {
      const runtimeHealth = await probeSupabaseRpc(runtimeUrl!, runtimeServiceKey!);
      if (
        runtimeHealth === "invalid_key" ||
        runtimeHealth === "no_schema" ||
        runtimeHealth === "unreachable"
      ) {
        const fileHealth = await probeSupabaseRpc(fileUrl!, fileServiceKey!);
        if (fileHealth === "ok") {
          useFileSupabaseBundle = true;
          console.warn(
            `[playpause-env] Runtime Supabase target (${runtimeHost} -> ${runtimeHealth}) is not usable; falling back to local .env target (${fileHost}).`,
          );
        } else if (runtimeHealth === "unreachable" || fileHealth === "unreachable") {
          shouldRetryLater = true;
        }
      }
    }
  } else if (
    runtimeHasCompleteSupabase &&
    fileHasCompleteSupabase &&
    runtimePublishableKey &&
    filePublishableKey &&
    runtimePublishableKey !== filePublishableKey
  ) {
    const runtimeAuthHealth = await probeSupabaseAuthKey(runtimeUrl!, runtimePublishableKey);
    if (runtimeAuthHealth === "invalid_key") {
      const fileAuthHealth = await probeSupabaseAuthKey(fileUrl!, filePublishableKey);
      if (fileAuthHealth === "ok") {
        useFileSupabaseBundle = true;
        console.warn(
          `[playpause-env] Runtime Supabase publishable key for ${getSanitizedHost(runtimeUrl)} was rejected; switching to local .env bundle.`,
        );
      }
    } else if (runtimeAuthHealth === "unreachable") {
      shouldRetryLater = true;
    }
  }

  await applyParsedEnv(parsed, useFileSupabaseBundle);

  if (shouldRetryLater) {
    localEnvRetryAfter = Date.now() + TRANSIENT_RETRY_COOLDOWN_MS;
  } else {
    localEnvLoaded = true;
    localEnvRetryAfter = 0;
  }
}

export async function ensureLocalEnvLoaded(): Promise<void> {
  if (localEnvLoaded) return;
  if (localEnvInFlight) {
    await localEnvInFlight;
    return;
  }
  if (localEnvRetryAfter > Date.now()) return;

  localEnvInFlight = runEnsureLocalEnvLoaded()
    .catch(() => {
      // Rely on platform env if local .env loading fails unexpectedly.
      localEnvRetryAfter = Date.now() + TRANSIENT_RETRY_COOLDOWN_MS;
    })
    .finally(() => {
      localEnvInFlight = null;
    });

  await localEnvInFlight;
}

export async function tryRecoverLocalSupabaseEnv(
  failedUrl: string | undefined,
  reason: "invalid_key" | "no_schema",
): Promise<boolean> {
  const now = Date.now();
  const normalizedFailedUrl = failedUrl?.trim() || "";
  if (
    lastRecoveryFailedUrl === normalizedFailedUrl &&
    now - lastRecoveryAttemptAt < RECOVERY_COOLDOWN_MS
  ) {
    return false;
  }
  lastRecoveryAttemptAt = now;
  lastRecoveryFailedUrl = normalizedFailedUrl;

  const parsed = await readLocalEnvFile();
  if (!parsed) return false;

  const runtimeUrl = process.env["SUPABASE_URL"]?.trim();
  const runtimeServiceKey =
    process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim() || process.env["SUPABASE_SECRET_KEY"]?.trim();
  const runtimePublishableKey =
    process.env["SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
    process.env["SUPABASE_ANON_KEY"]?.trim() ||
    process.env["VITE_SUPABASE_ANON_KEY"]?.trim();
  const fileUrl = parsed["SUPABASE_URL"]?.trim();
  const fileServiceKey =
    parsed["SUPABASE_SERVICE_ROLE_KEY"]?.trim() || parsed["SUPABASE_SECRET_KEY"]?.trim();
  const filePublishableKey =
    parsed["SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
    parsed["VITE_SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
    parsed["SUPABASE_ANON_KEY"]?.trim() ||
    parsed["VITE_SUPABASE_ANON_KEY"]?.trim();
  if (!fileUrl || !fileServiceKey) return false;
  const sameUrlAndService = runtimeUrl === fileUrl && runtimeServiceKey === fileServiceKey;
  const samePublishable =
    !filePublishableKey || runtimePublishableKey === filePublishableKey;
  if (sameUrlAndService && (reason !== "invalid_key" || samePublishable)) return false;

  const fileHealth = await probeSupabaseRpc(fileUrl, fileServiceKey);
  if (fileHealth !== "ok") return false;
  if (reason === "invalid_key" && filePublishableKey && !samePublishable) {
    const fileAuthHealth = await probeSupabaseAuthKey(fileUrl, filePublishableKey);
    if (fileAuthHealth !== "ok") return false;
  }

  console.warn(
    `[playpause-env] Runtime Supabase target (${getSanitizedHost(runtimeUrl)} -> ${reason}) failed; switched to local .env target (${getSanitizedHost(fileUrl)}).`,
  );
  await applyParsedEnv(parsed, true);
  localEnvLoaded = true;
  localEnvRetryAfter = 0;
  return true;
}

export function resetEnvLoaderStateForTests(): void {
  localEnvLoaded = false;
  localEnvRetryAfter = 0;
  localEnvInFlight = null;
  lastRecoveryAttemptAt = 0;
  lastRecoveryFailedUrl = "";
}
