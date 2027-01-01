/**
 * PLAYPAUSE OS — Backend Adapter (Single Server: Supabase)
 *
 * All Auth, Database, Storage, and Realtime calls run strictly against the
 * single configured Supabase project.
 *
 * Dev/debug Arabic status logs only emit in dev mode or when
 * `localStorage.getItem("pp_debug_backend") === "true"`.
 */

import {
  configureSupabaseClient,
  isSupabaseClientConfigured,
} from "@/integrations/supabase/client";

export type BackendProvider = "supabase" | "none";

const DEBUG_STORAGE_KEY = "pp_debug_backend";
const inFlightRequests = new Map<string, Promise<unknown>>();

function isDebugLoggingEnabled(): boolean {
  try {
    if (import.meta.env?.DEV) return true;
  } catch {
    // ignore outside Vite runtime
  }
  try {
    if (typeof window !== "undefined") {
      return window.localStorage.getItem(DEBUG_STORAGE_KEY) === "true";
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

export function logBackendStatus(
  level: "info" | "warn",
  messageAr: string,
  detail?: unknown,
): void {
  if (!isDebugLoggingEnabled()) return;
  const prefix = "[PLAYPAUSE Backend]";
  try {
    if (level === "warn") {
      if (detail !== undefined) console.warn(`${prefix} ${messageAr}`, detail);
      else console.warn(`${prefix} ${messageAr}`);
    } else if (detail !== undefined) {
      console.info(`${prefix} ${messageAr}`, detail);
    } else {
      console.info(`${prefix} ${messageAr}`);
    }
  } catch {
    // never let logging break callers
  }
}

/**
 * Ensures the browser Supabase client is initialized from either
 * `VITE_SUPABASE_ANON_KEY` or `VITE_SUPABASE_PUBLISHABLE_KEY`.
 */
export function ensureSupabasePrimaryClient(): boolean {
  try {
    const url = import.meta.env["VITE_SUPABASE_URL"]?.trim();
    const key =
      import.meta.env["VITE_SUPABASE_ANON_KEY"]?.trim() ||
      import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"]?.trim();
    if (url && key) {
      configureSupabaseClient(url, key);
    }
  } catch {
    // ignore env read errors in non-Vite runtimes
  }
  return isSupabaseClientConfigured();
}

export function getSupabasePublicCredentials(): { url: string; anonKey: string } | null {
  try {
    const url = import.meta.env["VITE_SUPABASE_URL"]?.trim().replace(/\/+$/, "");
    const anonKey =
      import.meta.env["VITE_SUPABASE_ANON_KEY"]?.trim() ||
      import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"]?.trim();
    if (url && anonKey) return { url, anonKey };
  } catch {
    // ignore
  }
  return null;
}

/**
 * Returns the OAuth redirect URL aligned to `window.location.origin`
 * (or an explicit valid `VITE_SUPABASE_REDIRECT_URL`) to prevent
 * `Error 400: redirect_uri_mismatch`.
 */
export function getOAuthRedirectUrl(): string {
  try {
    const configured = import.meta.env["VITE_SUPABASE_REDIRECT_URL"]?.trim();
    if (configured && /^https?:\/\//i.test(configured)) {
      const parsed = new URL(configured);
      if (typeof window === "undefined" || parsed.origin === window.location.origin) {
        return parsed.toString().replace(/\/+$/, "");
      }
      if (parsed.protocol === "https:") {
        return parsed.toString().replace(/\/+$/, "");
      }
    }
  } catch {
    // fall back to window.location.origin
  }
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin;
  }
  return "http://localhost:3000";
}

/**
 * Coalesces simultaneous identical read/status requests to avoid duplicate calls.
 */
export function dedupeRequest<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inFlightRequests.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = fn().finally(() => {
    inFlightRequests.delete(key);
  });
  inFlightRequests.set(key, promise);
  return promise;
}

export function shouldFallbackToSecondary(error: unknown, status?: number): boolean {
  if (status === 429 || status === 502 || status === 503 || status === 504 || status === 404) {
    return true;
  }
  const text = String(
    (error && typeof error === "object" && "message" in error
      ? (error as { message?: unknown }).message
      : error) || "",
  ).toLowerCase();
  if (!text) return false;
  return (
    text.includes("quota") ||
    text.includes("rate limit") ||
    text.includes("resource_exhausted") ||
    text.includes("billing") ||
    text.includes("failed to send a request") ||
    text.includes("fetch") ||
    text.includes("network") ||
    text.includes("timeout") ||
    text.includes("unavailable") ||
    text.includes("not found")
  );
}

/**
 * Executes an operation against the single Supabase backend, optionally falling
 * back to a same-origin Supabase-backed server route when allowed.
 */
export async function withBackendFallback<T>(options: {
  labelAr: string;
  primary: () => Promise<T>;
  fallback?: () => Promise<T>;
  allowFallback?: (error: unknown) => boolean;
}): Promise<{ data: T; provider: BackendProvider }> {
  try {
    const data = await options.primary();
    return { data, provider: "supabase" };
  } catch (primaryErr) {
    const canFallback =
      Boolean(options.fallback) &&
      (options.allowFallback ? options.allowFallback(primaryErr) : shouldFallbackToSecondary(primaryErr));
    if (!canFallback || !options.fallback) {
      throw primaryErr;
    }
    logBackendStatus(
      "warn",
      `تعذّر الاتصال المباشر بوظيفة Supabase (${options.labelAr}) — جاري إعادة المحاولة عبر خادم نفس التطبيق المتصل بنفس مشروع Supabase.`,
      primaryErr,
    );
    try {
      const data = await options.fallback();
      logBackendStatus("info", `تم تنفيذ (${options.labelAr}) عبر خادم Supabase الموحد بنجاح.`);
      return { data, provider: "supabase" };
    } catch (fallbackErr) {
      logBackendStatus(
        "warn",
        `تعذّر إتمام (${options.labelAr}) عبر Supabase — لم يتم إيقاف التطبيق.`,
        fallbackErr,
      );
      throw primaryErr;
    }
  }
}
