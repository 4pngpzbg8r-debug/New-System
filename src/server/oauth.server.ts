// Server-side password hashing, standalone signed session tokens, and
// popup-based Google OAuth 2.0 helpers (AI Studio iframe + Cloud Run safe).
// Every process.env read stays inside a function body for lazy worker init.
import crypto from "node:crypto";
import { isDatabaseConfigured } from "./db.server";
import { getSupabasePublishableKey, getSupabaseUrl } from "./supabase.server";

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const HANDOFF_TTL_MS = 2 * 60 * 1000;
const MAX_HANDOFFS = 500;
const STANDALONE_TOKEN_TTL_SEC = 7 * 24 * 60 * 60;

export const OAUTH_STATE_COOKIE = "oauth_state_nonce";
export const OAUTH_HANDOFF_COOKIE = "playpause_oauth_handoff";
export const STANDALONE_SESSION_COOKIE = "playpause_session";

interface PendingOAuthState {
  nonceHash: string;
  codeVerifier: string;
  expiresAt: number;
}

export interface OAuthHandoffSession {
  access_token: string;
  refresh_token: string;
  mode: "supabase" | "standalone";
  expiresAt: number;
}

const globalOAuth = globalThis as typeof globalThis & {
  __playpauseSessionSecret?: Buffer;
  __playpauseOAuthStates?: Map<string, PendingOAuthState>;
  __playpauseOAuthHandoffs?: Map<string, OAuthHandoffSession>;
};

function getPendingStates(): Map<string, PendingOAuthState> {
  if (!globalOAuth.__playpauseOAuthStates) globalOAuth.__playpauseOAuthStates = new Map();
  return globalOAuth.__playpauseOAuthStates;
}

function getOAuthHandoffs(): Map<string, OAuthHandoffSession> {
  if (!globalOAuth.__playpauseOAuthHandoffs) globalOAuth.__playpauseOAuthHandoffs = new Map();
  return globalOAuth.__playpauseOAuthHandoffs;
}

