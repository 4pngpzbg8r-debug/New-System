// Bridge between the PLAYPAUSE UI and the hosted authentication service.
// Supports both real Supabase JWT sessions and server-signed standalone sessions
// (e.g. published containers running without Supabase server secrets).
// Standalone bearer tokens are held strictly in JS memory (never localStorage/sessionStorage).
import { isSupabaseClientConfigured, supabase } from "@/integrations/supabase/client";
import {
  dedupeRequest,
  ensureSupabasePrimaryClient,
  getOAuthRedirectUrl,
  getSupabasePublicCredentials,
  logBackendStatus,
} from "./backendAdapter.js";

let standaloneAccessToken: string | null = null;
let standaloneModeActive = false;
let fallbackSupabaseAccessToken: string | null = null;

export function clearCachedSupabaseToken() {
  fallbackSupabaseAccessToken = null;
}

export function isSupabaseJwt(token: string | null | undefined): boolean {
  if (!token || typeof token !== "string") return false;
  if (token.startsWith("pp1.") || token.startsWith("mock_")) return false;
  const parts = token.split(".");
  return parts.length === 3 && parts.every((p) => p.length > 0);
}

export function isStandaloneSession(): boolean {
  return standaloneModeActive || Boolean(standaloneAccessToken);
}

export function setStandaloneMode(active: boolean) {
  standaloneModeActive = active;
  if (!active) standaloneAccessToken = null;
}

export function clearStandaloneSession() {
  standaloneAccessToken = null;
  standaloneModeActive = false;
  fallbackSupabaseAccessToken = null;
}

export async function getAccessToken(): Promise<string | null> {
  if (standaloneAccessToken) return standaloneAccessToken;
  try {
    const { data } = await supabase.auth.getSession();
    if (data.session?.access_token) {
      fallbackSupabaseAccessToken = data.session.access_token;
      return data.session.access_token;
    }
  } catch {
    /* Fall back to verified in-memory token below if storage is blocked */
  }
  return fallbackSupabaseAccessToken;
}

export async function authUserId(): Promise<string | null> {
  if (standaloneAccessToken) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.user?.id ?? null;
}

export async function signInWithPassword(email: string, password: string) {
  return supabase.auth.signInWithPassword({ email, password });
}

async function postJson(path: string, body: unknown) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.message || "Request failed");
  return payload;
}

export async function applyAuthTokens(tokens: {
  access_token: string;
  refresh_token: string;
  mode?: string;
}): Promise<"supabase" | "standalone"> {
  if (!tokens?.access_token) {
    throw new Error("Authentication response did not include a session token.");
  }
  if (tokens.mode === "standalone" || !isSupabaseJwt(tokens.access_token)) {
    standaloneAccessToken = tokens.access_token;
    standaloneModeActive = true;
    return "standalone";
  }
  standaloneAccessToken = null;
  standaloneModeActive = false;
  fallbackSupabaseAccessToken = tokens.access_token;
  const { error } = await supabase.auth.setSession({
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
  });
  if (error) {
    // Keep the server-verified token only if storage threw, otherwise surface the error
    const msg = String(error.message || "").toLowerCase();
    if (!msg.includes("storage") && !msg.includes("quota")) {
      fallbackSupabaseAccessToken = null;
      throw new Error(error.message);
    }
  }
  return "supabase";
}

// Username, display name, or email + password sign-in; resolved on the server.
export async function signInWithUsername(login: string, password: string) {
  const tokens = await postJson("/api/public/auth/login", { login, password });
  return applyAuthTokens(tokens);
}

export interface GoogleOAuthUrlResponse {
  mode: "oauth_popup" | "supabase" | "unconfigured";
  url?: string;
  redirectUri?: string;
  message?: string;
}

