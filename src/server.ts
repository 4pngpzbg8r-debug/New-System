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
    for (const [key, value] of Object.entries(parsed)) {
      if (value !== undefined) process.env[key] = value;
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