function getSessionSecret(): Buffer {
  const configured = process.env["PLAYPAUSE_SESSION_SECRET"]?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash("sha256").update(configured, "utf8").digest();
  }
  if (!globalOAuth.__playpauseSessionSecret) {
    globalOAuth.__playpauseSessionSecret = crypto.randomBytes(32);
  }
  return globalOAuth.__playpauseSessionSecret;
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function toBase64Url(buf: Buffer | string): string {
  return Buffer.from(buf)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(value: string): Buffer {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64");
}

// ---------------------------------------------------------------------------
// Scrypt password hashing (no plaintext passwords in memory or source)
// ---------------------------------------------------------------------------

export function hashPassword(password: string, saltHex?: string): string {
  const salt = saltHex ? Buffer.from(saltHex, "hex") : crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 32);
  return `scrypt$${salt.toString("hex")}$${derived.toString("hex")}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!password || !storedHash || !storedHash.startsWith("scrypt$")) return false;
  const parts = storedHash.split("$");
  if (parts.length !== 3) return false;
  const [, saltHex, keyHex] = parts;
  if (!saltHex || !keyHex) return false;
  try {
    const salt = Buffer.from(saltHex, "hex");
    const expected = Buffer.from(keyHex, "hex");
    const actual = crypto.scryptSync(password, salt, expected.length);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// HMAC-SHA256 stateless signed standalone session tokens
// ---------------------------------------------------------------------------

export function signStandaloneToken(userId: string, sessionVersion: number): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = toBase64Url(
    JSON.stringify({
      sub: userId,
      ver: sessionVersion,
      iat: nowSec,
      exp: nowSec + STANDALONE_TOKEN_TTL_SEC,
      jti: crypto.randomBytes(8).toString("hex"),
    }),
  );
  const sig = toBase64Url(
    crypto.createHmac("sha256", getSessionSecret()).update(`pp1.${payload}`).digest(),
  );
  return `pp1.${payload}.${sig}`;
}

export function verifyStandaloneToken(
  token: string,
): { userId: string; sessionVersion: number } | null {
  if (!token || !token.startsWith("pp1.")) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [, payload, sig] = parts;
  if (!payload || !sig) return null;
  try {
    const expectedSig = toBase64Url(
      crypto.createHmac("sha256", getSessionSecret()).update(`pp1.${payload}`).digest(),
    );
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expectedSig, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const decoded = JSON.parse(fromBase64Url(payload).toString("utf8")) as {
      sub?: unknown;
      ver?: unknown;
      exp?: unknown;
    };
    if (
      typeof decoded.sub !== "string" ||
      !decoded.sub ||
      typeof decoded.exp !== "number" ||
      decoded.exp <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return {
      userId: decoded.sub,
      sessionVersion: typeof decoded.ver === "number" ? decoded.ver : 1,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Cookies & Origin helpers
// ---------------------------------------------------------------------------

export function parseCookies(request: Request): Record<string, string> {
  const raw = request.headers.get("Cookie") || "";
  const map: Record<string, string> = {};
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      map[key] = decodeURIComponent(val);
    } catch {
      map[key] = val;
    }
  }
  return map;
}

export function serializeCookie(
  name: string,
  value: string,
  options: {
    path?: string;
    maxAge?: number;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: "None" | "Lax" | "Strict";
  } = {},
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path || "/"}`);
  if (options.maxAge !== undefined)
    parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAge))}`);
  if (options.httpOnly !== false) parts.push("HttpOnly");
  if (options.secure !== false) parts.push("Secure");
  parts.push(`SameSite=${options.sameSite || "None"}`);
  return parts.join("; ");
}

export function getAppUrl(): string {
  const raw = process.env["APP_URL"]?.trim();
  if (raw && /^https?:\/\//i.test(raw)) {
    try {
      new URL(raw);
      return raw.replace(/\/+$/, "");
    } catch {
      /* fallback below */
    }
  }
  return "http://localhost:3000";
}

export function getExpectedOrigin(request?: Request): string {
  const appUrl = process.env["APP_URL"]?.trim();
  if (appUrl) {
    try {
      return new URL(appUrl).origin;
    } catch {
      /* fallback below */
    }
  }
  if (request) {
    try {
      return new URL(request.url).origin;
    } catch {
      /* fallback */
    }
  }
  return "http://localhost:3000";
}

export function isAllowedRequestOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin")?.trim();
  const secFetchSite = request.headers.get("Sec-Fetch-Site")?.trim().toLowerCase();
  if (!origin) {
    return secFetchSite === "same-origin";
  }
  if (origin === getExpectedOrigin(request)) return true;
  try {
    const reqOrigin = new URL(request.url).origin;
    if (origin === reqOrigin) return true;
  } catch {
    /* ignore */
  }
  const forwardedHost = request.headers.get("X-Forwarded-Host")?.split(",")[0]?.trim();
  const forwardedProto = request.headers.get("X-Forwarded-Proto")?.split(",")[0]?.trim() || "https";
  if (forwardedHost) {
    if (origin === `${forwardedProto}://${forwardedHost}` || origin === `https://${forwardedHost}`)
      return true;
  }
  const host = request.headers.get("Host")?.trim();
  if (host) {
    if (origin === `https://${host}` || origin === `http://${host}`) return true;
  }
  if (secFetchSite === "same-origin") return true;
  return false;
}

export function getGoogleRedirectUri(): string {
  return `${getAppUrl()}/auth/callback`;
}

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(
    process.env["GOOGLE_CLIENT_ID"]?.trim() && process.env["GOOGLE_CLIENT_SECRET"]?.trim(),
  );
}

// ---------------------------------------------------------------------------
// Browser-bound CSRF state + PKCE (S256)
// ---------------------------------------------------------------------------

export function createGoogleOAuthState(): {
  state: string;
  nonce: string;
  codeChallenge: string;
} {
  const pendingStates = getPendingStates();
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (v.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }
  const state = crypto.randomBytes(32).toString("hex");
  const nonce = crypto.randomBytes(32).toString("hex");
  const codeVerifier = toBase64Url(crypto.randomBytes(32));
  const codeChallenge = toBase64Url(crypto.createHash("sha256").update(codeVerifier).digest());

  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce, codeChallenge };
}

export function consumeGoogleOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): { valid: boolean; codeVerifier?: string } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const pendingStates = getPendingStates();
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return { valid: false };

  const expectedBuf = Buffer.from(entry.nonceHash, "utf8");
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), "utf8");
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return { valid: false };
  }
  return { valid: true, codeVerifier: entry.codeVerifier };
}

function saveOAuthHandoff(session: Omit<OAuthHandoffSession, "expiresAt">): string {
  const handoffs = getOAuthHandoffs();
  const now = Date.now();
  for (const [k, v] of handoffs.entries()) {
    if (v.expiresAt <= now) handoffs.delete(k);
  }
  while (handoffs.size >= MAX_HANDOFFS) {
    const oldest = handoffs.keys().next().value;
    if (!oldest) break;
    handoffs.delete(oldest);
  }
  const id = crypto.randomBytes(32).toString("hex");
  handoffs.set(id, { ...session, expiresAt: now + HANDOFF_TTL_MS });
  return id;
}