async function isSupabaseGoogleProviderEnabled(): Promise<boolean> {
  const creds = getSupabasePublicCredentials();
  if (!creds) return false;
  return dedupeRequest("supabase:auth:settings", async () => {
    try {
      const res = await fetch(`${creds.url}/auth/v1/settings`, {
        headers: { apikey: creds.anonKey },
      });
      if (!res.ok) return false;
      const settings = (await res.json()) as { external?: { google?: boolean } };
      return Boolean(settings?.external?.google);
    } catch {
      return false;
    }
  });
}

export async function requestGoogleOAuthUrl(): Promise<GoogleOAuthUrlResponse> {
  ensureSupabasePrimaryClient();

  // First check the server endpoint so it runs the Supabase /authorize probe
  // ("missing OAuth secret") server-side without opening a popup on raw JSON 400 errors.
  try {
    const response = await fetch("/api/public/auth/google/url", {
      method: "GET",
      credentials: "include",
      cache: "no-store",
    });
    const payload = (await response.json().catch(() => ({}))) as GoogleOAuthUrlResponse;
    if (response.ok && payload?.mode) {
      return payload;
    }
    const supabaseGoogleEnabled =
      isSupabaseClientConfigured() && (await isSupabaseGoogleProviderEnabled());
    if (supabaseGoogleEnabled) {
      logBackendStatus("info", "جاري تسجيل الدخول بجوجل عبر Supabase Auth (المسار الأساسي).");
      return { mode: "supabase", redirectUri: getOAuthRedirectUrl() };
    }
    return {
      mode: "unconfigured",
      message:
        payload?.message ||
        "تسجيل الدخول عبر Google غير مفعّل حالياً (missing OAuth secret). يرجى إضافة Google Client ID و Client Secret في Supabase Dashboard -> Authentication -> Providers -> Google أو تسجيل الدخول باسم المستخدم وكلمة المرور.",
    };
  } catch (err) {
    const supabaseGoogleEnabled =
      isSupabaseClientConfigured() && (await isSupabaseGoogleProviderEnabled());
    if (supabaseGoogleEnabled) {
      logBackendStatus(
        "warn",
        "خادم Google Cloud OAuth غير متاح — جاري المتابعة عبر Supabase Auth.",
        err,
      );
      return { mode: "supabase", redirectUri: getOAuthRedirectUrl() };
    }
    return {
      mode: "unconfigured",
      message:
        "تسجيل الدخول عبر Google غير مفعّل حالياً (missing OAuth secret). يرجى إضافة Google Client ID و Client Secret في Supabase Dashboard -> Authentication -> Providers -> Google أو تسجيل الدخول باسم المستخدم وكلمة المرور.",
    };
  }
}

export async function completeGoogleOAuthSession(): Promise<"supabase" | "standalone"> {
  const tokens = await postJson("/api/public/auth/google/session", {});
  return applyAuthTokens(tokens);
}

export async function setupOwnerAccount(username: string, displayName: string, password: string) {
  await postJson("/api/public/auth/setup-owner", { username, displayName, password });
  await signInWithUsername(username, password);
}

export async function signUpAccount(email: string, password: string, fullName: string) {
  ensureSupabasePrimaryClient();
  return supabase.auth.signUp({
    email,
    password,
    options: { data: { full_name: fullName }, emailRedirectTo: getOAuthRedirectUrl() },
  });
}

export async function requestPasswordReset(email: string) {
  ensureSupabasePrimaryClient();
  return supabase.auth.resetPasswordForEmail(email, { redirectTo: getOAuthRedirectUrl() });
}

export async function updatePassword(newPassword: string, currentPassword?: string) {
  if (currentPassword) {
    const { error } = await supabase.auth.updateUser({
      password: newPassword,
      current_password: currentPassword,
    });
    return { error };
  }
  return supabase.auth.updateUser({ password: newPassword });
}

export async function updateOwnEmail(email: string) {
  return supabase.auth.updateUser({ email });
}

export async function signOutEverywhere() {
  const token = standaloneAccessToken;
  clearStandaloneSession();
  await fetch("/api/public/logout", {
    method: "POST",
    credentials: "include",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  }).catch(() => {});
  await supabase.auth.signOut().catch(() => {});
}
