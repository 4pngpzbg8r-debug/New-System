import "./lib/error-capture";

import { consumeLastCapturedError, isClientAbortError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(
  response: Response,
  request: Request,
): Promise<Response> {
  if (request.signal?.aborted) {
    return new Response(null, { status: 499 });
  }
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  let body: string;
  try {
    body = await response.clone().text();
  } catch (error) {
    if (request.signal?.aborted || isClientAbortError(error)) {
      return new Response(null, { status: 499 });
    }
    return response;
  }
  if (!isH3SwallowedErrorBody(body)) return response;

  const captured = consumeLastCapturedError();
  if (request.signal?.aborted || isClientAbortError(captured)) {
    return new Response(null, { status: 499 });
  }
  const pathname = new URL(request.url).pathname;
  console.error(captured ?? new Error(`h3 swallowed SSR error on ${pathname}: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

let localEnvLoaded = false;

const SUPABASE_BUNDLE_KEYS = new Set([
  "SUPABASE_URL",
  "SUPABASE_PROJECT_ID",
  "SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_DB_URL",
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_PROJECT_ID",
  "VITE_SUPABASE_PUBLISHABLE_KEY",
  "VITE_SUPABASE_ANON_KEY",
]);

function isPostgresDsn(value: string | undefined): boolean {
  const trimmed = value?.trim();
  return Boolean(trimmed && /^postgres(ql)?:\/\//i.test(trimmed));
}

async function probeSupabaseRpc(
  url: string,
  serviceKey: string,
): Promise<"ok" | "invalid_key" | "no_schema" | "unreachable"> {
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
      signal: AbortSignal.timeout(3500),
    });
    if (response.ok) return "ok";
    if (response.status === 401 || response.status === 403) return "invalid_key";
    if (response.status === 404) return "no_schema";
    return "unreachable";
  } catch {
    return "unreachable";
  }
}

async function resetCachedSupabaseClients(): Promise<void> {
  const [{ resetSupabaseAdminCache }, { resetSupabaseServerClientCache }] = await Promise.all([
    import("./server/supabase.server"),
    import("./integrations/supabase/client.server"),
  ]);
  resetSupabaseAdminCache();
  resetSupabaseServerClientCache();
}

async function ensureLocalEnvLoaded(): Promise<void> {
  if (localEnvLoaded) return;
  localEnvLoaded = true;
  try {
    const [{ existsSync, readFileSync }, { resolve }, { parseEnv }] = await Promise.all([
      import("node:fs"),
      import("node:path"),
      import("node:util"),
    ]);
    const envFile = resolve(process.cwd(), ".env");
    if (!existsSync(envFile)) return;
    const parsed = parseEnv(readFileSync(envFile, "utf8"));
    const runtimeUrl = process.env["SUPABASE_URL"]?.trim();
    const runtimeServiceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim();
    const runtimeHasCompleteSupabase = Boolean(runtimeUrl && runtimeServiceKey);
    const fileUrl = parsed["SUPABASE_URL"]?.trim();
    const fileServiceKey = parsed["SUPABASE_SERVICE_ROLE_KEY"]?.trim();
    const fileHasCompleteSupabase = Boolean(fileUrl && fileServiceKey);

    let useFileSupabaseBundle =
      !runtimeHasCompleteSupabase && fileHasCompleteSupabase;

    if (
      runtimeHasCompleteSupabase &&
      fileHasCompleteSupabase &&
      (runtimeUrl !== fileUrl || runtimeServiceKey !== fileServiceKey)
    ) {
      const runtimeHealth = await probeSupabaseRpc(runtimeUrl!, runtimeServiceKey!);
      if (runtimeHealth === "invalid_key" || runtimeHealth === "no_schema") {
        const fileHealth = await probeSupabaseRpc(fileUrl!, fileServiceKey!);
        if (fileHealth === "ok") {
          useFileSupabaseBundle = true;
          console.warn(
            `[playpause-env] Runtime Supabase credentials (${runtimeUrl} -> ${runtimeHealth}) do not point to an initialized PLAYPAUSE project; falling back to local .env bundle (${fileUrl}).`,
          );
        }
      }
    }

    let updated = false;
    for (const [key, value] of Object.entries(parsed)) {
      if (value === undefined) continue;
      if (SUPABASE_BUNDLE_KEYS.has(key)) {
        if (useFileSupabaseBundle || (!runtimeHasCompleteSupabase && !process.env[key]?.trim())) {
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
        process.env["PLAYPAUSE_DB_MODE"] = parsed["PLAYPAUSE_DB_MODE"].trim();
        updated = true;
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
  } catch {
    // No local .env or non-Node runtime; rely on platform env.
  }
}

const app = {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      await ensureLocalEnvLoaded();
      const pathname = new URL(request.url).pathname;
      if (
        request.method.toUpperCase() === "GET" &&
        (pathname === "/auth/callback" || pathname === "/auth/callback/")
      ) {
        const { handleGoogleOAuthCallback } = await import("./server/oauth.server");
        return await handleGoogleOAuthCallback(request);
      }
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      const normalized = await normalizeCatastrophicSsrResponse(response, request);
      if (pathname === "/manifest.webmanifest" && normalized.ok) {
        const headers = new Headers(normalized.headers);
        headers.set("content-type", "application/manifest+json; charset=utf-8");
        headers.set("cache-control", "no-cache, must-revalidate");
        return new Response(normalized.body, {
          status: normalized.status,
          statusText: normalized.statusText,
          headers,
        });
      }
      if (pathname === "/sw.js" && normalized.ok) {
        const headers = new Headers(normalized.headers);
        headers.set("content-type", "application/javascript; charset=utf-8");
        headers.set("cache-control", "no-cache, no-store, must-revalidate");
        headers.set("service-worker-allowed", "/");
        return new Response(normalized.body, {
          status: normalized.status,
          statusText: normalized.statusText,
          headers,
        });
      }
      const contentType = normalized.headers.get("content-type") ?? "";
      if (contentType.includes("text/html")) {
        const headers = new Headers(normalized.headers);
        headers.set("cache-control", "no-cache, no-store, must-revalidate");
        return new Response(normalized.body, {
          status: normalized.status,
          statusText: normalized.statusText,
          headers,
        });
      }
      return normalized;
    } catch (error) {
      if (request.signal?.aborted || isClientAbortError(error)) {
        return new Response(null, { status: 499 });
      }
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};

function withSecurityHeaders(response: Response): Response {
  if (response.status === 101 || response.status === 499) return response;
  try {
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    response.headers.set("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()");
    response.headers.set("Strict-Transport-Security", "max-age=15552000");
    return response;
  } catch {
    const headers = new Headers(response.headers);
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    headers.set("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()");
    headers.set("Strict-Transport-Security", "max-age=15552000");
    const hasNullBody =
      response.status === 204 || response.status === 205 || response.status === 304;
    return new Response(hasNullBody ? null : response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    return withSecurityHeaders(await app.fetch(request, env, ctx));
  },
};
