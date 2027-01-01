/**
 * PLAYPAUSE OS — Backend Adapter (Single Server: Supabase)
 *
 * All Auth, Database, Storage, Realtime, and Edge Function (`dr-solly`) calls
 * run strictly against the single configured Supabase project. No external
 * secondary Google Cloud Run server is used.
 *
 * Dev/debug Arabic status logs only emit in dev mode or when
 * `localStorage.getItem("pp_debug_backend") === "true"`.
 */

import {
  configureSupabaseClient,
  isSupabaseClientConfigured,
  supabase,
} from "@/integrations/supabase/client";

export type BackendProvider = "supabase" | "none";

export type AiClientActionPayload =
  | {
      type: "navigate";
      page: string;
      reportFrom?: string;
      reportTo?: string;
      reportDivision?: string;
    }
  | { type: "print_ticket"; ticketId: string }
  | { type: "print_invoice"; orderId: string };

export interface EdgeFunctionPayload {
  error?: string;
  missingKey?: boolean;
  configured?: boolean;
  assistantName?: string;
  assistantNameAr?: string;
  voiceProfile?: "male" | "female";
  autoSpeak?: boolean;
  message?: string;
  reply?: string;
  transcript?: string;
  audioBase64?: string | null;
  audioMimeType?: string | null;
  clientActions?: AiClientActionPayload[];
  toolResults?: Array<{
    name: string;
    status: "success" | "awaiting_confirmation" | "denied" | "failed";
    summary: string;
    data?: unknown;
  }>;
  pendingConfirmation?: {
    token: string;
    toolName: string;
    titleAr: string;
    titleEn: string;
    descriptionAr: string;
    descriptionEn: string;
    expiresAt: string;
  } | null;
  status?: string;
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

export function isMissingKeyPayload(
  payload: EdgeFunctionPayload | null | undefined,
): boolean {
  if (!payload || typeof payload !== "object") return false;
  return payload.missingKey === true || payload.error === "missing_gemini_api_key";
}

export function parseEdgeFunctionError(
  error: unknown,
  fallbackMessage: string,
): Promise<{
  message: string;
  isMissingKey: boolean;
  status?: number;
  code?: string;
  recoverable?: boolean;
}> {
  return (async () => {
    const rawRecoverable = shouldFallbackToSecondary(error);
    if (error && typeof error === "object") {
      const maybeContext = (error as { context?: unknown }).context;
      if (maybeContext && typeof (maybeContext as Response).json === "function") {
        try {
          const res = maybeContext as Response;
          const cloned = typeof res.clone === "function" ? res.clone() : res;
          const body = (await cloned.json()) as EdgeFunctionPayload;
          if (body && typeof body === "object") {
            const bodyMsg = typeof body.message === "string" ? body.message.trim() : "";
            const isFunctionNotFound =
              res.status === 404 ||
              /requested function was not found/i.test(bodyMsg) ||
              body.error === "NOT_FOUND";
            return {
              message: isFunctionNotFound
                ? fallbackMessage
                : bodyMsg || fallbackMessage,
              isMissingKey: isMissingKeyPayload(body),
              status: res.status,
              code: typeof body.error === "string" ? body.error : undefined,
              recoverable:
                rawRecoverable || shouldFallbackToSecondary(bodyMsg || body.error, res.status),
            };
          }
        } catch {
          // Non-JSON error response; fall through
        }
      }
      const rawMsg = (error as { message?: unknown }).message;
      if (typeof rawMsg === "string" && rawMsg.trim()) {
        const lower = rawMsg.toLowerCase();
        if (
          lower.includes("failed to send a request") ||
          lower.includes("fetch") ||
          lower.includes("requested function was not found") ||
          lower.includes("non-2xx status code")
        ) {
          return { message: fallbackMessage, isMissingKey: false, recoverable: true };
        }
        return {
          message: rawMsg.trim(),
          isMissingKey: false,
          recoverable: shouldFallbackToSecondary(rawMsg),
        };
      }
    }
    return { message: fallbackMessage, isMissingKey: false, recoverable: rawRecoverable };
  })();
}

export async function callSameOriginAiEndpoint<T extends EdgeFunctionPayload>(
  fallbackPath: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; data: T | null; status?: number; errorMessage?: string; isMissingKey?: boolean }> {
  if (!fallbackPath.startsWith("/") || fallbackPath.startsWith("//") || fallbackPath.includes("://")) {
    return { ok: false, data: null };
  }
  const headers: Record<string, string> = { "Content-Type": "application/json" };

  try {
    const { getAccessToken } = await import("./authBridge.js");
    const token = await getAccessToken();
    if (token) headers["Authorization"] = `Bearer ${token}`;
  } catch {
    // proceed without auth header if bridge unavailable
  }

  try {
    const res = await fetch(fallbackPath, {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => null)) as T | null;
    if (!res.ok) {
      logBackendStatus(
        "warn",
        `تعذّر تنفيذ طلب دكترة عبر مسار الخادم الموحد (${res.status}).`,
      );
      return {
        ok: false,
        data: null,
        status: res.status,
        errorMessage:
          json && typeof json.message === "string" && json.message.trim()
            ? json.message.trim()
            : undefined,
        isMissingKey:
          Boolean(json?.error === "gemini_not_configured" || json?.error === "gemini_key_invalid") ||
          isMissingKeyPayload(json),
      };
    }
    if (!json || typeof json !== "object") return { ok: false, data: null, status: res.status };
    return { ok: true, data: json, status: res.status };
  } catch (err) {
    logBackendStatus(
      "warn",
      "تعذّر الوصول إلى مسار الذكاء الاصطناعي على الخادم الموحد — النظام مستمر بشكل طبيعي.",
      err,
    );
    return { ok: false, data: null };
  }
}

/**
 * Invokes Daktara (دكترة) via the Supabase Edge Function (`dr-solly`), with an
 * automatic fallback to the same-origin `/api/public/ai/*` endpoint on the
 * unified server whenever the Edge Function is unreachable or returns 404.
 */
export async function invokeDrSolly<T extends EdgeFunctionPayload = EdgeFunctionPayload>(options: {
  body: Record<string, unknown>;
  fallbackPath?: string;
  fallbackPayload?: Record<string, unknown>;
  fallbackErrorMessage: string;
  allowSecondaryFallback?: boolean;
}): Promise<DrSollyInvokeResult<T>> {
  ensureSupabasePrimaryClient();

  let primaryError: {
    message: string;
    isMissingKey: boolean;
    status?: number;
    recoverable?: boolean;
  } | null = null;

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
            recoverable: false,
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
          recoverable: parsed.recoverable,
        };
      }
    } catch (err) {
      const parsed = await parseEdgeFunctionError(err, options.fallbackErrorMessage);
      primaryError = {
        message: parsed.message,
        isMissingKey: parsed.isMissingKey,
        status: parsed.status,
        recoverable: parsed.recoverable,
      };
    }
  } else {
    logBackendStatus(
      "warn",
      "اتصال Supabase غير مضبوط بعد.",
    );
    primaryError = {
      message: options.fallbackErrorMessage,
      isMissingKey: false,
      status: 503,
      recoverable: true,
    };
  }

  // Fallback to same-origin /api/public/ai/* when Edge Function is unavailable/not found.
  const canTrySameOrigin =
    Boolean(options.allowSecondaryFallback && options.fallbackPath) &&
    !primaryError.isMissingKey &&
    (primaryError.recoverable === true ||
      shouldFallbackToSecondary(primaryError.message, primaryError.status));

  if (canTrySameOrigin && options.fallbackPath) {
    logBackendStatus(
      "warn",
      "تعذّر الاتصال المباشر بوظيفة Edge (dr-solly) — جاري المحاولة عبر مسار الخادم الموحد.",
      primaryError.message,
    );
    const sameOriginRes = await callSameOriginAiEndpoint<T>(
      options.fallbackPath,
      options.fallbackPayload ?? options.body,
    );
    const sameOriginData = sameOriginRes.data;
    if (
      sameOriginRes.ok &&
      sameOriginData &&
      (sameOriginData.reply ||
        sameOriginData.transcript ||
        sameOriginData.configured ||
        sameOriginData.audioBase64)
    ) {
      logBackendStatus("info", "تم استلام رد دكترة عبر مسار الخادم الموحد بنجاح.");
      return {
        ok: true,
        provider: "supabase",
        data: sameOriginData,
        errorMessage: null,
        isMissingKey: false,
        status: 200,
      };
    }
    if (sameOriginRes.errorMessage) {
      return {
        ok: false,
        provider: "none",
        data: null,
        errorMessage: sameOriginRes.errorMessage,
        isMissingKey: Boolean(sameOriginRes.isMissingKey),
        status: sameOriginRes.status,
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

const PENDING_AI_ACTION_TTL_MS = 8000;
const pendingAiActions: Array<{ action: AiClientActionPayload; expiresAt: number }> = [];

export function publishAiClientAction(action: AiClientActionPayload): void {
  const now = Date.now();
  // Prune expired items
  for (let i = pendingAiActions.length - 1; i >= 0; i--) {
    if (pendingAiActions[i]!.expiresAt <= now) pendingAiActions.splice(i, 1);
  }
  pendingAiActions.push({ action, expiresAt: now + PENDING_AI_ACTION_TTL_MS });
  if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
    window.dispatchEvent(new CustomEvent<AiClientActionPayload>("pp:ai-action", { detail: action }));
  }
}

export function consumePendingAiActions(
  predicate: (action: AiClientActionPayload) => boolean,
): AiClientActionPayload[] {
  const now = Date.now();
  const matched: AiClientActionPayload[] = [];
  for (let i = pendingAiActions.length - 1; i >= 0; i--) {
    const entry = pendingAiActions[i]!;
    if (entry.expiresAt <= now) {
      pendingAiActions.splice(i, 1);
      continue;
    }
    if (predicate(entry.action)) {
      matched.unshift(entry.action);
      pendingAiActions.splice(i, 1);
    }
  }
  return matched;
}

export const invokeDaktora = invokeDrSolly;
export const invokeDaktara = invokeDrSolly;
