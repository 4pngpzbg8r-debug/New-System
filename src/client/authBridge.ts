// Bridge between the PLAYPAUSE UI and the hosted authentication service.
// Supports both real Supabase JWT sessions and server-signed standalone sessions
// (e.g. published containers running without Supabase server secrets).
// Standalone bearer tokens are held strictly in JS memory (never localStorage/sessionStorage).
import { supabase } from "@/integrations/supabase/client";
import {
  ensureSupabasePrimaryClient,
  getOAuthRedirectUrl,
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

export const AUTH_EXPIRED_EVENT = "playpause:auth-expired";

let refreshInFlight: Promise<string | null> | null = null;

export function emitAuthExpired() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT));
  }
}

export async function refreshAccessToken(): Promise<string | null> {
  if (standaloneAccessToken) return null;
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const { data, error } = await supabase.auth.refreshSession();
      if (!error && data?.session?.access_token) {
        fallbackSupabaseAccessToken = data.session.access_token;
        return data.session.access_token;
      }
    } catch {
      /* Ignore refresh errors; caller handles signed-out fallback. */
    }
    return null;
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

export async function getAccessToken(): Promise<string | null> {
  if (standaloneAccessToken) return standaloneAccessToken;
  try {
    const { data } = await supabase.auth.getSession();
    const session = data.session;
    if (session?.access_token) {
      const expiresAtMs = session.expires_at ? session.expires_at * 1000 : 0;
      if (expiresAtMs && expiresAtMs - Date.now() < 15_000) {
        const refreshed = await refreshAccessToken();
        if (refreshed) return refreshed;
      }
      fallbackSupabaseAccessToken = session.access_token;
      return session.access_token;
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

export type GoogleOAuthUrlResponse =
  | { mode: "supabase"; redirectUri?: string }
  | { mode: "oauth_popup"; url: string; redirectUri: string }
  | {
      mode: "unconfigured";
      redirectUri?: string;
      missingSecrets?: string[];
      message?: string;
    };

export async function requestGoogleOAuthUrl(): Promise<GoogleOAuthUrlResponse> {
  const response = await fetch("/api/public/auth/google/url", {
    method: "GET",
    credentials: "include",
    cache: "no-store",
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.message || "Failed to initiate Google Sign-In.");
  }
  return payload as GoogleOAuthUrlResponse;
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