export function consumeOAuthHandoff(id: string | undefined): OAuthHandoffSession | null {
  if (!id) return null;
  const handoffs = getOAuthHandoffs();
  const entry = handoffs.get(id);
  if (!entry) return null;
  handoffs.delete(id); // Single-use
  if (entry.expiresAt <= Date.now()) return null;
  return entry;
}

// ---------------------------------------------------------------------------
// Minimal Callback HTML (safe inside popup; posts only status, never tokens)
// ---------------------------------------------------------------------------

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: "OAUTH_AUTH_SUCCESS" }
    : { type: "OAUTH_AUTH_ERROR", error: errorMessage || "Google sign-in failed." };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const escapedMsg = (errorMessage || "Authentication failed. You can close this window.")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const statusText = success
    ? "Signed in successfully. This window will close automatically."
    : escapedMsg;

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>PLAYPAUSE — Google Sign-In</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #0f1117; color: #f3f4f6; text-align: center; padding: 24px; }
      .box { max-width: 380px; background: #181c26; border: 1px solid rgba(255,255,255,0.1); border-radius: 16px; padding: 28px 24px; }
      p { margin: 0; font-size: 15px; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="box"><p>${statusText}</p></div>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          if (msg.type === "OAUTH_AUTH_SUCCESS") {
            window.close();
          }
        } else if (msg.type === "OAUTH_AUTH_SUCCESS") {
          window.close();
          window.setTimeout(function () {
            window.location.href = "/?oauth=google_complete";
          }, 300);
        } else {
          window.location.href = "/";
        }
      })();
    </script>
  </body>
