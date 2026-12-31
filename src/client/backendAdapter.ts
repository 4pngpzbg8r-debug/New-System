/**
 * PLAYPAUSE OS — Backend Provider Adapter (Supabase Primary, Google Cloud Secondary)
 *
 * Architecture:
 * 1. Primary: Supabase (`supabase-js` client for Auth/DB/Storage + Edge Function `dr-solly`
 *    using `GEMINI_API_KEY` from Supabase Secrets).
 * 2. Secondary fallback: Google Cloud Run / server `/api/public/*` endpoints strictly when
 *    Supabase fails or hits a transient/quota error and a fallback endpoint is available.
 *    If Google Cloud is unreachable, out of quota, or lacks billing permissions, failures
 *    never crash or block the app.
 *
 * Dev/debug Arabic status logs only emit in dev mode or when
 * `localStorage.getItem("pp_debug_backend") === "true"`.
 */

import {
  configureSupabaseClient,
  isSupabaseClientConfigured,
  supabase,
} from "@/integrations/supabase/client";

export type BackendProvider = "supabase" | "google_cloud" | "none";

export interface EdgeFunctionPayload {
  error?: string;
  missingKey?: boolean;
  configured?: boolean;
  message?: string;
  reply?: string;
  transcript?: string;
}

export interface DrSollyInvokeResult<T = EdgeFunctionPayload> {
  ok: boolean;
  provider: BackendProvider;
  data: T | null;
  errorMessage: string | null;
  isMissingKey: boolean;
  status?: number;
}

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
 * Generic Supabase-first provider adapter with optional secondary fallback.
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
      `تعذّر الاتصال بخدمة Supabase (${options.labelAr}) — جاري التحويل للاحتياطي Google Cloud.`,
      primaryErr,
    );
    try {
      const data = await options.fallback();
      logBackendStatus("info", `تم تنفيذ (${options.labelAr}) عبر المسار الاحتياطي بنجاح.`);
      return { data, provider: "google_cloud" };
    } catch (fallbackErr) {
      logBackendStatus(
        "warn",
        `المسار الاحتياطي Google Cloud غير متاح لـ (${options.labelAr}) — لم يتم إيقاف التطبيق.`,
        fallbackErr,
      );
      throw primaryErr;
    }
  }
}

export function isMissingKeyPayload(
  payload: EdgeFunctionPayload | null | undefined,
): boolean {
  if (!payload || typeof payload !== "object") return false;
  return payload.missingKey === true || payload.error === "missing_gemini_api_key";
}

export async function parseEdgeFunctionError(
  error: unknown,
  fallbackMessage: string,
): Promise<{ message: string; isMissingKey: boolean; status?: number; code?: string }> {
  if (error && typeof error === "object") {
    const maybeContext = (error as { context?: unknown }).context;
    if (maybeContext && typeof (maybeContext as Response).json === "function") {
      try {
        const res = maybeContext as Response;
        const cloned = typeof res.clone === "function" ? res.clone() : res;
        const body = (await cloned.json()) as EdgeFunctionPayload;
        if (body && typeof body === "object") {
          return {
            message:
              typeof body.message === "string" && body.message.trim()
                ? body.message.trim()
                : fallbackMessage,
            isMissingKey: isMissingKeyPayload(body),
            status: res.status,
            code: typeof body.error === "string" ? body.error : undefined,
          };
        }
      } catch {
        // Non-JSON error response; fall through
      }
    }
    const rawMsg = (error as { message?: unknown }).message;
    if (typeof rawMsg === "string" && rawMsg.trim()) {
      const lower = rawMsg.toLowerCase();
      if (lower.includes("failed to send a request") || lower.includes("fetch")) {
        return { message: fallbackMessage, isMissingKey: false };
      }
      return { message: rawMsg.trim(), isMissingKey: false };
    }
  }
  return { message: fallbackMessage, isMissingKey: false };
}

function getSecondaryAiBaseUrl(): string {
  try {
    const raw = import.meta.env["VITE_FALLBACK_AI_URL"]?.trim();
    if (raw && /^https?:\/\//i.test(raw)) {
      return raw.replace(/\/+$/, "");
    }
  } catch {
    // ignore
  }
  return "";
}

