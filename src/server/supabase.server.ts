// Privileged Supabase client for server-side operations that must bypass
// row-level security after the caller has already been verified (employee
// account creation, admin lookups). Loaded lazily so the secret never reaches
// client bundles.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cached: SupabaseClient | null = null;

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function summarizeHtmlError(html: string, status: number): string {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const cleanTitle = titleMatch?.[1]?.replace(/\s+/g, " ").trim();
  if (cleanTitle) return `Upstream service temporarily unavailable (${cleanTitle.slice(0, 140)}).`;
  return `Upstream service temporarily unavailable (HTTP ${status}).`;
}

export function createOpaqueKeyFetch(supabaseKey: string): typeof fetch {
  return async (input, init) => {
    const buildInit = (): RequestInit => {
      const headers = new Headers(
        typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
      );
      if (init?.headers) {
        new Headers(init.headers).forEach((value, key) => headers.set(key, value));
      }
      if (
        isNewSupabaseApiKey(supabaseKey) &&
        headers.get("Authorization") === `Bearer ${supabaseKey}`
      ) {
        headers.delete("Authorization");
      }
      headers.set("apikey", supabaseKey);
      const signal =
        init?.signal ??
        (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(25_000)
          : undefined);
      return { ...init, headers, ...(signal ? { signal } : {}) };
    };

    const method = (
      init?.method ||
      (typeof Request !== "undefined" && input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const retryDelays = [250, 650, 1400];

    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      const reqInput =
        typeof Request !== "undefined" && input instanceof Request && attempt < retryDelays.length
          ? input.clone()
          : input;
      try {
        const response = await fetch(reqInput, buildInit());
        const contentType = (response.headers.get("content-type") || "").toLowerCase();
        const isHtmlError = response.status >= 400 && contentType.includes("text/html");
        const isTransientGateway =
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504 ||
          (response.status >= 520 && response.status <= 530);

        if (
          (isHtmlError || (isTransientGateway && (method === "GET" || method === "HEAD"))) &&
          attempt < retryDelays.length
        ) {
          await response.body?.cancel().catch(() => {});
          await sleep(retryDelays[attempt]!);
          continue;
        }

        if (isHtmlError) {
          const html = await response.text().catch(() => "");
          return Response.json(
            {
              error: "upstream_unavailable",
              code: "upstream_unavailable",
              message: summarizeHtmlError(html, response.status),
            },
            { status: 503 },
          );
        }

        return response;
      } catch (error) {
        const errCode =
          (error as { cause?: { code?: string }; code?: string } | null)?.cause?.code ??
          (error as { code?: string } | null)?.code;
        const isPreConnectDns = errCode === "ENOTFOUND" || errCode === "EAI_AGAIN";
        const isTransientSocket =
          errCode === "ECONNRESET" ||
          errCode === "ETIMEDOUT" ||
          errCode === "EPIPE" ||
          errCode === "UND_ERR_SOCKET";
        if (
          ((method === "GET" || method === "HEAD") && (isTransientSocket || isPreConnectDns)) ||
          isPreConnectDns
        ) {
          if (attempt < retryDelays.length) {
            await sleep(retryDelays[attempt]!);
            continue;
          }
        }
        throw error;
      }
    }

    return fetch(input, buildInit());
  };
}

export function getSupabaseUrl(): string | undefined {
  const fromEnv =
    process.env["SUPABASE_URL"]?.trim() || process.env["VITE_SUPABASE_URL"]?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, "");
  const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
  const fromMeta = metaEnv?.["VITE_SUPABASE_URL"]?.trim();
  return fromMeta ? fromMeta.replace(/\/+$/, "") : undefined;
}

export function getSupabasePublishableKey(): string | undefined {
  const fromEnv =
    process.env["SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
    process.env["SUPABASE_ANON_KEY"]?.trim() ||
    process.env["VITE_SUPABASE_ANON_KEY"]?.trim();
  if (fromEnv) return fromEnv;
  const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
  return (
    metaEnv?.["VITE_SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
    metaEnv?.["VITE_SUPABASE_ANON_KEY"]?.trim() ||
    undefined
  );
}

export function getSupabaseServiceRoleKey(): string | undefined {
  return (
    process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim() ||
    process.env["SUPABASE_SECRET_KEY"]?.trim() ||
    undefined
  );
}

export function isSupabaseConfigured(): boolean {
  return Boolean(getSupabaseUrl() && getSupabaseServiceRoleKey());
}

export function resetSupabaseAdminCache(): void {
  cached = null;
}

export function getSupabaseAdmin(): SupabaseClient {
  if (cached) return cached;
  const url = getSupabaseUrl();
  const key = getSupabaseServiceRoleKey();
  if (!url || !key) {
    console.warn("[AI Studio] Supabase admin env vars not set — returning mock admin client.");
    return {
      auth: {
        getUser: async () => ({
          data: { user: null },
          error: new Error("Supabase not configured"),
        }),
        admin: {
          getUserById: async () => ({
            data: { user: null },
            error: new Error("Supabase not configured"),
          }),
          listUsers: async () => ({
            data: { users: [] },
            error: new Error("Supabase not configured"),
          }),
          createUser: async () => ({
            data: { user: null },
            error: new Error("Supabase not configured"),
          }),
          updateUserById: async () => ({
            data: { user: null },
            error: new Error("Supabase not configured"),
          }),
        },
      },
      storage: {
        from: () => ({
          upload: async () => ({ data: null, error: new Error("Storage not configured") }),
          download: async () => ({ data: null, error: new Error("Storage not configured") }),
        }),
      },
    } as unknown as SupabaseClient;
  }
  cached = createClient(url, key, {
    global: { fetch: createOpaqueKeyFetch(key) },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cached;
}