</html>`;
}

// ---------------------------------------------------------------------------
// Route handlers: URL minting, Callback exchange, Session handoff
// ---------------------------------------------------------------------------

async function isSupabaseGoogleEnabled(): Promise<boolean> {
  const url = getSupabaseUrl();
  const key = getSupabasePublishableKey();
  if (!url || !key) return false;
  try {
    const res = await fetch(`${url}/auth/v1/settings`, {
      headers: { apikey: key },
    });
    if (!res.ok) return false;
    const settings = (await res.json()) as { external?: { google?: boolean } };
    if (!settings?.external?.google) return false;

    // Probe /auth/v1/authorize without following redirects so a misconfigured
    // provider ("missing OAuth secret" / HTTP 400) is caught before opening a popup.
    const authProbe = await fetch(`${url}/auth/v1/authorize?provider=google`, {
      method: "GET",
      redirect: "manual",
      headers: { apikey: key },
    });
    if (authProbe.status >= 300 && authProbe.status < 400) {
      const location = authProbe.headers.get("location") || "";
      return location.includes("accounts.google.com");
    }
    return false;
  } catch {
    return false;
  }
}

export async function handleGoogleOAuthUrlRequest(): Promise<Response> {
  const redirectUri = getGoogleRedirectUri();

  // Primary: Supabase Auth Google OAuth (avoids Google Cloud OAuth/Run quota coupling)
  if (isDatabaseConfigured() && (await isSupabaseGoogleEnabled())) {
    return Response.json({ mode: "supabase", redirectUri });
  }

  // Secondary fallback: Google Cloud OAuth popup flow when configured
  const clientId = process.env["GOOGLE_CLIENT_ID"]?.trim();
  const clientSecret = process.env["GOOGLE_CLIENT_SECRET"]?.trim();
  if (clientId && clientSecret) {
    const { state, nonce, codeChallenge } = createGoogleOAuthState();
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email profile",
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    const url = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    headers.append(
      "Set-Cookie",
      serializeCookie(OAUTH_STATE_COOKIE, nonce, {
        path: "/auth/callback",
        maxAge: 600,
        httpOnly: true,
        secure: true,
        sameSite: "None",
      }),
    );
    return new Response(JSON.stringify({ mode: "oauth_popup", url, redirectUri }), {
      status: 200,
      headers,
    });
  }

  const missingSecrets = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
  if (!isDatabaseConfigured()) {
    missingSecrets.push("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY");
  }

  return Response.json({
    mode: "unconfigured",
    redirectUri,
    missingSecrets,
    message:
      "Google Sign-In requires a Google OAuth Client ID and Client Secret (missing OAuth secret). Add them in Supabase Dashboard -> Authentication -> Providers -> Google, or add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in server Secrets. You can sign in right now with username and password.",
  });
}

async function resolveAndMintSessionForGoogleEmail(
  googleEmail: string,
): Promise<
  { ok: true; session: Omit<OAuthHandoffSession, "expiresAt"> } | { ok: false; error: string }
> {
  const normalized = googleEmail.trim().toLowerCase();
  if (!normalized) return { ok: false, error: "Google account did not return an email address." };

  if (!isDatabaseConfigured()) {
    const { createStandaloneSessionForEmail } = await import("./api/mock.server");
    const standalone = createStandaloneSessionForEmail(normalized);
    if (!standalone) {
      return {
        ok: false,
        error: `Google account (${normalized}) is not assigned to an active PLAYPAUSE staff profile.`,
      };
    }
    return {
      ok: true,
      session: {
        access_token: standalone.access_token,
        refresh_token: standalone.refresh_token,
        mode: "standalone",
      },
    };
  }

  // Real Supabase DB mode: Google OAuth authenticates identity only; access still
  // requires an active app_users record and authoritative user_roles assignment.
  const { first, rows } = await import("./db.server");
  const { getSupabaseAdmin, createOpaqueKeyFetch } = await import("./supabase.server");
  const { createClient } = await import("@supabase/supabase-js");

  let matched = await first<{
    id: string;
    email: string | null;
    active: boolean;
    user_role: string | null;
  }>(
    "SELECT u.id, u.email, u.active, r.role::text AS user_role" +
      " FROM app_users u INNER JOIN user_roles r ON r.user_id = u.id" +
      " WHERE u.active = TRUE AND (lower(u.email) = ? OR lower(u.display_name) = ?)" +
      " ORDER BY u.is_owner DESC LIMIT 1",
    [normalized, normalized],
  );

  let authEmailForLink: string | null = matched?.email ?? null;

  // Also check Supabase Auth metadata (e.g., owner created with synthetic email
  // waelyoussef@users.playpause.app and user_metadata.google_email = waelyoussef.com@gmail.com).
  if (!matched) {
    const candidates = await rows<{
      id: string;
      email: string | null;
      active: boolean;
      user_role: string | null;
    }>(
      "SELECT u.id, u.email, u.active, r.role::text AS user_role" +
        " FROM app_users u INNER JOIN user_roles r ON r.user_id = u.id" +
        " WHERE u.active = TRUE ORDER BY u.is_owner DESC LIMIT 50",
    );
    const admin = getSupabaseAdmin();
    for (const candidate of candidates) {
      const authUser = await admin.auth.admin.getUserById(candidate.id).catch(() => null);
      const userRec = authUser?.data?.user;
      if (!userRec) continue;
      const meta = userRec.user_metadata as Record<string, unknown> | undefined;
      const emails = [
        userRec.email,
        meta?.["full_name"],
        meta?.["email"],
        meta?.["google_email"],
      ]
        .map((v) => String(v || "").trim().toLowerCase())
        .filter(Boolean);
      if (emails.includes(normalized)) {
        matched = candidate;
        authEmailForLink = userRec.email || candidate.email;
        break;
      }
    }
  }

  const linkEmail = authEmailForLink || matched?.email;
  if (!matched || !linkEmail || !matched.user_role) {
    return {
      ok: false,
      error: `Google account (${normalized}) is not assigned to an active PLAYPAUSE staff profile.`,
    };
  }

  const admin = getSupabaseAdmin();
  const linkRes = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: linkEmail,
  });
  const tokenHash = linkRes.data?.properties?.hashed_token;
  if (linkRes.error || !tokenHash) {
    return { ok: false, error: "Could not establish PLAYPAUSE session for this account." };
  }

  const supabaseUrl = getSupabaseUrl();
  const pubKey = getSupabasePublishableKey();
  if (!supabaseUrl || !pubKey) {
    return { ok: false, error: "Supabase public authentication settings are missing on the server." };
  }
  const pubClient = createClient(supabaseUrl, pubKey, {
    global: { fetch: createOpaqueKeyFetch(pubKey) },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const verified = await pubClient.auth.verifyOtp({
    token_hash: tokenHash,
    type: "magiclink",
  });
  if (verified.error || !verified.data.session) {
    return { ok: false, error: "Could not verify PLAYPAUSE session for this account." };
  }

  return {
    ok: true,
    session: {
      access_token: verified.data.session.access_token,
      refresh_token: verified.data.session.refresh_token,
      mode: "supabase",
    },
  };
}

export async function handleGoogleOAuthCallback(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const clearStateCookie = serializeCookie(OAUTH_STATE_COOKIE, "", {
    path: "/auth/callback",
    maxAge: 0,
    httpOnly: true,
    secure: true,
    sameSite: "None",
  });

  const htmlResponse = (
    status: number,
    success: boolean,
    errorMsg?: string,
    extraCookies: string[] = [],
  ) => {
    const headers = new Headers({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    });
    headers.append("Set-Cookie", clearStateCookie);
    for (const c of extraCookies) headers.append("Set-Cookie", c);
    return new Response(renderOAuthCallbackHtml(success, errorMsg), { status, headers });
  };

  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    return htmlResponse(400, false, "Google sign-in was cancelled or denied.");
  }

  const code = url.searchParams.get("code")?.trim();
  const state = url.searchParams.get("state")?.trim();
  const cookies = parseCookies(request);
  const stateCheck = consumeGoogleOAuthState(state, cookies[OAUTH_STATE_COOKIE]);

  if (!code || !stateCheck.valid || !stateCheck.codeVerifier) {
    return htmlResponse(
      400,
      false,
      "Sign-in session expired or cookies were blocked. Please allow cookies and try again.",
    );
  }

  const clientId = process.env["GOOGLE_CLIENT_ID"]?.trim();
  const clientSecret = process.env["GOOGLE_CLIENT_SECRET"]?.trim();
  if (!clientId || !clientSecret) {
    return htmlResponse(500, false, "Google Sign-In credentials are not configured on the server.");
  }

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: getGoogleRedirectUri(),
        grant_type: "authorization_code",
        code_verifier: stateCheck.codeVerifier,
      }),
    });

    const tokenPayload = (await tokenRes.json().catch(() => null)) as {
      access_token?: string;
      error_description?: string;
    } | null;

    if (!tokenRes.ok || !tokenPayload?.access_token) {
      return htmlResponse(
        400,
        false,
        tokenPayload?.error_description || "Failed to exchange Google authorization code.",
      );
    }

    const userInfoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokenPayload.access_token}` },
    });
    const userInfo = (await userInfoRes.json().catch(() => null)) as {
      email?: string;
      email_verified?: boolean;
    } | null;

    if (!userInfoRes.ok || !userInfo?.email || userInfo.email_verified !== true) {
      return htmlResponse(403, false, "A verified Google email address is required to sign in.");
    }

    const minted = await resolveAndMintSessionForGoogleEmail(userInfo.email);
    if (!minted.ok) {
      return htmlResponse(403, false, minted.error);
    }

    const handoffId = saveOAuthHandoff(minted.session);
    const cookiesToSet = [
      serializeCookie(OAUTH_HANDOFF_COOKIE, handoffId, {
        path: "/",
        maxAge: 120,
        httpOnly: true,
        secure: true,
        sameSite: "None",
      }),
    ];
    if (minted.session.mode === "standalone") {
      cookiesToSet.push(
        serializeCookie(STANDALONE_SESSION_COOKIE, minted.session.access_token, {
          path: "/",
          maxAge: STANDALONE_TOKEN_TTL_SEC,
          httpOnly: true,
          secure: true,
          sameSite: "None",
        }),
      );
    }

    return htmlResponse(200, true, undefined, cookiesToSet);
  } catch (error) {
    console.error("[playpause-google-oauth]", error);
    return htmlResponse(500, false, "Unexpected error while verifying your Google account.");
  }
}

export async function handleGoogleOAuthSessionExchange(request: Request): Promise<Response> {
  if (!isAllowedRequestOrigin(request)) {
    return Response.json(
      { error: "invalid_origin", message: "Forbidden origin." },
      { status: 403 },
    );
  }
  const cookies = parseCookies(request);
  const handoff = consumeOAuthHandoff(cookies[OAUTH_HANDOFF_COOKIE]);
  const clearHandoff = serializeCookie(OAUTH_HANDOFF_COOKIE, "", {
    path: "/",
    maxAge: 0,
    httpOnly: true,
    secure: true,
    sameSite: "None",
  });

  if (!handoff) {
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    headers.append("Set-Cookie", clearHandoff);
    return new Response(
      JSON.stringify({
        error: "oauth_session_missing",
        message: "No pending Google sign-in session.",
      }),
      { status: 401, headers },
    );
  }

  const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
  headers.append("Set-Cookie", clearHandoff);
  return new Response(
    JSON.stringify({
      access_token: handoff.access_token,
      refresh_token: handoff.refresh_token,
      mode: handoff.mode,
    }),
    { status: 200, headers },
  );
}