async function callSecondaryDrSollyEndpoint<T extends EdgeFunctionPayload>(
  fallbackPath: string,
  payload: Record<string, unknown>,
): Promise<T | null> {
  const baseUrl = getSecondaryAiBaseUrl();
  const target = baseUrl ? `${baseUrl}${fallbackPath}` : fallbackPath;
  const headers: Record<string, string> = { "Content-Type": "application/json" };

  try {
    const { getAccessToken } = await import("./authBridge.js");
    const token = await getAccessToken();
    if (token) headers["Authorization"] = `Bearer ${token}`;
  } catch {
    // proceed without auth header if bridge unavailable
  }

  try {
    const res = await fetch(target, {
      method: "POST",
      headers,
      credentials: baseUrl ? "omit" : "include",
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      logBackendStatus(
        "warn",
        `المسار الاحتياطي Google Cloud للذكاء الاصطناعي أعاد خطأ (${res.status}).`,
      );
      return null;
    }
    const json = (await res.json()) as T;
    if (!json || typeof json !== "object") return null;
    return json;
  } catch (err) {
    logBackendStatus(
      "warn",
      "تعذّر الوصول إلى المسار الاحتياطي Google Cloud — النظام مستمر بشكل طبيعي.",
      err,
    );
    return null;
  }
}

/**
 * Invokes Dr.Solly with Supabase Edge Function `dr-solly` as PRIMARY,
 * and falls back to the Google Cloud / server endpoint ONLY if Supabase fails
 * or hits quota/availability errors.
 */
export async function invokeDrSolly<T extends EdgeFunctionPayload = EdgeFunctionPayload>(options: {
  body: Record<string, unknown>;
  fallbackPath?: string;
  fallbackPayload?: Record<string, unknown>;
  fallbackErrorMessage: string;
  allowSecondaryFallback?: boolean;
}): Promise<DrSollyInvokeResult<T>> {
  ensureSupabasePrimaryClient();

  let primaryError: { message: string; isMissingKey: boolean; status?: number } | null = null;

  if (isSupabaseClientConfigured() && supabase.functions?.invoke) {
    try {
      const { data, error } = await supabase.functions.invoke<T>("dr-solly", {
        body: options.body,
      });

      if (!error) {
        if (data && isMissingKeyPayload(data)) {
          primaryError = {
            message:
              data.message ||
              "مفتاح GEMINI_API_KEY غير مضبوط في Secrets على Supabase.",
            isMissingKey: true,
            status: 503,
          };
        } else {
          return {
            ok: true,
            provider: "supabase",
            data: data ?? null,
            errorMessage: null,
            isMissingKey: false,
            status: 200,
          };
        }
      } else {
        const parsed = await parseEdgeFunctionError(error, options.fallbackErrorMessage);
        primaryError = {
          message: parsed.message,
          isMissingKey: parsed.isMissingKey,
          status: parsed.status,
        };
      }
    } catch (err) {
      const parsed = await parseEdgeFunctionError(err, options.fallbackErrorMessage);
      primaryError = {
        message: parsed.message,
        isMissingKey: parsed.isMissingKey,
        status: parsed.status,
      };
    }
  } else {
    logBackendStatus(
      "warn",
      "اتصال Supabase غير مضبوط بعد — محاولة المسار الاحتياطي إن وُجد.",
    );
    primaryError = {
      message: options.fallbackErrorMessage,
      isMissingKey: false,
      status: 503,
    };
  }

  // Secondary fallback strictly when explicitly allowed and Supabase failed/quota-errored.
  // Never mask missing GEMINI_API_KEY during a lightweight `status` probe.
  const canTrySecondary =
    Boolean(options.allowSecondaryFallback && options.fallbackPath) &&
    !primaryError.isMissingKey &&
    shouldFallbackToSecondary(primaryError.message, primaryError.status);

  if (canTrySecondary && options.fallbackPath) {
    logBackendStatus(
      "warn",
      "فشل استدعاء Supabase Edge Function (dr-solly) — جاري تجربة المسار الاحتياطي Google Cloud.",
      primaryError.message,
    );
    const secondaryData = await callSecondaryDrSollyEndpoint<T>(
      options.fallbackPath,
      options.fallbackPayload ?? options.body,
    );
    if (secondaryData && (secondaryData.reply || secondaryData.transcript || secondaryData.configured)) {
      logBackendStatus("info", "تم استلام رد Dr.Solly من المسار الاحتياطي Google Cloud بنجاح.");
      return {
        ok: true,
        provider: "google_cloud",
        data: secondaryData,
        errorMessage: null,
        isMissingKey: false,
        status: 200,
      };
    }
  }

  return {
    ok: false,
    provider: "none",
    data: null,
    errorMessage: primaryError.message,
    isMissingKey: primaryError.isMissingKey,
    status: primaryError.status,
  };
}
